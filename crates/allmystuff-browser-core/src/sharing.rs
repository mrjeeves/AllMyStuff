//! Read-only fleet traffic. Neither inventories nor management pages are
//! session grants. The caller binds the sender to the signed fleet transport.
use super::to_json;
use allmystuff_graph::Grant;
use allmystuff_peer::{
    management::{valid_device, valid_fleet, valid_id, Contact, Packet, CHANNEL},
    sharing::{external_audience, mesh_inventory, source_inventory, MeshSelection},
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashSet;
use wasm_bindgen::prelude::*;

#[derive(Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum ShareReport {
    Inventory {
        id: String,
        grants: Vec<Grant>,
        request: bool,
    },
    MeshInventory {
        entries: Vec<MeshSelection>,
        reply: Option<Value>,
    },
}

#[wasm_bindgen]
pub fn browser_share_inventory(peer: &str, wire: &str, members: &str) -> Option<String> {
    let own: HashSet<String> = serde_json::from_str(members).ok()?;
    if !valid_device(peer) || !own.contains(peer) {
        return None;
    }
    let mut report: ShareReport = serde_json::from_str(wire).ok()?;
    match &mut report {
        ShareReport::Inventory { id, grants, .. }
            if id.len() == 32
                && id.bytes().all(|b| b.is_ascii_hexdigit())
                && source_inventory(grants, peer) => {}
        // A browser never initiates delegated edits, so it has no matching ticket.
        ShareReport::MeshInventory {
            entries,
            reply: None,
        } if mesh_inventory(entries, peer) => {
            entries.retain_mut(|e| external_audience(&e.person, &mut e.nodes, &own));
        }
        _ => return None,
    }
    Some(to_json(&report))
}

type Management = Packet<Value, Result<Value, String>>;

#[wasm_bindgen]
pub fn browser_management_channel() -> String {
    CHANNEL.into()
}

/// Construct requests from the two supported reads. Never forward a caller's
/// arbitrary task, route or subject to a management gateway.
#[wasm_bindgen]
pub fn browser_management_read(fleet: &str, nonce: &str, link: Option<String>) -> Option<String> {
    if !valid_fleet(fleet) || !valid_id(nonce) || link.as_deref().is_some_and(|s| !valid_id(s)) {
        return None;
    }
    let op = if link.is_some() { "probe" } else { "browse" };
    let route: Vec<_> = link.into_iter().collect();
    Some(to_json(&Management::Ask {
        nonce: nonce.into(),
        body: json!({"kind":"start", "fleet":fleet, "route":route, "task":{"op":op}}),
    }))
}

fn valid_contact(value: &Value) -> bool {
    serde_json::from_value::<Contact>(value.clone()).is_ok_and(|contact| contact.valid())
}

#[wasm_bindgen]
pub fn browser_management_reply(wire: &str) -> Option<String> {
    let packet: Management = serde_json::from_str(wire).ok()?;
    let Management::Reply { nonce, result } = &packet else {
        return None;
    };
    if !valid_id(nonce) {
        return None;
    }
    if let Ok(page) = result {
        if !valid_contact(&page["home"])
            || !page["devices"]
                .as_array()?
                .iter()
                .all(|d| d["id"].is_string() && d["label"].is_string() && d["role"].is_string())
            || !page["destinations"]
                .as_array()?
                .iter()
                .all(|d| d["id"].as_str().is_some_and(valid_id) && valid_contact(&d["contact"]))
        {
            return None;
        }
        if let Some(managers) = page.get("managers") {
            if !managers
                .as_array()?
                .iter()
                .all(|m| valid_contact(&m["contact"]) && m["include"].is_boolean())
            {
                return None;
            }
        }
    }
    Some(to_json(&packet))
}

//! A fleet owns the list of optional meshes. Only the device owns its on/off
//! state. Discovery and anti-entropy stay on the authenticated fleet channel.
//! Managers can save names and remove optional meshes without reading venue secrets.
use super::{pubkey_part, same_node, Mesh, Request, LOCAL_CLAIM_NETWORK_ID};
use crate::networks_store::DisabledNetworks;
use crate::node_control::{daemon_request, network_set_enabled, DispatchOut};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, HashMap},
    sync::Arc,
    time::{Duration, Instant},
};
use tokio::sync::oneshot;

pub(super) const CHANNEL: &str = "allmystuff/meshes/v1";
const MAX_CONFIG: usize = 32768;
type Stamp = (u64, bool, String);

#[derive(Clone, Debug, Serialize, Deserialize)]
pub(crate) struct Entry {
    rev: u64,
    actor: String,
    config: Option<Value>,
}
impl Entry {
    // A concurrent delete beats an add. Re-adding after seeing the deletion
    // increments the revision and remains off on the other devices.
    fn stamp(&self) -> Stamp {
        (self.rev, self.config.is_none(), self.actor.clone())
    }
}
#[derive(Default)]
pub(super) struct Catalog {
    edit: tokio::sync::Mutex<()>,
    probes: Mutex<HashMap<String, Instant>>,
    pending: Mutex<HashMap<(String, String, String), oneshot::Sender<Value>>>,
}

fn ordinary(key: &str, fleet: &str) -> bool {
    !key.trim().is_empty()
        && key.len() <= 256
        && key != fleet
        && key != LOCAL_CLAIM_NETWORK_ID
        && !key.chars().any(char::is_control)
        && !["amsclaim-", "ams-direct-", "ams-use-", "ams-mgr-"]
            .iter()
            .any(|prefix| key.starts_with(prefix))
        && !crate::cec::is_cec_network(key)
}
fn id(c: &Value) -> &str {
    c["network_id"].as_str().unwrap_or_default()
}
fn matches(c: &Value, key: &str) -> bool {
    id(c) == key || c["id"] == key
}
fn portable(c: &Value) -> Result<Value, String> {
    let mut config = json!({"network_id":id(c)});
    for k in ["label", "signaling", "stun_servers", "turn_servers"] {
        if !c[k].is_null() {
            config[k] = c[k].clone();
        }
    }
    if config.to_string().len() > MAX_CONFIG {
        return Err("Mesh settings exceed 32 KiB".into());
    }
    Ok(config)
}
fn daemon_result(out: DispatchOut) -> Result<Value, String> {
    match out {
        DispatchOut::Json(v) => Ok(v),
        DispatchOut::Err(e) => Err(e),
        _ => Err("Unexpected network response".into()),
    }
}
fn row(key: &str, label: Option<&str>, on: bool) -> Value {
    json!({"key":key,"label":label.filter(|s|!s.is_empty()).unwrap_or(key),"on":on})
}

impl Mesh {
    fn network_store(&self) -> Result<Arc<DisabledNetworks>, String> {
        self.disabled_networks
            .lock()
            .clone()
            .ok_or_else(|| "Mesh storage unavailable".into())
    }
    async fn configs(&self) -> Result<Vec<(Value, bool)>, String> {
        let data = daemon_result(daemon_request(&self.client, Request::ConfigShow).await)?;
        let live = data
            .pointer("/config/networks")
            .and_then(Value::as_array)
            .ok_or("Cannot read active meshes")?;
        Ok(live
            .iter()
            .cloned()
            .map(|c| (c, true))
            .chain(self.network_store()?.list().into_iter().map(|c| (c, false)))
            .collect())
    }
    fn catalog_member(&self, network: &str, peer: &str) -> bool {
        self.is_fleet_network(network) && self.fleet_authorized.lock().contains(pubkey_part(peer))
    }
    async fn mesh_send(&self, network: &str, peer: Option<&str>, payload: Value) -> bool {
        let network = network.to_owned();
        let channel = CHANNEL.to_owned();
        let req = match peer {
            Some(peer) => Request::ChannelSendTo {
                network,
                channel,
                peer: pubkey_part(peer).into(),
                payload,
            },
            None => Request::ChannelSendAll {
                network,
                channel,
                payload,
            },
        };
        self.client.request(&req).await.is_ok_and(|r| r.ok)
    }
    async fn record_change(
        &self,
        network: &str,
        key: &str,
        config: Option<Value>,
    ) -> Result<(), String> {
        self.sink.emit(
            "allmystuff://meshes",
            json!({"key":key,"deleted":config.is_none()}),
        );
        if network.is_empty() {
            return Ok(());
        }
        if !self.is_fleet_network(network) {
            return Err("Fleet changed".into());
        }
        let store = self.network_store()?;
        let rev = store.catalog(network).get(key).map_or(1, |r| r.rev + 1);
        let actor = self
            .local_node_id()
            .map(|id| pubkey_part(&id).to_owned())
            .unwrap_or_else(|| format!("{:032x}", rand::random::<u128>()));
        let entry = Entry { rev, actor, config };
        store.record(network, key, entry.clone())?;
        self.mesh_send(
            network,
            None,
            json!({"type":"change","key":key,"entry":entry}),
        )
        .await;
        Ok(())
    }

    pub(crate) async fn add_mesh(self: &Arc<Self>, config: Value) -> Result<Value, String> {
        let _edit = self.mesh_catalog.edit.lock().await;
        let network = self.fleet_network_id().unwrap_or_default();
        let key = id(&config).to_owned();
        if !ordinary(&key, &network) || !ordinary(config["id"].as_str().unwrap_or(&key), &network) {
            return Err("Use the dedicated settings for this system mesh".into());
        }
        let entry = portable(&config)?;
        if self.configs().await?.iter().any(|(c, _)| {
            matches(c, &key) || config["id"].as_str().is_some_and(|name| matches(c, name))
        }) {
            return Err("This mesh is already saved. Switch it on instead.".into());
        }
        let data =
            daemon_result(daemon_request(&self.client, Request::NetworkAdd { config }).await)?;
        self.sync_networks().await;
        self.record_change(&network, &key, Some(entry)).await?;
        Ok(data)
    }
    async fn remove_saved(self: &Arc<Self>, config: &Value, active: bool) -> Result<(), String> {
        let key = id(config);
        let store = self.network_store()?;
        if active {
            daemon_result(
                daemon_request(
                    &self.client,
                    Request::NetworkRemove {
                        network: config["id"].as_str().unwrap_or(key).into(),
                        purge: false,
                    },
                )
                .await,
            )?;
            self.sync_networks().await;
        }
        if store.contains(key) && store.take(key).is_none() {
            return Err("Could not delete disabled mesh".into());
        }
        Ok(())
    }
    pub(crate) async fn delete_mesh(self: &Arc<Self>, name: String) -> Result<(), String> {
        let _edit = self.mesh_catalog.edit.lock().await;
        let network = self.fleet_network_id().unwrap_or_default();
        let (c, on) = self
            .configs()
            .await?
            .into_iter()
            .find(|(c, _)| matches(c, &name))
            .ok_or("Unknown mesh")?;
        let key = id(&c);
        if !ordinary(key, &network) {
            return Err("Fleet and system meshes cannot be deleted here".into());
        }
        self.remove_saved(&c, on).await?;
        self.record_change(&network, key, None).await?;
        self.mesh_catalog.probes.lock().clear();
        Ok(())
    }
    async fn apply_change(
        self: &Arc<Self>,
        network: &str,
        peer: &str,
        key: &str,
        mut entry: Entry,
    ) -> Result<(), String> {
        let _edit = self.mesh_catalog.edit.lock().await;
        if !self.catalog_member(network, peer)
            || !ordinary(key, network)
            || entry.rev == 0
            || entry.rev > 9_007_199_254_740_000
            || entry.actor.is_empty()
            || entry.actor.len() > 256
        {
            return Ok(());
        }
        let store = self.network_store()?;
        let catalog = store.catalog(network);
        let prior = catalog.get(key);
        if prior.is_some_and(|old| old.stamp() >= entry.stamp()) {
            return Ok(());
        }
        let configs = self.configs().await?;
        let here = configs.iter().find(|(c, _)| id(c) == key);
        if !self.catalog_member(network, peer)
            || configs.iter().any(|(c, _)| id(c) != key && matches(c, key))
        {
            return Ok(());
        }
        if let Some(source) = &entry.config {
            if id(source) != key {
                return Ok(());
            }
            let mut config = portable(source)?;
            entry.config = Some(config.clone());
            // A higher-generation add implies a deletion while offline.
            // Do not carry a live connection across that boundary.
            let replace = entry.rev > prior.map_or(1, |old| old.rev);
            if let Some((old, on)) = here.filter(|_| replace) {
                self.remove_saved(old, *on).await?;
            }
            if here.is_none() || replace {
                config["id"] = json!(format!("mesh-{:032x}", rand::random::<u128>()));
                config["auto_approve"] = json!(true);
                if !store.park(config) {
                    return Err("Could not save new fleet mesh".into());
                }
            }
        } else if let Some((old, on)) = here {
            self.remove_saved(old, *on).await?;
            self.mesh_catalog.probes.lock().clear();
        }
        let deleted = entry.config.is_none();
        store.record(network, key, entry)?;
        self.sink
            .emit("allmystuff://meshes", json!({"key":key,"deleted":deleted}));
        Ok(())
    }
    fn kvm_advert(&self, peer: &str) -> Option<allmystuff_protocol::KvmAdvert> {
        self.state
            .lock()
            .session
            .as_ref()?
            .peers()
            .find(|p| same_node(p.node.as_str(), peer))?
            .kvm
            .clone()
    }
    pub(super) async fn probe_mesh_catalog(self: &Arc<Self>, peer: &str, network: &str, new: bool) {
        if !self.catalog_member(network, peer) {
            return;
        }
        {
            let mut probes = self.mesh_catalog.probes.lock();
            probes.retain(|_, at| at.elapsed() < Duration::from_secs(45));
            if !new && probes.contains_key(peer) {
                return;
            }
            probes.insert(peer.into(), Instant::now());
        }
        let Ok(store) = self.network_store() else {
            return;
        };
        let catalog = store.catalog(network);
        if let Some(kvm) = self.kvm_advert(peer) {
            for key in kvm.meshes {
                if key != kvm.joining_mesh
                    && ordinary(&key, network)
                    && catalog.get(&key).is_some_and(|r| r.config.is_none())
                    && self
                        .fleet_peer_may_manage(network, &self.local_node_id().unwrap_or_default())
                        .await
                {
                    let _ = self.kvm_mesh_remove(peer.into(), key).await;
                }
            }
            return;
        }
        let versions = catalog
            .iter()
            .map(|(k, v)| (k, v.stamp()))
            .collect::<BTreeMap<_, _>>();
        self.mesh_send(
            network,
            Some(peer),
            json!({"type":"probe","versions":versions}),
        )
        .await;
    }
    async fn may_manage_meshes(&self, network: &str, peer: &str, hosting: bool) -> bool {
        if self.catalog_member(network, peer) {
            return if hosting {
                self.fleet_peer_may_manage(network, peer).await
            } else {
                matches!(
                    self.fleet_signed_role(network).await.as_deref(),
                    Some("owner" | "controller")
                )
            };
        }
        self.management
            .access
            .mesh_access_room(peer, hosting)
            .as_deref()
            == Some(network)
    }
    pub(super) async fn receive_mesh_catalog(
        self: &Arc<Self>,
        from: &str,
        network: &str,
        payload: Value,
    ) {
        let peer = pubkey_part(from);
        let request = payload["request"].as_str().unwrap_or_default();
        match payload["type"].as_str() {
            Some("probe") if self.catalog_member(network, peer) => {
                let Ok(store) = self.network_store() else {
                    return;
                };
                let Ok(versions) =
                    serde_json::from_value::<BTreeMap<String, Stamp>>(payload["versions"].clone())
                else {
                    return;
                };
                let records = store.catalog(network);
                // Presence can resume on only one side. Ask for any newer
                // revisions in the same round, even if our own probe was lost.
                if payload["reply"] != true
                    && versions.iter().any(|(k, v)| {
                        ordinary(k, network) && records.get(k).is_none_or(|r| r.stamp() < *v)
                    })
                    && self.catalog_member(network, peer)
                {
                    let ours = records
                        .iter()
                        .map(|(k, v)| (k, v.stamp()))
                        .collect::<BTreeMap<_, _>>();
                    self.mesh_send(
                        network,
                        Some(peer),
                        json!({"type":"probe","reply":true,"versions":ours}),
                    )
                    .await;
                }
                for (key, entry) in records {
                    if versions.get(&key).is_none_or(|v| *v < entry.stamp())
                        && self.catalog_member(network, peer)
                    {
                        self.mesh_send(
                            network,
                            Some(peer),
                            json!({"type":"change","key":key,"entry":entry}),
                        )
                        .await;
                    }
                }
            }
            Some("change") if self.catalog_member(network, peer) => {
                if let (Some(key), Ok(entry)) = (
                    payload["key"].as_str(),
                    serde_json::from_value(payload["entry"].clone()),
                ) {
                    if let Err(error) = self.apply_change(network, peer, key, entry).await {
                        tracing::warn!(%error,"fleet mesh change pending retry");
                    }
                }
            }
            Some("request")
                if !request.is_empty()
                    && request.len() <= 64
                    && self.may_manage_meshes(network, peer, true).await =>
            {
                let key = payload["key"].as_str();
                let enabled = payload["enabled"].as_bool();
                let edit = payload["edit"].as_str();
                if key.is_some() != (enabled.is_some() || edit.is_some())
                    || (edit.is_some() && enabled.is_some())
                {
                    return;
                }
                let result = if let Some(kvm) = payload["appliance"].as_str() {
                    if !self.catalog_member(network, kvm) || self.kvm_advert(kvm).is_none() {
                        Err("KVM not available through this computer".into())
                    } else {
                        self.device_meshes(
                            Some(kvm.into()),
                            key.map(String::from),
                            enabled,
                            edit.map(String::from),
                        )
                        .await
                    }
                } else {
                    let _edit = self.mesh_catalog.edit.lock().await;
                    if !self.may_manage_meshes(network, peer, true).await {
                        return;
                    }
                    self.local_meshes(key, enabled, false, edit).await
                };
                let reply = match result {
                    Ok(rows) => json!({"type":"result","request":request,"rows":rows}),
                    // Daemon errors can quote local configuration fields.
                    Err(_) => {
                        json!({"type":"result","request":request,"error":"Could not access this mesh. Refresh the device and try again."})
                    }
                };
                self.mesh_send(network, Some(peer), reply).await;
            }
            Some("result") if self.may_manage_meshes(network, peer, false).await => {
                if let Some(send) = self.mesh_catalog.pending.lock().remove(&(
                    network.into(),
                    peer.into(),
                    request.into(),
                )) {
                    let _ = send.send(payload);
                }
            }
            _ => {}
        }
    }

    // Called under catalog.edit, after the same authorization as a remote
    // switch. A manager may supply a name, never a daemon config or venue.
    async fn edit_saved_mesh(
        self: &Arc<Self>,
        key: &str,
        edit: &str,
        appliance_only: bool,
    ) -> Result<(), String> {
        let home = self.fleet_network_id().unwrap_or_default();
        if !ordinary(key, &home) {
            return Err("Protected mesh".into());
        }
        let configs = self.configs().await?;
        let here = configs.iter().find(|(c, _)| id(c) == key);
        match edit {
            "add" => {
                if !(3..=64).contains(&key.len())
                    || !key
                        .bytes()
                        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
                {
                    return Err("Use 3–64 lowercase letters, digits or hyphens".into());
                }
                if here.is_some() || configs.iter().any(|(c, _)| matches(c, key)) {
                    return Err("Mesh already saved".into());
                }
                let config = json!({"network_id":key,"id":format!("mesh-{:032x}",rand::random::<u128>()),
                    "auto_approve":true,"signaling":{"servers":["wss://myownmesh.com"],"public_fallback":true},
                    "stun_servers":[{"urls":["stun:stun.myownmesh.com:3478"]}]});
                let entry = portable(&config)?;
                if !self.network_store()?.park(config) {
                    return Err("Could not save mesh".into());
                }
                self.record_change(&home, key, Some(entry)).await?;
            }
            "delete" => {
                if let Some((config, enabled)) = here {
                    self.remove_saved(config, *enabled).await?;
                } else if !appliance_only {
                    return Err("Mesh not found".into());
                }
                self.record_change(&home, key, None).await?;
                self.mesh_catalog.probes.lock().clear();
            }
            _ => return Err("Invalid mesh operation".into()),
        }
        Ok(())
    }

    async fn local_meshes(
        self: &Arc<Self>,
        key: Option<&str>,
        enabled: Option<bool>,
        allow_local: bool,
        edit: Option<&str>,
    ) -> Result<Value, String> {
        if let Some(op) = edit {
            if enabled.is_some() {
                return Err("Set participation separately".into());
            }
            self.edit_saved_mesh(key.ok_or("Missing mesh")?, op, false)
                .await?;
        }
        let network = self.fleet_network_id().unwrap_or_default();
        let mut configs = self.configs().await?;
        let visible = |c: &Value| {
            ordinary(id(c), &network) || (allow_local && id(c) == LOCAL_CLAIM_NETWORK_ID)
        };
        match (key.filter(|_| edit.is_none()), enabled) {
            (Some(key), Some(enabled)) => {
                let (c, on) = configs
                    .iter_mut()
                    .find(|(c, _)| matches(c, key) && visible(c))
                    .ok_or("Unknown or protected mesh")?;
                if *on != enabled {
                    let store = self.network_store()?;
                    daemon_result(
                        network_set_enabled(
                            self,
                            &self.client,
                            &store,
                            c["id"].as_str().unwrap_or(id(c)).into(),
                            enabled,
                        )
                        .await,
                    )?;
                    *on = enabled;
                    self.sink.emit(
                        "allmystuff://meshes",
                        json!({"key":id(c),"enabled":enabled}),
                    );
                }
            }
            (None, None) => {}
            _ => return Err("Supply both a mesh and an enabled state".into()),
        }
        Ok(Value::Array(
            configs
                .iter()
                .filter(|(c, _)| visible(c))
                .map(|(c, on)| row(id(c), c["label"].as_str(), *on))
                .collect(),
        ))
    }
    pub(crate) async fn device_meshes(
        self: &Arc<Self>,
        node: Option<String>,
        key: Option<String>,
        enabled: Option<bool>,
        edit: Option<String>,
    ) -> Result<Value, String> {
        if edit.is_some()
            && (key.is_none()
                || enabled.is_some()
                || !matches!(edit.as_deref(), Some("add" | "delete")))
        {
            return Err("Invalid mesh operation".into());
        }
        let peer = node.as_deref().map(pubkey_part).unwrap_or_default();
        if node.is_none() || self.local_node_id().is_some_and(|me| same_node(&me, peer)) {
            let _edit = self.mesh_catalog.edit.lock().await;
            return self
                .local_meshes(key.as_deref(), enabled, node.is_none(), edit.as_deref())
                .await;
        }
        let network = self
            .management
            .access
            .mesh_access_room(peer, false)
            .or_else(|| self.fleet_network_id())
            .ok_or("No fleet connection")?;
        if !self.may_manage_meshes(&network, peer, false).await {
            return Err("Connect as a fleet owner or manager first".into());
        }
        if let Some(kvm) = self.kvm_advert(peer) {
            if !self.is_fleet_network(&network) {
                return Err("Manage this KVM through its fleet gateway".into());
            }
            let home = self.fleet_network_id().unwrap_or_default();
            if let (Some(k), Some(op)) = (key.as_deref(), edit.as_deref()) {
                if k == kvm.joining_mesh {
                    return Err("Protected joining mesh".into());
                }
                let _edit = self.mesh_catalog.edit.lock().await;
                let on = kvm.meshes.iter().any(|m| m == k);
                self.edit_saved_mesh(k, op, on).await?;
                if op == "delete" && on {
                    self.kvm_mesh_remove(peer.into(), k.into()).await?;
                }
            }
            let mut rows = BTreeMap::new();
            for (c, _) in self.configs().await? {
                if ordinary(id(&c), &home) && id(&c) != kvm.joining_mesh {
                    rows.insert(id(&c).to_owned(), row(id(&c), c["label"].as_str(), false));
                }
            }
            for k in kvm.meshes {
                if ordinary(&k, &home)
                    && k != kvm.joining_mesh
                    && !(edit.as_deref() == Some("delete") && key.as_ref() == Some(&k))
                {
                    rows.insert(k.clone(), row(&k, None, true));
                }
            }
            if let (Some(k), Some(on)) = (key, enabled) {
                let target = rows.get_mut(&k).ok_or("Unknown or protected mesh")?;
                if target["on"] != on {
                    if on {
                        self.kvm_mesh_add(peer.into(), k).await?;
                    } else {
                        self.kvm_mesh_remove(peer.into(), k).await?;
                    }
                    target["pending"] = json!(true);
                }
            }
            return Ok(Value::Array(rows.into_values().collect()));
        }
        let request = format!("{:032x}", rand::random::<u128>());
        let pending = (network.clone(), peer.to_owned(), request.clone());
        let (tx, rx) = oneshot::channel();
        self.mesh_catalog.pending.lock().insert(pending.clone(), tx);
        let sent = self
            .mesh_send(
                &network,
                Some(peer),
                json!({"type":"request","request":request,"key":key,"enabled":enabled,"edit":edit}),
            )
            .await;
        let reply = if sent {
            tokio::time::timeout(Duration::from_secs(10), rx)
                .await
                .ok()
                .and_then(Result::ok)
        } else {
            None
        };
        self.mesh_catalog.pending.lock().remove(&pending);
        let reply =
            reply.ok_or("No response. Check that the device is online and running updated AMS.")?;
        if let Some(error) = reply["error"].as_str() {
            return Err(error.into());
        }
        let rows = reply["rows"].as_array().ok_or("Invalid mesh response")?;
        Ok(Value::Array(
            rows.iter()
                .filter_map(|r| {
                    Some(row(
                        r["key"].as_str()?,
                        r["label"].as_str(),
                        r["on"].as_bool()?,
                    ))
                })
                .collect(),
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reserved_networks_are_never_optional() {
        for id in [
            "home",
            LOCAL_CLAIM_NETWORK_ID,
            "ams-mgr-test",
            "ams-use-test",
            "amsclaim-123",
            "ams-direct-test",
            "cec-123456789",
            "",
        ] {
            assert!(!ordinary(id, "home"), "{id}");
        }
        assert!(ordinary("board-games", "home"));
    }
    #[test]
    fn offline_deletion_wins_until_deliberate_readd() {
        let mut add = Entry {
            rev: 1,
            actor: "z".into(),
            config: Some(json!({"network_id":"games"})),
        };
        let removed = Entry {
            rev: 1,
            actor: "a".into(),
            config: None,
        };
        assert!(removed.stamp() > add.stamp());
        add.rev += 1;
        assert!(add.stamp() > removed.stamp());
    }
    #[test]
    fn identity_and_device_policy_are_not_copied() {
        let config = json!({"network_id":"a","id":"home","label":"A","signaling":{"servers":["wss://example.org"]},"private_key":"local","roster":["x"],"auto_approve":false});
        assert_eq!(
            portable(&config).unwrap(),
            json!({"network_id":"a","label":"A","signaling":{"servers":["wss://example.org"]}})
        );
        assert_eq!(
            row("a", Some("A"), true),
            json!({"key":"a","label":"A","on":true})
        );
    }
}

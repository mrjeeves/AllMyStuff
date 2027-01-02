//! Read the local daemon's verified projection. Roster labels, peer adverts
//! and the optional connection diagnostics are never membership proofs.
use myownmesh_protocol::{
    identity::normalize_device_id,
    network_state::{NetworkKind, NetworkState, Role},
};
use serde_json::Value;
use std::collections::{BTreeMap, HashSet};

pub(super) struct SignedFleet(NetworkState);

impl SignedFleet {
    pub(super) fn read(network: &str, reply: &Value) -> Option<Self> {
        let state = &reply["state"];
        if state["network_id"] != network || state["kind"] != "closed" {
            return None;
        }
        // Only copy the daemon-projected roles. Parsing the entire transition
        // log a second time here would also couple us to its wire version.
        let mut view = NetworkState::empty_for(network);
        view.kind = NetworkKind::Closed;
        for (id, value) in state["roles"].as_object()? {
            // Only a caller may use a display ID. Never fold an alias onto
            // another device's signed entry, even if the suffix is valid.
            if normalize_device_id(id).is_ok_and(|canonical| canonical == *id) {
                if let Ok(role) = serde_json::from_value::<Role>(value.clone()) {
                    view.roles.insert(id.clone(), role);
                }
            }
        }
        Some(Self(view))
    }

    pub(super) fn role(&self, device: &str) -> Option<&'static str> {
        self.0.access_for(device).role().map(role_name)
    }

    pub(super) fn roles(&self) -> BTreeMap<String, String> {
        self.0
            .roles
            .iter()
            .map(|(id, role)| (id.clone(), role_name(*role).into()))
            .collect()
    }

    pub(super) fn controllers(&self) -> (HashSet<String>, HashSet<String>) {
        let mut allowed = HashSet::new();
        let mut limited = HashSet::new();
        for (id, role) in &self.0.roles {
            if role.inherits_fleet_access() {
                allowed.insert(id.clone());
            } else if *role == Role::Limited {
                limited.insert(id.clone());
            }
        }
        (allowed, limited)
    }
}

fn role_name(role: Role) -> &'static str {
    match role {
        Role::Limited => "limited",
        Role::Member => "member",
        Role::Controller => "controller",
        Role::Owner => "owner",
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use myownmesh_protocol::identity::display_suffix;
    use serde_json::json;

    const DESK: &str = "lbtgmztgmztgmztgmztgmztgmztgmztgmztgmztgmztgmztgmzta";
    const RACK: &str = "25njqamcweflpvkl73j4szahhihoc4xt3ktcgjnpaingr5yhkena";

    #[test]
    fn only_exact_signed_roles_confer_access() {
        let alias = format!("{DESK}-{}", display_suffix(DESK.as_bytes()));
        let mut reply = json!({
            "state":{"network_id":"home","kind":"closed","roles":{(DESK):"member",(RACK):"limited",(alias.clone()):"owner"}},
            "roster":[{"device_id":RACK,"role":"owner"}],
            "security":{"peers":{(RACK):{"approval_key":true}}}
        });
        let fleet = SignedFleet::read("home", &reply).unwrap();
        assert_eq!(fleet.role(&alias), Some("member"));
        assert_eq!(fleet.role(&format!("{DESK}-00000")), None);
        assert_eq!(fleet.role(RACK), Some("limited"));
        assert_eq!(
            fleet.controllers(),
            (HashSet::from([DESK.into()]), HashSet::from([RACK.into()]))
        );
        assert!(SignedFleet::read("away", &reply).is_none());
        reply["state"]["roles"] = json!({(alias):"owner",(RACK):"unknown"});
        let empty = SignedFleet::read("home", &reply).unwrap();
        assert_eq!(empty.role(DESK), None);
        assert_eq!(empty.role(RACK), None);
        assert_eq!(empty.controllers(), Default::default());
        reply["state"]["kind"] = json!("open");
        assert!(SignedFleet::read("home", &reply).is_none());
    }
}

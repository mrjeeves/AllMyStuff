//! Native and browser views of a sibling's outgoing shares. An inventory
//! describes access on the reporting host. It never grants access here.
use allmystuff_graph::{Grant, NodeId, Person};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashSet;

pub const MAX_DEVICES: usize = 128;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct MeshSelection {
    pub person: Person,
    pub nodes: Vec<NodeId>,
    pub grants: Vec<Grant>,
}

/// Bind a direct connection to its approving fleet without disclosing the network id.
pub fn connection_key(network_or_anchor: &str) -> String {
    let mut h = Sha256::new();
    h.update(b"AMS sharing fleet v1\0");
    h.update(network_or_anchor.as_bytes());
    format!("{:x}", h.finalize())
}

/// MyOwnMesh display IDs append a five-character suffix to the stable public key.
pub fn pubkey_part(id: &str) -> &str {
    if let Some((body, suffix)) = id.rsplit_once('-') {
        if suffix.len() == 5 && suffix.chars().all(|c| c.is_ascii_alphanumeric()) {
            return body;
        }
    }
    id
}

pub fn grant_from(grant: &Grant, source: &str) -> bool {
    grant
        .capability
        .as_ref()
        .and_then(|cap| cap.as_str().split_once(':'))
        .is_some_and(|(key, scope)| !scope.is_empty() && pubkey_part(source) == pubkey_part(key))
}

/// Preserve older monitor-specific scopes in the display. Newly issued
/// grants still pass the host's stricter selection rules.
pub fn source_inventory(grants: &[Grant], source: &str) -> bool {
    grants.len() <= 512 && grants.iter().all(|g| grant_from(g, source))
}

pub fn mesh_inventory(entries: &[MeshSelection], source: &str) -> bool {
    entries.iter().all(|r| {
        !r.nodes.is_empty() && r.nodes.len() <= MAX_DEVICES && source_inventory(&r.grants, source)
    })
}

/// Older records can have a bare key, a display suffix or no bound node.
pub fn external_audience(person: &Person, nodes: &mut Vec<NodeId>, own: &HashSet<String>) -> bool {
    let id = person.id.as_str();
    let anchor = nodes.first().map(|n| n.as_str()).unwrap_or_else(|| {
        id.strip_prefix("person:")
            .or_else(|| id.strip_prefix("direct:"))
            .unwrap_or(id)
    });
    if own.contains(pubkey_part(anchor)) {
        return false;
    }
    nodes.retain(|n| !own.contains(pubkey_part(n.as_str())));
    true
}

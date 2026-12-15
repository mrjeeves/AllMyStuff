//! A receipt travels on an existing targeted presence reply. No timers, separate
//! ACKs or round trips on a hit. The session owns the actual data. Only hardware
//! and endpoints may be elided, never permissions, Sites, Chat proofs or power.
use super::{direct, pubkey_part, same_node, NodeProfile, Session, LOCAL_CLAIM_NETWORK_ID};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    time::{Duration, Instant},
};

const KEY: &str = "inventory_v1";
const TTL: Duration = Duration::from_secs(15 * 60);
const MAX_PEERS: usize = 512;

pub(super) fn eligible(network: &str) -> bool {
    !network.is_empty()
        && network != LOCAL_CLAIM_NETWORK_ID
        && !network.starts_with("amsclaim-")
        && !direct::managed(network)
        && !crate::cec::is_cec_network(network)
}

// Hash exactly the typed data, not the approximate scan change detector.
// Serialization is deterministic for these structs and ordered vectors.
fn revision(value: &impl Serialize) -> String {
    format!(
        "{:x}",
        Sha256::digest(serde_json::to_vec(value).expect("serializable inventory"))
    )
}

#[derive(Clone, Serialize, Deserialize)]
struct Receipt {
    boot: u64,
    summary: String,
    capabilities: String,
}

impl Receipt {
    fn of(profile: &NodeProfile) -> Self {
        Self {
            boot: profile.boot,
            summary: revision(&profile.summary),
            capabilities: revision(&profile.capabilities),
        }
    }
}

#[derive(Default, Serialize, Deserialize)]
pub(super) struct Header {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    have: Option<Receipt>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    summary: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    capabilities: Option<String>,
}

struct Entry {
    since: Instant,
    received: Receipt,
    acknowledged: Option<Receipt>,
}

#[derive(Default)]
pub(super) struct InventoryCache(HashMap<(String, String), Entry>);

impl InventoryCache {
    pub(super) fn offer(network: &str, payload: &mut Value) {
        if eligible(network) {
            payload[KEY] = serde_json::json!({});
        }
    }

    pub(super) fn forget(&mut self, peer: &str) {
        self.0.retain(|(p, _), _| p != pubkey_part(peer));
    }

    // A reconnect can bring an older binary back under the same public key.
    // Its first advert may arrive after our greeting. Require a fresh receipt
    // before omitting anything, while keeping our copy for incoming references.
    pub(super) fn reset_link(&mut self, peer: &str, network: &str) {
        if network.is_empty() {
            self.forget(peer);
        } else if let Some(entry) = self.0.get_mut(&(pubkey_part(peer).into(), network.into())) {
            entry.acknowledged = None;
        }
    }

    // An empty header is a backwards-compatible offer. Omit a section only
    // after this exact peer acknowledged the same bytes on this same mesh.
    pub(super) fn encode(
        &self,
        peer: &str,
        network: &str,
        profile: &NodeProfile,
        payload: &mut Value,
        now: Instant,
    ) {
        if !eligible(network) || profile.boot == 0 {
            return;
        }
        let key = (pubkey_part(peer).to_owned(), network.to_owned());
        let mut header = Header::default();
        if let Some(entry) = self
            .0
            .get(&key)
            .filter(|e| now.duration_since(e.since) < TTL)
        {
            header.have = Some(entry.received.clone());
            if let Some(have) = entry
                .acknowledged
                .as_ref()
                .filter(|h| h.boot == profile.boot)
            {
                let fields = payload.as_object_mut().expect("serialized profile");
                if !profile.capabilities.is_empty()
                    && have.capabilities == revision(&profile.capabilities)
                {
                    fields.remove("capabilities");
                    header.capabilities = Some(have.capabilities.clone());
                }
                if have.summary == revision(&profile.summary) {
                    fields.remove("summary");
                    header.summary = Some(have.summary.clone());
                }
            }
        }
        payload[KEY] = serde_json::json!(header);
    }

    pub(super) fn header(payload: &Value) -> Result<Option<Header>, serde_json::Error> {
        payload
            .get(KEY)
            .cloned()
            .map(serde_json::from_value)
            .transpose()
    }

    // Called before any state is applied. A miss invalidates the entire
    // update, including mutable fields. Never interpret missing data as empty.
    pub(super) fn receive(
        &mut self,
        peer: &str,
        network: &str,
        profile: &mut NodeProfile,
        header: Header,
        session: Option<&Session>,
        now: Instant,
    ) -> bool {
        if !eligible(network) || !same_node(peer, profile.node.as_str()) || profile.boot == 0 {
            return false;
        }
        let key = (pubkey_part(peer).to_owned(), network.to_owned());
        let previous = self
            .0
            .get(&key)
            .filter(|e| e.received.boot == profile.boot && now.duration_since(e.since) < TTL);
        if header.summary.is_some() || header.capabilities.is_some() {
            let Some(old) = session
                .and_then(|s| s.peer(&profile.node))
                .filter(|p| p.boot == profile.boot)
            else {
                return false;
            };
            let Some(entry) = previous else {
                return false;
            };
            if let Some(expected) = header.summary {
                if entry.received.summary != expected || revision(&old.summary) != expected {
                    return false;
                }
                profile.summary = old.summary.clone();
            }
            if let Some(expected) = header.capabilities {
                if entry.received.capabilities != expected
                    || revision(&old.capabilities) != expected
                {
                    return false;
                }
                profile.capabilities = old.capabilities.clone();
            }
        }
        let since = previous.map_or(now, |e| e.since);
        let acknowledged = header
            .have
            .filter(|h| h.summary.len() == 64 && h.capabilities.len() == 64)
            .or_else(|| previous.and_then(|e| e.acknowledged.clone()));
        if self.0.len() >= MAX_PEERS && !self.0.contains_key(&key) {
            self.0.retain(|_, e| now.duration_since(e.since) < TTL);
            if self.0.len() >= MAX_PEERS {
                return true;
            } // stay on full profiles
        }
        self.0.insert(
            key,
            Entry {
                since,
                received: Receipt::of(profile),
                acknowledged,
            },
        );
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use allmystuff_graph::{Capability, Flow, MediaKind};
    use serde_json::json;

    fn profile(id: &str) -> NodeProfile {
        let mut p: NodeProfile = serde_json::from_value(json!({"node": id, "boot": 9,
            "summary": {"os":"Windows","cpu":"test cpu","device_count": 12}}))
        .unwrap();
        p.capabilities = (0..12)
            .map(|i| {
                Capability::new(
                    id,
                    format!("{id}:{i}"),
                    format!("Display {i}"),
                    MediaKind::Video,
                    Flow::Source,
                    "screen",
                )
            })
            .collect();
        p
    }
    fn send(c: &InventoryCache, p: &NodeProfile, to: &str, now: Instant) -> Value {
        let mut data = json!(p);
        c.encode(to, "mesh", p, &mut data, now);
        data
    }
    fn receive(c: &mut InventoryCache, session: &mut Session, v: Value, now: Instant) -> bool {
        let h = InventoryCache::header(&v).unwrap().unwrap();
        let mut p: NodeProfile = serde_json::from_value(v).unwrap();
        let peer = p.node.to_string();
        if !c.receive(&peer, "mesh", &mut p, h, Some(session), now) {
            return false;
        }
        session.apply_presence(p);
        true
    }

    #[test]
    fn only_acknowledged_unchanged_sections_are_elided() {
        let now = Instant::now();
        let (mut a, mut b) = (InventoryCache::default(), InventoryCache::default());
        let (mut sa, mut sb) = (Session::new("a"), Session::new("b"));
        let mut alice = profile("a");
        let first = send(&a, &alice, "b", now);
        assert_eq!(
            serde_json::from_value::<NodeProfile>(first.clone()).unwrap(),
            alice
        );
        assert!(receive(&mut b, &mut sb, first.clone(), now));
        assert!(receive(
            &mut a,
            &mut sa,
            send(&b, &profile("b"), "a", now),
            now
        ));
        alice.claimable = true;
        alice.label = "Renamed".into();
        let compact = send(&a, &alice, "b", now);
        assert!(compact.get("summary").is_none() && compact.get("capabilities").is_none());
        eprintln!(
            "12 endpoints: full {} bytes, repeated {} bytes",
            first.to_string().len(),
            compact.to_string().len()
        );
        assert!(compact.to_string().len() < first.to_string().len() / 2);
        assert!(receive(&mut b, &mut sb, compact.clone(), now));
        assert_eq!(sb.peer(&alice.node), Some(&alice));
        alice.summary.device_count += 1;
        let changed = send(&a, &alice, "b", now);
        assert!(changed.get("summary").is_some() && changed.get("capabilities").is_none());
        assert!(receive(&mut b, &mut sb, changed, now));
        assert_eq!(sb.peer(&alice.node), Some(&alice));
        alice.capabilities.clear();
        assert_eq!(send(&a, &alice, "b", now)["capabilities"], json!([]));
        assert!(!receive(&mut b, &mut sb, compact, now)); // stale reference
    }

    #[test]
    fn legacy_peers_get_complete_profiles_even_on_a_warm_downgrade() {
        let now = Instant::now();
        let alice = profile("a");
        let bob = profile("b");
        let (mut a, mut b) = (InventoryCache::default(), InventoryCache::default());
        let (mut sa, mut sb) = (Session::new("a"), Session::new("b"));

        // An older client uses the unchanged NodeProfile codec. It ignores
        // the offer and never echoes an inventory receipt.
        let mut broadcast = json!(alice);
        InventoryCache::offer("mesh", &mut broadcast);
        assert_eq!(
            serde_json::from_value::<NodeProfile>(broadcast).unwrap(),
            alice
        );
        assert!(InventoryCache::header(&json!(bob)).unwrap().is_none());
        let legacy_read = |cache: &InventoryCache| {
            serde_json::from_value::<NodeProfile>(send(cache, &alice, "b", now)).unwrap()
        };
        assert_eq!(legacy_read(&a), alice);
        assert_eq!(legacy_read(&a), alice);

        assert!(receive(&mut b, &mut sb, send(&a, &alice, "b", now), now));
        assert!(receive(&mut a, &mut sa, send(&b, &bob, "a", now), now));
        a.reset_link("b", "other");
        assert!(send(&a, &alice, "b", now).get("capabilities").is_none());

        // Same identity, different connection, no greeting from Bob yet.
        a.reset_link("b", "mesh");
        assert_eq!(legacy_read(&a), alice);
        a.forget("b");
        assert_eq!(legacy_read(&a), alice);
    }

    #[test]
    fn lost_cache_reset_changed_boot_and_other_routes_fall_back_to_full() {
        let now = Instant::now();
        let (mut a, mut b) = (InventoryCache::default(), InventoryCache::default());
        let (mut sa, mut sb) = (Session::new("a"), Session::new("b"));
        let mut p = profile("a");
        assert!(receive(&mut b, &mut sb, send(&a, &p, "b", now), now));
        assert!(receive(
            &mut a,
            &mut sa,
            send(&b, &profile("b"), "a", now),
            now
        ));
        let compact = send(&a, &p, "b", now);
        assert!(!receive(
            &mut b,
            &mut Session::new("b"),
            compact.clone(),
            now
        ));
        assert!(!receive(
            &mut InventoryCache::default(),
            &mut sb,
            compact.clone(),
            now
        ));
        let mut forged: NodeProfile = serde_json::from_value(compact.clone()).unwrap();
        let h = InventoryCache::header(&compact).unwrap().unwrap();
        assert!(!b.receive("c", "mesh", &mut forged, h, Some(&sb), now));
        assert!(send(&a, &p, "c", now).get("capabilities").is_some());
        assert!(send(&a, &p, "b", now + TTL).get("capabilities").is_some());
        assert!(!receive(&mut b, &mut sb, compact, now + TTL));
        for network in [
            "other",
            "ams-direct-test",
            "amsclaim-code",
            LOCAL_CLAIM_NETWORK_ID,
        ] {
            let mut payload = json!(p);
            a.encode("b", network, &p, &mut payload, now);
            assert!(payload.get("capabilities").is_some());
            if network != "other" {
                assert!(payload.get(KEY).is_none());
            }
        }
        p.boot += 1;
        assert!(send(&a, &p, "b", now).get("capabilities").is_some());
        p.boot -= 1;
        a.forget("b");
        assert!(receive(&mut b, &mut sb, send(&a, &p, "b", now), now));
    }
}

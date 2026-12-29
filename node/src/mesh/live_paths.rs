//! Per-network reachability, separate from saved relationships and last-seen
//! discovery. A link can exist indefinitely without either end being online.
use super::{pubkey_part, HashMap, HashSet, Value};

#[derive(Default)]
pub(super) struct LivePaths(HashMap<String, HashSet<String>>);

impl LivePaths {
    pub(super) fn has(&self, peer: &str, network: &str) -> bool {
        self.0
            .get(network)
            .is_some_and(|p| p.contains(pubkey_part(peer)))
    }

    pub(super) fn set(&mut self, network: &str, peer: &str, active: bool) -> bool {
        let peer = pubkey_part(peer);
        if active {
            self.0
                .entry(network.into())
                .or_default()
                .insert(peer.into())
        } else {
            self.0.get_mut(network).is_some_and(|p| p.remove(peer))
        }
    }

    pub(super) fn reconcile(&mut self, network: &str, peers: &[Value]) -> Vec<String> {
        let active = peers
            .iter()
            .filter(|p| {
                p["authenticated"] == true && super::status_is_reachable(p["status"].as_str())
            })
            .filter_map(|p| p["device_id"].as_str().map(|id| pubkey_part(id).to_owned()))
            .collect::<HashSet<_>>();
        let old = self.0.entry(network.into()).or_default();
        let changed = old.symmetric_difference(&active).cloned().collect();
        *old = active;
        changed
    }

    pub(super) fn retain(&mut self, joined: &[String]) {
        self.0.retain(|net, _| joined.contains(net));
    }

    // Ignore special-purpose links as alternatives. Callers additionally
    // check direct membership before using a saved connection.
    pub(super) fn general(&self, peer: &str, network: &str) -> bool {
        self.has(peer, network)
            && (super::direct::managed(network)
                || (super::inventory_cache::eligible(network)
                    && !super::management::reserved(network)))
    }

    // Keep existing preferences within each tier. Pinned media sessions and
    // restricted channels still enforce their own routing rules.
    pub(super) fn prefer(&self, peer: &str, candidates: &mut [String]) {
        candidates.sort_by_key(|n| !self.general(peer, n));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn only_live_authenticated_paths_outrank_last_seen() {
        let mut paths = LivePaths::default();
        let mut candidates = vec!["saved".to_string(), "other".into(), "live".into()];
        paths.reconcile(
            "saved",
            &[json!({"device_id":"p","status":"sighted","authenticated":true})],
        );
        paths.reconcile(
            "other",
            &[json!({"device_id":"p","status":"active","authenticated":false})],
        );
        assert_eq!(
            paths.reconcile(
                "live",
                &[json!({"device_id":"p-ABCDE","status":"active","authenticated":true})]
            ),
            ["p"]
        );
        paths.prefer("p", &mut candidates);
        assert_eq!(candidates, ["live", "saved", "other"]);
        assert!(paths.set("saved", "p", true));
        assert!(!paths.set("saved", "p", true));
        assert_eq!(paths.reconcile("live", &[]), ["p"]);
        paths.prefer("p", &mut candidates);
        assert_eq!(candidates[0], "saved");
        paths.retain(&["other".into()]);
        assert!(!paths.has("p", "saved"));
        paths.reconcile(
            "other",
            &[json!({"device_id":"p","status":"shelved","authenticated":true})],
        );
        paths.set("amsclaim-test", "p", true);
        let mut candidates = vec!["amsclaim-test".into(), "other".into()];
        paths.prefer("p", &mut candidates);
        assert_eq!(candidates[0], "other");
    }
}

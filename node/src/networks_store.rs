//! Disabled networks — the persisted half of the network pill's
//! enable/disable toggle.
//!
//! The MyOwnMesh daemon has no notion of a network that's configured but
//! dormant: a network is either in its config.json (joined on every start)
//! or gone. "Disable" therefore means *leave the daemon but keep the
//! ticket*: the full `NetworkConfig` is parked here — under the same
//! `~/.myownmesh` home as the rest of AllMyStuff's state — and re-enabling
//! hands the very same config back to `network_add`. Nothing else is lost
//! in between: the network's roster file lives on disk keyed by network id
//! and survives the daemon-side remove, so approved devices are still
//! approved when the network comes back.

use crate::mesh::mesh_catalog::Entry;
use std::collections::BTreeMap;
use std::path::PathBuf;

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// The on-disk shape. Additive + `#[serde(default)]` so an older file (or
/// none) still loads.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct Persisted {
    /// Full daemon `NetworkConfig` values, exactly as `config_show`
    /// reported them at disable time — kept opaque so daemon fields this
    /// build doesn't know survive the round trip.
    #[serde(default)]
    disabled: Vec<Value>,
    // Keyed by the signed fleet network. A new fleet never inherits the old
    // fleet's venue credentials or deletion history.
    #[serde(default)]
    catalogs: BTreeMap<String, BTreeMap<String, Entry>>,
}

/// The live store. Cheap to share behind the Tauri state.
pub struct DisabledNetworks {
    path: Option<PathBuf>,
    inner: Mutex<Persisted>,
}

impl DisabledNetworks {
    /// Load the parked configs from disk (or start empty). A corrupt file is
    /// quarantined aside and loads empty, loudly — a silent empty here makes
    /// every parked network vanish from the UI (and turns the local claiming
    /// mesh back on, since "off" is exactly its presence in this store).
    pub fn load() -> Self {
        let path = store_path();
        let inner: Persisted = path
            .as_ref()
            .map(|p| crate::persist::load_json(p))
            .unwrap_or_default();
        DisabledNetworks {
            path,
            inner: Mutex::new(inner),
        }
    }

    /// Every parked config, for the pill menu's "disabled" rows.
    pub fn list(&self) -> Vec<Value> {
        self.inner.lock().disabled.clone()
    }

    pub(crate) fn catalog(&self, fleet: &str) -> BTreeMap<String, Entry> {
        self.inner
            .lock()
            .catalogs
            .get(fleet)
            .cloned()
            .unwrap_or_default()
    }

    pub(crate) fn record(&self, fleet: &str, key: &str, entry: Entry) -> Result<(), String> {
        let mut inner = self.inner.lock();
        let mut next = inner.clone();
        next.catalogs
            .entry(fleet.into())
            .or_default()
            .insert(key.into(), entry);
        if !persist(&self.path, &next) {
            return Err("Could not save the fleet mesh change".into());
        }
        *inner = next;
        Ok(())
    }

    /// Park a config (keyed by its `id`/`network_id`; parking the same
    /// network twice replaces the older copy). Returns whether the
    /// durable write succeeded — a failed write rolls back and must abort
    /// the disable, or the network would be unrecoverable from the UI.
    pub fn park(&self, config: Value) -> bool {
        let mut inner = self.inner.lock();
        let snapshot = inner.disabled.clone();
        let key = ids_of(&config);
        inner.disabled.retain(|c| ids_of(c) != key);
        inner.disabled.push(config);
        if persist(&self.path, &inner) {
            true
        } else {
            inner.disabled = snapshot;
            false
        }
    }

    /// Whether a config is parked here. `key` matches either id, same as
    /// [`DisabledNetworks::take`].
    pub fn contains(&self, key: &str) -> bool {
        self.inner.lock().disabled.iter().any(|c| {
            let (id, net) = ids_of(c);
            id == key || net == key
        })
    }

    /// Retarget a paused mesh before rejoining. Never briefly announce it on
    /// its old servers. Preserve the parked identity, policy and opaque fields.
    pub fn update_transport(&self, update: &Value) -> Result<bool, String> {
        let ids = ids_of(update);
        if ids.0.is_empty() || ids.1.is_empty() {
            return Ok(false);
        }
        let mut inner = self.inner.lock();
        let Some(idx) = inner.disabled.iter().position(|c| ids_of(c) == ids) else {
            return Ok(false);
        };
        let old = inner.disabled[idx].clone();
        for field in ["signaling", "stun_servers", "turn_servers"] {
            if let Some(value) = update.get(field) {
                inner.disabled[idx][field] = value.clone();
            }
        }
        if !persist(&self.path, &inner) {
            inner.disabled[idx] = old;
            return Err("Could not save the disabled mesh's servers".into());
        }
        Ok(true)
    }

    /// Take a parked config back out (for re-enable). `key` may be either
    /// the local config id or the wire-level network id.
    pub fn take(&self, key: &str) -> Option<Value> {
        let mut inner = self.inner.lock();
        let idx = inner.disabled.iter().position(|c| {
            let (id, net) = ids_of(c);
            id == key || net == key
        })?;
        let cfg = inner.disabled.remove(idx);
        if !persist(&self.path, &inner) {
            // Couldn't record the removal — put it back so the store never
            // disagrees with disk in the dangerous direction (a config
            // both live *and* parked is merely cosmetic; one in neither
            // place is lost).
            inner.disabled.insert(idx, cfg);
            return None;
        }
        Some(cfg)
    }
}

fn ids_of(config: &Value) -> (String, String) {
    let get = |k: &str| {
        config
            .get(k)
            .and_then(|v| v.as_str())
            .unwrap_or_default()
            .to_string()
    };
    (get("id"), get("network_id"))
}

fn persist(path: &Option<PathBuf>, value: &Persisted) -> bool {
    let Some(path) = path else {
        return false;
    };
    let Ok(json) = serde_json::to_string_pretty(value) else {
        return false;
    };
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    crate::persist::write_atomic(path, json.as_bytes()).is_ok()
}

/// Same home as the rest of AllMyStuff's persisted state (and the mesh
/// identity): `~/.myownmesh`, overridable via `MYOWNMESH_HOME`.
fn store_path() -> Option<PathBuf> {
    Some(allmystuff_protocol::myownmesh_state_dir()?.join("allmystuff-networks.json"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn memory() -> DisabledNetworks {
        DisabledNetworks {
            path: None,
            inner: Mutex::new(Persisted::default()),
        }
    }

    #[test]
    fn offline_deletions_survive_restart_and_do_not_cross_fleets() {
        let path = std::env::temp_dir().join(format!("ams-catalog-{}.json", std::process::id()));
        let store = DisabledNetworks {
            path: Some(path.clone()),
            inner: Mutex::new(Persisted::default()),
        };
        let deleted = json!({"rev":2,"actor":"phone","config":null});
        store
            .record(
                "home",
                "games",
                serde_json::from_value(deleted.clone()).unwrap(),
            )
            .unwrap();
        let restored = DisabledNetworks {
            path: Some(path.clone()),
            inner: Mutex::new(crate::persist::load_json(&path)),
        };
        assert_eq!(json!(restored.catalog("home")["games"]), deleted);
        assert!(restored.catalog("other").is_empty());
        assert!(restored.list().is_empty());
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn park_and_take_round_trip_by_either_id() {
        let dir = std::env::temp_dir().join(format!("ams-netstore-{}", std::process::id()));
        let store = DisabledNetworks {
            path: Some(dir.join("allmystuff-networks.json")),
            inner: Mutex::new(Persisted::default()),
        };
        let cfg = json!({ "id": "net_1", "network_id": "home-abc", "label": "Home" });
        assert!(store.park(cfg.clone()));
        assert_eq!(store.list().len(), 1);
        assert!(store.contains("net_1"));
        assert!(store.contains("home-abc"));
        assert!(!store.contains("elsewhere"));

        // Parking the same network again replaces, never duplicates.
        assert!(store.park(cfg.clone()));
        assert_eq!(store.list().len(), 1);

        // Take by network id works as well as config id.
        let back = store.take("home-abc").expect("parked config comes back");
        assert_eq!(back["label"], "Home");
        assert!(store.list().is_empty());
        assert!(store.take("net_1").is_none());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn retarget_parked_mesh_preserves_identity_and_rolls_back_failed_write() {
        let dir = std::env::temp_dir().join(format!("ams-retarget-{}", std::process::id()));
        let mut store = memory();
        store.path = Some(dir.join("networks.json"));
        let cfg =
            json!({"id":"net", "network_id":"work", "policy":42, "signaling":{"servers":["a"]}});
        assert!(store.park(cfg.clone()));
        let mut update =
            json!({"id":"net", "network_id":"other", "policy":99, "signaling":{"servers":["b"]}});
        assert!(!store.update_transport(&update).unwrap());
        update["network_id"] = json!("work");
        store.path = None;
        assert!(store.update_transport(&update).is_err());
        assert_eq!(store.list(), vec![cfg]);
        store.path = Some(dir.join("networks.json"));
        assert!(store.update_transport(&update).unwrap());
        let saved = store.take("net").unwrap();
        assert_eq!(saved["signaling"], update["signaling"]);
        assert_eq!(saved["policy"], 42);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_missing_store_path_fails_park_safely() {
        let store = memory();
        let cfg = json!({ "id": "net_1", "network_id": "home-abc" });
        // No durable home → the park reports failure (and rolls back) so
        // the caller never removes a network it couldn't save.
        assert!(!store.park(cfg));
        assert!(store.list().is_empty());
    }
}

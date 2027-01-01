//! App definitions and app-owned data use the bounded LWW record store,
//! with their own document per fleet. Files purge barriers and old clients
//! must never copy app data into another fleet or erase app preferences.
use super::{pubkey_part, Mesh, Request};
use crate::canvas::{
    CanvasMutation, CanvasRecord, CanvasStamp, CanvasStore, SNAPSHOT_CHUNK_RECORDS,
};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::sync::Arc;

pub(super) const CHANNEL: &str = "allmystuff/apps/v1";

#[derive(Default)]
pub(super) struct Library(Mutex<Option<(String, Arc<CanvasStore>)>>);

impl Library {
    pub(super) fn for_scope(&self, scope: &str) -> Arc<CanvasStore> {
        let mut current = self.0.lock();
        if let Some((name, doc)) = current.as_ref() {
            if name == scope {
                return doc.clone();
            }
        }
        let file = format!("allmystuff-apps-{:x}.json", Sha256::digest(scope));
        let path = allmystuff_protocol::myownmesh_state_dir().map(|dir| dir.join(file));
        let doc = Arc::new(CanvasStore::load_at(path));
        *current = Some((scope.to_owned(), doc.clone()));
        doc
    }
}

#[derive(Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
enum Message {
    Storage {
        room: u64,
    },
    Bundle {
        packet: Value,
    },
    Pull,
    Digest {
        digest: String,
        #[serde(default)]
        epoch: CanvasStamp,
    },
    Barrier {
        epoch: CanvasStamp,
    },
    Patch {
        #[serde(default)]
        epoch: CanvasStamp,
        records: Vec<CanvasRecord>,
        #[serde(default)]
        live: bool,
    },
}

const SECURITY_POLICY: &str = ":security/policy";
const INCIDENT: &str = ":security/failure/";

// The transport authenticates the peer. A forwarded canvas stamp by itself
// cannot authorize a PIN change or attribute an incident to another device.
fn security_allowed(id: &str, actor: &str, peer: &str, manager: bool) -> bool {
    if id == SECURITY_POLICY {
        return manager;
    }
    if let Some(path) = id.strip_prefix(INCIDENT) {
        return path.split_once('/').is_some_and(|(source, slot)| {
            source == actor
                && (manager || source == peer)
                && slot
                    .parse::<u8>()
                    .is_ok_and(|n| n < 16 && slot == n.to_string())
        });
    }
    true
}

const MAX_SAFE: u64 = 1 << 53;

impl Mesh {
    pub(super) async fn advertise_app_storage(&self, scope: &str, peer: Option<&str>) {
        if self.fleetfiles_available
            && self.local_has_fleetfiles_allocation()
            && self
                .local_node_id()
                .is_some_and(|me| self.replica_member(scope, &me))
        {
            self.app_message(
                peer,
                scope,
                Message::Storage {
                    room: self.fleetfiles.app_room(),
                },
            )
            .await;
        }
    }
    /// A new webview can decide whether it needs the lock screen before
    /// discovery finishes. Never send PIN material or trust a caller's scope.
    pub fn app_pin_status(&self) -> Result<Value, String> {
        let scope = self.ownership.fleet_network_id().unwrap_or_default();
        let configured = self.apps.for_scope(&scope).contains_live(SECURITY_POLICY);
        if self.ownership.fleet_network_id().unwrap_or_default() != scope {
            return Err("Fleet changed while checking PIN settings.".into());
        }
        Ok(json!({ "scope": scope, "configured": configured }))
    }

    pub async fn app_library(
        &self,
        scope: String,
        mutations: Option<Vec<CanvasMutation>>,
    ) -> Result<Vec<CanvasRecord>, String> {
        if self.ownership.fleet_network_id().unwrap_or_default() != scope {
            return Err("Fleet changed. Reopen Apps to continue.".into());
        }
        let doc = self.apps.for_scope(&scope);
        if let Some(changes) = mutations {
            if changes.iter().any(|m| m.kind != "preference") {
                return Err("Invalid app record".into());
            }
            let actor = self.local_node_id().ok_or("Device identity unavailable")?;
            let manager = changes.iter().any(|m| m.id == SECURITY_POLICY)
                && (scope.is_empty()
                    || matches!(
                        self.fleet_signed_role(&scope).await.as_deref(),
                        Some("owner" | "controller")
                    ));
            if self.ownership.fleet_network_id().unwrap_or_default() != scope
                || changes.iter().any(|m| {
                    !security_allowed(&m.id, pubkey_part(&actor), pubkey_part(&actor), manager)
                })
            {
                return Err("Only a fleet owner or manager can change the fleet PIN.".into());
            }
            if changes.iter().any(|m| m.id == super::approval::POLICY)
                && (scope.is_empty()
                    || changes.len() != 1
                    || changes[0].deleted
                    || !self.is_fleet_owner_signed(&scope).await
                    || !self.is_fleet_network(&scope))
            {
                return Err("Only a direct owner can change fleet protection.".into());
            }
            let batch = {
                let _edit = self.approvals.edits.lock();
                if changes
                    .first()
                    .is_some_and(|m| m.id == super::approval::POLICY)
                {
                    self.validate_rules(
                        &scope,
                        pubkey_part(&actor),
                        changes[0].value.as_ref().ok_or("Missing policy")?,
                        true,
                    )?;
                }
                doc.apply_local_batch(pubkey_part(&actor), changes)?
            };
            self.apps_changed(&scope);
            self.send_apps(None, &scope, batch.epoch, &batch.records, true)
                .await;
        }
        Ok(doc.snapshot())
    }

    fn apps_changed(&self, scope: &str) {
        self.app_replicas.changed();
        self.sink
            .emit("allmystuff://apps", json!({ "scope": scope }));
    }

    pub async fn purge_app_tombstones(&self, scope: String) -> Result<usize, String> {
        if scope.is_empty()
            || !self.is_fleet_network(&scope)
            || !matches!(
                self.fleet_signed_role(&scope).await.as_deref(),
                Some("owner" | "controller")
            )
            || !self.is_fleet_network(&scope)
        {
            return Err("Only a current fleet owner or manager can purge Apps tombstones.".into());
        }
        let actor = self.local_node_id().ok_or("Device identity unavailable")?;
        let purge = self
            .apps
            .for_scope(&scope)
            .purge_tombstones(pubkey_part(&actor))?;
        if purge.purged > 0 {
            self.apps_changed(&scope);
            self.send_apps(None, &scope, purge.epoch, &purge.live_records, false)
                .await;
        }
        Ok(purge.purged)
    }

    async fn app_message(&self, peer: Option<&str>, network: &str, message: Message) -> bool {
        if network.is_empty() || !self.is_fleet_network(network) {
            return false;
        }
        let payload = json!(message);
        let request = match peer {
            Some(peer) => Request::ChannelSendTo {
                network: network.into(),
                channel: CHANNEL.into(),
                peer: pubkey_part(peer).into(),
                payload,
            },
            None => Request::ChannelSendAll {
                network: network.into(),
                channel: CHANNEL.into(),
                payload,
            },
        };
        self.client.request(&request).await.is_ok_and(|r| r.ok)
    }

    /// Only discovery is broadcast. Responses are bounded and unicast to a
    /// fleet member. Archive contents never enter the app record store.
    pub async fn app_bundle_send(
        &self,
        scope: String,
        peer: String,
        packet: Value,
    ) -> Result<(), String> {
        if !self.is_fleet_network(&scope)
            || packet.to_string().len() > 70_000
            || (peer.is_empty() && (packet["index"] != -1 || packet.get("data").is_some()))
            || (!peer.is_empty() && !self.sender_may_control(&peer))
        {
            return Err("Invalid package destination".into());
        }
        if let Some(local) = self.local_node_id() {
            let me = pubkey_part(&local);
            if !peer.is_empty() && pubkey_part(&peer) == me {
                if self.app_replicas.absorb(&scope, me, &packet) {
                    return Ok(());
                }
                if let Some(reply) = self.replica_answer(&scope, me, &packet).await {
                    self.emit_bundle(&scope, me, &reply);
                    return Ok(());
                }
                return Err("Local copy unavailable".into());
            }
            if peer.is_empty()
                && packet.get("checkStorage").is_none()
                && !packet["id"]
                    .as_str()
                    .unwrap_or_default()
                    .starts_with("fleet-store/")
            {
                if let Some(reply) = self.replica_answer(&scope, me, &packet).await {
                    self.emit_bundle(&scope, me, &reply);
                    return Ok(());
                }
            }
        }
        if !self
            .app_message(
                (!peer.is_empty()).then_some(peer.as_str()),
                &scope,
                Message::Bundle { packet },
            )
            .await
        {
            return Err("Fleet unavailable".into());
        }
        Ok(())
    }

    async fn send_apps(
        &self,
        peer: Option<&str>,
        network: &str,
        epoch: CanvasStamp,
        records: &[CanvasRecord],
        live: bool,
    ) {
        // Restate the high-water mark even for an empty post-purge snapshot.
        if !live
            && epoch.counter > 0
            && !self
                .app_message(
                    peer,
                    network,
                    Message::Barrier {
                        epoch: epoch.clone(),
                    },
                )
                .await
        {
            return;
        }
        for chunk in records.chunks(SNAPSHOT_CHUNK_RECORDS) {
            if !self
                .app_message(
                    peer,
                    network,
                    Message::Patch {
                        epoch: epoch.clone(),
                        records: chunk.to_vec(),
                        live,
                    },
                )
                .await
            {
                break; // A later presence or reconnect repairs a missed patch.
            }
        }
    }

    pub(super) async fn probe_apps(&self, peer: &str, network: &str, new: bool) {
        if !self.is_fleet_network(network) || !self.sender_may_control(peer) {
            return;
        }
        let doc = self.apps.for_scope(network);
        if new {
            self.app_replicas.connected();
            self.advertise_app_storage(network, Some(peer)).await;
            self.app_message(Some(peer), network, Message::Pull).await;
        }
        let (epoch, live, deleted) = doc.status();
        if live + deleted == 0 && epoch.counter == 0 {
            return;
        }
        let (epoch, digest) = doc.digest_state();
        self.app_message(Some(peer), network, Message::Digest { epoch, digest })
            .await;
    }

    pub(super) async fn receive_apps(&self, from: &str, network: &str, payload: Value) {
        if !self.is_fleet_network(network) || !self.sender_may_control(from) {
            return;
        }
        let Ok(message) = serde_json::from_value::<Message>(payload) else {
            return;
        };
        let doc = self.apps.for_scope(network);
        match message {
            Message::Storage { room } => {
                if self.replica_member(network, from) && self.local_has_fleetfiles_allocation() {
                    self.app_replicas
                        .advertised(network, pubkey_part(from), room);
                }
            }
            Message::Bundle { packet } => {
                if packet.to_string().len() <= 70_000 {
                    if self.app_replicas.absorb(network, from, &packet) {
                        return;
                    }
                    if let Some(reply) = self.replica_answer(network, from, &packet).await {
                        self.app_message(Some(from), network, Message::Bundle { packet: reply })
                            .await;
                        return;
                    }
                    self.sink.emit(
                        "allmystuff://app-bundle",
                        json!({"scope":network,"peer":from,"packet":packet}),
                    );
                }
            }
            Message::Patch {
                epoch,
                mut records,
                live,
            } => {
                let current = doc.epoch();
                if epoch < current
                    || epoch.counter >= MAX_SAFE
                    || records.len() > SNAPSHOT_CHUNK_RECORDS
                    || !records
                        .iter()
                        .all(|r| r.kind == "preference" && r.stamp.counter < MAX_SAFE)
                {
                    return;
                }
                if records.iter().any(|r| r.id.starts_with(":security/")) {
                    let role = self.fleet_role_for(network, from).await;
                    let manager = matches!(role.as_deref(), Some("owner" | "controller"));
                    if !self.is_fleet_network(network) {
                        return;
                    }
                    let repeated = records
                        .iter()
                        .filter(|r| r.id == super::approval::POLICY)
                        .count()
                        > 1;
                    records.retain(|r| {
                        if r.id == super::approval::POLICY {
                            if repeated {
                                return false;
                            }
                            return role.as_deref() == Some("owner") && !r.deleted;
                        }
                        security_allowed(&r.id, &r.stamp.actor, pubkey_part(from), manager)
                    });
                }
                let advancing = epoch > current;
                if advancing
                    && (!self.fleet_peer_may_manage(network, from).await
                        || !self.is_fleet_network(network))
                {
                    return;
                }
                // A delta can beat the barrier after a reconnect. Request the
                // complete snapshot before discarding this device's library.
                if advancing && live {
                    self.app_message(Some(from), network, Message::Pull).await;
                    return;
                }
                let delta = {
                    // Recheck the exact policy under the same lock as local writes.
                    let _edit = self.approvals.edits.lock();
                    records.retain(|r| {
                        r.id != super::approval::POLICY
                            || r.value.as_ref().is_some_and(|v| {
                                self.validate_rules(network, &r.stamp.actor, v, false)
                                    .is_ok()
                            })
                    });
                    doc.merge_with_delta(epoch.clone(), records, advancing)
                };
                if let Some(delta) = delta {
                    self.apps_changed(network);
                    // Include offline edits recovered on reconnect. Returning
                    // echoes have no winning records, so propagation stops.
                    if !delta.is_empty() {
                        self.send_apps(None, network, epoch, &delta, true).await;
                    }
                }
            }
            Message::Barrier { epoch } => {
                if epoch.counter < MAX_SAFE
                    && epoch > doc.epoch()
                    && self.fleet_peer_may_manage(network, from).await
                    && self.is_fleet_network(network)
                    && doc.apply_barrier(epoch)
                {
                    self.apps_changed(network);
                }
            }
            Message::Digest { epoch, digest } => {
                let (local, ours) = doc.digest_state();
                if local > epoch {
                    let batch = doc.snapshot_state();
                    self.send_apps(Some(from), network, batch.epoch, &batch.records, false)
                        .await;
                } else if local != epoch || ours != digest {
                    self.app_message(Some(from), network, Message::Pull).await;
                }
            }
            Message::Pull => {
                let batch = doc.snapshot_state();
                self.send_apps(Some(from), network, batch.epoch, &batch.records, false)
                    .await;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn policy_requires_authenticated_authority_and_failures_have_an_origin() {
        assert!(!security_allowed(SECURITY_POLICY, "owner", "member", false));
        assert!(security_allowed(SECURITY_POLICY, "owner", "owner", true));
        let report = ":security/failure/phone/15";
        assert!(security_allowed(report, "phone", "phone", false));
        assert!(security_allowed(report, "phone", "owner", true));
        assert!(!security_allowed(report, "phone", "member", false));
        assert!(!security_allowed(report, "member", "member", false));
        assert!(!security_allowed(
            ":security/failure/phone/16",
            "phone",
            "phone",
            false
        ));
        assert!(!security_allowed(
            ":security/failure/phone/00",
            "phone",
            "phone",
            false
        ));
        assert!(security_allowed(":layouts/x", "phone", "phone", false));
    }

    #[test]
    fn legacy_apps_patches_and_digests_start_before_any_purge() {
        let patch = json!({"kind":"patch","records":[]});
        let digest = json!({"kind":"digest","digest":"0123456789abcdef"});
        let Message::Patch { epoch, live, .. } = serde_json::from_value(patch).unwrap() else {
            panic!()
        };
        assert_eq!(epoch, CanvasStamp::default());
        assert!(!live);
        let Message::Digest { epoch, .. } = serde_json::from_value(digest).unwrap() else {
            panic!()
        };
        assert_eq!(epoch, CanvasStamp::default());
    }

    #[test]
    fn reconnect_relays_only_new_edits_and_rejects_pre_purge_replays() {
        let doc = CanvasStore::load_at(None);
        let mut first = CanvasRecord {
            id: ":launcher/dock/0".into(),
            kind: "preference".into(),
            stamp: CanvasStamp {
                actor: "phone".into(),
                counter: 1,
            },
            value: Some(json!({"key":"rooms"})),
            deleted: false,
        };
        let mut second = first.clone();
        second.id = ":launcher/dock/1".into();
        let old = CanvasStamp::default();
        let snapshot = vec![first.clone(), second];
        assert!(doc.merge_at_epoch(old.clone(), vec![first.clone()], false));
        let delta = doc
            .merge_with_delta(old.clone(), snapshot.clone(), false)
            .unwrap();
        assert_eq!(delta.len(), 1);
        assert_eq!(delta[0].id, ":launcher/dock/1");
        assert!(doc.merge_with_delta(old.clone(), delta, false).is_none());
        first.stamp.counter += 1;
        first.deleted = true;
        first.value = None;
        assert!(doc.merge_at_epoch(old.clone(), vec![first], false));
        let purge = doc.purge_tombstones("owner").unwrap();
        assert_eq!(purge.purged, 1);
        assert!(!doc.apply_barrier(purge.epoch));
        assert!(doc.merge_with_delta(old, snapshot, true).is_none());
        assert_eq!(doc.snapshot().len(), 1);
    }
}

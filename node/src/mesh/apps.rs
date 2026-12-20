//! App definitions and app-owned data use the bounded LWW record store,
//! with their own document per fleet. Files purge barriers and old clients
//! must never copy app data into another fleet or erase app preferences.
use super::{pubkey_part, Mesh, Request};
use crate::canvas::{CanvasMutation, CanvasRecord, CanvasStore, SNAPSHOT_CHUNK_RECORDS};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::sync::Arc;

pub(super) const CHANNEL: &str = "allmystuff/apps/v1";

#[derive(Default)]
pub(super) struct Library(Mutex<Option<(String, Arc<CanvasStore>)>>);

impl Library {
    fn for_scope(&self, scope: &str) -> Arc<CanvasStore> {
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
    Pull,
    Digest { digest: String },
    Patch { records: Vec<CanvasRecord> },
}

impl Mesh {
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
            let records = doc.apply_local(pubkey_part(&actor), changes)?;
            self.sink
                .emit("allmystuff://apps", json!({ "scope": scope }));
            if !scope.is_empty() && self.is_fleet_network(&scope) {
                self.send_apps(None, &scope, &records).await;
            }
        }
        Ok(doc.snapshot())
    }

    async fn send_apps(&self, peer: Option<&str>, network: &str, records: &[CanvasRecord]) {
        for chunk in records.chunks(SNAPSHOT_CHUNK_RECORDS) {
            let payload = json!(Message::Patch {
                records: chunk.to_vec()
            });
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
            if !self.client.request(&request).await.is_ok_and(|r| r.ok) {
                break; // Reconcile on the next presence event.
            }
        }
    }

    pub(super) async fn probe_apps(&self, peer: &str, network: &str, new: bool) {
        if !self.is_fleet_network(network) || !self.sender_may_control(peer) {
            return;
        }
        let doc = self.apps.for_scope(network);
        let (_, live, deleted) = doc.status();
        if !new && live + deleted == 0 {
            return;
        }
        let message = if new {
            Message::Pull
        } else {
            Message::Digest {
                digest: doc.digest(),
            }
        };
        let _ = self
            .client
            .request(&Request::ChannelSendTo {
                network: network.into(),
                channel: CHANNEL.into(),
                peer: pubkey_part(peer).into(),
                payload: json!(message),
            })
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
            Message::Patch { records } => {
                if records.len() <= SNAPSHOT_CHUNK_RECORDS
                    && records
                        .iter()
                        .all(|r| r.kind == "preference" && r.stamp.counter < (1 << 53))
                    && doc.merge(records)
                {
                    self.sink
                        .emit("allmystuff://apps", json!({ "scope": network }));
                }
            }
            Message::Digest { digest } if doc.digest() == digest => {}
            // If one device missed all records it has no digest to send
            // back. Explicitly request the peer's state on a mismatch.
            Message::Digest { .. } => self.probe_apps(from, network, true).await,
            Message::Pull => self.send_apps(Some(from), network, &doc.snapshot()).await,
        }
    }
}

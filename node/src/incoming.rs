//! Receiving a share and displaying it are separate. Keep every original
//! grant so a restore cannot mint access, even after a publisher revokes it.
use super::*;
use crate::shares::ShareSnapshot;
use sha2::{Digest, Sha256};

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq, PartialOrd, Ord)]
pub(super) struct Choice {
    revision: u64,
    writer: String,
    dismissed: bool,
}

// One register per resource. Restores are explicit so a laptop coming back
// online with an old dismissal cannot overwrite them. No wall clock required.
pub(super) type Preferences = HashMap<String, Choice>;

#[derive(Deserialize)]
pub(super) struct Item {
    source: String,
    id: String,
}

fn source<'a>(person: &'a Person, grant: &'a Grant) -> (&'a str, Option<&'a str>) {
    if let Some((node, scope)) = grant
        .capability
        .as_ref()
        .and_then(|c| c.as_str().split_once(':'))
    {
        return (pubkey_part(node), Some(scope));
    }
    let id = person.id.as_str();
    (
        pubkey_part(
            id.strip_prefix("person:")
                .or_else(|| id.strip_prefix("direct:"))
                .unwrap_or(id),
        ),
        None,
    )
}

// Match deviceShares in the UI, including old per-monitor grants and the
// audio, input and clipboard parts of one Remote Control item.
fn resource(person: &Person, grant: &Grant) -> String {
    let (node, scope) = source(person, grant);
    let key = match (grant.media, scope) {
        (MediaKind::Display, Some(s)) if s == "screen" || s.starts_with("screen:") => {
            "console".into()
        }
        (MediaKind::Input, Some("control"))
        | (MediaKind::Audio, Some("system-audio"))
        | (MediaKind::Clipboard, Some("clipboard")) => "console".into(),
        (_, Some(s)) => format!("{:?}:{:?}:{s}", grant.media, grant.role),
        (_, None) => format!("legacy:{}", grant.id),
    };
    format!("{:x}", Sha256::digest(format!("{node}\0{key}")))
}

fn project(rows: &mut [ShareSnapshot], prefs: &Preferences) {
    for row in rows {
        let mut hidden = HashSet::new();
        row.in_grants.retain(|g| {
            if prefs
                .get(&resource(&row.person, g))
                .is_some_and(|c| c.dismissed)
            {
                hidden.insert(g.id.clone());
                row.dismissed_grants.push(g.clone());
                return false;
            }
            true
        });
        row.grants
            .retain(|g| !hidden.contains(&g.id) || row.out_grants.iter().any(|out| out.id == g.id));
    }
}

fn merge(prefs: &mut Preferences, updates: Preferences) -> Preferences {
    let mut changed = Preferences::new();
    for (key, choice) in updates {
        if prefs.get(&key).is_none_or(|old| old < &choice) {
            prefs.insert(key.clone(), choice.clone());
            changed.insert(key, choice);
        }
    }
    changed
}

impl Connections {
    pub(in crate::mesh) fn filter_incoming(&self, fleet: &str, rows: &mut [ShareSnapshot]) {
        if let Some(prefs) = self.inner.lock().saved.incoming.get(fleet) {
            project(rows, prefs);
        }
    }

    fn update_incoming(
        &self,
        fleet: &str,
        f: impl FnOnce(&Preferences) -> Preferences,
    ) -> Result<Preferences, String> {
        let mut st = self.inner.lock();
        let mut next = st.saved.clone();
        let prefs = next.incoming.entry(fleet.into()).or_default();
        let updates = f(prefs);
        let delta = merge(prefs, updates);
        if !delta.is_empty() {
            self.save(&next)?;
            st.saved = next;
        }
        Ok(delta)
    }
}

impl Mesh {
    pub(super) fn change_incoming(&self, items: Vec<Item>, dismissed: bool) -> Result<(), String> {
        let writer = self.direct_me()?;
        let fleet = self.ownership.fleet_display_id();
        let mut wanted: HashSet<_> = items
            .into_iter()
            .map(|i| (pubkey_part(&i.source).to_owned(), i.id))
            .collect();
        let mut keys = HashSet::new();
        for row in self.shares.snapshots() {
            for grant in &row.in_grants {
                if wanted.remove(&(source(&row.person, grant).0.to_owned(), grant.id.clone())) {
                    keys.insert(resource(&row.person, grant));
                }
            }
        }
        if keys.is_empty() || !wanted.is_empty() {
            return Err("The received items changed. Refresh Sharing and try again.".into());
        }
        let delta = self.direct.update_incoming(&fleet, |prefs| {
            keys.into_iter()
                .map(|key| {
                    let revision = prefs.get(&key).map_or(1, |v| v.revision.saturating_add(1));
                    (
                        key,
                        Choice {
                            revision,
                            writer: writer.clone(),
                            dismissed,
                        },
                    )
                })
                .collect()
        })?;
        if let Some(network) = self.fleet_network_id() {
            self.forward_incoming(&network, &writer, &delta);
        }
        Ok(())
    }

    fn forward_incoming(&self, network: &str, except: &str, changes: &Preferences) {
        let peers = self.fleet_authorized.lock().clone();
        let Ok(me) = self.direct_me() else { return };
        for peer in peers {
            if peer != me && peer != except {
                self.send_incoming(network, &peer, changes, false);
            }
        }
    }

    fn send_incoming(&self, network: &str, peer: &str, changes: &Preferences, request: bool) {
        // Keep reconnect messages well below the mesh frame limit.
        let mut chunks = changes.iter().peekable();
        let mut ask = request;
        while ask || chunks.peek().is_some() {
            let batch = chunks
                .by_ref()
                .take(64)
                .map(|(k, c)| (k.clone(), c.clone()))
                .collect();
            self.direct_background(
                network.into(),
                peer.into(),
                Wire::Incoming {
                    changes: batch,
                    request: ask,
                },
            );
            ask = false;
        }
    }

    pub(in crate::mesh) fn sync_incoming(&self, network: &str, peer: &str) {
        if self.is_fleet_network(network) && self.fleet_authorized.lock().contains(peer) {
            let fleet = self.ownership.fleet_display_id();
            let prefs = self
                .direct
                .inner
                .lock()
                .saved
                .incoming
                .get(&fleet)
                .cloned()
                .unwrap_or_default();
            self.send_incoming(network, peer, &prefs, true);
        }
    }

    pub(super) fn receive_incoming(
        &self,
        network: &str,
        peer: &str,
        changes: Preferences,
        request: bool,
    ) -> Result<(), String> {
        if !self.is_fleet_network(network)
            || !self.fleet_authorized.lock().contains(peer)
            || changes.len() > 64
            || changes.iter().any(|(k, v)| {
                k.len() != 64
                    || !k.bytes().all(|b| b.is_ascii_hexdigit())
                    || !valid_key(&v.writer)
                    || v.revision == 0
                    || v.revision == u64::MAX
            })
        {
            return Ok(());
        }
        let fleet = self.ownership.fleet_display_id();
        if fleet.is_empty() {
            return Ok(());
        }
        if !changes.is_empty() {
            let delta = self.direct.update_incoming(&fleet, |_| changes)?;
            if !delta.is_empty() {
                self.emit_snapshot();
                self.forward_incoming(network, peer, &delta);
            }
        }
        if request {
            self.send_saved_styles(network, peer);
            if let Some(prefs) = self.direct.inner.lock().saved.incoming.get(&fleet) {
                self.send_incoming(network, peer, prefs, false);
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use allmystuff_graph::GrantRole;

    fn grant(id: &str, scope: &str, media: MediaKind) -> Grant {
        Grant {
            id: id.into(),
            media,
            role: GrantRole::Provide,
            capability: Some(scope.into()),
            label: "Studio".into(),
        }
    }

    fn choice(revision: u64, dismissed: bool) -> Choice {
        Choice {
            revision,
            writer: "a".repeat(52),
            dismissed,
        }
    }

    #[test]
    fn dismissal_is_one_source_item_across_replays_without_changing_outgoing_grants() {
        let person = Person {
            id: "person:sender".into(),
            name: "Studio".into(),
        };
        let display = grant("a", "sender-12345:screen:1", MediaKind::Display);
        let input = grant("b", "sender:control", MediaKind::Input);
        let replay = grant("new", "sender:screen", MediaKind::Display);
        let other = grant("c", "other:screen", MediaKind::Display);
        let folder = grant("d", "sender:folder:d", MediaKind::Storage);
        let key = resource(&person, &display);
        let inbound = vec![
            display.clone(),
            input,
            replay,
            other.clone(),
            folder.clone(),
        ];
        let original = ShareSnapshot {
            person,
            nodes: vec![],
            grants: inbound.clone(),
            out_grants: vec![display.clone()],
            in_grants: inbound,
            dismissed_grants: vec![],
        };
        let mut rows = [original.clone()];
        project(
            &mut rows,
            &Preferences::from([(key.clone(), choice(1, true))]),
        );
        assert_eq!(rows[0].dismissed_grants.len(), 3);
        assert_eq!(rows[0].in_grants, vec![other.clone(), folder.clone()]);
        assert_eq!(rows[0].grants, vec![display.clone(), other, folder]);
        assert_eq!(rows[0].out_grants, vec![display]);
        let mut restored = [original.clone()];
        project(
            &mut restored,
            &Preferences::from([(key.clone(), choice(2, false))]),
        );
        assert_eq!(restored[0].in_grants, original.in_grants);
        restored[0].in_grants.clear();
        project(&mut restored, &Preferences::from([(key, choice(3, true))]));
        assert!(
            restored[0].dismissed_grants.is_empty(),
            "revoked items cannot be restored"
        );
    }

    #[test]
    fn saved_choices_survive_restart_and_reordered_reconnects() {
        let mut saved: Saved = serde_json::from_str(r#"{"links":[]}"#).unwrap();
        let prefs = saved.incoming.entry("mine".into()).or_default();
        let stale = Preferences::from([("key".into(), choice(1, true))]);
        assert_eq!(merge(prefs, stale.clone()), stale);
        assert!(merge(prefs, stale.clone()).is_empty());
        let restored = Preferences::from([("key".into(), choice(2, false))]);
        assert_eq!(merge(prefs, restored.clone()), restored);
        let mut saved: Saved =
            serde_json::from_slice(&serde_json::to_vec(&saved).unwrap()).unwrap();
        assert!(!saved.incoming.contains_key("another fleet"));
        let prefs = saved.incoming.get_mut("mine").unwrap();
        assert!(merge(prefs, stale).is_empty());
        assert_eq!(*prefs, restored);
        let mut concurrent = choice(2, true);
        concurrent.writer = "b".repeat(52);
        let mut laptop = Preferences::from([("key".into(), concurrent)]);
        merge(prefs, laptop.clone());
        merge(&mut laptop, restored);
        assert_eq!(*prefs, laptop);
    }

    #[tokio::test]
    async fn dismissal_round_trips_through_actions_snapshots_and_signed_fleet_sync() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("sharing-connections.json");
        let mut mesh = Mesh::new(
            Arc::new(ControlClient::new().unwrap()),
            Arc::new(crate::mesh::tests::NoopSink),
        );
        let me = "a".repeat(52);
        let sibling = "b".repeat(52);
        let m = Arc::get_mut(&mut mesh).unwrap();
        m.direct = Connections {
            path: Some(path.clone()),
            inner: Mutex::default(),
            publish: Default::default(),
        };
        m.ownership = Arc::new(Ownership::memory());
        m.ownership.start_fleet(&me, "Desktop", "Studio").unwrap();
        m.shares = Arc::new(Shares::load_at(None));
        m.state.lock().session = Some(Session::new(me));
        let network = m.fleet_network_id().unwrap();
        let person = Person {
            id: "person:sender".into(),
            name: "Sender".into(),
        };
        let screen = grant("item", "sender:screen", MediaKind::Display);
        let key = resource(&person, &screen);
        m.shares
            .record_inbound(&person, &"sender".into(), vec![screen]);
        let items = json!([{"source":"sender","id":"item"}]);
        mesh.direct_action(&json!({"action":"dismiss","items":items}))
            .await
            .unwrap();
        assert_eq!(
            mesh.snapshot()["shares"][0]["dismissed_grants"][0]["id"],
            "item"
        );
        assert_eq!(mesh.snapshot()["shares"][0]["in_grants"], json!([]));
        let saved: Saved = crate::persist::load_json(&path);
        assert!(saved.incoming[&mesh.ownership.fleet_display_id()][&key].dismissed);
        let mut restore = choice(2, false);
        restore.writer = sibling.clone();
        let wire = json!(Wire::Incoming {
            changes: Preferences::from([(key, restore)]),
            request: false
        });
        mesh.receive_direct(network.clone(), sibling.clone(), wire.clone())
            .await;
        mesh.fleet_authorized.lock().insert(sibling.clone());
        mesh.receive_direct("public".into(), sibling.clone(), wire.clone())
            .await;
        assert_eq!(mesh.snapshot()["shares"][0]["in_grants"], json!([]));
        mesh.receive_direct(network, sibling, wire).await;
        assert_eq!(mesh.snapshot()["shares"][0]["in_grants"][0]["id"], "item");
        mesh.shares
            .record_inbound(&person, &"sender".into(), vec![]);
        assert!(mesh
            .direct_action(&json!({"action":"restore","items":items}))
            .await
            .is_err());
    }
}

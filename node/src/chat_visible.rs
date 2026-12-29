//! Chat over an ordinary joined mesh. A fleet label (even the public display
//! ID) is not proof that a second device should receive somebody's messages.
//! Bind the chat-only public identity to the authenticated transport peer.
//! This is never a grant, a direct link or evidence of local fleet membership.
use super::*;
pub(in crate::mesh) use allmystuff_peer::chat::Proof;
use allmystuff_peer::chat::{pair, proof, single, PREFIX};

fn ordinary(network: &str) -> bool {
    !network.is_empty()
        && !crate::cec::is_cec_network(network)
        && !direct::managed(network)
        && !management::reserved(network)
        && !network.starts_with("amsclaim-")
}

#[derive(Clone)]
struct Peer {
    fleet: String,
    name: String,
    networks: BTreeSet<String>,
    logged_binding: bool,
}

#[derive(Default)]
pub(super) struct Visible {
    local: Option<(String, String, Proof)>,
    peers: HashMap<String, Peer>,
}

impl Visible {
    fn identity(&mut self, mesh: &Mesh, me: &str) -> Option<Proof> {
        let scope = mesh.ownership.fleet_display_id();
        if scope.is_empty() {
            self.local = None;
            return Some(single(me));
        }
        if let Some((id, device, cert)) = &self.local {
            if *id == scope && device == me {
                return Some(cert.clone());
            }
        }
        let cert = proof(&mesh.ownership.fleet_key()?, me);
        self.local = Some((scope, me.into(), cert.clone()));
        Some(cert)
    }

    fn observe(&mut self, peer: &str, network: &str, cert: Option<Proof>, name: String) -> bool {
        let Some(cert) = cert.filter(|p| p.verified(peer)) else {
            return self.peers.remove(peer).is_some();
        };
        let entry = self.peers.entry(peer.into()).or_insert_with(|| Peer {
            fleet: cert.key.clone(),
            name: name.clone(),
            networks: BTreeSet::new(),
            logged_binding: false,
        });
        if entry.fleet != cert.key {
            entry.networks.clear();
            entry.logged_binding = false;
            entry.fleet = cert.key;
        }
        let renamed = entry.name != name;
        entry.name = name;
        entry.networks.insert(network.into()) || renamed
    }

    // One diagnostic per visible peer, without logging mesh names, packet
    // bodies or key material, even on a busy conversation.
    pub(super) fn log_binding(&mut self, peer: &str) {
        if let Some(p) = self.peers.get_mut(peer) {
            if !p.logged_binding {
                p.logged_binding = true;
                tracing::debug!(peer = %short_id(peer), "Chat authenticated on mapped mesh");
            }
        }
    }

    fn add_routes(
        &self,
        book: &mut Book,
        joined: &[String],
        preferred: &HashMap<String, String>,
        live: &live_paths::LivePaths,
    ) {
        let Some(mine) = book.mesh_id.as_deref() else {
            return;
        };
        for (id, peer) in &self.peers {
            if peer.fleet == mine || id == &book.me {
                continue;
            }
            let saved = book.peers.get(id);
            if saved.is_some_and(|r| !direct::managed(&r.network) || live.has(id, &r.network)) {
                continue;
            }
            // An offline mesh can still queue its own messages. Only a live
            // path with that peer's proof can displace a saved conversation.
            let Some(network) = peer
                .networks
                .iter()
                .filter(|n| joined.contains(n) && (saved.is_none() || live.has(id, n)))
                .min_by_key(|n| (!live.has(id, n), preferred.get(id) != Some(*n)))
            else {
                continue;
            };
            if let Some(route) = saved {
                book.displaced.insert(id.clone(), route.clone());
            }
            book.peers.insert(
                id.clone(),
                Route {
                    network: network.clone(),
                    name: peer.name.clone(),
                    thread: pair(mine, &peer.fleet),
                },
            );
        }
    }
}

impl Book {
    // An archived mesh conversation belongs to this exact pair. A sibling
    // may accept a queued reply, but only its verified route can send it.
    pub(super) fn archive_allowed(&self, thread: &str) -> bool {
        self.allowed(thread)
            || self.displaced.values().any(|r| r.thread == thread)
            || self
                .mesh_id
                .as_deref()
                .is_some_and(|mine| allmystuff_peer::chat::counterpart(mine, thread).is_some())
    }

    pub(super) fn mesh_contacts(&self) -> Vec<Value> {
        self.peers
            .iter()
            .filter(|(_, r)| r.thread.starts_with(PREFIX))
            .map(|(key, r)| {
                json!({"key":key,"thread":r.thread,"name":r.name,
                "insteadOf":self.displaced.get(key).map(|d| &d.thread)})
            })
            .collect()
    }
}

impl Mesh {
    pub(in crate::mesh) fn chat_presence(
        &self,
        profile: &NodeProfile,
        network: &str,
    ) -> serde_json::Result<Value> {
        let mut payload = serde_json::to_value(profile)?;
        if ordinary(network) && !self.is_fleet_network(network) {
            if let Some(cert) = self
                .chat
                .visible
                .lock()
                .identity(self, pubkey_part(profile.node.as_str()))
            {
                payload["chat_fleet"] = json!(cert);
            }
        }
        Ok(payload)
    }

    pub(in crate::mesh) fn chat_observe(
        self: &Arc<Self>,
        from: &str,
        network: &str,
        profile: &NodeProfile,
        proof: Option<Proof>,
    ) {
        let peer = pubkey_part(from);
        if !ordinary(network)
            || self.is_fleet_network(network)
            || !same_node(profile.node.as_str(), from)
            || !direct::valid_key(peer)
            || profile.kvm.is_some()
        {
            return;
        }
        let name = [&profile.fleet_owner, &profile.fleet_name, &profile.label]
            .into_iter()
            .map(|n| n.trim())
            .find(|n| !n.is_empty())
            .unwrap_or("Fleet")
            .chars()
            .take(96)
            .collect();
        let live = self.state.lock().live_paths.set(network, peer, true);
        if self.chat.visible.lock().observe(peer, network, proof, name) || live {
            self.chat_changed("");
            self.chat_peer_ready(network, peer);
        }
    }

    pub(super) fn mesh_routes(&self, book: &mut Book) {
        let st = self.state.lock();
        let mut visible = self.chat.visible.lock();
        book.mesh_id = visible.identity(self, &book.me).map(|p| p.key);
        visible.add_routes(book, &st.networks, &st.peer_networks, &st.live_paths);
    }

    pub(in crate::mesh) fn chat_paths_changed(self: &Arc<Self>, peers: &[String]) {
        if peers.is_empty() {
            return;
        }
        let known = {
            let visible = self.chat.visible.lock();
            peers.iter().any(|p| visible.peers.contains_key(p))
        };
        if !known {
            return;
        }
        self.chat_changed("");
        let Ok(book) = self.chat_book() else { return };
        for id in peers {
            if let Some(r) = book.peers.get(id).filter(|r| r.thread.starts_with(PREFIX)) {
                self.chat_route_ready(&book, id, r);
            }
        }
    }

    /// A daemon channel is addressed by a device-local config ID. Bind
    /// signatures and encryption to the common rendezvous ID of that exact
    /// channel, even if the preferred route changed after the packet left.
    /// Never take the network binding from the remote packet.
    pub(super) fn chat_route<'a>(
        &self,
        peer: &str,
        config: &str,
        book: &'a Book,
    ) -> Option<(&'a Route, String)> {
        let route = book.peers.get(peer)?;
        if direct::managed(config) && !self.direct.permits(config, peer) {
            return None;
        }
        let st = self.state.lock();
        let wire = st.wire_networks.get(config)?;
        if route.network != config {
            let mine = book.mesh_id.as_ref()?;
            let visible = self.chat.visible.lock();
            let sender = visible.peers.get(peer)?;
            if !route.thread.starts_with(PREFIX)
                || !sender.networks.contains(config)
                || pair(mine, &sender.fleet) != route.thread
            {
                return None;
            }
        }
        Some((route, wire.clone()))
    }

    pub(in crate::mesh) fn retain_chat_routes(&self, joined: &[String]) {
        let mut visible = self.chat.visible.lock();
        let mut changed = false;
        visible.peers.retain(|_, peer| {
            let before = peer.networks.len();
            peer.networks.retain(|n| joined.contains(n));
            changed |= before != peer.networks.len();
            !peer.networks.is_empty()
        });
        if changed {
            drop(visible);
            self.chat_changed("");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::tests::{book, database, line};
    use super::*;

    fn device(key: &str) -> Arc<Mesh> {
        let mut mesh = Mesh::new(
            Arc::new(ControlClient::new().unwrap()),
            Arc::new(crate::mesh::tests::NoopSink),
        );
        let m = Arc::get_mut(&mut mesh).unwrap();
        m.ownership = Arc::new(Ownership::memory());
        m.ownership.start_fleet(key, "PC", "Studio").unwrap();
        m.shares = Arc::new(Shares::load_at(None));
        *m.chat.db.lock() = Some(database());
        m.state.lock().session = Some(Session::new(key));
        m.state
            .lock()
            .set_networks(&json!({"networks":[{"config_id":"shared","network_id":"shared"}]}));
        mesh
    }

    fn paired_meshes() -> (Arc<Mesh>, Arc<Mesh>, String, String) {
        let a = "a".repeat(52);
        let b = "b".repeat(52);
        let left = device(&a);
        let right = device(&b);
        for (local, alias, remote, peer) in [
            (&left, "net_left", &right, &b),
            (&right, "net_right", &left, &a),
        ] {
            let mut st = local.state.lock();
            st.set_networks(&json!({"networks":[
                {"config_id":alias,"network_id":"studio"},
                {"config_id":"other","network_id":"office"}
            ]}));
            st.peer_networks.insert(peer.clone(), "other".into());
            drop(st);
            let cert = remote.chat.visible.lock().identity(remote, peer).unwrap();
            for config in [alias, "other"] {
                local
                    .chat
                    .visible
                    .lock()
                    .observe(peer, config, Some(cert.clone()), "PC".into());
            }
            let src = remote.chat_book().unwrap();
            let dst = local.chat_book().unwrap();
            let secure::Packet::ChatKeyV2 { public, proof, .. } = remote
                .chat
                .with(|db| secure::hello(db, &src, false))
                .unwrap()
            else {
                unreachable!()
            };
            local
                .chat
                .with(|db| secure::accept(db, &dst, peer, public, &proof))
                .unwrap();
        }
        (left, right, a, b)
    }

    #[tokio::test]
    async fn upgrade_reseals_queued_messages_without_repinning() {
        let (left, right, a, b) = paired_meshes();
        let src = left.chat_book().unwrap();
        let dst = right.chat_book().unwrap();
        let mut m = line(1, &a);
        m.thread = src.peers[&b].thread.clone();
        left.chat.with(|db| store(db, &src, &m, &a)).unwrap();
        let page = || left.chat.with(|db| pending(db, &src, &b)).unwrap();
        let original = left
            .chat
            .with(|db| secure::comparison(db, &src, &b))
            .unwrap();

        // A 0.5.3 sender signs its local config ID. The upgraded receiver
        // must refuse it and the sender must still have a pending line.
        let lines = page();
        assert_eq!(lines.len(), 1);
        let legacy = left
            .chat
            .with(|db| secure::seal(db, &src, &b, "net_left", &Wire::Lines { lines }))
            .unwrap();
        assert_eq!(
            right
                .chat_receive("net_right", &a, json!(legacy))
                .await
                .unwrap_err(),
            "Invalid packet signature"
        );

        // Upgrade in place. Exercise the durable queue and signed receipt
        // without sending test data to a running daemon.
        let secure::Packet::SealedV2 {
            enc,
            body,
            signature,
        } = left
            .chat_seal(&b, "net_left", &Wire::Lines { lines: page() })
            .unwrap()
        else {
            unreachable!()
        };
        let (route, wire) = right.chat_route(&a, "net_right", &dst).unwrap();
        let saved = right
            .chat
            .with(|db| {
                let Wire::Lines { lines } =
                    secure::open(db, &dst, &a, &wire, &enc, &body, &signature)?
                else {
                    unreachable!()
                };
                assert!(secure::valid_author(db, &dst, &a, &lines[0], "")?);
                Ok(receive_lines(db, &dst, &a, route, lines)?.saved)
            })
            .unwrap();
        assert_eq!(saved, vec![m.id]);
        let reply = right
            .chat_seal(&a, "net_right", &Wire::Saved { ids: saved })
            .unwrap();
        let (tx, mut wake) = tokio::sync::mpsc::channel(1);
        left.chat.active.lock().insert(b.clone(), tx);
        left.chat_receive("net_left", &b, json!(reply))
            .await
            .unwrap();
        wake.try_recv().unwrap();
        assert!(page().is_empty());
        assert_eq!(
            original,
            right
                .chat
                .with(|db| secure::comparison(db, &dst, &a))
                .unwrap()
        );
    }

    #[tokio::test]
    async fn chat_uses_shared_network_across_different_local_config_ids() {
        let (left, right, a, b) = paired_meshes();
        // Both peers prefer "other". Always bind to the actual arrival
        // network, even when it is a secondary route for the same fleet.
        let msg = Wire::Applied { ids: vec![] };
        let pkt = json!(left.chat_seal(&b, "net_left", &msg).unwrap());
        right
            .chat_receive("net_right", &a, pkt.clone())
            .await
            .unwrap();
        assert!(right.chat_receive("other", &a, pkt.clone()).await.is_err());
        let reply = json!(right.chat_seal(&a, "net_right", &msg).unwrap());
        left.chat_receive("net_left", &b, reply).await.unwrap();
        // A legacy client using the actual shared ID can still interoperate.
        let src = left.chat_book().unwrap();
        let old = left
            .chat
            .with(|db| secure::seal(db, &src, &b, "studio", &msg))
            .unwrap();
        right
            .chat_receive("net_right", &a, json!(old))
            .await
            .unwrap();
        // Reusing a local config name for a different mesh invalidates old frames.
        right.state.lock().set_networks(&json!({"networks":[
            {"config_id":"net_right","network_id":"renamed"}
        ]}));
        assert!(right.chat_receive("net_right", &a, pkt).await.is_err());
        assert!(right.chat_seal(&a, "other", &msg).is_err());
        // Missing daemon metadata must not make a local alias a trusted binding.
        right
            .state
            .lock()
            .set_networks(&json!({"networks":[{"config_id":"net_right"}]}));
        assert!(right.chat_seal(&a, "net_right", &msg).is_err());
    }

    #[tokio::test]
    async fn presence_to_chat_directory_needs_no_connection_or_grant() {
        let sender = "a".repeat(52);
        let a = device(&sender);
        let b = device(&"b".repeat(52));
        let profile: NodeProfile =
            serde_json::from_value(json!({"node":sender,"label":"PC","fleet_name":"Studio"}))
                .unwrap();
        let payload = a.chat_presence(&profile, "shared").unwrap();
        let local = a.fleet_network_id().unwrap();
        assert!(a
            .chat_presence(&profile, &local)
            .unwrap()
            .get("chat_fleet")
            .is_none());
        assert!(a
            .chat_presence(&profile, "ams-direct-test")
            .unwrap()
            .get("chat_fleet")
            .is_none());
        let _: NodeProfile = serde_json::from_value(payload.clone()).unwrap();
        let cert = serde_json::from_value(payload["chat_fleet"].clone()).unwrap();
        b.chat
            .visible
            .lock()
            .observe(&sender, "shared", Some(cert), "Studio".into());
        let list = json!({"action":"list"});
        let chat = b.chat_action(&list).await.unwrap();
        assert_eq!(chat["visible"][0]["key"], sender);
        assert!(chat["visible"][0]["thread"]
            .as_str()
            .unwrap()
            .starts_with(PREFIX));
        assert!(!b.fleet_authorized.lock().contains(&sender));
        assert!(b.shares.snapshots().is_empty());
        b.retain_chat_routes(&[]);
        assert_eq!(b.chat_action(&list).await.unwrap()["visible"], json!([]));
        assert!(b
            .chat_action(
                &json!({"action":"send","thread":chat["visible"][0]["thread"],"text":"Test"})
            )
            .await
            .is_err());
    }

    #[test]
    fn identity_is_bound_to_transport_peer_and_not_a_display_name() {
        let cert = proof("fleet", "desk");
        assert!(cert.verified("desk"));
        assert!(!cert.verified("other"));
        assert_eq!(cert.key, proof("fleet", "phone").key);
        assert_ne!(cert.key, proof("other", "desk").key);
        assert!(!single("phone").verified("desk"));
        assert!(single("desk").verified("desk"));
        assert!(!ordinary("ams-direct-id"));
        assert!(!ordinary("amsclaim-code"));
        let mut visible = Visible::default();
        assert!(visible.observe("desk", "public", Some(cert.clone()), "Studio".into()));
        assert!(!visible.observe("desk", "public", Some(cert.clone()), "Studio".into()));
        assert!(!visible.observe("other", "public", Some(cert), "Studio".into()));
        assert!(visible.observe("desk", "public", None, "Studio".into()));
        assert!(visible.peers.is_empty());
    }

    #[test]
    fn visible_fleets_chat_without_links_and_sync_only_with_signed_siblings() {
        let mut a = book("a", &[("sibling", OWN)]);
        let mut b = book("b", &[("b2", OWN)]);
        a.mesh_id = Some(proof("home", "a").key);
        b.mesh_id = Some(proof("studio", "b").key);
        let mut visible = Visible::default();
        for (key, device) in [
            ("studio", "b"),
            ("studio", "b2"),
            ("other", "c"),
            ("home", "a"),
        ] {
            assert!(visible.observe(device, "public", Some(proof(key, device)), "Studio".into()));
        }
        let paths = live_paths::LivePaths::default();
        visible.add_routes(&mut a, &["unrelated".into()], &HashMap::new(), &paths);
        assert!(a.mesh_contacts().is_empty());
        visible.add_routes(&mut a, &["public".into()], &HashMap::new(), &paths);
        visible.add_routes(&mut b, &["public".into()], &HashMap::new(), &paths);
        let thread = a.peers["b"].thread.clone();
        assert_eq!(thread, b.peers["a"].thread);
        assert_eq!(thread, a.peers["b2"].thread);
        assert_ne!(thread, a.peers["c"].thread);
        let mut msg = line(42, "a");
        msg.thread = thread.clone();
        let mut db = database();
        assert!(store(&mut db, &a, &msg, "a").unwrap());
        assert!(pending(&db, &a, "c").unwrap().is_empty());
        assert_eq!(pending(&db, &a, "sibling").unwrap().len(), 1);
        assert_eq!(pending(&db, &a, "b2").unwrap().len(), 1);
        let lines = pending(&db, &a, "b").unwrap();
        let receipt = receive_lines(&mut db, &b, "a", &b.peers["a"], lines).unwrap();
        assert_eq!(receipt.saved, vec![msg.id.clone()]);
        let mut offline = book("b2", &[("b", OWN)]);
        offline.mesh_id = b.mesh_id.clone();
        assert!(!offline.allowed(&thread));
        let backup = pending(&db, &b, "b2").unwrap();
        assert_eq!(
            receive_lines(&mut db, &offline, "b", &offline.peers["b"], backup)
                .unwrap()
                .saved
                .len(),
            1
        );
        assert!(!b.validate("c", &b.peers["c"], &mut msg, None));
        msg.thread = OWN.into();
        assert!(!b.validate("a", &b.peers["a"], &mut msg, None));
        let mut linked = book("a", &[("b", "fleet:direct")]);
        linked.mesh_id = a.mesh_id;
        visible.add_routes(&mut linked, &["public".into()], &HashMap::new(), &paths);
        assert_eq!(linked.peers["b"].thread, "fleet:direct");
    }

    #[test]
    fn a_saved_solo_link_does_not_hide_the_peers_new_fleet() {
        let mut visible = Visible::default();
        let mut paths = live_paths::LivePaths::default();
        let mut joined = vec!["ams-direct-old".into(), "stale".into(), "studio".into()];
        let preferred = HashMap::from([("b".into(), "stale".into())]);
        let remote = proof("new fleet", "b");
        for network in ["stale", "studio"] {
            visible.observe("b", network, Some(remote.clone()), "Browser".into());
        }
        let choose = |paths: &live_paths::LivePaths, joined: &[String], own: bool| {
            let mut b = book("a", &[("b", if own { OWN } else { "fleet:old" })]);
            b.mesh_id = Some(proof("home", "a").key);
            if !own {
                b.peers.get_mut("b").unwrap().network = "ams-direct-old".into();
            }
            visible.add_routes(&mut b, joined, &preferred, paths);
            b
        };
        assert_eq!(
            choose(&paths, &joined, false).peers["b"].thread,
            "fleet:old"
        );
        paths.set("studio", "b", true);
        let b = choose(&paths, &joined, false);
        assert_eq!(b.peers["b"].network, "studio");
        assert_eq!(
            b.peers["b"].thread,
            pair(b.mesh_id.as_deref().unwrap(), &remote.key)
        );
        assert_eq!(b.mesh_contacts()[0]["insteadOf"], "fleet:old");
        assert!(b.archive_allowed("fleet:old"));
        let mut old = line(1, "a");
        old.thread = "fleet:old".into();
        assert!(!b.recipients(&old).contains(&"b".into()));
        assert_eq!(choose(&paths, &joined, true).peers["b"].thread, OWN);
        paths.set("ams-direct-old", "b", true);
        assert_eq!(
            choose(&paths, &joined, false).peers["b"].thread,
            "fleet:old"
        );
        paths.set("ams-direct-old", "b", false);
        assert_eq!(choose(&paths, &joined, false).peers["b"].network, "studio");
        joined.pop();
        assert_eq!(
            choose(&paths, &joined, false).peers["b"].thread,
            "fleet:old"
        );
    }
}

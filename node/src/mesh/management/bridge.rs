//! Grant transport. The manager mesh carries control requests between exactly
//! two pinned devices. It is never a fleet join, a share or a Support grant.
use super::*;
use allmystuff_cec_protocol::support_id_from_device;
use sha2::{Digest, Sha256};

const BRIDGE: &str = "ams-mgr-";
pub(super) const DEVICE: &str = "ams-use-";
pub(in crate::mesh) fn reserved(id: &str) -> bool {
    bridge(id) || id.strip_prefix(DEVICE).is_some_and(valid_id)
}
pub(in crate::mesh) fn bridge(id: &str) -> bool {
    id.strip_prefix(BRIDGE).is_some_and(valid_id)
}

#[derive(Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub(super) enum Mode {
    #[default]
    On,
    Off,
    Deleted,
}

pub(super) fn room(prefix: &str, id: &str) -> String {
    let hash = Sha256::digest(format!("{prefix}{id}").as_bytes());
    format!("{prefix}{}", URL_SAFE_NO_PAD.encode(&hash[..24]))
}

impl Link {
    pub(super) fn network(&self) -> String {
        room(BRIDGE, self.pin.epoch.as_deref().unwrap_or(&self.id))
    }
}

impl Book {
    fn bridges(&self) -> HashMap<String, String> {
        let mut active = self.roster.routes(self);
        active.extend(
            self.grants
                .iter()
                .chain(&self.destinations)
                .filter(|l| {
                    l.moving.is_none()
                        && l.bridge == Mode::On
                        && valid_id(&l.id)
                        && l.contact.valid()
                })
                .map(|l| (l.network(), l.contact.peer.clone())),
        );
        active
    }

    pub(super) fn set_bridge(
        &mut self,
        id: &str,
        state: Mode,
        number: Option<String>,
    ) -> Result<(), String> {
        let link = self
            .grants
            .iter_mut()
            .chain(&mut self.destinations)
            .find(|l| l.id == id)
            .ok_or(STALE)?;
        if link.bridge == Mode::Deleted
            && (state != Mode::On
                || crate::cec::number_digits(number.as_deref().unwrap_or_default())
                    != support_id_from_device(&link.contact.peer))
        {
            return Err("Enter the linked device’s Connect Number to restore its mesh.".into());
        }
        link.bridge = state;
        Ok(())
    }
}

impl Mesh {
    pub(in crate::mesh) fn manager_mesh_peer(&self, net: &str, peer: &str) -> bool {
        if bridge(net) {
            self.management
                .bridges
                .lock()
                .get(net)
                .is_some_and(|p| p == pubkey_part(peer))
        } else {
            self.management.access.permits(net, pubkey_part(peer))
        }
    }

    pub(super) async fn join_manager_room(
        self: &Arc<Self>,
        network: &str,
        label: &str,
    ) -> Result<(), String> {
        if !self.state.lock().networks.iter().any(|id| id == network) {
            let config = json!({"id":network,"network_id":network,"label":label,"kind":"silent",
                "auto_approve":true,"signaling":{"strategy":"nostr","mdns":true}});
            self.cec_join_silent(network, config).await?;
        }
        Ok(())
    }

    pub(super) async fn dial_manager(
        &self,
        network: &str,
        peer: &str,
        pin: bool,
    ) -> Result<(), String> {
        let r = self
            .client
            .request(&Request::NetworkConnectPeer {
                network: network.into(),
                peer: peer.into(),
                pin,
                wait_ms: 0,
            })
            .await
            .map_err(|e| e.to_string())?;
        if !r.ok {
            return Err(r
                .error
                .unwrap_or_else(|| "Couldn’t start the manager connection".into()));
        }
        Ok(())
    }

    pub(super) async fn remove_manager_room(
        self: &Arc<Self>,
        network: String,
    ) -> Result<(), String> {
        if !reserved(&network) || !self.state.lock().networks.contains(&network) {
            return Ok(());
        }
        let r = self
            .client
            .request(&Request::NetworkRemove {
                network,
                purge: true,
            })
            .await
            .map_err(|e| e.to_string())?;
        if !r.ok {
            return Err(r
                .error
                .unwrap_or_else(|| "Couldn’t remove the manager mesh".into()));
        }
        self.sync_networks().await;
        Ok(())
    }

    // Serialize daemon changes with one another, not with a remote request.
    // Clear admission first even if the daemon is temporarily unreachable.
    pub(in crate::mesh) async fn restore_manager_bridges(self: &Arc<Self>) -> Result<(), String> {
        let _lock = self.management.networks.lock().await;
        let book = match self.manager_home() {
            Ok(home) => {
                let Ok(book) = load(&home) else {
                    self.management.bridges.lock().clear();
                    return Err("Couldn't read manager settings".into());
                };
                if let Err(err) = self.reconcile_manager_shares(&home, &book) {
                    tracing::warn!("Cannot update external share retirements: {err}");
                }
                book
            }
            Err(_) => Book::default(),
        };
        *self.management.withdrawals.lock() = book.roster.pending_peers();
        let active = book.bridges();
        *self.management.bridges.lock() = active.clone();
        let current = self.state.lock().networks.clone();
        let mut failure = None;
        for network in current {
            if reserved(&network)
                && !active.contains_key(&network)
                && !self.management.access.has_room(&network)
            {
                if let Err(e) = self.remove_manager_room(network).await {
                    failure = Some(e);
                }
            }
        }
        // Host only the numbered listener, never publish a new directory entry
        // or approve a Support session as a side effect of a management link.
        if !book.grants.is_empty() || book.destinations.iter().any(|l| l.pin.previous.is_some()) {
            if let Err(e) = self.manager_listen().await {
                failure = Some(e);
            }
        }
        for (network, peer) in active {
            if let Err(e) = self
                .join_manager_room(&network, "Fleet manager bridge")
                .await
            {
                failure = Some(e);
            } else if book.destinations.iter().any(|l| l.network() == network)
                || book.roster.dial(&network, &peer)
            {
                if let Err(e) = self.dial_manager(&network, &peer, true).await {
                    failure = Some(e);
                }
            }
        }
        failure.map_or(Ok(()), Err)
    }

    pub(super) async fn manager_listen(self: &Arc<Self>) -> Result<(), String> {
        let number = support_id_from_device(&self.manager_home()?.peer);
        let (network, config) = crate::cec::session_network_config(&number);
        if !self.state.lock().networks.contains(&network) {
            self.cec_join_silent(&network, config).await?;
        }
        Ok(())
    }

    pub(super) async fn send_manager_request(
        self: &Arc<Self>,
        peer: &str,
        packet: &Packet,
        rx: oneshot::Receiver<Answer>,
        timeout: Duration,
    ) -> Answer {
        let Packet::Ask { body, .. } = packet else {
            return Err(DENIED.into());
        };
        if let RequestBody::Delivery { id, .. } = body {
            let home = self.manager_home()?;
            let net = load(&home)?
                .grants
                .iter()
                .find(|l| l.id == *id && l.contact.peer == peer && l.active_delivery())
                .ok_or(STALE)?
                .network();
            if !self.manager_mesh_peer(&net, peer)
                || !self.send_management(&net, peer, packet).await?
            {
                return Err(NO_LIVE.into());
            }
            return tokio::time::timeout(timeout, rx)
                .await
                .map_err(|_| NO_LIVE.to_string())?
                .map_err(|_| NO_LIVE.to_string())?;
        }
        let external = matches!(
            body,
            RequestBody::Pair { .. } | RequestBody::Forward { .. } | RequestBody::Rebind { .. }
        );
        // Host invitations and local handoff steps require the closed fleet.
        // If that peer is sighted but has no active channel yet, let the
        // same-fleet reliable path below establish it before giving up.
        let mut networks = if matches!(
            body,
            RequestBody::Host { .. }
                | RequestBody::Handoff { .. }
                | RequestBody::ProxyClaim { .. }
                | RequestBody::SharePolicy { .. }
                | RequestBody::RosterLocal { .. }
        ) {
            vec![self.fleet_network_id().ok_or(STALE)?]
        } else {
            let mut candidates = self.peer_network_candidates(peer);
            candidates.retain(|n| !reserved(n) && !crate::cec::is_cec_network(n));
            candidates
        };
        let bridge = match body {
            // The handoff retires the old bridge *before* the completion
            // reply. Use a shared route or the pinned peer's normal numbered
            // rendezvous for the outer RPC so that its reply survives repin.
            RequestBody::Forward {
                task: Task::Relocate { .. },
                ..
            } => None,
            RequestBody::Forward { id, .. } => Some(id),
            RequestBody::Rebind {
                update,
                retry: false,
                ..
            } => Some(&update.id),
            _ => None,
        };
        if let Some(id) = bridge {
            let book = load(&self.manager_home()?)?;
            let net = book
                .destinations
                .iter()
                .chain(&book.grants)
                .find(|l| l.id == *id && l.contact.peer == peer)
                .ok_or(STALE)?
                .network();
            if self.manager_mesh_peer(&net, peer) {
                networks.insert(0, net);
            }
        }
        if let RequestBody::ReadRoster { token, .. } = body {
            let net = room(BRIDGE, &format!("roster/{token}/{peer}"));
            if self.manager_mesh_peer(&net, peer) {
                networks.insert(0, net);
            }
        }
        let timed_out =
            || "No reply. Check both devices and refresh before trying again.".to_string();
        if matches!(body, RequestBody::End { .. }) {
            // A KVM receives management commands only over its closed fleet.
            // Prefer that existing route over any other mesh we share with it.
            if let Some(fleet) = self.fleet_network_id() {
                networks.sort_by_key(|net| *net != fleet);
            }
            for (net, p) in self.management.bridges.lock().iter() {
                if p == peer {
                    networks.insert(0, net.clone());
                }
            }
        }
        let wait = async { rx.await.map_err(|_| "Manager disconnected".to_string())? };
        // A dispatched mutation is never replayed on another transport, even
        // on timeout. ChannelSendTo reports whether a session accepted it.
        for network in networks {
            if self.send_management(&network, peer, packet).await? {
                return tokio::time::timeout(timeout, wait)
                    .await
                    .map_err(|_| timed_out())?;
            }
        }
        if matches!(body, RequestBody::End { .. }) {
            // Best-effort cancellation on live links only. A lost link is
            // handled by the lease deadline, never by dialing an outsider
            // on our closed fleet network.
            return Err(STALE.into());
        }
        if matches!(
            body,
            RequestBody::ReadRoster { .. }
                | RequestBody::SharePolicy { .. }
                | RequestBody::RosterLocal {
                    op: roster::Local::Confirm { .. }
                }
        ) {
            return Err(NO_LIVE.into());
        }
        if !external {
            let network = self.fleet_network_id().ok_or(STALE)?;
            return self
                .reliable_management(&network, peer, packet, wait, timeout)
                .await;
        }
        if let RequestBody::Forward { id, task, .. } = body {
            if matches!(task, Task::Probe) {
                return Err(NO_LIVE.into());
            }
            let link = load(&self.manager_home()?)?
                .destinations
                .into_iter()
                .find(|l| l.id == *id && l.contact.peer == peer)
                .ok_or(STALE)?;
            if link.bridge == Mode::Deleted {
                return Err(
                    "Restore this bridge with the linked device’s Connect Number first.".into(),
                );
            }
        }
        // Derive the rendezvous from the authenticated ID. A number collision
        // can never redirect a request to another public key.
        let (network, config) = crate::cec::session_network_config(&support_id_from_device(peer));
        let _hold = self.management.intros.lock().await;
        if !self.state.lock().networks.contains(&network) {
            self.cec_join_silent(&network, config).await?;
        }
        let result = self
            .reliable_management(&network, peer, packet, wait, timeout)
            .await;
        self.release_intro(peer).await;
        result
    }

    async fn reliable_management(
        &self,
        network: &str,
        peer: &str,
        packet: &Packet,
        wait: impl std::future::Future<Output = Answer>,
        timeout: Duration,
    ) -> Answer {
        self.dial_manager(network, peer, false).await?;
        let request = Request::ChannelSendReliable {
            network: network.into(),
            channel: CHANNEL.into(),
            peer: peer.into(),
            payload: serde_json::to_value(packet).map_err(|_| STALE)?,
            ttl_ms: 8500,
        };
        let r = self
            .client
            .request_with_timeout(&request, Duration::from_secs(10))
            .await
            .map_err(|e| e.to_string())?;
        if !r.ok {
            return Err("Couldn’t reach the linked device. Check that it’s online.".into());
        }
        tokio::time::timeout(timeout, wait)
            .await
            .map_err(|_| "No reply. Refresh before trying again.")?
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn book() -> Book {
        let mut book = Book::default();
        book.grants.push(Link {
            id: random_id().unwrap(),
            contact: Contact {
                peer: "a".repeat(52),
                fleet: "b".repeat(64),
                name: "Alex".into(),
            },
            issuer: "owner".into(),
            include: true,
            bridge: Mode::On,
            device_access: true,
            pin: Pin::default(),
            moving: None,
        });
        book
    }

    #[test]
    fn bridge_controls_do_not_change_the_manager_grant() {
        let mut book = book();
        let id = book.grants[0].id.clone();
        let network = book.grants[0].network();
        assert!(bridge(&network));
        assert!(!reserved("ams-mgr-office"));
        assert!(!reserved("ams-use-work"));
        assert!(reserved(&room(DEVICE, &id)));
        assert!(!network.contains(&id));
        assert_ne!(network, room(DEVICE, &id));
        assert_eq!(book.bridges()[&network], "a".repeat(52));
        book.set_bridge(&id, Mode::Off, None).unwrap();
        assert!(book.bridges().is_empty());
        book.set_bridge(&id, Mode::On, None).unwrap();
        assert!(book.bridges().contains_key(&network));
        book.set_bridge(&id, Mode::Deleted, None).unwrap();
        let mut restored: Book =
            serde_json::from_slice(&serde_json::to_vec(&book).unwrap()).unwrap();
        assert!(restored.bridges().is_empty());
        assert!(restored.grants[0].include);
        assert!(restored
            .set_bridge(&id, Mode::On, Some("invalid".into()))
            .is_err());
        assert!(restored.set_bridge(&id, Mode::Off, None).is_err());
        let number = support_id_from_device(&restored.grants[0].contact.peer);
        restored.set_bridge(&id, Mode::On, Some(number)).unwrap();
        assert!(restored.bridges().contains_key(&network));
        restored.grants.clear();
        assert!(restored.set_bridge(&id, Mode::On, None).is_err());
        assert!(restored.bridges().is_empty());
    }
}

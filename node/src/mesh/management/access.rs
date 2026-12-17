//! Device use is a short lease, separate from trust, membership and sharing.
//! Each renewal follows the original authenticated chain and rechecks roles.
use super::*;

const LEASE: Duration = Duration::from_secs(55);
const RENEW: Duration = Duration::from_secs(30);
const IDLE: Duration = Duration::from_secs(300);

#[derive(Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub(super) struct Access {
    pub(super) actor: String,
    device: String,
    destination: String,
    session: String,
}
impl Access {
    fn valid(&self) -> bool {
        valid_id(&self.session)
            && self.actor != self.device
            && [&self.actor, &self.device].iter().all(|s| {
                s.len() == 52
                    && s.bytes()
                        .all(|v| v.is_ascii_lowercase() || (b'2'..=b'7').contains(&v))
            })
            && self.destination.len() == 64
            && self.destination.bytes().all(|c| c.is_ascii_hexdigit())
    }
    fn room(&self) -> String {
        bridge::room(bridge::DEVICE, &self.session)
    }
}

#[derive(Clone, PartialEq, Eq)]
struct Endpoint {
    peer: String,
    hosting: bool,
}
struct Lease {
    access: Access,
    last: Instant,
    endpoint: Option<Endpoint>,
    links: HashSet<String>,
    neighbors: HashSet<String>,
    delegating: bool,
    via_kvm: bool,
}

#[derive(Default)]
pub(in crate::mesh) struct Sessions {
    live: Mutex<HashMap<String, Lease>>,
    ended: Mutex<HashMap<String, Instant>>,
}

impl Sessions {
    // Reuse of a session must never retarget a different device or actor.
    fn track(
        &self,
        a: &Access,
        link: &str,
        peers: &[&str],
        endpoint: Option<Endpoint>,
    ) -> Result<(), String> {
        if !a.valid() {
            return Err(DENIED.into());
        }
        let mut sessions = self.live.lock();
        // A renewal already in flight when the operator disconnects must
        // never reopen a closed session. Keep a bounded replay window.
        let mut ended = self.ended.lock();
        ended.retain(|_, t| t.elapsed() < LEASE * 2);
        if ended.len() >= 1024 || ended.contains_key(&a.session) {
            return Err(STALE.into());
        }
        if sessions.len() >= MAX_LINKS && !sessions.contains_key(&a.session) {
            return Err("Too many active managed devices".into());
        }
        let l = sessions.entry(a.session.clone()).or_insert_with(|| Lease {
            access: a.clone(),
            last: Instant::now(),
            endpoint: None,
            links: HashSet::new(),
            neighbors: HashSet::new(),
            delegating: false,
            via_kvm: false,
        });
        if l.last.elapsed() >= LEASE
            || &l.access != a
            || (l.delegating && endpoint.is_some())
            || (endpoint.is_some() && l.endpoint.is_some() && l.endpoint != endpoint)
        {
            return Err(DENIED.into());
        }
        if endpoint.is_some() {
            l.endpoint = endpoint;
        }
        if !link.is_empty() {
            l.links.insert(link.to_string());
        }
        l.neighbors.extend(peers.iter().map(|p| p.to_string()));
        l.last = Instant::now();
        Ok(())
    }
    pub(super) fn relay(
        &self,
        task: &Task,
        id: &str,
        from: &str,
        next: &str,
    ) -> Result<(), String> {
        if let Task::Access { access } = task {
            self.track(access, id, &[from, next], None)?;
        }
        Ok(())
    }
    fn delegate_time(&self, a: &Access) -> Duration {
        self.live
            .lock()
            .get(&a.session)
            .filter(|l| l.delegating && l.access == *a)
            .map(|l| LEASE.saturating_sub(l.last.elapsed()))
            .unwrap_or_default()
    }
    fn endpoint(&self, peer: &str, hosting: bool) -> Option<Access> {
        self.live
            .lock()
            .values()
            .find(|l| {
                l.last.elapsed() < LEASE
                    && l.endpoint
                        .as_ref()
                        .is_some_and(|ep| ep.hosting == hosting && ep.peer == pubkey_part(peer))
            })
            .map(|l| l.access.clone())
    }
    pub(in crate::mesh) fn authorized(&self, peer: &str) -> bool {
        self.live.lock().values().any(|l| {
            l.last.elapsed() < LEASE
                && l.endpoint
                    .as_ref()
                    .is_some_and(|ep| ep.hosting && ep.peer == pubkey_part(peer))
        })
    }
    pub(in crate::mesh) fn snapshot(&self) -> Value {
        let sessions = self.live.lock();
        let ids: Vec<_> = sessions
            .values()
            .filter(|l| l.last.elapsed() < LEASE)
            .filter_map(|l| {
                l.endpoint
                    .as_ref()
                    .filter(|ep| !ep.hosting)
                    .map(|ep| &ep.peer)
            })
            .collect();
        json!(ids)
    }
    pub(super) fn permits(&self, net: &str, peer: &str) -> bool {
        self.live.lock().values().any(|l| {
            l.last.elapsed() < LEASE
                && l.endpoint.as_ref().is_some_and(|ep| ep.peer == peer)
                && l.access.room() == net
        })
    }
    pub(super) fn has_room(&self, net: &str) -> bool {
        self.live
            .lock()
            .values()
            .any(|l| l.endpoint.is_some() && l.last.elapsed() < LEASE && l.access.room() == net)
    }
}

fn validate_kvm_host(
    home: &Contact,
    roles: &Roles,
    signer: &str,
    issuer: &str,
    a: &Access,
    attached: Option<&str>,
) -> Result<(), String> {
    manager(roles, signer)?;
    if !a.valid()
        || a.destination != home.fleet
        || role(roles, issuer) != Some("owner")
        || role(roles, &home.peer).is_none()
        || role(roles, &a.device).is_none()
        || a.device == home.peer
        || !attached.is_some_and(|pc| same_node(pc, &home.peer))
    {
        return Err(DENIED.into());
    }
    Ok(())
}

fn kvm_grant(a: &Access, remaining: Duration) -> ControlMessage {
    ControlMessage::App(AppControl::KvmSupportGrant {
        technician: a.actor.clone(),
        expires_in: remaining.as_secs().min(CEC_KVM_SUPPORT_LEASE_SECS),
    })
}

impl Mesh {
    async fn install_endpoint(
        self: &Arc<Self>,
        a: &Access,
        hosting: bool,
        neighbor: &str,
    ) -> Answer {
        let peer = if hosting { &a.actor } else { &a.device };
        let network = a.room();
        let _guard = self.management.networks.lock().await;
        let existing = self.management.access.permits(&network, peer);
        self.management.access.track(
            a,
            "",
            &[neighbor],
            Some(Endpoint {
                peer: peer.clone(),
                hosting,
            }),
        )?;
        if !existing {
            let result = async {
                self.join_manager_room(&network, "Managed device session")
                    .await?;
                if !hosting {
                    self.dial_manager(&network, peer, false).await?;
                }
                Ok::<(), String>(())
            }
            .await;
            if let Err(e) = result {
                drop(_guard);
                let _ = self.end_access("", &a.session).await;
                return Err(e);
            }
            self.emit_snapshot();
        }
        Ok(Value::Null)
    }

    pub(super) async fn accept_access(
        self: &Arc<Self>,
        home: &Contact,
        signer: &str,
        issuer: &str,
        a: Access,
    ) -> Answer {
        if a.device != home.peer || a.destination != home.fleet || !a.valid() {
            return Err(DENIED.into());
        }
        let roles = self.signed_roles(home).await?;
        manager(&roles, signer)?;
        if role(&roles, issuer) != Some("owner") || role(&roles, &home.peer).is_none() {
            return Err(DENIED.into());
        }
        self.install_endpoint(&a, true, signer).await
    }

    // Firmware already accepts short, renewable KVM grants from exactly
    // the PC it is wired to. This path never makes the requester a member
    // or gives it access to the intermediary PC.
    pub(super) async fn host_kvm(
        self: &Arc<Self>,
        home: &Contact,
        signer: &str,
        issuer: &str,
        a: Access,
    ) -> Answer {
        let roles = self.signed_roles(home).await?;
        let attached = self.kvm_attached_to(&a.device);
        validate_kvm_host(home, &roles, signer, issuer, &a, attached.as_deref())?;
        let access = &self.management.access;
        access.track(&a, "", &[signer], None)?;
        let new = {
            let mut sessions = access.live.lock();
            let lease = sessions.get_mut(&a.session).ok_or(STALE)?;
            if lease.endpoint.is_some() {
                return Err(DENIED.into());
            }
            let new = !lease.delegating;
            lease.delegating = true;
            new
        };
        if new {
            let message = kvm_grant(&a, LEASE);
            if let Err(error) = self
                .send_control_reliable(&a.device, &message, CEC_KVM_DISCOVERY_TTL)
                .await
            {
                let _ = self.end_access("", &a.session).await;
                return Err(error);
            }
            let mesh = self.clone();
            crate::spawn(async move {
                // Stay inside the appliance's 15-second lease. Keep the
                // fleet-to-fleet renewal at its normal 30-second cadence.
                loop {
                    tokio::time::sleep(Duration::from_secs(8)).await;
                    let remaining = mesh.management.access.delegate_time(&a);
                    if remaining.as_secs() == 0 {
                        return;
                    }
                    if mesh.manager_home().ok().is_none_or(|now| {
                        now.fleet != a.destination
                            || !mesh
                                .kvm_attached_to(&a.device)
                                .is_some_and(|pc| same_node(&pc, &now.peer))
                    }) {
                        let _ = mesh.end_access("", &a.session).await;
                        return;
                    }
                    let _ = mesh
                        .send_control(&a.device, &kvm_grant(&a, remaining))
                        .await;
                }
            });
        }
        Ok(json!({"kvm_host":home.peer}))
    }

    pub(super) async fn issue_access(
        self: &Arc<Self>,
        home: &Contact,
        link: &Link,
        roles: &Roles,
        a: Access,
    ) -> Answer {
        if a.destination != home.fleet
            || !a.valid()
            || !matches!(
                role(roles, &a.device),
                Some("owner" | "controller" | "member")
            )
        {
            return Err("Choose a current member of this fleet.".into());
        }
        if let Some(pc) = self.kvm_attached_to(&a.device) {
            let pc = pubkey_part(&pc).to_string();
            if role(roles, &pc).is_none() || pc == a.device {
                return Err("The attached computer must be in the managed fleet.".into());
            }
            self.management
                .access
                .track(&a, &link.id, &[&link.contact.peer, &pc], None)?;
            if pc == home.peer {
                return self.host_kvm(home, &home.peer, &link.issuer, a).await;
            }
            return self
                .call_manager(
                    &pc,
                    RequestBody::KvmHost {
                        access: a,
                        issuer: link.issuer.clone(),
                    },
                )
                .await
                .map_err(|e| {
                    format!("Check that the attached computer is online and up to date. {e}")
                });
        }
        self.management
            .access
            .track(&a, &link.id, &[&link.contact.peer, &a.device], None)?;
        if a.device == home.peer {
            self.install_endpoint(&a, true, &link.contact.peer).await
        } else {
            let target = a.device.clone();
            self.call_manager(
                &target,
                RequestBody::Host {
                    access: a,
                    issuer: link.issuer.clone(),
                },
            )
            .await
        }
    }

    async fn renew_access(self: &Arc<Self>, gateway: &str, route: &[String], a: &Access) -> Answer {
        let home = self.manager_home()?;
        if a.actor != home.peer || a.destination == home.fleet || !a.valid() {
            return Err(DENIED.into());
        }
        check_path(&home.fleet, &[], route)?;
        let body = RequestBody::Start {
            fleet: home.fleet.clone(),
            route: route.to_vec(),
            task: Task::Access { access: a.clone() },
        };
        let result = if gateway == home.peer {
            self.answer_management(gateway, body).await?
        } else {
            manager(&self.manager_roles(&home).await?, gateway)?;
            self.call_manager(gateway, body).await?
        };
        if let Some(host) = result["kvm_host"].as_str() {
            // The appliance uses its existing mesh channel, never the
            // intermediary's managed desktop session.
            if !self
                .kvm_attached_to(&a.device)
                .is_some_and(|pc| same_node(&pc, host))
            {
                return Err("The attached KVM must be visible on a shared mesh.".into());
            }
            let access = &self.management.access;
            access.track(
                a,
                "",
                &[gateway],
                Some(Endpoint {
                    peer: a.device.clone(),
                    hosting: false,
                }),
            )?;
            let first = {
                let mut sessions = access.live.lock();
                let lease = sessions.get_mut(&a.session).ok_or(STALE)?;
                let first = !lease.via_kvm;
                lease.via_kvm = true;
                first
            };
            if first {
                self.emit_snapshot();
            }
            return Ok(Value::Null);
        }
        self.install_endpoint(a, false, gateway).await
    }

    pub(super) async fn connect_managed(
        self: &Arc<Self>,
        gateway: String,
        route: Vec<String>,
        destination: String,
        device: String,
    ) -> Answer {
        if self.management.access.endpoint(&device, false).is_some() {
            return Err("Already connected to this device".into());
        }
        let a = Access {
            actor: self.manager_home()?.peer,
            device,
            destination,
            session: random_id()?,
        };
        let gateway = pubkey_part(&gateway).to_string();
        if let Err(e) = self.renew_access(&gateway, &route, &a).await {
            let _ = self.end_access("", &a.session).await;
            return Err(e);
        }
        let mesh = self.clone();
        crate::spawn(async move {
            let mut last = Instant::now();
            loop {
                tokio::time::sleep(RENEW).await;
                if !mesh.management.access.permits(&a.room(), &a.device) {
                    return;
                }
                if mesh.state.lock().session.as_ref().is_some_and(|s| {
                    s.routes()
                        .any(|r| r.is_active() && same_node(r.peer.as_str(), &a.device))
                }) {
                    last = Instant::now();
                }
                if last.elapsed() >= IDLE || mesh.renew_access(&gateway, &route, &a).await.is_err()
                {
                    let _ = mesh.end_access("", &a.session).await;
                    return;
                }
            }
        });
        Ok(Value::Null)
    }

    pub(super) async fn disconnect_managed(self: &Arc<Self>, device: &str) -> Answer {
        let a = self
            .management
            .access
            .endpoint(device, false)
            .ok_or(STALE)?;
        self.end_access("", &a.session).await
    }

    pub(super) async fn close_link_sessions(self: &Arc<Self>, link: &str) {
        let ids: Vec<_> = self
            .management
            .access
            .live
            .lock()
            .iter()
            .filter(|(_, l)| l.links.contains(link))
            .map(|(id, _)| id.clone())
            .collect();
        for id in ids {
            let _ = self.end_access("", &id).await;
        }
    }

    pub(in crate::mesh) fn expire_managed(self: &Arc<Self>) {
        let expired: Vec<_> = self
            .management
            .access
            .live
            .lock()
            .iter()
            .filter(|(_, l)| l.last.elapsed() >= LEASE)
            .map(|(id, _)| id.clone())
            .collect();
        for id in expired {
            let mesh = self.clone();
            crate::spawn(async move {
                let _ = mesh.end_access("", &id).await;
            });
        }
    }

    pub(super) async fn end_access(self: &Arc<Self>, from: &str, id: &str) -> Answer {
        let lease = {
            let mut sessions = self.management.access.live.lock();
            if !from.is_empty() && !sessions.get(id).is_some_and(|l| l.neighbors.contains(from)) {
                return Err(DENIED.into());
            }
            let removed = sessions.remove(id).ok_or(STALE)?;
            self.management
                .access
                .ended
                .lock()
                .insert(id.to_string(), Instant::now());
            removed
        };
        // Relay invalidation along the verified route. If a link has already
        // failed, the host still expires its grant without a renewal.
        for peer in lease.neighbors {
            if peer == from || self.local_node_id().is_some_and(|me| same_node(&me, &peer)) {
                continue;
            }
            let mesh = self.clone();
            let session = id.to_string();
            crate::spawn(async move {
                let _ = mesh.call_manager(&peer, RequestBody::End { session }).await;
            });
        }
        if let Some(endpoint) = lease.endpoint {
            let peer = endpoint.peer;
            self.emit_snapshot();
            if !self.management.access.authorized(&peer)
                && self.management.access.endpoint(&peer, false).is_none()
            {
                let routes: Vec<_> = self
                    .state
                    .lock()
                    .session
                    .as_ref()
                    .map(|s| {
                        s.routes()
                            .filter(|r| {
                                same_node(&peer, r.peer.as_str())
                                    && cec_sweep_route_is_live(&r.state)
                            })
                            .map(|r| r.route.id.clone())
                            .collect()
                    })
                    .unwrap_or_default();
                for route in routes {
                    let _ = self.disconnect(route).await;
                }
            }
            let _lock = self.management.networks.lock().await;
            if !lease.via_kvm {
                self.remove_manager_room(lease.access.room()).await?;
            }
        }
        Ok(Value::Null)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mesh::tests::NoopSink;
    fn access() -> Access {
        Access {
            actor: "a".repeat(52),
            device: "b".repeat(52),
            destination: "c".repeat(64),
            session: random_id().unwrap(),
        }
    }
    #[test]
    fn kvm_access_requires_the_bound_computer_and_appliance_in_the_signed_fleet() {
        let a = access();
        let pc = Contact {
            peer: "d".repeat(52),
            fleet: a.destination.clone(),
            name: "PC".into(),
        };
        let owner = "e".repeat(52);
        let signer = "f".repeat(52);
        let roles = Roles::from([
            (pc.peer.clone(), "member".into()),
            (a.device.clone(), "member".into()),
            (owner.clone(), "owner".into()),
            (signer.clone(), "controller".into()),
        ]);
        let check = |r: &Roles, s: &str, i: &str, binding: Option<&str>| {
            validate_kvm_host(&pc, r, s, i, &a, binding).is_ok()
        };
        assert!(check(&roles, &signer, &owner, Some(&pc.peer)));
        assert!(check(&roles, &owner, &owner, Some(&pc.peer)));
        assert!(!check(&roles, &signer, &owner, None));
        assert!(!check(&roles, &signer, &owner, Some(&owner)));
        assert!(!check(&roles, &pc.peer, &owner, Some(&pc.peer)));
        assert!(!check(&roles, &signer, &signer, Some(&pc.peer)));
        for key in roles.keys() {
            let mut changed = roles.clone();
            changed.remove(key);
            assert!(!check(&changed, &signer, &owner, Some(&pc.peer)));
        }
        let mut moved = pc.clone();
        moved.fleet = "a".repeat(64);
        assert!(validate_kvm_host(&moved, &roles, &signer, &owner, &a, Some(&pc.peer)).is_err());
    }

    #[test]
    fn relaying_kvm_access_never_opens_the_pc_or_outlives_the_session() {
        let a = access();
        let sessions = Sessions::default();
        sessions.track(&a, "link", &["signer"], None).unwrap();
        assert!(sessions.delegate_time(&a).is_zero());
        sessions.live.lock().get_mut(&a.session).unwrap().delegating = true;
        assert!(!sessions.delegate_time(&a).is_zero());
        assert!(sessions
            .track(
                &a,
                "",
                &[],
                Some(Endpoint {
                    peer: a.actor.clone(),
                    hosting: true
                })
            )
            .is_err());
        assert!(!sessions.authorized(&a.actor));
        assert_eq!(sessions.snapshot(), json!([]));
        for (remaining, expected) in [(55, 15), (7, 7)] {
            let ControlMessage::App(AppControl::KvmSupportGrant {
                technician,
                expires_in,
            }) = kvm_grant(&a, Duration::from_secs(remaining))
            else {
                panic!()
            };
            assert_eq!(technician, a.actor);
            assert_eq!(expires_in, expected);
        }
        sessions.live.lock().get_mut(&a.session).unwrap().last = Instant::now() - LEASE;
        assert!(sessions.delegate_time(&a).is_zero());
    }

    #[test]
    fn a_lease_is_directional_and_cannot_be_retargeted() {
        let a = access();
        let sessions = Sessions::default();
        let e = Endpoint {
            peer: a.device.clone(),
            hosting: false,
        };
        sessions
            .track(&a, "link", &["signer"], Some(e.clone()))
            .unwrap();
        assert!(sessions.permits(&a.room(), &a.device));
        assert!(!sessions.permits(&a.room(), &a.actor));
        assert!(!sessions.authorized(&a.actor));
        assert!(!sessions.authorized(&a.device));
        assert_eq!(sessions.snapshot(), json!([a.device]));
        let altered = Access {
            actor: "d".repeat(52),
            ..a.clone()
        };
        assert!(sessions.track(&altered, "link", &[], Some(e)).is_err());
        let invalid = Access {
            actor: a.device.clone(),
            ..a.clone()
        };
        assert!(!invalid.valid());
        assert!(!sessions.permits("unrelated", &a.device));
    }

    #[tokio::test]
    async fn managed_access_opens_control_planes_without_fleet_identity_and_expires() {
        let mut mesh = Mesh::new(Arc::new(ControlClient::new().unwrap()), Arc::new(NoopSink));
        Arc::get_mut(&mut mesh).unwrap().ownership = Arc::new(Ownership::memory());
        let a = access();
        let peer = &a.actor;
        let sessions = &mesh.management.access;
        sessions
            .track(
                &a,
                "grant",
                &[],
                Some(Endpoint {
                    peer: peer.clone(),
                    hosting: true,
                }),
            )
            .unwrap();
        assert!(!mesh.sender_may_control(peer));
        assert!(mesh.sender_may_drive(peer, DrivePlane::Terminal));
        assert!(mesh.sender_may_drive(peer, DrivePlane::Files));
        assert!(mesh.sender_may_drive(peer, DrivePlane::Sites(None)));
        assert!(mesh.sender_may_drive(peer, DrivePlane::Input));
        assert!(mesh.end_access("outsider", &a.session).await.is_err());
        assert!(sessions.authorized(peer));
        sessions.live.lock().get_mut(&a.session).unwrap().last = Instant::now() - LEASE;
        assert!(!sessions.authorized(peer));
        assert!(!sessions.permits(&a.room(), peer));
        assert!(!mesh.sender_may_drive(peer, DrivePlane::Input));
        assert!(sessions.track(&a, "grant", &[], None).is_err());
        sessions.live.lock().get_mut(&a.session).unwrap().last = Instant::now();
        assert!(sessions.authorized(peer));
        mesh.close_link_sessions("grant").await;
        assert!(sessions.track(&a, "grant", &[], None).is_err());
        assert!(!sessions.authorized(peer));
        assert!(!mesh.sender_may_drive(peer, DrivePlane::Terminal));
    }
}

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
        });
        if l.last.elapsed() >= LEASE
            || &l.access != a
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
    pub(in crate::mesh) fn mesh_access_room(&self, peer: &str, hosting: bool) -> Option<String> {
        self.endpoint(peer, hosting).map(|access| access.room())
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
        if gateway == home.peer {
            self.answer_management(gateway, body).await?;
        } else {
            manager(&self.manager_roles(&home).await?, gateway)?;
            self.call_manager(gateway, body).await?;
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
            self.remove_manager_room(lease.access.room()).await?;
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
    // Shared with the NanoKVM, Pro and Go firmware protocol tests.
    #[test]
    fn direct_host_wire_and_room_match_the_appliance() {
        let mut a = access();
        a.session = "0123456789abcdef0123456789abcdef".into();
        a.destination = "435b91653b52e7472304f9e7d0abb64e850fedcd6f3f127e6a13a3c30f5a4b5e".into();
        assert_eq!(a.room(), "ams-use-izstyEf-nSl4HGAPrjVV0_OSnPnKJkn9");
        let nonce = "n".repeat(32);
        let packet = Packet::Ask {
            nonce: nonce.clone(),
            body: RequestBody::Host {
                access: a.clone(),
                issuer: "o".repeat(52),
            },
        };
        assert_eq!(
            serde_json::to_value(packet).unwrap(),
            json!({"kind":"ask","nonce":nonce,
            "body":{"kind":"host","issuer":"o".repeat(52),"access":{"actor":"a".repeat(52),
            "device":"b".repeat(52),"session":a.session,"destination":a.destination}}})
        );
        let reply: Packet =
            serde_json::from_value(json!({"kind":"reply","nonce":nonce,"result":{"Ok":null}}))
                .unwrap();
        assert!(matches!(
            reply,
            Packet::Reply {
                result: Ok(Value::Null),
                ..
            }
        ));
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
    async fn removing_management_cannot_fall_back_to_an_old_terminal_share() {
        use allmystuff_graph::GrantRole;
        // Revocations publish asynchronously, even when all test peers are offline.
        static RUNTIME: std::sync::LazyLock<tokio::runtime::Runtime> =
            std::sync::LazyLock::new(|| {
                tokio::runtime::Builder::new_multi_thread()
                    .worker_threads(1)
                    .enable_all()
                    .build()
                    .unwrap()
            });
        crate::set_runtime(RUNTIME.handle().clone());
        let mut mesh = Mesh::new(Arc::new(ControlClient::new().unwrap()), Arc::new(NoopSink));
        let m = Arc::get_mut(&mut mesh).unwrap();
        m.ownership = Arc::new(Ownership::memory());
        m.shares = Arc::new(crate::shares::Shares::load_at(None));
        let a = access();
        let peer = &a.actor;
        let home = Contact {
            peer: a.device.clone(),
            fleet: a.destination.clone(),
            name: "Studio".into(),
        };
        let person = Person {
            id: format!("person:{peer}").into(),
            name: "Alex".into(),
        };
        let grant = Grant {
            id: "terminal".into(),
            media: MediaKind::Generic,
            role: GrantRole::Provide,
            capability: Some("me:terminal".into()),
            label: "Terminal".into(),
        };
        let node = NodeId::from(peer.as_str());
        mesh.shares
            .try_grant(&person, &node, grant.clone())
            .unwrap();
        let mut book = Book {
            peer: home.peer.clone(),
            fleet: home.fleet.clone(),
            ..Default::default()
        };
        let link = Link {
            id: random_id().unwrap(),
            contact: Contact {
                peer: peer.clone(),
                fleet: "d".repeat(64),
                name: "Alex".into(),
            },
            issuer: home.peer.clone(),
            include: false,
            bridge: Mode::On,
            device_access: false,
            pin: Pin::default(),
            moving: None,
        };
        book.insert(link.clone(), false).unwrap();
        book.insert(link.clone(), true).unwrap();
        mesh.reconcile_manager_shares(&home, &book).unwrap();
        assert!(mesh.sender_may_drive(peer, DrivePlane::Terminal));
        book.grants[0].device_access = true;
        mesh.reconcile_manager_shares(&home, &book).unwrap();
        assert!(!mesh.sender_may_drive(peer, DrivePlane::Terminal));
        mesh.management
            .access
            .track(
                &a,
                &link.id,
                &[],
                Some(Endpoint {
                    peer: peer.clone(),
                    hosting: true,
                }),
            )
            .unwrap();
        assert!(mesh.sender_may_drive(peer, DrivePlane::Terminal));
        book.grants.clear();
        mesh.close_link_sessions(&link.id).await;
        mesh.reconcile_manager_shares(&home, &book).unwrap();
        assert!(!mesh.sender_may_drive(peer, DrivePlane::Terminal));
        assert!(mesh.shares.try_grant(&person, &node, grant).unwrap());
        assert!(mesh.sender_may_drive(peer, DrivePlane::Terminal));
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
        assert_eq!(
            mesh.access_source(
                peer,
                |_| panic!("management must precede shares"),
                None,
                || panic!("management must precede calls"),
            ),
            Some(crate::mesh::AccessSource::Management)
        );
        assert!(mesh.sender_may_drive(peer, DrivePlane::Terminal));
        assert!(mesh.sender_may_drive(peer, DrivePlane::Files));
        assert!(mesh.sender_may_open_folder(peer, "media"));
        assert!(mesh.sender_may_drive(peer, DrivePlane::Sites(None)));
        assert!(mesh.sender_may_drive(peer, DrivePlane::Input));
        assert!(mesh.end_access("outsider", &a.session).await.is_err());
        assert!(sessions.authorized(peer));
        assert_eq!(sessions.mesh_access_room(peer, true), Some(a.room()));
        assert_eq!(sessions.mesh_access_room(peer, false), None);
        assert_eq!(sessions.mesh_access_room("outsider", true), None);
        sessions.live.lock().get_mut(&a.session).unwrap().last = Instant::now() - LEASE;
        assert_eq!(sessions.mesh_access_room(peer, true), None);
        assert!(!sessions.authorized(peer));
        assert!(!sessions.permits(&a.room(), peer));
        assert!(!mesh.sender_may_open_folder(peer, "media"));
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

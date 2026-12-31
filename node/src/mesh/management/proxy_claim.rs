//! A member can see a LAN offer that its approver cannot. An owner or manager reviews one
//! particular identity. The member speaks the ordinary claim protocol and
//! withholds the fleet key until its own daemon sees the signed grant.
use super::*;

const TTL: Duration = Duration::from_secs(300);
const EXPIRED: &str = "This request has expired or was already answered.";
const UNAVAILABLE: &str = "Make this device claimable on the local network and try again.";

// Only these three messages cross the closed fleet. The review action and any
// authenticator code are local IPC on the signing device, never wire data.
#[derive(Serialize, Deserialize, Clone, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub(super) struct Ticket {
    id: String,
    fleet: String,
    requester: String,
    approver: String,
    device: String,
    label: String,
}

#[derive(Serialize, Deserialize)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
pub(super) enum Step {
    Ask { ticket: Ticket },
    Prepare { ticket: Ticket },
    Decline { ticket: Ticket },
}

impl Ticket {
    fn authorized(&self, roles: &Roles) -> bool {
        // Use the same signed owner/controller check as other fleet operations.
        manager(roles, &self.approver).is_ok() && role(roles, &self.requester) == Some("member")
    }

    fn check(
        &self,
        home: &Contact,
        roles: &Roles,
        receiving: bool,
        from: &str,
    ) -> Result<(), String> {
        let (local, remote) = if receiving {
            (&self.approver, &self.requester)
        } else {
            (&self.requester, &self.approver)
        };
        if local != &home.peer
            || remote != from
            || self.fleet != home.fleet
            || !valid_id(&self.id)
            || !valid_device(&self.device)
            || !valid_device(remote)
            || self.label.len() > 256
            || self.label.chars().any(char::is_control)
            || !self.authorized(roles)
            || roles.contains_key(&self.device)
        {
            return Err(STALE.into());
        }
        Ok(())
    }
}

#[derive(Default)]
pub(super) struct Inbox(HashMap<String, (Ticket, Instant)>);

impl Inbox {
    fn insert(&mut self, ticket: Ticket, now: Instant) -> Result<(), String> {
        self.0.retain(|_, (_, until)| *until > now);
        if self.0.len() >= 32
            || self.0.contains_key(&ticket.id)
            || self
                .0
                .values()
                .any(|(t, _)| t.device == ticket.device || t.requester == ticket.requester)
        {
            return Err(
                "A request is already pending. Wait for a response or try again in five minutes."
                    .into(),
            );
        }
        self.0.insert(ticket.id.clone(), (ticket, now + TTL));
        Ok(())
    }

    fn take(
        &mut self,
        id: &str,
        expected: Option<&Ticket>,
        now: Instant,
    ) -> Result<Ticket, String> {
        let (ticket, until) = self.0.get(id).ok_or(EXPIRED)?;
        if *until <= now || expected.is_some_and(|t| t != ticket) {
            return Err(EXPIRED.into());
        }
        Ok(self.0.remove(id).expect("entry checked under lock").0)
    }
}

impl Mesh {
    pub(in crate::mesh) fn proxy_claims(&self) -> Value {
        let Ok(home) = self.manager_home() else {
            return json!([]);
        };
        let now = Instant::now();
        let claims = self.management.claims.lock();
        let requests: Vec<_> = claims
            .0
            .values()
            .filter(|(t, until)| {
                *until > now
                    && t.fleet == home.fleet
                    && (t.approver == home.peer || t.requester == home.peer)
            })
            .map(|(ticket, _)| ticket)
            .collect();
        json!(requests)
    }

    async fn queue_claim(self: &Arc<Self>, ticket: Ticket) -> Result<(), String> {
        let id = ticket.id.clone();
        self.management
            .claims
            .lock()
            .insert(ticket, Instant::now())?;
        let weak = Arc::downgrade(self);
        crate::spawn(async move {
            tokio::time::sleep(TTL).await;
            if let Some(mesh) = weak.upgrade() {
                let removed = mesh.management.claims.lock().0.remove(&id);
                if removed.is_some() {
                    mesh.emit_owned().await;
                }
            }
        });
        self.emit_owned().await;
        Ok(())
    }

    fn local_offer(&self, device: &str) -> Result<String, String> {
        let state = self.state.lock();
        if !state
            .peer_claimable_networks
            .get(device)
            .is_some_and(|nets| nets.contains(LOCAL_CLAIM_NETWORK_ID))
        {
            return Err(UNAVAILABLE.into());
        }
        state
            .session
            .as_ref()
            .and_then(|s| {
                s.peers()
                    .find(|p| pubkey_part(p.node.as_str()) == device && p.owner.is_none())
                    .map(|p| p.node.to_string())
            })
            .ok_or_else(|| UNAVAILABLE.into())
    }

    pub(super) async fn request_proxy_claim(
        self: &Arc<Self>,
        home: &Contact,
        device: String,
        approver: String,
    ) -> Answer {
        let offer = self.local_offer(&device)?;
        let ticket = Ticket {
            id: random_id()?,
            fleet: home.fleet.clone(),
            requester: home.peer.clone(),
            approver: approver.clone(),
            device,
            label: self
                .peer_label(&NodeId::from(offer))
                .chars()
                .filter(|c| !c.is_control())
                .take(64)
                .collect(),
        };
        ticket.check(home, &self.signed_roles(home).await?, false, &approver)?;
        self.queue_claim(ticket.clone()).await?;
        let id = ticket.id.clone();
        let response = self
            .call_manager(
                &approver,
                RequestBody::ProxyClaim {
                    step: Step::Ask { ticket },
                },
            )
            .await;
        if response.is_err() {
            self.management.claims.lock().0.remove(&id);
            self.emit_owned().await;
        }
        response
    }

    pub(super) async fn receive_proxy_claim(
        self: &Arc<Self>,
        home: &Contact,
        from: &str,
        step: Step,
    ) -> Answer {
        let roles = self.signed_roles(home).await?;
        let ticket = match step {
            Step::Ask { ticket } => {
                ticket.check(home, &roles, true, from)?;
                self.queue_claim(ticket).await?;
                return Ok(Value::Bool(true));
            }
            Step::Prepare { ref ticket } | Step::Decline { ref ticket } => {
                ticket.check(home, &roles, false, from)?;
                self.management
                    .claims
                    .lock()
                    .take(&ticket.id, Some(ticket), Instant::now())?
            }
        };
        self.emit_owned().await;
        if matches!(step, Step::Decline { .. }) {
            self.proxy_result(&ticket.device, Err("The request was declined.".into()));
            return Ok(Value::Bool(true));
        }

        // Do not let a public offer replace a disappeared LAN offer. The
        // existing dispatch path also supports the mDNS-proven LAN fallback.
        let prepare = async {
            let node = self.local_offer(&ticket.device)?;
            let (tx, rx) = oneshot::channel();
            self.dispatch_claim(
                node.clone(),
                LOCAL_CLAIM_NETWORK_ID.into(),
                Some(&ticket.fleet),
                Some(tx),
            )
            .await?;
            tokio::time::timeout(CLAIM_REPLY_TIMEOUT, rx)
                .await
                .map_err(|_| "No reply from the nearby device.")?
                .map_err(|_| UNAVAILABLE)??;
            Ok::<_, String>(node)
        }
        .await;
        let node = match prepare {
            Ok(node) => node,
            Err(e) => {
                self.proxy_result(&ticket.device, Err(e.clone()));
                return Err(e);
            }
        };
        let mesh = self.clone();
        let home = home.clone();
        crate::spawn(async move {
            let result = mesh.finish_proxy_claim(&home, &ticket, &node).await;
            if result.is_err() {
                // Only release a claim that this very transaction obtained.
                let _ = mesh
                    .send_control(&node, &ControlMessage::Ownership(OwnershipControl::Release))
                    .await;
            }
            mesh.proxy_result(&ticket.device, result);
        });
        // This reply is what allows the signer to proceed.
        Ok(Value::Bool(true))
    }

    fn proxy_result(&self, device: &str, result: Result<(), String>) {
        let message = match result {
            Ok(()) => OwnershipControl::Claimed {
                owner: self.local_node_id().unwrap_or_default().into(),
            },
            Err(reason) => OwnershipControl::Declined { reason },
        };
        self.sink.emit(
            "allmystuff://ownership",
            json!({"from":device,"message":message}),
        );
    }

    pub(super) async fn review_proxy_claim(
        self: &Arc<Self>,
        home: &Contact,
        id: String,
        approve: bool,
        code: Option<String>,
    ) -> Answer {
        let ticket = self
            .management
            .claims
            .lock()
            .take(&id, None, Instant::now())?;
        self.emit_owned().await;
        let requester = &ticket.requester;
        ticket.check(home, &self.signed_roles(home).await?, true, requester)?;
        let scope = self.fleet_network_id().ok_or(STALE)?;
        let approved = if approve {
            self.require_owner(&scope, &ticket.device, "admit").await?
        } else {
            None
        };
        let revision = self.owner_revision(&scope)?;
        let step = if approve {
            Step::Prepare {
                ticket: ticket.clone(),
            }
        } else {
            Step::Decline {
                ticket: ticket.clone(),
            }
        };
        let ready = self
            .call_manager(requester, RequestBody::ProxyClaim { step })
            .await?;
        if !approve {
            return Ok(Value::Null);
        }
        if ready != Value::Bool(true) {
            return Err(STALE.into());
        }

        let _lock = self.management.edit.lock().await;
        let network = self.fleet_network_id().ok_or(STALE)?;
        ticket.check(home, &self.signed_roles(home).await?, true, requester)?;
        if network != scope || self.owner_revision(&network)? != revision {
            return Err(STALE.into());
        }
        let response = self
            .client
            .request(&super::super::approval::with_approval(
                &network,
                approved,
                Request::GovernanceProposeRoleGrant {
                    network: network.clone(),
                    target: ticket.device.clone(),
                    role: "member".to_string(),
                    mfa_code: code,
                },
            ))
            .await
            .map_err(|e| e.to_string())?;
        if !response.ok {
            return Err(response.error.unwrap_or_else(|| STALE.into()));
        }
        if role(&self.signed_roles(home).await?, &ticket.device) != Some("member") {
            return Err("The membership grant is not signed yet. Check the fleet roster.".into());
        }
        // As in ensure_fleet_network, the signer may still have an existing
        // connection awaiting local approval after the grant is ratified.
        self.approve_signed_peer(network, &ticket).await?;
        Ok(Value::Bool(true))
    }

    async fn approve_signed_peer(
        self: &Arc<Self>,
        network: String,
        ticket: &Ticket,
    ) -> Result<(), String> {
        let approved = self
            .client
            .request(&Request::RosterApprove {
                network,
                device_id: ticket.device.clone(),
                label: Some(ticket.label.clone()),
            })
            .await
            .map_err(|e| e.to_string())?;
        self.refresh_fleet_authorization().await;
        self.emit_owned().await;
        if !approved.ok {
            return Err(approved.error.unwrap_or_else(|| STALE.into()));
        }
        Ok(())
    }

    async fn finish_proxy_claim(
        self: &Arc<Self>,
        home: &Contact,
        ticket: &Ticket,
        node: &str,
    ) -> Result<(), String> {
        // The RPC reply is never membership evidence. Wait for independently
        // verified governance on the requester, only during this one handoff.
        let wait = async {
            let mut delay = Duration::from_millis(200);
            loop {
                let roles = self.signed_roles(home).await?;
                if !ticket.authorized(&roles) {
                    return Err(STALE.to_string());
                }
                match role(&roles, &ticket.device) {
                    Some("member") => return Ok(()),
                    Some(_) => return Err(STALE.to_string()),
                    None => {}
                }
                tokio::time::sleep(delay).await;
                delay = (delay * 2).min(Duration::from_secs(3));
            }
        };
        tokio::time::timeout(CLAIM_REPLY_TIMEOUT, wait)
            .await
            .map_err(|_| "The signed approval did not arrive. Check the fleet roster.")??;
        let network = self.fleet_network_id().ok_or(STALE)?;
        self.approve_signed_peer(network, ticket).await?;
        self.deliver_fleet_key(node, Some(&ticket.fleet)).await?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> (Ticket, Contact, Contact, Roles) {
        let owner = Contact {
            peer: "a".repeat(52),
            fleet: "d".repeat(64),
            name: "Home".into(),
        };
        let requester = Contact {
            peer: "b".repeat(52),
            ..owner.clone()
        };
        let roles = Roles::from([
            (owner.peer.clone(), "owner".into()),
            (requester.peer.clone(), "member".into()),
        ]);
        let ticket = Ticket {
            id: random_id().unwrap(),
            fleet: owner.fleet.clone(),
            approver: owner.peer.clone(),
            requester: requester.peer.clone(),
            device: "c".repeat(52),
            label: "Local display".into(),
        };
        (ticket, owner, requester, roles)
    }

    #[test]
    fn review_requires_authenticated_parties_and_current_roles_in_the_same_fleet() {
        let (t, owner, member, mut roles) = fixture();
        assert!(t.check(&owner, &roles, true, &member.peer).is_ok());
        assert!(t.check(&member, &roles, false, &owner.peer).is_ok());
        assert!(t.check(&owner, &roles, true, &t.device).is_err());
        assert!(t.check(&member, &roles, false, &member.peer).is_err());
        let other = Contact {
            fleet: "e".repeat(64),
            ..owner.clone()
        };
        assert!(t.check(&other, &roles, true, &member.peer).is_err());
        roles.insert(owner.peer.clone(), "controller".into());
        assert!(t.check(&owner, &roles, true, &member.peer).is_ok());
        assert!(t.check(&member, &roles, false, &owner.peer).is_ok());
        roles.insert(owner.peer.clone(), "member".into());
        assert!(t.check(&owner, &roles, true, &member.peer).is_err());
        assert!(t.check(&member, &roles, false, &owner.peer).is_err());
        assert!(!t.authorized(&roles));
        roles.insert(owner.peer.clone(), "owner".into());
        roles.insert(t.device.clone(), "owner".into());
        assert!(t.check(&owner, &roles, true, &member.peer).is_err());
        roles.remove(&t.device);
        roles.remove(&member.peer);
        assert!(t.check(&owner, &roles, true, &member.peer).is_err());
    }

    #[test]
    fn only_the_selected_approver_may_answer_even_if_both_can_admit_members() {
        let (mut t, owner, member, mut roles) = fixture();
        let controller = Contact {
            peer: "f".repeat(52),
            ..owner.clone()
        };
        roles.insert(controller.peer.clone(), "controller".into());
        t.approver = controller.peer.clone();
        assert!(t.check(&controller, &roles, true, &member.peer).is_ok());
        assert!(t.check(&member, &roles, false, &controller.peer).is_ok());
        assert!(t.check(&owner, &roles, true, &member.peer).is_err());
        assert!(t.check(&member, &roles, false, &owner.peer).is_err());
        roles.remove(&controller.peer);
        assert!(!t.authorized(&roles));
    }

    #[test]
    fn only_the_original_request_can_be_consumed_once_before_expiration() {
        let (t, _, _, _) = fixture();
        let mut inbox = Inbox::default();
        let now = Instant::now();
        inbox.insert(t.clone(), now).unwrap();
        let mut changed = t.clone();
        changed.device = "e".repeat(52);
        assert!(inbox.take(&t.id, Some(&changed), now).is_err());
        changed.id = random_id().unwrap();
        assert!(inbox.insert(changed, now).is_err());
        assert!(inbox.take(&t.id, Some(&t), now).is_ok());
        assert!(inbox.take(&t.id, None, now).is_err());
        inbox.insert(t.clone(), now).unwrap();
        assert!(inbox.take(&t.id, None, now + TTL).is_err());
    }

    #[test]
    fn wire_requests_cannot_choose_roles_or_invoke_the_local_approval_command() {
        let (ticket, _, _, _) = fixture();
        let body = RequestBody::ProxyClaim {
            step: Step::Ask { ticket },
        };
        let mut raw = serde_json::to_value(body).unwrap();
        assert!(serde_json::from_value::<RequestBody>(raw.clone()).is_ok());
        raw["step"]["ticket"]["role"] = json!("owner");
        assert!(serde_json::from_value::<RequestBody>(raw).is_err());
        let command = json!({"kind":"review_claim","id":random_id().unwrap(),"approve":true});
        assert!(serde_json::from_value::<RequestBody>(command).is_err());
    }
}

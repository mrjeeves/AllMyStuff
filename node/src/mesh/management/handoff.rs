//! Move a single bridge without reissuing the grant. The local owner
//! coordinates. Only the old host can re-pin the far end, and only the new
//! host can collect the released link on the closed fleet. The transfer
//! marker is a durable fence: never have two active local signers.
use super::*;
use sha2::{Digest, Sha256};

pub(super) const IN_PROGRESS: &str = "Finish moving this bridge before changing its settings.";
const ENABLE: &str = "Turn on the bridge at both ends before moving it.";
const MANAGERS: &str =
    "Choose an owner or enable “Include their managers” on the granting fleet first.";

// Epoch changes rotate the private mesh and guard against a late request
// if a link ever moves back to the same device. The grant ID is stable.
#[derive(Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub(super) struct Pin {
    pub(super) epoch: Option<String>,
    pub(super) previous: Option<String>,
    pub(super) manager: bool,
    // A manager-hosted gateway must not be able to declare an arbitrary
    // replacement an owner. Only owners attested by its predecessor qualify.
    owners: Vec<String>,
}

#[derive(Clone, Serialize, Deserialize, PartialEq, Eq)]
pub(super) struct Transfer {
    nonce: String,
    target: String,
    manager: bool,
    confirmed: bool,
}

#[derive(Clone, Serialize, Deserialize)]
pub(super) struct Update {
    pub(super) id: String,
    fleet: String,
    grant: bool,
    epoch: Option<String>,
    next: Transfer,
    owners: Vec<String>,
}

#[derive(Clone, Serialize, Deserialize)]
pub(super) struct Plan {
    source: String,
    grant: bool,
    link: Link,
    next: Transfer,
}

#[derive(Serialize, Deserialize)]
#[serde(tag = "step", rename_all = "snake_case")]
pub(super) enum Handoff {
    Inspect {
        id: String,
        grant: bool,
        target: String,
    },
    Check {
        plan: Plan,
    },
    Release {
        plan: Plan,
    },
    Collect {
        plan: Plan,
    },
    Install {
        plan: Plan,
    },
    Finish {
        plan: Plan,
    },
}

fn owner_tag(id: &str, peer: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(format!("AMS manager return v1/{id}/{peer}")))
}

impl Link {
    pub(super) fn check_remote_move(
        &self,
        home: &Contact,
        roles: &Roles,
        fleet: &str,
        source: &str,
        target: &str,
        direct: bool,
    ) -> Result<(), String> {
        if !direct
            || self.bridge != Mode::On
            || self.moving.is_some()
            || source != home.peer
            || fleet != home.fleet
            || source == target
            || target == self.contact.peer
            || role(roles, &self.issuer) != Some("owner")
            || roles.get(source).map(String::as_str) != Some("owner")
            || !roster::eligible(roles, target, self.include)
        {
            return Err(DENIED.into());
        }
        Ok(())
    }

    pub(super) fn routable(&self, hosting_manager: bool) -> bool {
        self.moving.is_none() && (!hosting_manager || self.pin.manager)
    }
}
impl Book {
    pub(super) fn routes(&self, hosting_manager: bool) -> Vec<&Link> {
        self.destinations
            .iter()
            .filter(|l| l.routable(hosting_manager))
            .collect()
    }
    fn entries(&mut self, grant: bool) -> &mut Vec<Link> {
        if grant {
            &mut self.grants
        } else {
            &mut self.destinations
        }
    }
    fn entry(&mut self, grant: bool, id: &str) -> Result<&mut Link, String> {
        self.entries(grant)
            .iter_mut()
            .find(|l| l.id == id)
            .ok_or_else(|| STALE.into())
    }

    // Only a current pinned peer can request a switch. A duplicate can
    // acknowledge exactly the same switch, never another write.
    fn repin(&mut self, roles: &Roles, from: &str, update: &Update) -> Result<bool, String> {
        let next = &update.next;
        let replacement = Contact {
            peer: next.target.clone(),
            fleet: update.fleet.clone(),
            name: String::new(),
        };
        if !replacement.valid()
            || !valid_id(&next.nonce)
            || !valid_id(&update.id)
            || next.target == from
            || self.peer == next.target
            || update.fleet == self.fleet
        {
            return Err(DENIED.into());
        }
        if self.roster.configured(&update.id) {
            return Err(roster::SINGLE.into());
        }
        let link = self.entry(!update.grant, &update.id)?;
        if link.contact.fleet != update.fleet {
            return Err(DENIED.into());
        }
        if link.pin.epoch.as_ref() == Some(&next.nonce) {
            return if link.contact.peer == next.target && link.pin.previous.as_deref() == Some(from)
            {
                Ok(false)
            } else {
                Err(DENIED.into())
            };
        }
        if link.contact.peer != from || link.pin.epoch != update.epoch || link.moving.is_some() {
            return Err(STALE.into());
        }
        if link.bridge != Mode::On {
            return Err(ENABLE.into());
        }
        if !update.grant {
            if role(roles, &link.issuer) != Some("owner") {
                return Err(DENIED.into());
            }
            if next.manager && !link.include {
                return Err(MANAGERS.into());
            }
            if link.pin.manager
                && !next.manager
                && !link.pin.owners.contains(&owner_tag(&link.id, &next.target))
            {
                return Err(
                    "Return the bridge to a previous owner device before moving it to a new owner."
                        .into(),
                );
            }
        }
        let mut owners = Vec::new();
        if next.manager && !update.grant {
            owners = if link.pin.manager {
                link.pin.owners.clone()
            } else {
                update.owners.clone()
            };
            if owners.is_empty() || owners.len() > MAX_LINKS || owners.iter().any(|s| s.len() != 43)
            {
                return Err(STALE.into());
            }
        }
        link.contact.peer.clone_from(&next.target);
        link.pin = Pin {
            epoch: Some(next.nonce.clone()),
            previous: Some(from.into()),
            manager: if update.grant {
                link.pin.manager
            } else {
                next.manager
            },
            owners,
        };
        Ok(true)
    }
}

impl Plan {
    fn validate(&self, home: &Contact, roles: &Roles) -> Result<(), String> {
        if !valid_id(&self.link.id)
            || !valid_id(&self.next.nonce)
            || !self.link.contact.valid()
            || self.link.contact.fleet == home.fleet
            || self.source == self.next.target
            || self.link.moving.is_some()
            || self.grant == self.link.issuer.is_empty()
            || manager(roles, &self.next.target)? != self.next.manager
            || (manager(roles, &self.source)? && !self.grant && !self.link.pin.manager)
        {
            return Err(DENIED.into());
        }
        if self.link.bridge != Mode::On {
            return Err(ENABLE.into());
        }
        if self.grant {
            if role(roles, &self.link.issuer) != Some("owner") {
                return Err(DENIED.into());
            }
            if self.next.manager && !self.link.include {
                return Err(MANAGERS.into());
            }
        }
        Ok(())
    }
    fn current<'a>(&self, book: &'a mut Book) -> Result<&'a mut Link, String> {
        if book.peer != self.source {
            return Err(DENIED.into());
        }
        let l = book.entry(self.grant, &self.link.id)?;
        let mut expected = self.link.clone();
        expected.moving = l.moving.clone();
        if *l != expected
            || l.moving.as_ref().is_some_and(|m| {
                m.nonce != self.next.nonce
                    || m.target != self.next.target
                    || m.manager != self.next.manager
            })
        {
            return Err(STALE.into());
        }
        Ok(l)
    }
    fn released(&self, book: &mut Book) -> Result<(), String> {
        if self
            .current(book)?
            .moving
            .as_ref()
            .is_some_and(|m| m.confirmed)
        {
            Ok(())
        } else {
            Err(STALE.into())
        }
    }
    // The target rechecks this after collecting proof from the source.
    // A lost success reply after a later revoke must not reinstall the link.
    fn land(&self, book: &mut Book) -> Result<bool, String> {
        if book.peer != self.next.target {
            return Err(DENIED.into());
        }
        if book.received.contains(&self.next.nonce) {
            return Ok(false);
        }
        if book
            .grants
            .iter()
            .chain(&book.destinations)
            .any(|l| l.id == self.link.id)
            || book
                .entries(self.grant)
                .iter()
                .any(|l| l.contact.fleet == self.link.contact.fleet)
        {
            return Err(
                "This device already has a link to that fleet. Choose another device.".into(),
            );
        }
        let mut link = self.link.clone();
        link.pin.epoch = Some(self.next.nonce.clone());
        link.pin.previous = None;
        if !self.grant {
            link.pin.manager = self.next.manager;
        }
        book.insert(link, self.grant)?;
        book.received.insert(self.next.nonce.clone());
        Ok(true)
    }
}

impl Mesh {
    // The IPC surface takes only IDs. Never build a grant from UI fields.
    pub(super) async fn move_bridge(
        self: &Arc<Self>,
        home: &Contact,
        source: &str,
        id: String,
        grant: bool,
        target: &str,
    ) -> Answer {
        self.run_move(home, source, id, grant, target, None).await
    }

    pub(super) async fn run_move(
        self: &Arc<Self>,
        home: &Contact,
        source: &str,
        id: String,
        grant: bool,
        target: &str,
        authorized: Option<&Link>,
    ) -> Answer {
        let roles = self.manager_roles(home).await?;
        if manager(&roles, &home.peer)? || source == target || !valid_id(&id) {
            return Err(DENIED.into());
        }
        manager(&roles, source)?;
        manager(&roles, target)?;
        let data = self
            .local_step(
                home,
                source,
                Handoff::Inspect {
                    id: id.clone(),
                    grant,
                    target: target.into(),
                },
            )
            .await?;
        let plan: Plan = serde_json::from_value(data).map_err(|_| STALE)?;
        if plan.source != source
            || plan.next.target != target
            || plan.grant != grant
            || plan.link.id != id
            || authorized.is_some_and(|expected| &plan.link != expected)
        {
            return Err(STALE.into());
        }
        plan.validate(home, &roles)?;
        self.local_step(home, target, Handoff::Check { plan: plan.clone() })
            .await
            .map_err(|e| format!("Couldn’t prepare the new host. {e}"))?;
        self.local_step(home, source, Handoff::Release { plan: plan.clone() })
            .await?;
        self.local_step(home, target, Handoff::Install { plan: plan.clone() })
            .await
            .map_err(|e| {
                format!("Move pending. Bring both hosts online and finish the move. {e}")
            })?;
        self.local_step(home, source, Handoff::Finish { plan })
            .await
            .map_err(|e| format!("Moved. Finish the move to clear the old host. {e}"))
    }

    async fn local_step(self: &Arc<Self>, home: &Contact, peer: &str, step: Handoff) -> Answer {
        if peer == home.peer {
            self.handoff(home, peer, step).await
        } else {
            self.call_manager(
                peer,
                RequestBody::Handoff {
                    fleet: home.fleet.clone(),
                    step: Box::new(step),
                },
            )
            .await
        }
    }

    pub(super) async fn handoff(
        self: &Arc<Self>,
        home: &Contact,
        from: &str,
        step: Handoff,
    ) -> Answer {
        let guard = self.management.edit.lock().await;
        let roles = self.manager_roles(home).await?;
        let mut book = load(home)?;
        // Only the receiver of this exact release can collect the proof.
        if let Handoff::Collect { plan } = &step {
            if from != plan.next.target {
                return Err(DENIED.into());
            }
            plan.validate(home, &roles)?;
            plan.released(&mut book)?;
            return Ok(Value::Bool(true));
        }
        if manager(&roles, from)? {
            return Err("Only an owner can move a bridge.".into());
        }
        match step {
            Handoff::Inspect { id, grant, target } => {
                if book.roster.configured(&id) {
                    return Err(roster::SINGLE.into());
                }
                let mut link = book.entry(grant, &id)?.clone();
                let next = match link.moving.take() {
                    Some(m) if m.target == target => m,
                    Some(_) => return Err(IN_PROGRESS.into()),
                    None => Transfer {
                        nonce: random_id()?,
                        manager: manager(&roles, &target)?,
                        target,
                        confirmed: false,
                    },
                };
                let plan = Plan {
                    source: home.peer.clone(),
                    link,
                    grant,
                    next,
                };
                plan.validate(home, &roles)?;
                Ok(json!(plan))
            }
            Handoff::Check { plan } => {
                plan.validate(home, &roles)?;
                // Refuse before the source releases its grant. The target
                // checks again under its edit lock just before committing.
                if plan.grant {
                    self.check_signer(home, &roles).await?;
                }
                plan.land(&mut book)?;
                Ok(Value::Null)
            }
            Handoff::Release { plan } => {
                plan.validate(home, &roles)?;
                let _serial = self
                    .management
                    .handoff
                    .try_lock()
                    .map_err(|_| IN_PROGRESS)?;
                let pending = plan.current(&mut book)?.moving.clone();
                if pending.as_ref().is_some_and(|m| m.confirmed) {
                    return Ok(Value::Null);
                }
                drop(guard);
                self.release_bridge(home, from, &plan, pending.is_some(), &roles)
                    .await
            }
            Handoff::Install { plan } => {
                plan.validate(home, &roles)?;
                if !plan.land(&mut book)? {
                    drop(guard);
                    self.restore_manager_bridges().await?;
                    return Ok(Value::Null);
                }
                drop(guard);
                // Do not accept caller-supplied grants, even from a local
                // owner. Require a fresh answer from the actual old host.
                let proof = self
                    .call_manager(
                        &plan.source,
                        RequestBody::Handoff {
                            fleet: home.fleet.clone(),
                            step: Box::new(Handoff::Collect { plan: plan.clone() }),
                        },
                    )
                    .await?;
                if proof != Value::Bool(true) {
                    return Err(STALE.into());
                }
                let guard = self.management.edit.lock().await;
                let roles = self.manager_roles(home).await?;
                if manager(&roles, from)? {
                    return Err(DENIED.into());
                }
                plan.validate(home, &roles)?;
                let mut book = load(home)?;
                if plan.land(&mut book)? {
                    if plan.grant {
                        self.check_signer(home, &roles).await?;
                    }
                    save(&book)?;
                }
                drop(guard);
                self.restore_manager_bridges()
                    .await
                    .map_err(|e| format!("Saved on the new host. Bridge needs attention. {e}"))?;
                Ok(Value::Null)
            }
            Handoff::Finish { plan } => {
                plan.released(&mut book)?;
                book.roster.forget(&plan.link.id);
                book.entries(plan.grant).retain(|l| l.id != plan.link.id);
                save(&book)?;
                drop(guard);
                self.finish_switch(&plan.link.id).await;
                Ok(Value::Null)
            }
            Handoff::Collect { .. } => Err(DENIED.into()),
        }
    }

    async fn release_bridge(
        self: &Arc<Self>,
        home: &Contact,
        from: &str,
        plan: &Plan,
        retry: bool,
        roles: &Roles,
    ) -> Answer {
        let link = &plan.link;
        let update = Update {
            id: link.id.clone(),
            fleet: home.fleet.clone(),
            grant: plan.grant,
            epoch: link.pin.epoch.clone(),
            next: plan.next.clone(),
            owners: if !plan.grant && plan.next.manager && !link.pin.manager {
                roles
                    .iter()
                    .filter(|(_, r)| r.as_str() == "owner")
                    .map(|(peer, _)| owner_tag(&link.id, peer))
                    .collect()
            } else {
                Vec::new()
            },
        };
        let request = |commit| RequestBody::Rebind {
            update: update.clone(),
            commit,
            retry,
        };
        if !retry {
            // Check compatibility, permissions and connectivity before the
            // first durable change. Never hold a book lock across a peer RPC.
            let response = self
                .call_manager(&link.contact.peer, request(false))
                .await
                .map_err(|e| {
                    format!("Check that both bridge hosts are online and up to date. {e}")
                })?;
            if response != Value::Bool(true) {
                return Err(STALE.into());
            }
            let _guard = self.management.edit.lock().await;
            let roles = self.manager_roles(home).await?;
            if manager(&roles, from)? {
                return Err(DENIED.into());
            }
            plan.validate(home, &roles)?;
            let mut book = load(home)?;
            if book.roster.configured(&plan.link.id) {
                return Err(roster::SINGLE.into());
            }
            let old = plan.current(&mut book)?;
            if old.moving.is_some() {
                return Err(IN_PROGRESS.into());
            }
            old.moving = Some(Transfer {
                confirmed: false,
                ..plan.next.clone()
            });
            save(&book)?;
        }
        let response = self.call_manager(&link.contact.peer, request(true)).await;
        let _guard = self.management.edit.lock().await;
        let mut book = load(home)?;
        let old = plan.current(&mut book)?;
        let fence = old
            .moving
            .as_mut()
            .filter(|m| m.nonce == plan.next.nonce)
            .ok_or(STALE)?;
        match response {
            Ok(Value::Bool(true)) => fence.confirmed = true,
            Ok(Value::Null) if retry => fence.confirmed = true,
            // A definite refusal on first delivery leaves the old pin in place.
            Ok(Value::String(reason)) if !retry && !fence.confirmed => {
                old.moving = None;
                save(&book)?;
                return Err(reason);
            }
            _ => {
                return Err(
                    "Confirmation pending. Refresh and finish the move to this same device.".into(),
                )
            }
        }
        save(&book)?;
        drop(_guard);
        self.close_link_sessions(&link.id).await;
        Ok(Value::Null)
    }

    pub(super) async fn rebind(
        self: &Arc<Self>,
        home: &Contact,
        from: &str,
        update: Update,
        commit: bool,
    ) -> Answer {
        let guard = self.management.edit.lock().await;
        let roles = self.manager_roles(home).await?;
        let mut book = load(home)?;
        match book.repin(&roles, from, &update) {
            Err(e) if commit => return Ok(Value::String(e)),
            Err(e) => return Err(e),
            // Acknowledge a retry without re-running session cleanup on
            // connections that may already belong to the replacement.
            Ok(false) => return Ok(Value::Null),
            Ok(true) if commit => save(&book)?,
            _ => {}
        }
        drop(guard);
        if !commit {
            // A lost acknowledgement can be recovered after the old
            // private mesh has been retired, using the pinned peer's number.
            self.manager_listen().await?;
        }
        Ok(Value::Bool(true))
    }
    pub(super) async fn finish_switch(self: &Arc<Self>, id: &str) {
        self.close_link_sessions(id).await;
        if let Err(e) = self.restore_manager_bridges().await {
            tracing::warn!("Restoring manager bridge after handoff: {e}");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn contact(c: &str, f: &str) -> Contact {
        Contact {
            peer: c.repeat(52),
            fleet: f.repeat(64),
            name: c.into(),
        }
    }
    fn empty(c: &Contact) -> Book {
        Book {
            peer: c.peer.clone(),
            fleet: c.fleet.clone(),
            ..Default::default()
        }
    }
    fn roles(home: &Contact) -> Roles {
        Roles::from([
            (home.peer.clone(), "owner".into()),
            ("c".repeat(52), "owner".into()),
            ("d".repeat(52), "controller".into()),
            ("e".repeat(52), "member".into()),
        ])
    }
    fn scenario(grant: bool, manager: bool) -> (Book, Book, Book, Plan, Update) {
        let home = contact("a", "1");
        let other = contact("b", "2");
        let target = contact(if manager { "d" } else { "c" }, "1");
        let mut src = empty(&home);
        let mut far = empty(&other);
        let link = Link {
            id: random_id().unwrap(),
            contact: other.clone(),
            issuer: if grant {
                home.peer.clone()
            } else {
                String::new()
            },
            include: grant,
            bridge: Mode::On,
            device_access: false,
            pin: Pin::default(),
            moving: None,
        };
        src.insert(link.clone(), grant).unwrap();
        far.insert(
            Link {
                contact: home.clone(),
                issuer: if grant {
                    String::new()
                } else {
                    other.peer.clone()
                },
                include: !grant,
                ..link.clone()
            },
            !grant,
        )
        .unwrap();
        let next = Transfer {
            manager,
            nonce: random_id().unwrap(),
            target: target.peer.clone(),
            confirmed: false,
        };
        let update = Update {
            id: link.id.clone(),
            fleet: home.fleet.clone(),
            grant,
            epoch: None,
            next: next.clone(),
            owners: vec![owner_tag(&link.id, &home.peer)],
        };
        (
            src,
            empty(&target),
            far,
            Plan {
                source: home.peer,
                grant,
                link,
                next,
            },
            update,
        )
    }
    fn restart(book: &Book) -> Book {
        serde_json::from_slice(&serde_json::to_vec(book).unwrap()).unwrap()
    }
    #[test]
    fn moves_both_ends_without_copying_authority_or_upgrading_a_legacy_grant() {
        for grant in [false, true] {
            for is_manager in [false, true] {
                let (mut old, mut dest, mut far, plan, update) = scenario(grant, is_manager);
                let home = contact("a", "1");
                let remote = contact("b", "2");
                let id = &plan.link.id;
                let r = roles(&home);
                let fr = roles(&remote);
                plan.validate(&home, &r).unwrap();
                assert!(plan.land(&mut dest.clone()).unwrap());
                assert!(far.clone().repin(&fr, &home.peer, &update).unwrap());
                assert!(plan.released(&mut old).is_err());
                plan.current(&mut old).unwrap().moving = Some(plan.next.clone());
                if grant {
                    assert!(authorize(
                        &old,
                        &r,
                        &remote.peer,
                        id,
                        std::slice::from_ref(&remote.fleet),
                        false
                    )
                    .is_err());
                } else {
                    assert!(old.routes(false).is_empty());
                }
                assert!(far.repin(&fr, &home.peer, &update).unwrap());
                // Lost ack and process restarts at both peers.
                far = restart(&far);
                assert!(!far.repin(&fr, &home.peer, &update).unwrap());
                old = restart(&old);
                let l = plan.current(&mut old).unwrap();
                l.moving.as_mut().unwrap().confirmed = true;
                plan.released(&mut old).unwrap();
                assert!(plan.land(&mut dest).unwrap());
                dest = restart(&dest);
                let moved = dest.entry(grant, id).unwrap();
                assert_eq!(moved.id, *id);
                assert_eq!(moved.issuer, plan.link.issuer);
                assert_eq!(moved.include, plan.link.include);
                assert!(!moved.device_access);
                let peer = far.entry(!grant, id).unwrap();
                assert_eq!(peer.contact.peer, plan.next.target);
                assert_eq!(moved.network(), peer.network());
                assert_ne!(moved.network(), plan.link.network());
                if grant {
                    authorize(&dest, &r, &remote.peer, id, &[remote.fleet], false).unwrap();
                } else {
                    let via = [home.fleet];
                    assert!(authorize(&far, &fr, &home.peer, id, &via, false).is_err());
                    authorize(&far, &fr, &plan.next.target, id, &via, is_manager).unwrap();
                    assert_eq!(dest.routes(is_manager).len(), 1);
                    far.grants[0].include = false;
                    assert_eq!(
                        authorize(&far, &fr, &plan.next.target, id, &via, false).is_err(),
                        is_manager
                    );
                }
                // The installed device revoked before the old host received
                // its success reply. A retried install cannot undo that.
                dest.entries(grant).clear();
                let mut dest = restart(&dest);
                assert!(!plan.land(&mut dest).unwrap());
                assert!(dest.entries(grant).is_empty());
            }
        }
    }

    #[test]
    fn rejects_stale_approval_changed_roles_conflicts_and_disabled_managers() {
        let home = contact("a", "1");
        let remote = contact("b", "2");
        let (mut old, mut dest, mut far, mut plan, update) = scenario(false, true);
        assert!(plan.validate(&home, &Roles::new()).is_err());
        let mut local = roles(&home);
        local.insert(plan.next.target.clone(), "member".into());
        assert!(plan.validate(&home, &local).is_err());
        dest.destinations.push(Link {
            id: random_id().unwrap(),
            ..plan.link.clone()
        });
        assert!(plan.land(&mut dest).is_err());
        assert!(dest.received.is_empty());
        let r = roles(&remote);
        far.grants[0].include = false;
        assert!(far.repin(&r, &old.peer, &update).is_err());
        assert_eq!(far.grants[0].contact.peer, old.peer);
        far.grants[0].include = true;
        assert!(far.repin(&Roles::new(), &old.peer, &update).is_err());
        assert!(far.repin(&r, &plan.next.target, &update).is_err());
        let mut stale = update.clone();
        stale.epoch = Some(random_id().unwrap());
        assert!(far.repin(&r, &old.peer, &stale).is_err());
        old.destinations[0].bridge = Mode::Off;
        assert!(plan.current(&mut old).is_err());
        plan.next.target = "e".repeat(52);
        assert!(plan.validate(&home, &roles(&home)).is_err());
        let (_, _, _, mut inbound, _) = scenario(true, true);
        inbound.link.include = false;
        assert!(inbound.validate(&home, &roles(&home)).is_err());
    }

    #[test]
    fn manager_cannot_promote_an_untrusted_replacement_or_replay_a_return() {
        let (old, _, mut far, plan, mut update) = scenario(false, true);
        let r = roles(&contact("b", "2"));
        far.repin(&r, &old.peer, &update).unwrap();
        let before = update.clone();
        update.epoch = Some(plan.next.nonce.clone());
        update.next.nonce = random_id().unwrap();
        update.next.target = "e".repeat(52);
        update.next.manager = false;
        update
            .owners
            .push(owner_tag(&update.id, &update.next.target));
        assert!(far.repin(&r, &plan.next.target, &update).is_err());
        far.grants[0].include = false;
        update.next.target = old.peer.clone();
        assert!(far.repin(&r, &plan.next.target, &update).unwrap());
        assert!(far.repin(&r, &old.peer, &before).is_err());
        assert!(!far.grants[0].pin.manager);
    }
    #[test]
    fn remote_move_is_one_direct_active_grant_with_exact_pins() {
        let (_, _, _, mut plan, _) = scenario(true, false);
        let host = contact("a", "1");
        let mut r = roles(&host);
        let to = "c".repeat(52);
        let check = |link: &Link, r: &Roles, source: &str, to: &str, direct| {
            link.check_remote_move(&host, r, &host.fleet, source, to, direct)
                .is_ok()
        };
        assert!(check(&plan.link, &r, &host.peer, &to, true));
        assert!(!check(&plan.link, &r, &host.peer, &to, false));
        assert!(!check(&plan.link, &r, &to, &to, true));
        assert!(!check(&plan.link, &r, &host.peer, &host.peer, true));
        assert!(!check(&plan.link, &r, &host.peer, &"e".repeat(52), true));
        assert!(!check(
            &plan.link,
            &r,
            &host.peer,
            &format!("{to}-suffix"),
            true
        ));
        assert!(check(&plan.link, &r, &host.peer, &"d".repeat(52), true));
        plan.link.include = false;
        assert!(!check(&plan.link, &r, &host.peer, &"d".repeat(52), true));
        plan.link.bridge = Mode::Off;
        assert!(!check(&plan.link, &r, &host.peer, &to, true));
        plan.link.bridge = Mode::On;
        r.insert(host.peer.clone(), "controller".into());
        assert!(!check(&plan.link, &r, &host.peer, &to, true));
    }

    #[test]
    fn wire_and_legacy_settings_roundtrip() {
        let (old, _, _, plan, _) = scenario(true, false);
        let mut raw = json!(old);
        raw.as_object_mut().unwrap().remove("received");
        raw["grants"][0].as_object_mut().unwrap().remove("pin");
        let mut prior: Book = serde_json::from_value(raw).unwrap();
        assert!(plan.current(&mut prior).is_ok());
        let request = RequestBody::Handoff {
            fleet: old.fleet,
            step: Box::new(Handoff::Install { plan }),
        };
        let bytes = serde_json::to_vec(&request).unwrap();
        assert!(serde_json::from_slice::<RequestBody>(&bytes).is_ok());
        assert!(serde_json::from_slice::<Task>(&bytes).is_err());
    }
}

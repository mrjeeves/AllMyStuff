//! The approving endpoints exchange one identity each. Only our own signed
//! members receive a contact. To introduce themselves later, they must prove
//! possession of their own invitation on a channel authenticated as that key.
use super::*;
use allmystuff_peer::sharing::connection_key;

#[derive(Default, Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub(super) struct Privacy {
    pub(super) active: bool,
    // Only on the approving device. Never serialize these to the other end.
    issued: HashMap<String, String>,
    padding: String,
    // Only the individualized copy receives this.
    pub(super) ticket: Option<String>,
    // Received from the opposite endpoint. No identifiers until first contact.
    eligible: Vec<String>,
    revealed: HashMap<String, String>,
    revision: u64,
}

fn proof(id: &str, peer: &str, ticket: &str) -> String {
    connection_key(&format!("ams-reach/prove/{id}/{peer}/{ticket}"))[..32].to_owned()
}

#[test]
fn matches_browser_introduction() {
    assert_eq!(
        proof(&"1".repeat(32), &"c".repeat(52), &"2".repeat(32)),
        "1679a4b63bc958b1674a64bd109e2159"
    );
}

impl Side {
    pub(super) fn endpoint(&self) -> Self {
        let mut side = self.clone();
        side.devices.truncate(1);
        side
    }
}

impl Privacy {
    pub(super) fn merge(&mut self, incoming: &Link, current: &Link) -> Result<(), String> {
        let next = &incoming.privacy;
        if incoming.local.revision >= current.local.revision {
            if self.ticket.is_some()
                && self.ticket != next.ticket
                && incoming.local.revision == current.local.revision
            {
                return Err("Connection invitation changed".into());
            }
            self.issued.clone_from(&next.issued);
            self.padding.clone_from(&next.padding);
            // A removed device that joins again starts as a private contact.
            // Replaying the same ticket must not interrupt a live conversation.
            self.active = next.active || (self.active && self.ticket == next.ticket);
            self.ticket.clone_from(&next.ticket);
        }
        if incoming.remote.revision > current.remote.revision {
            self.eligible.clone_from(&next.eligible);
            self.revealed.clone_from(&next.revealed);
            self.revision = next.revision;
        }
        Ok(())
    }
}

impl Link {
    pub(super) fn restrict_legacy(&mut self) {
        if self.privacy.padding.is_empty() && self.privacy.ticket.is_none() {
            self.remote.devices.truncate(1);
            self.privacy = Privacy::default();
        }
    }

    pub(super) fn prepare(&mut self, me: &str) -> Result<(), String> {
        if !self.valid(me) {
            return Err("Invalid connection participants".into());
        }
        if self.local.anchor != me {
            if self.remote.devices.len() != 1
                || !self.privacy.ticket.as_deref().is_some_and(valid_id)
            {
                return Err("Waiting for the approving device".into());
            }
            return Ok(());
        }
        if self.privacy.padding.is_empty() {
            self.remote.devices.truncate(1);
            self.privacy = Privacy {
                active: true,
                padding: token()?,
                ..Default::default()
            };
        }
        let p = &mut self.privacy;
        p.issued.retain(|key, _| self.local.contains(key));
        for d in self.local.devices.iter().skip(1) {
            if !p.issued.contains_key(&d.key) {
                p.issued.insert(d.key.clone(), token()?);
            }
        }
        Ok(())
    }

    pub(super) fn valid_contact(&self) -> bool {
        let p = &self.privacy;
        self.remote.devices.len() == 1
            && p.ticket.as_deref().is_some_and(valid_id)
            && !p.active
            && p.issued.is_empty()
            && p.padding.is_empty()
            && p.eligible.is_empty()
            && p.revealed.is_empty()
            && p.revision == 0
    }

    pub(super) fn for_member(&self, peer: &str) -> Self {
        Self {
            remote: self.remote.endpoint(),
            privacy: Privacy {
                ticket: self.privacy.issued.get(pubkey_part(peer)).cloned(),
                ..Default::default()
            },
            ..self.clone()
        }
    }

    pub(super) fn roster_for(&self, peer: &str) -> Wire {
        let mut eligible = Vec::new();
        let p = &self.privacy;
        if self.local.fleet && self.remote.anchor == pubkey_part(peer) && !p.padding.is_empty() {
            eligible.extend(
                p.issued
                    .iter()
                    .map(|(key, pass)| proof(&self.id, key, pass)),
            );
            // Re-randomizing just the padding would identify the real entries.
            for i in eligible.len()..MAX_DEVICES {
                eligible.push(
                    connection_key(&format!("ams-reach/pad/{}/{}/{i}", p.padding, self.id))[..32]
                        .to_owned(),
                );
            }
            eligible.sort_unstable();
        }
        Wire::Roster {
            side: self.local.endpoint(),
            eligible,
        }
    }

    pub(super) fn receive_roster(&mut self, me: &str, side: Side, eligible: Vec<String>) -> bool {
        if me != self.local.anchor
            || side.anchor != self.remote.anchor
            || side.key != self.remote.key
            || side.fleet != self.remote.fleet
            || !side.valid()
            || side.revision <= self.privacy.revision
            || (self.privacy.revision == 0 && side.revision < self.remote.revision)
            // A legacy roster must never consume the first private update.
            || eligible.len() != if side.fleet { MAX_DEVICES } else { 0 }
            || !eligible.iter().all(|x| valid_id(x))
        {
            return false;
        }
        let p = &mut self.privacy;
        p.revealed.retain(|_, v| eligible.contains(v));
        p.eligible = eligible;
        p.revision = side.revision;
        let mut next = side.endpoint();
        next.devices.extend(
            self.remote
                .devices
                .iter()
                .skip(1)
                .filter(|d| p.revealed.contains_key(&d.key))
                .cloned(),
        );
        // Local sequence also advances for introductions. Keep the issuer's
        // high water mark separate so removing a member always takes effect.
        next.revision = self.remote.revision.saturating_add(1);
        self.remote = next;
        true
    }

    pub(super) fn introduce(&mut self, peer: &str, ticket: &str, device: &str) -> bool {
        if !self.remote.fleet
            || self.remote.devices.len() >= MAX_DEVICES
            || !valid_key(peer)
            || self.remote.contains(peer)
            || self.local.contains(peer)
            || !valid_id(ticket)
        {
            return false;
        }
        let commitment = proof(&self.id, peer, ticket);
        if !self.privacy.eligible.contains(&commitment) {
            return false;
        }
        self.privacy.revealed.insert(peer.into(), commitment);
        self.remote.devices.push(Device {
            key: peer.into(),
            label: label(device),
            art: None,
        });
        self.remote.revision = self.remote.revision.saturating_add(1);
        true
    }
}

impl Mesh {
    pub(in crate::mesh) async fn reach_direct(self: &Arc<Self>, id: &str) -> Result<(), String> {
        let Some(mut link) = self.direct.links().into_iter().find(|l| l.id == id) else {
            return Ok(());
        };
        if !link.privacy.active {
            link.privacy.active = true;
            self.direct_install(link).await?;
        }
        Ok(())
    }

    pub(super) fn start_introduction(self: &Arc<Self>, link: &Link) {
        let Some(ticket) = link.privacy.ticket.clone() else {
            return;
        };
        let id = link.id.clone();
        if !self.direct.inner.lock().introducing.insert(id.clone()) {
            return;
        }
        let peer = link.remote.anchor.clone();
        let weak = Arc::downgrade(self);
        crate::spawn(async move {
            let mut delay = 3;
            loop {
                let Some(mesh) = weak.upgrade() else { return };
                {
                    let mut st = mesh.direct.inner.lock();
                    if !st.introducing.contains(&id)
                        || !st.saved.links.iter().any(|l| {
                            l.id == id
                                && l.privacy.active
                                && l.privacy.ticket.as_ref() == Some(&ticket)
                        })
                    {
                        st.introducing.remove(&id);
                        return;
                    }
                }
                let msg = Wire::Reach {
                    id: id.clone(),
                    ticket: ticket.clone(),
                    device: label(&mesh.profile_label().unwrap_or_default()),
                };
                let _ = mesh
                    .send_intro(&support_id_from_device(&peer), &peer, &msg)
                    .await;
                mesh.release_intro(&peer).await;
                drop(mesh);
                tokio::time::sleep(Duration::from_secs(delay)).await;
                delay = (delay * 2).min(60);
            }
        });
    }
}

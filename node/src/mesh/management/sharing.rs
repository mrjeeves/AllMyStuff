//! External management replaces outgoing shares on each source device.
//! Only a signing host in the same closed fleet may publish its own policy.
//! Nothing here confers authority to open a device or to edit management.
use super::*;
use crate::shares::SharePolicy;

fn validate(policy: &SharePolicy, home: &Contact, roles: &Roles) -> Result<(), String> {
    if policy.fleet != home.fleet
        || policy.host == home.peer
        || policy.revision == 0
        || policy.recipients.is_empty()
        || policy
            .recipients
            .iter()
            .any(|(k, v)| !valid_device(k) || v.since == 0 || v.since > policy.revision)
    {
        return Err(DENIED.into());
    }
    if !policy.confirmed.is_empty() {
        return Err(DENIED.into());
    }
    manager(roles, &policy.host)?;
    Ok(())
}

impl Mesh {
    fn apply_retirements(self: &Arc<Self>, policy: SharePolicy) -> Result<(), String> {
        let retired = self.shares.apply_share_policy(policy)?;
        if !retired.is_empty() {
            self.emit_snapshot();
            let mesh = self.clone();
            crate::spawn(async move {
                mesh.publish_retired_shares(retired).await;
            });
        }
        Ok(())
    }

    pub(super) fn reconcile_manager_shares(
        self: &Arc<Self>,
        home: &Contact,
        book: &Book,
    ) -> Result<(), String> {
        if !book.scope(home) {
            return Err(STALE.into());
        }
        let mut policy = self.shares.share_policy(&home.fleet, &home.peer);
        let mut recipients = HashSet::new();
        // A destination is an address, never a grant in the reverse direction.
        // A paused bridge can still be reached over an ordinary mesh.
        for link in book.grants.iter().filter(|l| l.device_access) {
            recipients.insert(link.contact.peer.clone());
            recipients.extend(self.manager_recipients(&link.contact.peer));
        }
        if !recipients.is_empty() {
            // A confirmed mesh invitation may be addressed to a different
            // device in the same fleet. Keep its original anchor covered even
            // when the source later receives an edit for just that one key.
            let pinned = recipients.clone();
            for row in self.shares.snapshots() {
                if row
                    .nodes
                    .iter()
                    .any(|n| pinned.contains(pubkey_part(n.as_str())))
                {
                    if let Some(node) = row
                        .nodes
                        .first()
                        .map(|n| pubkey_part(n.as_str()))
                        .filter(|k| valid_device(k))
                    {
                        recipients.insert(node.to_owned());
                    }
                }
            }
        }
        let revision = policy.revision;
        policy.update(&recipients);
        if revision != policy.revision {
            self.apply_retirements(policy)?;
            if let Some(network) = self.fleet_network_id() {
                for sibling in self.fleet_siblings() {
                    self.sync_manager_retirements(&network, sibling.as_str());
                }
            }
        }
        Ok(())
    }

    pub(in crate::mesh) fn sync_manager_retirements(self: &Arc<Self>, network: &str, peer: &str) {
        let Ok(home) = self.manager_home() else {
            return;
        };
        let policy = self.shares.share_policy(&home.fleet, &home.peer);
        if policy.revision == 0 || !self.is_fleet_network(network) {
            return;
        }
        let mesh = self.clone();
        let network = network.to_string();
        let peer = pubkey_part(peer).to_owned();
        crate::spawn(async move {
            // Acknowledgement comes after the source's durable write. Always
            // send the latest full revision, including on fleet reconnect.
            for delay in [0, 2, 8] {
                if delay > 0 {
                    tokio::time::sleep(Duration::from_secs(delay)).await;
                }
                if !mesh.is_fleet_network(&network) || mesh.manager_home().as_ref() != Ok(&home) {
                    return;
                }
                let Ok(roles) = mesh.manager_roles(&home).await else {
                    continue;
                };
                if !roles.contains_key(&peer) {
                    return;
                }
                let mut policy = mesh.shares.share_policy(&home.fleet, &home.peer);
                policy.confirmed.clear();
                let revision = policy.revision;
                if mesh
                    .call_manager(&peer, RequestBody::SharePolicy { policy })
                    .await
                    .is_ok_and(|v| v.as_u64() == Some(revision))
                {
                    if let Err(err) =
                        mesh.shares
                            .confirm_policy(&home.fleet, &home.peer, revision, &peer)
                    {
                        tracing::warn!("Could not save share retirement receipt: {err}");
                    }
                    return;
                }
            }
            tracing::warn!(source=%short_id(&peer),"Share retirement not confirmed, retrying on fleet reconnect");
        });
    }

    pub(super) async fn receive_share_policy(
        self: &Arc<Self>,
        home: &Contact,
        from: &str,
        policy: SharePolicy,
    ) -> Answer {
        if policy.host != from || policy.fleet != home.fleet {
            return Err(DENIED.into());
        }
        let roles = self.signed_roles(home).await?;
        validate(&policy, home, &roles)?;
        let revision = policy.revision;
        self.apply_retirements(policy)?;
        Ok(json!(revision))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn withdrawals_require_current_local_authority_and_fleet() {
        let home = Contact {
            peer: "a".repeat(52),
            fleet: "b".repeat(64),
            name: "Home".into(),
        };
        let host = "c".repeat(52);
        let mut policy = SharePolicy {
            fleet: home.fleet.clone(),
            host: host.clone(),
            revision: 0,
            recipients: BTreeMap::new(),
            confirmed: HashSet::new(),
        };
        policy.update(&HashSet::from(["d".repeat(52)]));
        let roles = Roles::from([(host.clone(), "owner".into())]);
        assert!(validate(&policy, &home, &roles).is_ok());
        assert!(validate(&policy, &home, &Roles::from([(host, "member".into())])).is_err());
        policy.fleet = "e".repeat(64);
        assert!(validate(&policy, &home, &roles).is_err());
    }
}

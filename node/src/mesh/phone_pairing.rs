//! A scanned phone joins a private, temporary claim network. Review the
//! authenticated peer before sending a claim. A Connect Number is display only.
use super::{claim_code_network_id, pubkey_part, Mesh};
use allmystuff_cec_protocol::support_id_from_device;
use serde_json::{json, Value};
use std::{sync::Arc, time::Duration};
use tokio::sync::oneshot;

type Decision = (String, oneshot::Sender<Result<(), String>>);
pub(super) struct Window {
    network: String,
    decision: oneshot::Sender<Decision>,
}

fn check_selection(selected: &str, current: Option<&str>) -> Result<(), String> {
    if !selected.is_empty() && current == Some(selected) {
        Ok(())
    } else {
        Err("The phone changed or disconnected. Scan a new code.".into())
    }
}

impl Mesh {
    pub(crate) async fn phone_pairing(
        self: &Arc<Self>,
        action: &str,
        code: &str,
        peer: &str,
    ) -> Result<Value, String> {
        if code.len() != 26
            || !code
                .bytes()
                .all(|b| b.is_ascii_lowercase() || (b'2'..=b'7').contains(&b))
        {
            return Err("Invalid phone invitation.".into());
        }
        let network = claim_code_network_id(code);
        if action == "open" {
            let guard = self.acquire_claim().await?;
            let owner = self
                .local_node_id()
                .ok_or("Waiting for the PC to connect.")?;
            let number = support_id_from_device(&owner);
            let fleet = self.ownership.fleet_display_id();
            let (decision, wait) = oneshot::channel();
            *self.phone_pairing.lock() = Some(Window {
                network: network.clone(),
                decision,
            });
            let mesh = self.clone();
            // The task owns the lease and cleanup even on window close or IPC loss.
            tokio::spawn(async move {
                let _guard = guard;
                let deadline = tokio::time::Instant::now() + Duration::from_secs(300);
                mesh.open_claim_network(&network).await;
                if let Ok(Ok((selected, reply))) = tokio::time::timeout_at(deadline, wait).await {
                    let current = mesh.claimable_on_network(&network);
                    let result = if mesh.ownership.fleet_display_id() != fleet
                        || mesh.local_node_id().as_deref() != Some(&owner)
                        || tokio::time::Instant::now() >= deadline
                    {
                        Err("The PC or fleet changed, or the invitation expired.".into())
                    } else if let Err(reason) =
                        current.and_then(|id| check_selection(&selected, id.as_deref()))
                    {
                        Err(reason)
                    } else {
                        mesh.finish_code_claim(&network, &fleet, None, selected)
                            .await
                    };
                    let _ = reply.send(result);
                }
                mesh.phone_pairing.lock().take();
                mesh.close_claim_network(&network).await;
            });
            return Ok(json!({"number":number}));
        }

        let (reply, result) = oneshot::channel();
        {
            let mut active = self.phone_pairing.lock();
            let window = active
                .as_ref()
                .filter(|w| w.network == network)
                .ok_or("This invitation expired. Create a new code.")?;
            match action {
                "cancel" => {
                    active.take();
                    return Ok(Value::Null);
                }
                "poll" => {
                    let Some(id) = self.claimable_on_network(&window.network)? else {
                        return Ok(Value::Null);
                    };
                    let state = self.state.lock();
                    let phone = state
                        .session
                        .as_ref()
                        .and_then(|s| s.peers().find(|p| p.node.as_str() == id));
                    return Ok(phone.map(|p|json!({
                        "id":id,"name":p.label,"number":support_id_from_device(pubkey_part(&id))
                    })).unwrap_or(Value::Null));
                }
                "approve" => {
                    active
                        .take()
                        .unwrap()
                        .decision
                        .send((peer.to_owned(), reply))
                        .map_err(|_| "The invitation expired.")?;
                }
                _ => return Err("Unknown phone pairing action.".into()),
            }
        }
        result.await.map_err(|_| "The invitation closed.")??;
        Ok(Value::Null)
    }
}

#[cfg(test)]
mod tests {
    use super::check_selection;
    #[test]
    fn approval_is_for_the_reviewed_peer_only() {
        assert!(check_selection("device-a", Some("device-a")).is_ok());
        assert!(check_selection("device-a", Some("device-b")).is_err());
        assert!(check_selection("device-a", None).is_err());
        assert!(check_selection("", Some("")).is_err());
    }
}

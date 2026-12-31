//! Additional approval for AMS operations. MoM remains the authority for roles.
//! A challenge lives only in the requesting node. Only the enrolled public
//! keys travel with the fleet. PINs and decrypted keys never enter node IPC.
use super::{pubkey_part, Mesh};
use base64::{engine::general_purpose::STANDARD, Engine};
use parking_lot::Mutex;
use ring::signature::{UnparsedPublicKey, ECDSA_P256_SHA256_FIXED};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::BTreeMap,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tokio::sync::oneshot;

pub(super) const POLICY: &str = ":security/owners";
const DENIED: &str = "Fleet security changed. Refresh Security and try again.";
const WAIT: u64 = 120;

#[derive(Deserialize, serde::Serialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields)]
struct Key {
    key: String,
    code: bool,
}
#[derive(Deserialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields)]
struct Rules {
    pin: String,
    scope: String,
    version: u32,
    revision: String,
    previous: String,
    keys: BTreeMap<String, Key>,
    #[serde(default)]
    manager_keys: BTreeMap<String, String>,
    add: String,
    remove: String,
    managers: String,
}
fn verify(key: &str, domain: &str, body: &str, sig: &str) -> bool {
    verify_payload(key, format!("ams-{domain}-v1\n{body}").as_bytes(), sig)
}
fn verify_payload(key: &str, payload: &[u8], sig: &str) -> bool {
    let (Ok(key), Ok(signature)) = (STANDARD.decode(key), STANDARD.decode(sig)) else {
        return false;
    };
    UnparsedPublicKey::new(&ECDSA_P256_SHA256_FIXED, key)
        .verify(payload, &signature)
        .is_ok()
}
fn decode(scope: &str, value: &Value) -> Result<Rules, String> {
    let body = value["body"].as_str().ok_or(DENIED)?;
    let p: Rules = serde_json::from_str(body).map_err(|_| DENIED)?;
    if scope.is_empty()
        || body.len() > 7900
        || p.scope != scope
        || STANDARD.decode(&p.pin).map_or(true, |v| v.len() != 32)
        || p.version == 0
        || p.revision.len() != 36
        || p.keys.is_empty()
        || p.keys.len() > 32
        || p.manager_keys.len() > 32
        || p.manager_keys.iter().any(|(id, k)| {
            id.is_empty()
                || id.len() > 128
                || p.keys.contains_key(id)
                || STANDARD
                    .decode(k)
                    .map_or(true, |b| b.len() != 65 || b[0] != 4)
        })
        || p.keys
            .values()
            .map(|k| &k.key)
            .chain(p.manager_keys.values())
            .collect::<std::collections::HashSet<_>>()
            .len()
            != p.keys.len() + p.manager_keys.len()
        || p.keys.iter().any(|(id, k)| {
            id.is_empty()
                || id.len() > 128
                || STANDARD
                    .decode(&k.key)
                    .map_or(true, |b| b.len() != 65 || b[0] != 4)
        })
        || [&p.add, &p.remove, &p.managers]
            .iter()
            .any(|v| !matches!(v.as_str(), "allow" | "code" | "approval" | "manager"))
        || (!p.keys.values().any(|k| k.code)
            && [&p.add, &p.remove, &p.managers]
                .iter()
                .any(|v| v.as_str() == "code"))
    {
        return Err(DENIED.into());
    }
    Ok(p)
}
impl Rules {
    fn mode(&self, role: &str, action: &str) -> &str {
        if role == "owner" || matches!(action, "owner" | "dissolve") {
            "owner"
        } else if matches!(action, "controller" | "limited")
            || role == "controller"
            || (role == "limited" && action == "member")
        {
            &self.managers
        } else if action == "admit" {
            &self.add
        } else {
            &self.remove
        }
    }
}
struct Pending {
    created: Instant,
    tx: oneshot::Sender<Value>,
}
#[derive(Default)]
pub(super) struct Desk {
    pending: Mutex<BTreeMap<String, Pending>>,
    pub(super) edits: Mutex<()>,
}

/// Bind a second signature to the daemon's exact transition. Keep this alongside
/// the pending claim until the target accepts, never pre-admit a device.
pub(super) struct Approved {
    action: Value,
    at: u64,
    seal: Value,
}

pub(super) fn with_approval(
    network: &str,
    approved: Option<Approved>,
    fallback: super::Request,
) -> super::Request {
    let Some(Approved { action, at, seal }) = approved else {
        return fallback;
    };
    let mfa_code = match fallback {
        super::Request::GovernanceProposeRoleGrant { mfa_code, .. }
        | super::Request::GovernanceProposeRoleRevoke { mfa_code, .. }
        | super::Request::GovernanceProposeEvict { mfa_code, .. } => mfa_code,
        other => return other,
    };
    super::Request::GovernanceSubmitApproval {
        network: network.into(),
        action,
        at,
        seal,
        mfa_code,
    }
}

fn roster_action(target: &str, operation: &str) -> Result<Value, String> {
    Ok(match operation {
        "admit" => json!({"kind":"role_grant","target":target,"role":"member"}),
        "controller" | "limited" | "owner" => {
            json!({"kind":"role_grant","target":target,"role":operation})
        }
        "member" => json!({"kind":"role_revoke","target":target}),
        "remove" => json!({"kind":"evict","target":target}),
        _ => return Err(DENIED.into()),
    })
}

impl Mesh {
    async fn approval_rpc(&self, request: super::Request) -> Result<Value, String> {
        let r = self
            .client
            .request(&request)
            .await
            .map_err(|e| e.to_string())?;
        if !r.ok {
            return Err(r
                .error
                .unwrap_or_else(|| "Update MyOwnMesh to use fleet approvals.".into()));
        }
        r.data.ok_or_else(|| DENIED.into())
    }

    /// Only signed edits to our own fleet are accepted from this surface.
    pub(crate) async fn owner_policy(&self, input: Value) -> Result<Value, String> {
        let scope = self.fleet_network_id().ok_or(DENIED)?;
        let actor = self.local_node_id().ok_or(DENIED)?;
        let actor = pubkey_part(&actor);
        if !self.is_fleet_owner_signed(&scope).await {
            return Err(DENIED.into());
        }
        self.validate_rules(&scope, actor, &input["record"], true)?;
        let p = decode(&scope, &input["record"])?;
        let mut policy = json!({"keys":p.keys,"add":p.add,"remove":p.remove,"managers":p.managers});
        if !p.manager_keys.is_empty() {
            policy["manager_keys"] = json!(p.manager_keys);
        }
        let action = json!({"kind":"set_policy","policy":policy});
        if input.get("seal").is_none() {
            return self
                .approval_rpc(super::Request::GovernancePrepareApproval {
                    network: scope,
                    action,
                })
                .await;
        }
        let at = input["at"].as_u64().ok_or(DENIED)?;
        if input["seal"]["signer"] != actor {
            return Err(DENIED.into());
        }
        let mfa_code = input["code"].as_str().map(str::to_owned);
        self.approval_rpc(super::Request::GovernanceSubmitApproval {
            network: scope.clone(),
            action,
            at,
            seal: input["seal"].clone(),
            mfa_code,
        })
        .await?;
        let reply = self
            .approval_rpc(super::Request::GovernanceState { network: scope })
            .await?;
        let active = reply["state"]["transitions"].as_array().and_then(|log| {
            log.iter()
                .rev()
                .find(|t| t["variant"]["kind"] == "owner_policy")
        });
        if active.is_none_or(|t| t["variant"]["change"]["policy"] != policy) {
            return Err(
                "The change is awaiting mesh confirmation. Refresh Security before trying again."
                    .into(),
            );
        }
        Ok(Value::Bool(true))
    }
}

impl Mesh {
    fn owner_rules(&self, scope: &str) -> Result<Option<Rules>, String> {
        self.apps
            .for_scope(scope)
            .live_value(POLICY)
            .as_ref()
            .map(|v| decode(scope, v))
            .transpose()
    }
    pub(crate) fn owner_revision(&self, scope: &str) -> Result<Option<String>, String> {
        Ok(self.owner_rules(scope)?.map(|p| p.revision))
    }
    pub(super) async fn authorize_admission(
        &self,
        scope: &str,
        peer: &str,
        approved: Option<Approved>,
    ) -> bool {
        if !matches!(
            self.fleet_signed_role(scope).await.as_deref(),
            Some("owner" | "controller")
        ) {
            return false;
        }
        if let Some(role) = self.fleet_role_for(scope, peer).await {
            return role == "member";
        }
        self.client
            .request(&with_approval(
                scope,
                approved,
                super::Request::GovernanceProposeRoleGrant {
                    network: scope.into(),
                    target: pubkey_part(peer).into(),
                    role: "member".into(),
                    mfa_code: None,
                },
            ))
            .await
            .is_ok_and(|r| r.ok)
    }
    pub(super) fn protected_adds(&self, scope: &str) -> bool {
        self.owner_rules(scope)
            .map_or(true, |p| p.is_some_and(|r| r.add != "allow"))
    }
    pub(super) fn validate_rules(
        &self,
        scope: &str,
        actor: &str,
        value: &Value,
        local: bool,
    ) -> Result<(), String> {
        let old = self.apps.for_scope(scope).live_value(POLICY);
        validate_update(scope, actor, value, old.as_ref(), local)
    }
}
fn validate_update(
    scope: &str,
    actor: &str,
    value: &Value,
    prior: Option<&Value>,
    local: bool,
) -> Result<(), String> {
    let new = decode(scope, value)?;
    let old = prior.map(|v| decode(scope, v)).transpose()?;
    let signer = value["signer"].as_str().ok_or(DENIED)?;
    if actor != signer {
        return Err(DENIED.into());
    }
    let key = if let Some(ref p) = old {
        if !local && prior == Some(value) {
            return Ok(());
        }
        if new.version <= p.version
            || (local
                && (new.previous != p.revision || p.version.checked_add(1) != Some(new.version)))
        {
            return Err(DENIED.into());
        }
        p.keys.get(signer).ok_or(DENIED)?
    } else {
        if local && (new.version != 1 || !new.previous.is_empty() || new.keys.len() != 1) {
            return Err(DENIED.into());
        }
        new.keys.get(signer).ok_or(DENIED)?
    };
    if new.keys.get(signer).map(|k| &k.key) != Some(&key.key)
        || !verify(
            &key.key,
            "owners",
            value["body"].as_str().ok_or(DENIED)?,
            value["signature"].as_str().ok_or(DENIED)?,
        )
    {
        return Err(DENIED.into());
    }
    Ok(())
}
impl Mesh {
    pub(crate) fn answer_owner(&self, answer: Value) -> Result<(), String> {
        let id = answer["nonce"].as_str().ok_or(DENIED)?;
        let pending = self
            .approvals
            .pending
            .lock()
            .remove(id)
            .ok_or("This approval has expired.")?;
        pending
            .tx
            .send(answer)
            .map_err(|_| "This approval has expired.".into())
    }
    pub(super) async fn require_owner(
        &self,
        scope: &str,
        device: &str,
        action: &str,
    ) -> Result<Option<Approved>, String> {
        let Some(p) = self.owner_rules(scope)? else {
            return Ok(None);
        };
        let target = pubkey_part(device);
        let role = self.fleet_role_for(scope, target).await;
        let current = match role.as_deref() {
            Some(r) => r,
            None if action == "admit" => "new",
            None => return Err(DENIED.into()),
        };
        if current == "owner"
            && p.keys.contains_key(target)
            && !matches!(action, "owner" | "dissolve")
        {
            return Err(
                "Remove this owner’s approval key in Security before changing their role.".into(),
            );
        }
        if p.manager_keys.contains_key(target) && action != "admit" {
            return Err("Ask an owner to revoke this Manager PIN in Security before changing this device's role.".into());
        }
        let mode = p.mode(current, action);
        if mode == "allow" {
            return Ok(None);
        }
        let local = self.local_node_id().ok_or(DENIED)?;
        let requester = pubkey_part(&local);
        if !self.fleet_peer_may_manage(scope, requester).await
            || (mode == "owner" && !self.is_fleet_owner_signed(scope).await)
        {
            return Err(DENIED.into());
        }
        let manager = mode == "manager"
            && self.fleet_role_for(scope, requester).await.as_deref() == Some("controller");
        if manager && !p.manager_keys.contains_key(requester) {
            return Err("Register this device's Manager PIN in Security first.".into());
        }
        let nonce = {
            let mut bytes = [0u8; 24];
            getrandom::getrandom(&mut bytes).map_err(|_| DENIED)?;
            STANDARD.encode(bytes)
        };
        let expires = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| DENIED)?
            .as_millis() as u64
            + WAIT * 1000;
        let prepared = if target == requester || action == "dissolve" {
            None
        } else {
            let edit = roster_action(target, action)?;
            let req = self
                .approval_rpc(super::Request::GovernancePrepareApproval {
                    network: scope.into(),
                    action: edit.clone(),
                })
                .await?;
            if req["mode"] != if mode == "owner" { "approval" } else { mode }
                || req["at"].as_u64().is_none()
                || req["payload"].as_str().is_none()
            {
                return Err(DENIED.into());
            }
            Some((edit, req))
        };
        let body=json!({"mesh":prepared.as_ref().map(|(_,req)|req),"scope":scope,"requester":requester,"target":target,"action":action,"current":current,"mode":mode,"nonce":nonce,"expires":expires,"revision":p.revision}).to_string();
        let (tx, rx) = oneshot::channel();
        {
            let mut queue = self.approvals.pending.lock();
            queue.retain(|_, v| {
                !v.tx.is_closed() && v.created.elapsed() < Duration::from_secs(WAIT)
            });
            if queue.len() >= 12 {
                return Err("Review pending approvals in Security first.".into());
            }
            queue.insert(
                nonce.clone(),
                Pending {
                    created: Instant::now(),
                    tx,
                },
            );
        }
        self.sink
            .emit("allmystuff://owner-request", json!({"body":body}));
        let result = tokio::time::timeout(Duration::from_secs(WAIT), rx).await;
        self.approvals.pending.lock().remove(&nonce);
        let answer = result
            .map_err(|_| "Owner approval timed out. Open AMS and try again.")?
            .map_err(|_| DENIED)?;
        let signer = answer["signer"]
            .as_str()
            .ok_or("Owner approval cancelled.")?;
        let (key, role_needed) = if manager {
            if signer != requester {
                return Err(DENIED.into());
            }
            (p.manager_keys.get(signer).ok_or(DENIED)?, "controller")
        } else {
            let key = p.keys.get(signer).ok_or(DENIED)?;
            if mode == "code" && !key.code {
                return Err(DENIED.into());
            }
            (&key.key, "owner")
        };
        if !verify(
            key,
            "approval",
            &body,
            answer["signature"].as_str().ok_or(DENIED)?,
        ) || self.fleet_role_for(scope, signer).await.as_deref() != Some(role_needed)
            || self.fleet_role_for(scope, target).await != role
            || !self.fleet_peer_may_manage(scope, requester).await
            || (mode == "owner" && !self.is_fleet_owner_signed(scope).await)
            || self.fleet_network_id().as_deref() != Some(scope)
            || self.owner_rules(scope)?.as_ref() != Some(&p)
        {
            return Err(DENIED.into());
        }
        // Verify before any local side effects, including a release notification.
        if let Some((_, req)) = &prepared {
            if !verify_payload(
                key,
                req["payload"].as_str().ok_or(DENIED)?.as_bytes(),
                answer["mesh_signature"].as_str().ok_or(DENIED)?,
            ) {
                return Err(DENIED.into());
            }
        }
        Ok(prepared.map(|(edit, req)| Approved {
            action: edit,
            at: req["at"].as_u64().unwrap_or_default(),
            seal: json!({"signer":signer,"signature":answer["mesh_signature"]}),
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    // Public fixtures signed in Web Crypto by owner-security.ts. No private keys.
    fn first() -> Value {
        json!({"body": r#"{"scope":"studio","pin":"eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHg=","version":1,"revision":"3de4cdf2-5ffa-4a1d-b302-2bb68b3f492f","previous":"","keys":{"alice":{"key":"BHOsXbYe/RT/ip8QhTkwo5T+UZ9Dlv4iczPpvuOmG91sw54LaCO+BrXi5XLGLWeHgEogBJJt3zCyXfSI2+Ar4lE=","code":true}},"add":"allow","remove":"code","managers":"approval"}"#,"signature":"WHJXYZb+V/Hys4wYn8LR5tnDmhXwMkwrEgAGvB4q7vx8g6fqfHDPQstpQzvYA6yLXlYUCxbORCb8fHloMqNGjg==", "signer":"alice"})
    }
    fn next() -> Value {
        json!({"body": r#"{"scope":"studio","pin":"eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHg=","version":2,"revision":"8b6200c7-9de0-46f0-82f5-c5d655a819aa","previous":"3de4cdf2-5ffa-4a1d-b302-2bb68b3f492f","keys":{"alice":{"key":"BHOsXbYe/RT/ip8QhTkwo5T+UZ9Dlv4iczPpvuOmG91sw54LaCO+BrXi5XLGLWeHgEogBJJt3zCyXfSI2+Ar4lE=","code":true}},"add":"code","remove":"code","managers":"approval"}"#,"signature":"pGFoEgfe8HkAZW94w6jmfqphc6IE48/aekDwGiu87hmawjD0jNbZvKBxE6jrDVtLYpw06HXkKFdKYHqKDC2N6A==", "signer":"alice"})
    }
    #[test]
    fn browser_policy_and_revision() {
        let a = first();
        let b = next();
        assert!(validate_update("studio", "alice", &a, None, true).is_ok());
        assert!(validate_update("studio", "alice", &b, Some(&a), true).is_ok());
        assert!(validate_update("studio", "alice", &b, Some(&b), false).is_ok());
        assert!(validate_update("studio", "alice", &b, Some(&b), true).is_err());
        assert!(validate_update("studio", "alice", &a, Some(&b), false).is_err());
        assert!(validate_update("studio", "bob", &a, None, true).is_err());
        assert!(validate_update("other", "alice", &a, None, false).is_err());
        let mut edited = b.clone();
        edited["body"] = json!(b["body"].as_str().unwrap().replace("approval", "allow"));
        assert!(validate_update("studio", "alice", &edited, Some(&a), true).is_err());
        let p = decode("studio", &b).unwrap();
        assert!(!verify(
            &p.keys["alice"].key,
            "approval",
            b["body"].as_str().unwrap(),
            b["signature"].as_str().unwrap()
        ));
    }
    #[test]
    fn owner_protection_has_precedence() {
        let p = decode("studio", &first()).unwrap();
        assert_eq!(p.mode("owner", "controller"), "owner");
        assert_eq!(p.mode("controller", "owner"), "owner");
        assert_eq!(p.mode("owner", "remove"), "owner");
        assert_eq!(p.mode("owner", "dissolve"), "owner");
        assert_eq!(p.mode("controller", "member"), "approval");
        assert_eq!(p.mode("member", "controller"), "approval");
        assert_eq!(p.mode("controller", "remove"), "approval");
        assert_eq!(p.mode("member", "remove"), "code");
        let mut delegated = p.clone();
        delegated.managers = "manager".into();
        assert_eq!(delegated.mode("member", "controller"), "manager");
        assert_eq!(delegated.mode("controller", "owner"), "owner");
        assert_eq!(delegated.mode("owner", "remove"), "owner");
        assert_eq!(delegated.mode("controller", "dissolve"), "owner");
        assert_eq!(p.mode("member", "limited"), "approval");
        assert_eq!(p.mode("limited", "member"), "approval");
        assert_eq!(p.mode("limited", "remove"), "code");
        assert_eq!(p.mode("new", "admit"), "allow");
    }
    #[test]
    fn no_code_rule_without_an_authenticator() {
        let mut a = first();
        a["body"] = json!(a["body"].as_str().unwrap().replace("true", "false"));
        assert!(decode("studio", &a).is_err());
    }
}

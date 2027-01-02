use crate::to_json;
use allmystuff_protocol::{
    claim_code_from_bytes, claim_code_network_id, derive_fleet_network_id, format_claim_code,
    ControlMessage, OwnershipControl, CLAIM_CODE_BYTES,
};
use myownmesh_protocol::network_state::{
    merge_governance, proposal_timestamp, transition_payload, unix_seconds, ApprovalAction,
    NetworkKind, NetworkState, OwnerSeal, Role, Transition, TransitionVariant,
};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use wasm_bindgen::prelude::*;

#[derive(Default, Deserialize, Serialize)]
struct Proof {
    #[serde(default)]
    transitions: Vec<Transition>,
    #[serde(default)]
    member_log: Vec<Transition>,
}

#[derive(Serialize)]
struct Verified {
    proof: Proof,
    roles: BTreeMap<String, Role>,
    removed: Vec<String>,
    topology: Option<myownmesh_protocol::config::TopologyMode>,
}

#[wasm_bindgen]
pub fn browser_claim_code(bytes: &[u8]) -> Option<String> {
    (bytes.len() == CLAIM_CODE_BYTES).then(|| format_claim_code(&claim_code_from_bytes(bytes)))
}

#[wasm_bindgen]
pub fn browser_claim_network(code: &str) -> String {
    claim_code_network_id(code)
}

#[wasm_bindgen]
pub fn browser_fleet_network(key: &str) -> String {
    derive_fleet_network_id(key)
}

#[wasm_bindgen]
pub fn browser_fleet_display_id(key: &str) -> String {
    allmystuff_peer::fleet_display_id(Some(key))
}

#[wasm_bindgen]
pub fn browser_verify_fleet(
    network: &str,
    claimer: &str,
    previous: Option<String>,
    incoming: &str,
) -> Option<String> {
    let previous = previous
        .map(|json| serde_json::from_str(&json))
        .transpose()
        .ok()?
        .unwrap_or_default();
    let incoming: Proof = serde_json::from_str(incoming).ok()?;
    check(network, claimer, previous, incoming).map(|v| to_json(&v))
}

// Keep both inputs and their combined result bounded. Recheck the stored
// side too: an older client could have cached unverified member decisions.
fn project(
    network: &str,
    claimer: &str,
    previous: &Proof,
    incoming: &Proof,
) -> Option<(NetworkState, Vec<String>)> {
    const MAX_LOG: usize = 768;
    const MAX_MEMBERS: usize = 2 * MAX_LOG;
    if previous.transitions.len() > MAX_LOG
        || incoming.transitions.len() > MAX_LOG
        || previous.member_log.len() > MAX_MEMBERS
        || incoming.member_log.len() > MAX_LOG
    {
        return None;
    }
    let mut state = merge_governance(network, &previous.transitions, &incoming.transitions).ok()?;
    if state.transitions.len() > MAX_LOG || state.kind != NetworkKind::Closed {
        return None;
    }
    if previous.transitions.is_empty() && !state.access_for(claimer).may_manage_members() {
        return None;
    }
    let removed = state.project_members(&previous.member_log, &incoming.member_log, unix_seconds());
    if state.member_log.len() > MAX_MEMBERS {
        return None;
    }
    Some((state, removed.into_iter().collect()))
}

fn check(network: &str, claimer: &str, previous: Proof, incoming: Proof) -> Option<Verified> {
    let (state, removed) = project(network, claimer, &previous, &incoming)?;
    Some(Verified {
        topology: state.topology,
        removed,
        proof: Proof {
            transitions: state.transitions,
            member_log: state.member_log,
        },
        roles: state.roles,
    })
}

// The key stays in Web Crypto. Only the canonical bytes leave Rust, and
// every result passes the same signature and role checks as an inbound log.
fn change(action: &str, target: &str) -> Option<TransitionVariant> {
    if action == "found" && target.is_empty() {
        return Some(TransitionVariant::KindChange {
            to: NetworkKind::Closed,
        });
    }
    if myownmesh_protocol::identity::normalize_device_id(target)
        .ok()?
        .as_str()
        != target
    {
        return None;
    }
    match action {
        "promote" => Some(TransitionVariant::RoleGrant {
            target: target.into(),
            role: Role::Controller,
        }),
        "demote" => Some(TransitionVariant::RoleRevoke {
            target: target.into(),
        }),
        "admit" => Some(TransitionVariant::RoleGrant {
            target: target.into(),
            role: Role::Member,
        }),
        "remove" => Some(TransitionVariant::Evict {
            target: target.into(),
        }),
        _ => None,
    }
}

// Hold a single verified snapshot across both asynchronous Web Crypto
// signatures. In particular, never recompute the timestamp between them.
#[wasm_bindgen]
pub struct BrowserFleetChange {
    network: String,
    signer: String,
    prior: Proof,
    action: String,
    target: String,
    entry: Transition,
    request: Option<String>,
}

#[wasm_bindgen]
pub fn browser_fleet_prepare(
    network: &str,
    signer: &str,
    previous: Option<String>,
    action: &str,
    target: &str,
    at: u32,
) -> Option<BrowserFleetChange> {
    // Only the transport-facing claimer lookup accepts display names.
    // Signatures and policy maps always use the exact wire identity.
    if myownmesh_protocol::identity::normalize_device_id(signer)
        .ok()?
        .as_str()
        != signer
    {
        return None;
    }
    if action == "policy" {
        let proof: Proof = serde_json::from_str(&previous?).ok()?;
        let (state, _) = project(network, signer, &Proof::default(), &proof)?;
        let policy = serde_json::from_str(target).ok()?;
        let (entry, request) = state
            .prepare_approval(signer, &ApprovalAction::SetPolicy { policy }, u64::from(at))
            .ok()?;
        return Some(BrowserFleetChange {
            network: network.into(),
            signer: signer.into(),
            prior: proof,
            action: action.into(),
            target: target.into(),
            entry,
            request: Some(to_json(&request)),
        });
    }
    let mut request = None;
    let variant = change(action, target)?;
    let mut timestamp = u64::from(at);
    let (prior, witness) = if action == "found" {
        if previous.is_some() {
            return None;
        }
        (Proof::default(), None)
    } else {
        let proof: Proof = serde_json::from_str(&previous?).ok()?;
        let (state, _) = project(network, signer, &Proof::default(), &proof)?;
        // Match closed-fleet governance. Managers may administer members
        // and other managers. The target check below excludes owners.
        if target == signer || !state.access_for(signer).may_manage_members() {
            return None;
        }
        match (action, state.access_for(target).role()) {
            ("admit", None)
            | ("promote" | "remove", Some(Role::Member))
            | ("demote", Some(Role::Controller)) => (),
            _ => return None,
        }
        timestamp =
            proposal_timestamp(timestamp, &variant, &state.roles, &state.member_log).ok()?;
        let witness = state.role_witness(&state.member_log, &variant, signer)?;
        if state.owner_policy().is_some() {
            let edit = match &variant {
                TransitionVariant::RoleGrant { target, role } => ApprovalAction::RoleGrant {
                    target: target.clone(),
                    role: *role,
                },
                TransitionVariant::RoleRevoke { target } => ApprovalAction::RoleRevoke {
                    target: target.clone(),
                },
                TransitionVariant::Evict { target } => ApprovalAction::Evict {
                    target: target.clone(),
                },
                _ => return None,
            };
            let (_, challenge) = state.prepare_approval(signer, &edit, timestamp).ok()?;
            request = Some(to_json(&challenge));
        }
        (
            Proof {
                transitions: state.transitions,
                member_log: state.member_log,
            },
            Some(witness),
        )
    };
    Some(BrowserFleetChange {
        network: network.into(),
        signer: signer.into(),
        prior,
        action: action.into(),
        target: target.into(),
        request,
        entry: Transition {
            at: timestamp,
            variant,
            witness,
            signers: vec![signer.into()],
            signatures: Vec::new(),
        },
    })
}

#[wasm_bindgen]
impl BrowserFleetChange {
    pub fn approval_request(&self) -> Option<String> {
        self.request.clone()
    }
    pub fn attach_approval(&mut self, proof: &str) -> bool {
        let Ok(seal) = serde_json::from_str::<OwnerSeal>(proof) else {
            return false;
        };
        if self.request.is_none() {
            return false;
        }
        if let TransitionVariant::OwnerPolicy { change } = &mut self.entry.variant {
            change.seal = seal;
        } else if let Some(witness) = self.entry.witness.as_mut() {
            witness.approval = Some(seal);
        } else {
            return false;
        }
        true
    }
    pub fn payload(&self) -> Vec<u8> {
        transition_payload(&self.network, &self.entry.variant)
    }

    pub fn witness_payload(&self) -> Option<Vec<u8>> {
        self.entry
            .witness
            .as_ref()
            .map(|w| w.payload(&self.network, &self.entry.variant, self.entry.at))
    }

    pub fn commit(self, signature: &[u8], witness_signature: &[u8]) -> Option<String> {
        let Self {
            network,
            signer,
            prior,
            action,
            target,
            mut entry,
            ..
        } = self;
        let encode = |bytes: &[u8]| {
            data_encoding::BASE32_NOPAD
                .encode(bytes)
                .to_ascii_lowercase()
        };
        if signature.len() != 64 {
            return None;
        }
        entry.signatures.push(encode(signature));
        match &mut entry.witness {
            Some(w) if witness_signature.len() == 64 => w.signature = encode(witness_signature),
            None if witness_signature.is_empty() => (),
            _ => return None,
        }
        let mut next = Proof::default();
        match action.as_str() {
            "found" => next.transitions.push(entry),
            "promote" | "demote" | "policy" => {
                next.transitions = prior.transitions.clone();
                next.transitions.push(entry);
            }
            _ => next.member_log.push(entry),
        }
        let verified = check(&network, &signer, prior, next)?;
        let expected = match action.as_str() {
            "policy" => verified.proof.transitions.last().is_some_and(|t|matches!(&t.variant,TransitionVariant::OwnerPolicy{change} if change.policy.is_some() && change.policy==serde_json::from_str(&target).ok())),
            "found" => verified.roles.get(&signer) == Some(&Role::Owner),
            "promote" => verified.roles.get(&target) == Some(&Role::Controller),
            "demote" | "admit" => verified.roles.get(&target) == Some(&Role::Member),
            "remove" => verified.removed.contains(&target),
            _ => false,
        };
        expected.then(|| to_json(&verified))
    }
}

#[wasm_bindgen]
pub fn browser_fleet_message(
    kind: &str,
    owner: &str,
    key: &str,
    name: &str,
    venue: Option<String>,
) -> Option<String> {
    let message = match kind {
        "claim" => OwnershipControl::Claim {
            owner: owner.into(),
        },
        "claimed" => OwnershipControl::Claimed {
            owner: owner.into(),
        },
        "fleet_key" => OwnershipControl::FleetKey {
            key: key.into(),
            name: name.into(),
            venue,
        },
        "declined" => OwnershipControl::Declined {
            reason: "The browser could not save this claim. Check site storage and try again."
                .into(),
        },
        "release" => OwnershipControl::Release,
        "fleet_departed" => OwnershipControl::FleetDeparted,
        _ => return None,
    };
    Some(to_json(&ControlMessage::Ownership(message)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::{Signer, SigningKey};

    fn public(key: &SigningKey) -> String {
        data_encoding::BASE32_NOPAD
            .encode(key.verifying_key().as_bytes())
            .to_ascii_lowercase()
    }

    fn sign(network: &str, key: &SigningKey, variant: TransitionVariant, at: u64) -> Transition {
        let signature = key.sign(&transition_payload(network, &variant));
        Transition {
            at,
            witness: None,
            variant,
            signers: vec![public(key)],
            signatures: vec![data_encoding::BASE32_NOPAD
                .encode(&signature.to_bytes())
                .to_ascii_lowercase()],
        }
    }

    #[test]
    fn founder_can_admit_and_remove_but_member_cannot_sign_for_owner() {
        let owner = SigningKey::from_bytes(&[32; 32]);
        let device = SigningKey::from_bytes(&[33; 32]);
        let id = public(&device);
        let sign_action =
            |key: &SigningKey, previous: Option<String>, action: &str, target: &str| {
                let change =
                    browser_fleet_prepare("studio", &public(key), previous, action, target, 10)?;
                let witness = change
                    .witness_payload()
                    .map(|p| key.sign(&p).to_bytes().to_vec())
                    .unwrap_or_default();
                let signature = key.sign(&change.payload());
                change.commit(&signature.to_bytes(), &witness)
            };
        let prior = |s: &str| {
            Some(serde_json::from_str::<serde_json::Value>(s).unwrap()["proof"].to_string())
        };
        let genesis = sign_action(&owner, None, "found", "").unwrap();
        assert!(sign_action(&device, prior(&genesis), "admit", &id).is_none());
        assert!(sign_action(&owner, prior(&genesis), "found", "").is_none());
        let prepare = || {
            browser_fleet_prepare("studio", &public(&owner), prior(&genesis), "admit", &id, 10)
                .unwrap()
        };
        let signed = owner.sign(&prepare().payload()).to_bytes();
        let witness = owner.sign(&prepare().witness_payload().unwrap()).to_bytes();
        assert!(prepare().commit(&[0; 64], &witness).is_none());
        assert!(prepare().commit(&signed, &[]).is_none());
        assert!(prepare().commit(&signed, &[0; 64]).is_none());
        let added = sign_action(&owner, prior(&genesis), "admit", &id).unwrap();
        assert!(sign_action(&device, prior(&added), "remove", &public(&owner)).is_none());
        assert!(sign_action(&device, prior(&added), "promote", &id).is_none());
        let promoted = sign_action(&owner, prior(&added), "promote", &id).unwrap();
        assert!(sign_action(&owner, prior(&promoted), "remove", &id).is_none());
        let demoted = sign_action(&owner, prior(&promoted), "demote", &id).unwrap();
        let removed = sign_action(&owner, prior(&demoted), "remove", &id).unwrap();
        assert_eq!(
            serde_json::from_str::<serde_json::Value>(&removed).unwrap()["removed"],
            serde_json::json!([&id])
        );
        let rejoined = sign_action(&owner, prior(&removed), "admit", &id).unwrap();
        assert_eq!(
            serde_json::from_str::<serde_json::Value>(&rejoined).unwrap()["removed"],
            serde_json::json!([])
        );
        let replay = browser_verify_fleet(
            "studio",
            &public(&owner),
            prior(&rejoined),
            &prior(&removed).unwrap(),
        )
        .unwrap();
        assert_eq!(
            serde_json::from_str::<serde_json::Value>(&replay).unwrap()["roles"][&id],
            "member"
        );
    }

    #[test]
    fn fleet_summary_uses_the_verified_connection_type() {
        let network = "fleet-test";
        let owner = SigningKey::from_bytes(&[1; 32]);
        let found = sign(
            network,
            &owner,
            TransitionVariant::KindChange {
                to: NetworkKind::Closed,
            },
            1,
        );
        let ring = sign(
            network,
            &owner,
            TransitionVariant::TopologyChange {
                to: myownmesh_protocol::config::TopologyMode::Ring {
                    n_preferred: Some(3),
                },
            },
            2,
        );
        let proof = Proof {
            transitions: vec![found, ring],
            ..Proof::default()
        };
        let result = check(network, &public(&owner), Proof::default(), proof).unwrap();
        let summary = serde_json::to_value(result).unwrap();
        assert_eq!(summary["topology"]["kind"], "ring");
        assert_eq!(summary["topology"]["n_preferred"], 3);
    }

    #[test]
    fn verifies_membership_and_preserves_signed_eviction() {
        let network = "fleet-test";
        let owner = SigningKey::from_bytes(&[1; 32]);
        let other = SigningKey::from_bytes(&[2; 32]);
        let device = public(&other);
        let genesis = sign(
            network,
            &owner,
            TransitionVariant::KindChange {
                to: NetworkKind::Closed,
            },
            1,
        );
        let admit = sign(
            network,
            &owner,
            TransitionVariant::RoleGrant {
                target: device.clone(),
                role: Role::Member,
            },
            2,
        );
        let proof = || Proof {
            transitions: vec![genesis.clone()],
            member_log: vec![admit.clone()],
        };
        let first = check(network, &public(&owner), Proof::default(), proof()).unwrap();
        assert_eq!(first.roles.get(&device), Some(&Role::Member));
        assert!(check(network, &device, Proof::default(), proof()).is_none());
        assert!(check("other-network", &public(&owner), Proof::default(), proof()).is_none());
        let evict = sign(
            network,
            &owner,
            TransitionVariant::Evict {
                target: device.clone(),
            },
            3,
        );
        let latest = check(
            network,
            &public(&owner),
            first.proof,
            Proof {
                transitions: vec![],
                member_log: vec![evict],
            },
        )
        .unwrap();
        assert!(!latest.roles.contains_key(&device));
        let replay = check(network, &public(&owner), latest.proof, proof()).unwrap();
        assert!(!replay.roles.contains_key(&device));
    }
}

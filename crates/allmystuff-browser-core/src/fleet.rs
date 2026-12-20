use crate::to_json;
use allmystuff_protocol::{
    claim_code_from_bytes, claim_code_network_id, derive_fleet_network_id, format_claim_code,
    ControlMessage, OwnershipControl, CLAIM_CODE_BYTES,
};
use myownmesh_protocol::network_state::{
    member_log_verdict, merge_member_logs, proposal_timestamp, transition_payload, verify_log,
    NetworkKind, Role, Transition, TransitionVariant,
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

fn check(network: &str, claimer: &str, previous: Proof, incoming: Proof) -> Option<Verified> {
    let bootstrap = previous.transitions.is_empty();
    let transitions = if incoming.transitions.starts_with(&previous.transitions) {
        incoming.transitions
    } else if previous.transitions.starts_with(&incoming.transitions) {
        previous.transitions
    } else {
        return None;
    };
    // Bound the verified cache and work on authenticated network frames.
    if transitions.is_empty() || transitions.len() > 768 || incoming.member_log.len() > 768 {
        return None;
    }
    let governance = verify_log(network, &transitions).ok()?;
    if governance.kind != NetworkKind::Closed {
        return None;
    }
    if bootstrap
        && !matches!(
            governance.roles.get(claimer),
            Some(Role::Controller | Role::Owner)
        )
    {
        return None;
    }
    // Keep verified signatures, even if we haven't caught up to the authority
    // that authored a given member change yet.
    let mut member_log = incoming.member_log;
    member_log.retain(|entry| {
        myownmesh_protocol::network_state::verify_transition_signatures(network, entry).is_ok()
    });
    let member_log = merge_member_logs(&previous.member_log, &member_log);
    if member_log.len() > 1536 {
        return None;
    }
    let mut roles = governance.roles.clone();
    let mut removed = Vec::new();
    for (peer, granted) in member_log_verdict(&governance, &member_log, network) {
        if granted {
            roles.entry(peer).or_insert(Role::Member);
        } else if !roles.contains_key(&peer) {
            removed.push(peer);
        }
    }
    Some(Verified {
        topology: governance.topology,
        removed,
        proof: Proof {
            transitions,
            member_log,
        },
        roles,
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
    if target.len() != 52
        || !target
            .bytes()
            .all(|c| c.is_ascii_lowercase() || (b'2'..=b'7').contains(&c))
    {
        return None;
    }
    data_encoding::BASE32_NOPAD
        .decode(target.to_ascii_uppercase().as_bytes())
        .ok()?;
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

#[wasm_bindgen]
pub fn browser_fleet_payload(network: &str, action: &str, target: &str) -> Option<Vec<u8>> {
    Some(transition_payload(network, &change(action, target)?))
}

#[wasm_bindgen]
pub fn browser_fleet_commit(
    network: &str,
    signer: &str,
    previous: Option<String>,
    action: &str,
    target: &str,
    at: u32,
    signature: &[u8],
) -> Option<String> {
    let variant = change(action, target)?;
    let mut prior = Proof::default();
    let mut next = Proof::default();
    let mut timestamp = u64::from(at);
    if action == "found" {
        if previous.is_some() {
            return None;
        }
    } else {
        let verified = check(
            network,
            signer,
            Proof::default(),
            serde_json::from_str(&previous?).ok()?,
        )?;
        // Match closed-fleet governance. Managers may administer members
        // and other managers. The target check below excludes owners.
        if target == signer
            || !matches!(
                verified.roles.get(signer),
                Some(Role::Owner | Role::Controller)
            )
        {
            return None;
        }
        match (action, verified.roles.get(target)) {
            ("admit", None)
            | ("promote" | "remove", Some(Role::Member))
            | ("demote", Some(Role::Controller)) => (),
            _ => return None,
        }
        timestamp = proposal_timestamp(
            timestamp,
            &variant,
            &verified.roles,
            &verified.proof.member_log,
        )
        .ok()?;
        prior = verified.proof;
    }
    let entry = Transition {
        at: timestamp,
        variant,
        signers: vec![signer.into()],
        signatures: vec![data_encoding::BASE32_NOPAD
            .encode(signature)
            .to_ascii_lowercase()],
    };
    if matches!(action, "promote" | "demote") {
        next.transitions = prior.transitions.clone();
        next.transitions.push(entry);
    } else if action == "found" {
        next.transitions.push(entry);
    } else {
        next.member_log.push(entry);
    }
    let verified = check(network, signer, prior, next)?;
    let expected = match action {
        "found" => verified.roles.get(signer) == Some(&Role::Owner),
        "promote" => verified.roles.get(target) == Some(&Role::Controller),
        "demote" | "admit" => verified.roles.get(target) == Some(&Role::Member),
        "remove" => !verified.roles.contains_key(target),
        _ => false,
    };
    expected.then(|| to_json(&verified))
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
                let bytes = browser_fleet_payload("studio", action, target)?;
                browser_fleet_commit(
                    "studio",
                    &public(key),
                    previous,
                    action,
                    target,
                    10,
                    &key.sign(&bytes).to_bytes(),
                )
            };
        let prior = |s: &str| {
            Some(serde_json::from_str::<serde_json::Value>(s).unwrap()["proof"].to_string())
        };
        let genesis = sign_action(&owner, None, "found", "").unwrap();
        assert!(sign_action(&device, prior(&genesis), "admit", &id).is_none());
        assert!(sign_action(&owner, prior(&genesis), "found", "").is_none());
        assert!(browser_fleet_commit(
            "studio",
            &public(&owner),
            prior(&genesis),
            "admit",
            &id,
            10,
            &[0; 64]
        )
        .is_none());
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

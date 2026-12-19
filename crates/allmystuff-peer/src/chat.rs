//! A mesh chat identity is bound to the authenticated device.
//! It is never a grant or proof of local fleet membership.
use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B64, Engine};
use ring::signature::{Ed25519KeyPair, KeyPair, UnparsedPublicKey, ED25519};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

pub const PREFIX: &str = "fleet:mesh:";

#[derive(Serialize, Deserialize, Clone)]
pub struct Proof {
    pub key: String,
    signature: String,
}

fn binding(peer: &str) -> String {
    format!("AMS chat member v1\0{peer}")
}

fn signer(key: &str) -> Ed25519KeyPair {
    let seed = Sha256::new()
        .chain_update(b"AMS chat identity v1\0")
        .chain_update(key.as_bytes())
        .finalize();
    Ed25519KeyPair::from_seed_unchecked(&seed).expect("SHA-256 seed is 32 bytes")
}

pub fn proof(key: &str, peer: &str) -> Proof {
    let signer = signer(key);
    Proof {
        key: B64.encode(signer.public_key()),
        signature: B64.encode(signer.sign(binding(peer).as_bytes())),
    }
}

// A standalone device represents only its own authenticated transport key.
pub fn single(peer: &str) -> Proof {
    Proof {
        key: B64.encode(Sha256::digest(format!("AMS chat device v1\0{peer}"))),
        signature: String::new(),
    }
}

impl Proof {
    pub fn verified(&self, peer: &str) -> bool {
        if self.signature.is_empty() {
            return self.key == single(peer).key;
        }
        if self.key.len() != 43 || self.signature.len() != 86 {
            return false;
        }
        let (Ok(public), Ok(signature)) = (B64.decode(&self.key), B64.decode(&self.signature))
        else {
            return false;
        };
        UnparsedPublicKey::new(&ED25519, public)
            .verify(binding(peer).as_bytes(), &signature)
            .is_ok()
    }
}

pub fn pair(a: &str, b: &str) -> String {
    format!("{PREFIX}{}.{}", a.min(b), a.max(b))
}

// A return address is the stable pair of Chat identities, never a mesh name,
// device label or grant. Only the current route can supply the other identity.
pub fn counterpart<'a>(mine: &str, thread: &'a str) -> Option<&'a str> {
    let (a, b) = thread.strip_prefix(PREFIX)?.split_once('.')?;
    if a.len() != 43 || b.len() != 43 || a >= b {
        return None;
    }
    if mine == a {
        Some(b)
    } else if mine == b {
        Some(a)
    } else {
        None
    }
}

// The original signature binds the text, author, thread and message ID.
// Bind that exact signature (including its public key) to the authenticated
// hop. This is neither a device introduction nor a reusable grant.
fn relay_payload(helper: &str, original: &str) -> Vec<u8> {
    Sha256::new()
        .chain_update(b"AMS chat fleet relay v1\0")
        .chain_update(helper.as_bytes())
        .chain_update(b"\0")
        .chain_update(original.as_bytes())
        .finalize()
        .to_vec()
}

pub fn attest_relay(key: &str, helper: &str, original: &str) -> String {
    B64.encode(signer(key).sign(&relay_payload(helper, original)))
}

pub fn verified_relay(
    mine: &str,
    thread: &str,
    helper: &str,
    original: &str,
    attestation: &str,
) -> bool {
    if attestation.len() != 86 || original.is_empty() {
        return false;
    }
    let Some(other) = counterpart(mine, thread) else {
        return false;
    };
    let (Ok(public), Ok(signature)) = (B64.decode(other), B64.decode(attestation)) else {
        return false;
    };
    UnparsedPublicKey::new(&ED25519, public)
        .verify(&relay_payload(helper, original), &signature)
        .is_ok()
}

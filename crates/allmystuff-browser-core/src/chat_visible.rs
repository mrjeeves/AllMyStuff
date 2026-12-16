//! AMS 0.5.2 node/src/chat_visible.rs. Use the same proof, device binding
//! and canonical thread ID for ordinary browser WebRTC connections.
use data_encoding::BASE64URL_NOPAD as B64;
use ring::signature::{Ed25519KeyPair, KeyPair, UnparsedPublicKey, ED25519};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use wasm_bindgen::prelude::*;

pub(super) const PREFIX: &str = "fleet:mesh:";

#[derive(Serialize, Deserialize, Clone)]
struct Proof {
    key: String,
    signature: String,
}

fn binding(peer: &str) -> String {
    format!("AMS chat member v1\0{peer}")
}

fn proof(key: &str, peer: &str) -> Proof {
    let seed = Sha256::new()
        .chain_update(b"AMS chat identity v1\0")
        .chain_update(key.as_bytes())
        .finalize();
    let signer = Ed25519KeyPair::from_seed_unchecked(&seed).expect("SHA-256 seed is 32 bytes");
    Proof {
        key: B64.encode(signer.public_key().as_ref()),
        signature: B64.encode(signer.sign(binding(peer).as_bytes()).as_ref()),
    }
}

// A standalone device represents only its own authenticated transport key.
fn single(peer: &str) -> Proof {
    Proof {
        key: B64.encode(&Sha256::digest(format!("AMS chat device v1\0{peer}"))),
        signature: String::new(),
    }
}

impl Proof {
    fn verified(&self, peer: &str) -> bool {
        if self.signature.is_empty() {
            return self.key == single(peer).key;
        }
        if self.key.len() != 43 || self.signature.len() != 86 {
            return false;
        }
        let (Ok(public), Ok(signature)) = (
            B64.decode(self.key.as_bytes()),
            B64.decode(self.signature.as_bytes()),
        ) else {
            return false;
        };
        UnparsedPublicKey::new(&ED25519, public)
            .verify(binding(peer).as_bytes(), &signature)
            .is_ok()
    }
}

fn pair(a: &str, b: &str) -> String {
    format!("{PREFIX}{}.{}", a.min(b), a.max(b))
}

#[wasm_bindgen]
pub fn browser_chat_proof(peer: &str, key: Option<String>) -> String {
    let cert = key.map_or_else(|| single(peer), |key| proof(&key, peer));
    serde_json::to_string(&cert).expect("chat proof")
}

#[wasm_bindgen]
pub fn browser_chat_thread(mine: &str, peer: &str, json: &str) -> Option<String> {
    let cert: Proof = serde_json::from_str(json).ok()?;
    (cert.key != mine && cert.verified(peer)).then(|| pair(mine, &cert.key))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn matches_native_binding_and_thread_order() {
        let a = proof("one", "desk");
        let b = single("laptop");
        assert_eq!(a.key, proof("one", "phone").key);
        assert_ne!(a.key, proof("two", "desk").key);
        let sig = browser_chat_proof("desk", Some("one".into()));
        let solo = browser_chat_proof("laptop", None);
        let thread = browser_chat_thread(&a.key, "laptop", &solo).unwrap();
        assert_eq!(browser_chat_thread(&b.key, "desk", &sig), Some(thread));
        assert!(browser_chat_thread(&b.key, "other", &sig).is_none());
        assert!(browser_chat_thread(&a.key, "desk", &sig).is_none());
        assert!(browser_chat_thread(&a.key, "other", &solo).is_none());
    }
}

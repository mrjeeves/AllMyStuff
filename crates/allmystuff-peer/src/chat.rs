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

pub fn proof(key: &str, peer: &str) -> Proof {
    let seed = Sha256::new()
        .chain_update(b"AMS chat identity v1\0")
        .chain_update(key.as_bytes())
        .finalize();
    let signer = Ed25519KeyPair::from_seed_unchecked(&seed).expect("SHA-256 seed is 32 bytes");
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

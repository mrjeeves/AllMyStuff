//! Shared management envelope and public signer identities. The native
//! gateway authenticates the transport and authorizes each operation.
use serde::{Deserialize, Serialize};

pub const CHANNEL: &str = "allmystuff/management/v1";

#[derive(Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Packet<B, A> {
    Ask { nonce: String, body: B },
    Reply { nonce: String, result: A },
}

#[derive(Clone, Serialize, Deserialize, Debug, PartialEq, Eq)]
pub struct Contact {
    pub peer: String,
    pub fleet: String,
    pub name: String,
}
impl Contact {
    pub fn valid(&self) -> bool {
        valid_device(&self.peer) && valid_fleet(&self.fleet) && self.name.len() <= 256
    }
}

pub fn valid_fleet(id: &str) -> bool {
    id.len() == 64 && id.bytes().all(|c| c.is_ascii_hexdigit())
}

pub fn valid_device(id: &str) -> bool {
    id.len() == 52
        && id
            .bytes()
            .all(|c| c.is_ascii_lowercase() || (b'2'..=b'7').contains(&c))
}

pub fn valid_id(id: &str) -> bool {
    id.len() == 32
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

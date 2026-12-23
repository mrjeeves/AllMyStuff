//! Platform-neutral decisions shared by the AMS node and WASM host.
#![forbid(unsafe_code)]
use allmystuff_graph::{Grant, MediaKind};
use sha2::{Digest, Sha256};
pub mod chat;
pub mod management;
pub mod sharing;

/// Stable across renames and claimant changes. Never use this as authority.
pub fn fleet_display_id(key: Option<&str>) -> String {
    let Some(key) = key.filter(|key| !key.is_empty()) else {
        return String::new();
    };
    let mut digest = Sha256::new();
    digest.update(b"AMS fleet display v1\0");
    digest.update(key.as_bytes());
    format!("{:x}", digest.finalize())
}

/// Dismissal key for an incoming grant. One console can span several grants.
pub fn incoming_resource(node: &str, scope: Option<&str>, grant: &Grant) -> String {
    let key = match (grant.media, scope) {
        (MediaKind::Display, Some(s)) if s == "screen" || s.starts_with("screen:") => {
            "console".into()
        }
        (MediaKind::Input, Some("control"))
        | (MediaKind::Audio, Some("system-audio"))
        | (MediaKind::Clipboard, Some("clipboard")) => "console".into(),
        (_, Some(s)) => format!("{:?}:{:?}:{s}", grant.media, grant.role),
        (_, None) => format!("legacy:{}", grant.id),
    };
    format!("{:x}", Sha256::digest(format!("{node}\0{key}")))
}

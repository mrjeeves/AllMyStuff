pub(super) use allmystuff_peer::chat::PREFIX;
use allmystuff_peer::chat::{pair, proof, single, Proof};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub fn browser_chat_proof(peer: &str, key: Option<String>) -> String {
    let cert = key.map_or_else(|| single(peer), |key| proof(&key, peer));
    serde_json::to_string(&cert).expect("chat proof")
}

#[wasm_bindgen]
pub fn browser_chat_relay(key: &str, helper: &str, original: &str) -> String {
    allmystuff_peer::chat::attest_relay(key, helper, original)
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

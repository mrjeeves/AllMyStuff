//! Browser grants have a capability bound to the sender by the route transport.
use allmystuff_graph::Grant;
use allmystuff_peer::incoming_resource;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub fn browser_incoming_key(json: &str) -> Option<String> {
    let grant: Grant = serde_json::from_str(json).ok()?;
    let (source, scope) = grant.capability.as_ref()?.as_str().split_once(':')?;
    let node = source.split('-').next()?;
    Some(incoming_resource(node, Some(scope), &grant))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn display_and_input_have_one_key_but_other_resources_stay_separate() {
        let key = |media: &str, cap: &str| {
            browser_incoming_key(
                &serde_json::json!({
                   "id":"id","role":"provide","media":media,"capability":cap
                })
                .to_string(),
            )
            .unwrap()
        };
        assert_eq!(key("input", "a:control"), key("display", "a-123:screen:1"));
        assert_ne!(key("input", "a:control"), key("display", "b:screen"));
        assert_ne!(key("storage", "a:folder:1"), key("storage", "a:folder:2"));
    }
}

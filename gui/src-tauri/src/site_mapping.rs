use serde_json::{json, Value};

/// App launches request a connection without opting into automatic restore.
/// Keep that decision independent of whether the user initiated the request.
/// Missing flags retain the historical Services command defaults.
pub(crate) fn request(
    node: String,
    port: u16,
    user_initiated: Option<bool>,
    remember: Option<bool>,
) -> Value {
    let user_initiated = user_initiated.unwrap_or(true);
    json!({
        "node": node, "port": port,
        "userInitiated": user_initiated,
        "remember": remember.unwrap_or(user_initiated),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn app_launch_maps_without_requesting_automatic_restore() {
        assert_eq!(
            request("studio".into(), 5432, Some(true), Some(false)),
            json!({"node":"studio", "port":5432, "userInitiated":true, "remember":false})
        );
    }

    #[test]
    fn legacy_and_background_calls_keep_their_defaults() {
        let direct = request("studio".into(), 5432, None, None);
        assert_eq!(direct["userInitiated"], true);
        assert_eq!(direct["remember"], true);
        let background = request("studio".into(), 5432, Some(false), None);
        assert_eq!(background["userInitiated"], false);
        assert_eq!(background["remember"], false);
    }
}

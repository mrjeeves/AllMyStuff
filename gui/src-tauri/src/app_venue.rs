//! App rooms use the same MyOwnMesh venue codec as the browser. The public
//! session has a fresh identity and cannot access a device or fleet mesh.
use allmystuff_cec_protocol::{support_id_from_device, HELP_NETWORK_ID};
use myownmesh_protocol::{signaling::SignalingMessage, venue::Venue};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    sync::{LazyLock, Mutex},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

static ROOMS: LazyLock<Mutex<HashMap<String, (Instant, Venue)>>> = LazyLock::new(Default::default);

// A presence-only reader. Never hand a game room a directory handle or a
// publish operation. Each window must be able to verify its own replay.
#[tauri::command]
pub fn nearby_directory(value: Option<String>) -> Value {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    let mut venue = Venue::new(HELP_NETWORK_ID, uuid::Uuid::new_v4().to_string());
    let Some(raw) = value else {
        return json!(venue.subscriptions(now, true));
    };
    if let Some(envelope) = venue.receive(&raw, now) {
        if let SignalingMessage::Announce { peer_id, .. } = envelope.msg {
            return json!({"id": peer_id, "number": support_id_from_device(&peer_id)});
        }
    }
    Value::Null
}

#[tauri::command]
pub fn app_room_codec(
    session: String,
    action: String,
    value: Option<String>,
    to: Option<String>,
) -> Result<Value, String> {
    if uuid::Uuid::parse_str(&session).is_err() || value.as_ref().is_some_and(|v| v.len() > 65536) {
        return Err("Invalid room message.".into());
    }
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    let mut rooms = ROOMS.lock().map_err(|_| "Room unavailable.")?;
    rooms.retain(|_, (last, _)| last.elapsed() < Duration::from_secs(300));
    let data = value.as_deref().unwrap_or_default();
    if action == "close" {
        rooms.remove(&session);
        return Ok(Value::Null);
    }
    if action == "open" {
        if rooms.len() >= 32
            || !data.starts_with("amsapp-")
            || data.len() > 64
            || !data
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        {
            return Err("Invalid room or too many open rooms.".into());
        }
        let venue = Venue::new(data, session.clone());
        let subscriptions = venue.subscriptions(now, false);
        rooms.insert(session, (Instant::now(), venue));
        return Ok(json!(subscriptions));
    }
    let (last, venue) = rooms.get_mut(&session).ok_or("Room closed.")?;
    *last = Instant::now();
    match action.as_str() {
        "receive" => Ok(json!(venue.receive(data, now))),
        "publish" => Ok(json!(venue.publish(
            to,
            serde_json::from_str(data).map_err(|_| "Invalid room packet.")?,
            now
        ))),
        _ => Err("Unknown room action.".into()),
    }
}

// Read a fixed, small document on the already approved local port. No
// redirects, proxy credentials, arbitrary URL, command or executable path.
#[tauri::command]
pub async fn app_launch_hint(port: u16) -> Result<Value, String> {
    if port == 0 {
        return Err("Invalid service.".into());
    }
    let client = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(5))
        .build()
        .map_err(|_| "HTTP unavailable.")?;
    let mut response = client
        .get(format!(
            "http://127.0.0.1:{port}/.well-known/ams-launch.json"
        ))
        .send()
        .await
        .map_err(|_| "The launcher did not respond.")?;
    if response.status() != reqwest::StatusCode::OK {
        return Err("No launch recommendation.".into());
    }
    let mut bytes = Vec::new();
    while let Some(block) = response.chunk().await.map_err(|_| "Incomplete response.")? {
        if bytes.len() + block.len() > 1024 {
            return Err("Invalid launcher response.".into());
        }
        bytes.extend_from_slice(&block);
    }
    parse_recommendation(&bytes)
}

fn parse_recommendation(bytes: &[u8]) -> Result<Value, String> {
    let doc: Value = serde_json::from_slice(bytes).map_err(|_| "Expected a launcher document.")?;
    if !doc.as_object().is_some_and(|v| v.len() == 2)
        || !doc["app"].is_string()
        || !matches!(doc["launch"].as_str(), Some("manual" | "client" | "link"))
    {
        return Err("Invalid launch recommendation.".into());
    }
    Ok(doc)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn nearby_reader_accepts_only_signed_directory_presence() {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_secs();
        let id = "a".repeat(52);
        let announce = |room| {
            let venue = Venue::new(room, id.clone());
            let event = venue
                .publish(
                    None,
                    SignalingMessage::Announce {
                        peer_id: id.clone(),
                        caps: vec![],
                    },
                    now,
                )
                .unwrap();
            let frame: Value = serde_json::from_str(&event).unwrap();
            json!(["EVENT", "presence", frame[1]])
        };
        assert_eq!(nearby_directory(None).as_array().unwrap().len(), 1);
        let mut event = announce(HELP_NETWORK_ID);
        let result = nearby_directory(Some(event.to_string()));
        assert_eq!(result["number"], support_id_from_device(&id));
        assert_eq!(result["id"], id);
        event[2]["sig"] = json!("invalid");
        assert!(nearby_directory(Some(event.to_string())).is_null());
        assert!(nearby_directory(Some(announce("other").to_string())).is_null());
    }

    #[test]
    fn recommendation_only_selects_a_launch_method() {
        assert!(parse_recommendation(br#"{"app":"studio","launch":"client"}"#).is_ok());
        assert!(parse_recommendation(br#"{"app":"studio","launch":"command"}"#).is_err());
        assert!(parse_recommendation(
            br#"{"app":"studio","launch":"link","url":"https://example.com"}"#
        )
        .is_err());
    }
}

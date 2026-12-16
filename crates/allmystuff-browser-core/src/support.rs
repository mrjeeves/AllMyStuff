use super::to_json;
use allmystuff_cec_protocol::{
    network_id_for_number, support_id_from_device, support_id_from_string, ApprovalScope,
    ChatMessage, ConnectControl, ControlMessage, Role, CHANNEL_CONTROL, HELP_NETWORK_ID,
};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub fn browser_support_directory() -> String {
    HELP_NETWORK_ID.into()
}

#[wasm_bindgen]
pub fn browser_support_channel() -> String {
    CHANNEL_CONTROL.into()
}

#[wasm_bindgen]
pub fn browser_support_room(number: &str) -> String {
    network_id_for_number(number)
}

#[wasm_bindgen]
pub fn browser_support_number(device: &str) -> String {
    support_id_from_device(device)
}

#[wasm_bindgen]
pub fn browser_support_code(technician: &str, session: &str) -> String {
    support_id_from_string(&format!("{technician}:{session}"))[..6].into()
}

#[wasm_bindgen]
pub fn browser_support_request(session: &str, name: &str) -> String {
    to_json(&ControlMessage::Connect(ConnectControl::Request {
        session_id: session.into(),
        agent_name: name.into(),
        want_control: true,
    }))
}

#[wasm_bindgen]
pub fn browser_support_approve(session: &str) -> String {
    to_json(&ControlMessage::Connect(ConnectControl::Approve {
        session_id: session.into(),
        scope: ApprovalScope::Once,
    }))
}

#[wasm_bindgen]
pub fn browser_support_deny(session: &str) -> String {
    to_json(&ControlMessage::Connect(ConnectControl::Deny {
        session_id: session.into(),
        reason: "declined".into(),
    }))
}

#[wasm_bindgen]
pub fn browser_support_end(session: &str) -> String {
    to_json(&ControlMessage::Connect(ConnectControl::End {
        session_id: session.into(),
    }))
}

#[wasm_bindgen]
pub fn browser_support_chat(id: &str, text: &str, ts: f64, receiving: bool) -> String {
    to_json(&ControlMessage::Chat(ChatMessage {
        id: id.into(),
        from: if receiving {
            Role::Client
        } else {
            Role::Technician
        },
        text: text.into(),
        ts: ts as u64,
    }))
}

#[wasm_bindgen]
pub fn browser_support_read(payload: &str) -> Option<String> {
    let message: ControlMessage = serde_json::from_str(payload).ok()?;
    match &message {
        ControlMessage::Connect(
            ConnectControl::Approve { .. }
            | ConnectControl::Deny { .. }
            | ConnectControl::End { .. },
        ) => Some(to_json(&message)),
        ControlMessage::Connect(ConnectControl::Request {
            session_id,
            agent_name,
            ..
        }) if !session_id.is_empty() && session_id.len() <= 128 && agent_name.len() <= 512 => {
            Some(to_json(&message))
        }
        ControlMessage::Chat(chat)
            if !chat.id.is_empty() && chat.id.len() <= 128 && chat.text.len() <= 4096 =>
        {
            Some(to_json(&message))
        }
        _ => None,
    }
}

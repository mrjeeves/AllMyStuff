//! Outbound subset of the node command contract. The JS adapter supplies
//! authenticated links and device labels. The receiving node authorizes every request.
use crate::to_json;
use allmystuff_mobile_core::control;
use allmystuff_protocol::{ControlMessage, SiteControl};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub fn browser_peer_command(command: &str, args: &str) -> Option<String> {
    let args: serde_json::Value = serde_json::from_str(args).ok()?;
    let text = |key: &str| args.get(key)?.as_str().filter(|s| !s.is_empty());
    let message = match command {
        "toolbox" => {
            use allmystuff_protocol::app::{AppControl, ToolboxOperation};
            let operation = serde_json::from_value(args.get("operation")?.clone()).ok()?;
            if matches!(operation, ToolboxOperation::Unknown) {
                return None;
            }
            ControlMessage::App(AppControl::Toolbox {
                request: text("request")?.into(),
                operation,
            })
        }
        "refresh_node" => control::profile_request(),
        "site_remote_list" => control::site_list(),
        "site_remote_set_exposed" => {
            control::site_set_exposed(serde_json::from_value(args.get("exposed")?.clone()).ok()?)
        }
        "kvm_attach" => {
            control::kvm_attach(&text("target")?.into(), text("label").unwrap_or_default())
        }
        "kvm_detach" => control::kvm_detach(),
        "kvm_mesh_add" => control::kvm_mesh_add(text("networkId")?),
        "kvm_mesh_remove" => control::kvm_mesh_remove(text("networkId")?),
        "upgrade_node" => control::app_upgrade(),
        "restart_node" => control::app_restart(),
        "restart_device" => control::app_restart_device(),
        _ => return None,
    };
    Some(to_json(&message))
}

#[wasm_bindgen]
pub fn browser_site_reply(payload: &str) -> Option<String> {
    let message: ControlMessage = serde_json::from_str(payload).ok()?;
    if matches!(message, ControlMessage::Site(SiteControl::Sites { .. })) {
        Some(to_json(&message))
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn peer_commands_are_typed_and_directional() {
        assert_eq!(
            browser_peer_command("site_remote_list", "{}"),
            Some(to_json(&control::site_list()))
        );
        assert!(browser_peer_command("site_remote_set_exposed", "{}").is_none());
        assert!(browser_peer_command("kvm_attach", "{}").is_none());
        assert!(browser_peer_command("unknown", "{}").is_none());
        assert!(browser_site_reply(&to_json(&control::site_list())).is_none());
        let reply = ControlMessage::Site(SiteControl::Sites {
            services: vec![],
            exposed: [("tcp:42".to_owned(), "Example".to_owned())].into(),
        });
        assert_eq!(browser_site_reply(&to_json(&reply)), Some(to_json(&reply)));
    }
}

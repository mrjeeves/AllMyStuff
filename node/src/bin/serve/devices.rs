//! Local IPC only. The running node retains the signed roster and all venue
//! secrets. Switches on managed fleets travel through the same gateway as Devices.
use allmystuff_node::node_control::NodeClient;
use serde_json::{json, Value};
use std::process::ExitCode;

const HELP: &str = "allmystuff meshes list [--device ID]
allmystuff meshes on|off MESH [--device ID]
allmystuff meshes add MESH [--label NAME] [--config FILE]
allmystuff meshes delete MESH --yes
allmystuff meshes add MESH --device ID [--via GATEWAY LINKS FLEET]
allmystuff meshes delete MESH --yes --device ID [--via GATEWAY LINKS FLEET]
allmystuff devices list
allmystuff devices managed GATEWAY [LINK[,LINK...]]
allmystuff devices refresh ID
allmystuff devices forget|remove ID --yes
allmystuff devices role ID owner|manager|member|limited --yes

All results are JSON. Optional --json is accepted. Use the running AMS node.
Add joins here and saves the mesh switched off elsewhere. Delete affects the fleet.
With --device, add saves the public mesh switched off across the target fleet.
For a managed mesh command, follow --device ID with --via GATEWAY LINKS FLEET.
Use devices managed to read link IDs and the destination fleet ID. For a custom
venue, pass a network JSON file containing signaling, stun_servers and turn_servers.
The node applies the same fleet rules as Devices. Keep AMS open. If a protected
change waits for approval, review the prompt in AMS within two minutes. Enter
PINs and Fleet Authenticator codes only in AMS. --yes confirms your intent.
--code-stdin is only for an existing external authenticator.";

type Call = (&'static str, Value);
fn route(gateway: &str, links: &str, task: Value) -> Call {
    let path: Vec<_> = links.split(',').filter(|l| !l.is_empty()).collect();
    (
        "fleet_management",
        json!({"input":{"kind":"manage","gateway":gateway,"route":path,"task":task}}),
    )
}
fn mesh_call(
    device: Option<&str>,
    key: Option<&str>,
    enabled: Option<bool>,
    via: &[&str],
) -> Result<Call, String> {
    match via {
        [] => Ok((
            "device_meshes",
            json!({"node":device,"key":key,"enabled":enabled}),
        )),
        ["--via", gateway, links, fleet] if device.is_some() && !links.is_empty() => Ok(route(
            gateway,
            links,
            json!({"op":"meshes","destination":fleet,"device":device,"key":key,"enabled":enabled}),
        )),
        _ => Err(HELP.into()),
    }
}
fn edit_mesh(device: &str, key: &str, op: &str, via: &[&str]) -> Result<Call, String> {
    let (cmd, mut input) = mesh_call(Some(device), Some(key), None, via)?;
    let target = if via.is_empty() {
        &mut input
    } else {
        &mut input["input"]["task"]
    };
    target["edit"] = json!(op);
    Ok((cmd, input))
}
fn add(key: &str, options: &[&str]) -> Result<Call, String> {
    let mut config = json!({"id":format!("mesh-{:032x}",rand::random::<u128>()),"network_id":key,"auto_approve":true,
        "signaling":{"servers":["wss://myownmesh.com"],"public_fallback":true},
        "stun_servers":[{"urls":["stun:stun.myownmesh.com:3478"]}]});
    for option in options.chunks(2) {
        match option {
            ["--label", label] => config["label"] = json!(label),
            ["--config", path] => {
                let file = std::fs::File::open(path).map_err(|e| e.to_string())?;
                if !file
                    .metadata()
                    .is_ok_and(|m| m.is_file() && m.len() <= 32768)
                {
                    return Err("Expected a mesh config of at most 32 KiB".into());
                }
                let settings: Value =
                    serde_json::from_reader(file).map_err(|_| "Invalid mesh config JSON")?;
                if settings["network_id"].as_str().is_some_and(|id| id != key)
                    || settings["signaling"]["servers"]
                        .as_array()
                        .is_none_or(|s| s.is_empty())
                {
                    return Err("Check the mesh name and signaling.servers".into());
                }
                for field in ["signaling", "stun_servers", "turn_servers"] {
                    config[field] = settings.get(field).cloned().unwrap_or_else(|| json!([]));
                }
            }
            _ => return Err(HELP.into()),
        }
    }
    Ok(("mesh_network_add", json!({"config":config})))
}
fn parse(args: &[&str]) -> Result<Call, String> {
    match args {
        ["meshes", "list"] => mesh_call(None, None, None, &[]),
        ["meshes", "list", "--device", id, via @ ..] => mesh_call(Some(id), None, None, via),
        ["meshes", op @ ("on" | "off"), key] => mesh_call(None, Some(key), Some(*op == "on"), &[]),
        ["meshes", op @ ("on" | "off"), key, "--device", id, via @ ..] => {
            mesh_call(Some(id), Some(key), Some(*op == "on"), via)
        }
        ["meshes", "delete", key, "--yes", "--device", id, via @ ..] => {
            edit_mesh(id, key, "delete", via)
        }
        ["meshes", "add", key, "--device", id, via @ ..] => edit_mesh(id, key, "add", via),
        ["meshes", "delete", key, "--yes"] => Ok(("mesh_network_remove", json!({"network":key}))),
        ["meshes", "add", key, options @ ..] => add(key, options),
        ["devices", "list"] => Ok(("owned_roster", Value::Null)),
        ["devices", "managed", gateway] => Ok(route(gateway, "", json!({"op":"browse"}))),
        ["devices", "managed", gateway, links] => Ok(route(gateway, links, json!({"op":"probe"}))),
        ["devices", "refresh", id] => Ok(("refresh_node", json!({"node":id}))),
        ["devices", "forget", id, "--yes"] => Ok(("forget_node", json!({"node":id}))),
        ["devices", "remove", id, "--yes"] => Ok(("fleet_kick", json!({"device":id}))),
        ["devices", "role", id, "member", "--yes"] => {
            Ok(("fleet_revoke_role", json!({"device":id})))
        }
        ["devices", "role", id, role @ ("manager" | "owner" | "limited"), "--yes"] => {
            Ok(("fleet_grant_role", json!({"device":id,"role":role})))
        }
        _ => Err(HELP.into()),
    }
}
async fn run(args: &[&str]) -> Result<(), String> {
    let (cmd, mut input) = parse(args)?;
    if matches!(cmd, "fleet_grant_role" | "fleet_revoke_role" | "fleet_kick")
        && std::env::args().any(|s| s == "--code-stdin")
    {
        let mut code = String::new();
        std::io::stdin()
            .read_line(&mut code)
            .map_err(|e| e.to_string())?;
        input["code"] = json!(code.trim());
    }
    let client = NodeClient::new().map_err(|e| e.to_string())?;
    let request = client.request(cmd, input);
    tokio::pin!(request);
    let protected = matches!(cmd, "fleet_grant_role" | "fleet_revoke_role" | "fleet_kick")
        && !std::env::args().any(|arg| arg == "--json");
    let result=tokio::select! {
        result=&mut request=>result,
        _=tokio::time::sleep(std::time::Duration::from_millis(1500)), if protected=>{
            eprintln!("Still waiting. Check AMS for an approval prompt. Protected requests expire after two minutes.");
            request.await
        }
    }.map_err(|e|e.to_string())?;
    let output = match cmd {
        "owned_roster" => result["members"].clone(),
        "device_meshes" | "fleet_management" => result,
        _ => json!({"ok":true}),
    };
    println!(
        "{}",
        serde_json::to_string_pretty(&output).map_err(|e| e.to_string())?
    );
    Ok(())
}
pub(super) fn command() -> ExitCode {
    let args: Vec<_> = std::env::args().skip(1).collect();
    if args.len() == 1 || args.iter().any(|s| matches!(s.as_str(), "--help" | "-h")) {
        println!("{HELP}");
        return ExitCode::SUCCESS;
    }
    let words: Vec<_> = args
        .iter()
        .map(String::as_str)
        .filter(|s| !matches!(*s, "--json" | "--code-stdin"))
        .collect();
    match tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(|e| e.to_string())
        .and_then(|rt| rt.block_on(run(&words)))
    {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("{e}");
            ExitCode::FAILURE
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn protected_changes_use_the_same_node_requests_as_devices() {
        for (role, cmd) in [
            ("owner", "fleet_grant_role"),
            ("manager", "fleet_grant_role"),
            ("limited", "fleet_grant_role"),
            ("member", "fleet_revoke_role"),
        ] {
            let (actual, args) = parse(&["devices", "role", "d", role, "--yes"]).unwrap();
            assert_eq!(actual, cmd);
            assert_eq!(args["device"], "d");
            assert!(args.get("pin").is_none());
            assert!(args.get("code").is_none());
        }
        assert_eq!(
            parse(&["devices", "remove", "d", "--yes"]).unwrap().0,
            "fleet_kick"
        );
        assert!(parse(&["devices", "role", "d", "owner", "--pin", "123456", "--yes"]).is_err());
    }
    #[test]
    fn scopes_and_confirmations() {
        let (cmd, args) = parse(&["meshes", "off", "games", "--device", "phone"]).unwrap();
        assert_eq!(cmd, "device_meshes");
        assert_eq!(args, json!({"node":"phone","key":"games","enabled":false}));
        assert!(parse(&["meshes", "delete", "games"]).is_err());
        assert!(parse(&["devices", "role", "d", "owner"]).is_err());
        assert!(parse(&["devices", "forget", "d"]).is_err());
        assert!(parse(&["meshes", "delete", "games", "--device", "phone"]).is_err());
        let (_, args) =
            parse(&["meshes", "delete", "games", "--yes", "--device", "phone"]).unwrap();
        assert_eq!(
            args,
            json!({"node":"phone","key":"games","enabled":null,"edit":"delete"})
        );
        let (_, args) = parse(&[
            "meshes", "add", "games", "--device", "phone", "--via", "g", "l", "f",
        ])
        .unwrap();
        assert_eq!(args["input"]["task"]["edit"], "add");
        let (_, args) = parse(&[
            "meshes", "list", "--device", "d", "--via", "g", "l1,l2", "f",
        ])
        .unwrap();
        assert_eq!(args["input"]["route"], json!(["l1", "l2"]));
        assert_eq!(args["input"]["task"]["destination"], "f");
        assert_eq!(args["input"]["task"]["op"], "meshes");
    }
}

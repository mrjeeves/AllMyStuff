//! Headless contact only. Reading the file cannot approve a claim.
use allmystuff_node::{mesh::Mesh, node_control::NodeClient};
use serde_json::{json, Value};
use std::{io::Read, process::ExitCode, sync::Arc, time::Duration};

const HELP: &str =
    "allmystuff connect request FILE   Send one introduction to the waiting coordinator
allmystuff connect requests       List local fleet invitations
allmystuff connect approve TICKET Join the fleet in that request
allmystuff connect decline TICKET Decline that request
allmystuff serve --contact-file FILE  Send an introduction when starting headless";

fn file(path: &str) -> Result<Value, String> {
    let input = std::fs::File::open(path).map_err(|e| e.to_string())?;
    if !input
        .metadata()
        .is_ok_and(|m| m.is_file() && m.len() <= 4096)
    {
        return Err("Expected a small AMS contact file.".into());
    }
    let mut data = Vec::new();
    input
        .take(4097)
        .read_to_end(&mut data)
        .map_err(|e| e.to_string())?;
    if data.len() > 4096 {
        return Err("Contact file too large.".into());
    }
    let file: Value = serde_json::from_slice(&data).map_err(|_| "Invalid AMS contact file.")?;
    Ok(json!({"action":"request_contact","file":file}))
}

pub(super) async fn introduce(node: Arc<Mesh>, path: &str) -> Result<(), String> {
    let args = file(path)?;
    for _ in 0..60 {
        if node.local_node_id().is_some() {
            node.direct_action(&args).await?;
            tracing::info!("Requested an introduction. Use allmystuff connect requests to review a subsequent fleet invitation.");
            return Ok(());
        }
        tokio::time::sleep(Duration::from_secs(1)).await;
    }
    Err("Node offline. Retry with allmystuff connect request FILE.".into())
}

async fn run(args: &[String]) -> Result<(), String> {
    let client = NodeClient::new().map_err(|e| e.to_string())?;
    let command = match args {
        [op, path] if op == "request" => file(path)?,
        [op] if op == "requests" => json!({"action":"device_requests"}),
        [op, ticket] if op == "approve" || op == "decline" => {
            let action = if op == "approve" {
                "join_device"
            } else {
                "decline_device"
            };
            json!({"action":action, "ticket":ticket})
        }
        _ => return Err(HELP.into()),
    };
    let result = client
        .request("sharing_connection", command)
        .await
        .map_err(|e| e.to_string())?;
    match args[0].as_str() {
        "requests" => println!(
            "{}",
            serde_json::to_string_pretty(&result).map_err(|e| e.to_string())?
        ),
        "request" => println!(
            "Introduction sent. No access granted. Review invitations with allmystuff connect requests."
        ),
        "approve" => println!(
            "Approved the request. Keep this device online until fleet setup finishes."
        ),
        _ => println!("Declined."),
    }
    Ok(())
}

pub(super) fn command() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(2).collect();
    if args.is_empty() || matches!(args[0].as_str(), "--help" | "-h") {
        println!("{HELP}");
        return ExitCode::SUCCESS;
    }
    match tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(|e| e.to_string())
        .and_then(|rt| rt.block_on(run(&args)))
    {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("{error}");
            ExitCode::FAILURE
        }
    }
}

use std::sync::Arc;
use std::time::Duration;

use allmystuff_node::node_control::NodeClient;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::AppHandle;
use tokio::sync::mpsc;
use tokio::time::{sleep_until, timeout, timeout_at, Instant};

use crate::traffic_capture::{Action, Capture, Request};

const CAPTURE_INTERVAL: Duration = Duration::from_secs(2);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(3);
pub(crate) const WINDOW_LABEL: &str = "performance";
pub(crate) const WIDGET_SIZE: (f64, f64) = (354.0, 180.0);
pub(crate) const DASHBOARD_SIZE: (f64, f64) = (920.0, 680.0);

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum Destination {
    RemoteControl,
    AlwaysOn,
    PrivateNetworking,
    PerformanceSettings,
    Storage,
}

pub(crate) fn is_reader(label: &str) -> bool {
    matches!(label, "main" | WINDOW_LABEL)
}

fn reader(label: &str) -> String {
    format!("{}:{label}", std::process::id())
}

pub(crate) async fn history(node: &NodeClient) -> Result<Value, String> {
    node.request("performance_history", json!({}))
        .await
        .map_err(|error| error.to_string())
}

pub(crate) async fn heartbeat(
    node: &NodeClient,
    label: &str,
    foreground: bool,
    observed_at: Option<u64>,
) -> Result<(), String> {
    timeout(
        REQUEST_TIMEOUT,
        node.request(
            "performance_heartbeat",
            json!({
                "reader": reader(label),
                "foreground": foreground,
                "observed_at": observed_at,
            }),
        ),
    )
    .await
    .map_err(|_| "Performance heartbeat timed out.".to_string())?
    .map(|_| ())
    .map_err(|error| error.to_string())
}

pub(crate) async fn sampling(node: &NodeClient, patch: Option<Value>) -> Result<Value, String> {
    let (command, args) = match patch {
        Some(patch) => ("set_performance_sampling", patch),
        None => ("performance_sampling", json!({})),
    };
    timeout(REQUEST_TIMEOUT, node.request(command, args))
        .await
        .map_err(|_| "Performance sampling settings timed out.".to_string())?
        .map_err(|error| error.to_string())
}

pub(crate) async fn release(node: &NodeClient, label: &str) {
    let _ = heartbeat(node, label, false, None).await;
}

async fn capture_networks(node: &NodeClient, deadline: Instant) -> Option<Value> {
    let limit = deadline.min(Instant::now() + CAPTURE_INTERVAL);
    timeout_at(limit, node.request("mesh_networks", json!({})))
        .await
        .ok()
        .and_then(Result::ok)
        .and_then(|mut value| value.get_mut("networks").map(Value::take))
}

/// Explicit traffic reports need their own start and stop baselines. They read
/// network counters only and never change the shared resource sampler's rate.
pub(crate) async fn run_capture(
    app: AppHandle,
    node: Arc<NodeClient>,
    mut capture: Capture,
    mut requests: mpsc::Receiver<Request>,
) {
    loop {
        let Some(request) = requests.recv().await else {
            return;
        };
        if matches!(request.action, Action::Stop) {
            let _ = request.reply.send(capture.status());
            continue;
        }

        capture.start(&app);
        let deadline = capture.deadline().unwrap();
        capture.observe(capture_networks(&node, deadline).await.as_ref());
        let _ = request.reply.send(capture.status());

        let mut next_sample = Instant::now() + CAPTURE_INTERVAL;
        while capture.deadline().is_some() {
            let update = capture.next_update().unwrap_or(deadline);
            let wake = next_sample.min(update).min(deadline);
            tokio::select! {
                _ = sleep_until(wake) => {
                    let now = Instant::now();
                    if now >= deadline {
                        capture.finish(&app, deadline);
                        break;
                    }
                    if now >= next_sample {
                        let networks = capture_networks(&node, deadline).await;
                        if Instant::now() < deadline {
                            capture.observe(networks.as_ref());
                        }
                        next_sample = now + CAPTURE_INTERVAL;
                    }
                    capture.update(&app, Instant::now());
                }
                request = requests.recv() => {
                    let Some(request) = request else { return };
                    if matches!(request.action, Action::Stop) {
                        let networks = capture_networks(&node, deadline).await;
                        let ended = Instant::now();
                        if ended < deadline {
                            capture.observe(networks.as_ref());
                        }
                        capture.finish(&app, ended.min(deadline));
                    }
                    let _ = request.reply.send(capture.status());
                }
            }
        }
    }
}

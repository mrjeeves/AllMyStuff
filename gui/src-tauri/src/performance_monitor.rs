use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use allmystuff_node::node_control::NodeClient;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter};
use tokio::sync::watch;
use tokio::time::{sleep_until, timeout, Instant};

const BACKGROUND_INTERVAL: Duration = Duration::from_secs(30);
const FOREGROUND_INTERVAL: Duration = Duration::from_secs(2);

/// Run on the desktop shell so hidden webview timer throttling does not lower
/// the background sampling rate.
pub(crate) async fn run(
    app: AppHandle,
    node: Arc<NodeClient>,
    mut foreground: watch::Receiver<Option<bool>>,
) {
    if foreground.wait_for(Option::is_some).await.is_err() {
        return;
    }
    let epoch = Instant::now();
    loop {
        let started = Instant::now();
        let read = |command| {
            let node = &node;
            async move {
                timeout(FOREGROUND_INTERVAL, node.request(command, json!({})))
                    .await
                    .ok()
                    .and_then(Result::ok)
            }
        };
        let (sample, mesh) = tokio::join!(read("performance_sample"), read("mesh_networks"));
        let _ = app.emit_to(
            "main",
            "allmystuff://performance",
            json!({
                "time": started.duration_since(epoch).as_millis() as u64,
                "sampledAt": SystemTime::now().duration_since(UNIX_EPOCH)
                    .unwrap_or_default().as_millis() as u64,
                "sample": sample,
                "networks": mesh.map(|value| value["networks"].as_array().cloned().unwrap_or_default())
                    .map(Value::Array),
            }),
        );

        loop {
            let interval = if *foreground.borrow_and_update() == Some(true) {
                FOREGROUND_INTERVAL
            } else {
                BACKGROUND_INTERVAL
            };
            tokio::select! {
                _ = sleep_until(started + interval) => break,
                changed = foreground.changed() => {
                    if changed.is_err() {
                        return;
                    }
                }
            }
        }
    }
}

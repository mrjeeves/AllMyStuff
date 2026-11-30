use std::collections::VecDeque;
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use allmystuff_node::node_control::NodeClient;
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter};
use tokio::sync::watch;
use tokio::time::{sleep_until, timeout, Instant};

const BACKGROUND_INTERVAL: Duration = Duration::from_secs(30);
const FOREGROUND_INTERVAL: Duration = Duration::from_secs(2);
const HISTORY_WINDOW_MS: u64 = 5 * 60 * 1000;
// The extra observation supplies the cumulative-counter baseline at the left edge.
const MAX_OBSERVATIONS: usize = 152;
pub(crate) const WINDOW_LABEL: &str = "performance";
pub(crate) const WIDGET_SIZE: (f64, f64) = (354.0, 180.0);
pub(crate) const DASHBOARD_SIZE: (f64, f64) = (920.0, 680.0);

#[derive(Clone, Copy, Default, PartialEq)]
pub(crate) struct Activity {
    pub(crate) main: bool,
    pub(crate) popout: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Observation {
    time: u64,
    sampled_at: u64,
    sample: Option<Value>,
    networks: Option<Value>,
}

pub(crate) type History = Arc<Mutex<VecDeque<Observation>>>;

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum Destination {
    RemoteControl,
    AlwaysOn,
    PrivateNetworking,
    Storage,
}

/// Run on the desktop shell so hidden webview timer throttling does not lower
/// the background sampling rate.
pub(crate) async fn run(
    app: AppHandle,
    node: Arc<NodeClient>,
    history: History,
    mut activity: watch::Receiver<Option<Activity>>,
) {
    if activity.wait_for(Option::is_some).await.is_err() {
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
        let observation = Observation {
            time: started.duration_since(epoch).as_millis() as u64,
            sampled_at: SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_millis() as u64,
            sample,
            networks: mesh.map(|mut value| {
                value
                    .as_object_mut()
                    .and_then(|object| object.remove("networks"))
                    .filter(Value::is_array)
                    .unwrap_or_else(|| Value::Array(Vec::new()))
            }),
        };
        {
            let mut history = history.lock();
            let cutoff = observation.time.saturating_sub(HISTORY_WINDOW_MS);
            history.push_back(observation.clone());
            while history.len() > MAX_OBSERVATIONS
                || history.get(1).is_some_and(|item| item.time < cutoff)
            {
                history.pop_front();
            }
        }
        let _ = app.emit_to("main", "allmystuff://performance", &observation);
        if activity.borrow().is_some_and(|mode| mode.popout) {
            let _ = app.emit_to(WINDOW_LABEL, "allmystuff://performance", &observation);
        }

        loop {
            let interval = if activity
                .borrow_and_update()
                .is_some_and(|mode| mode.main || mode.popout)
            {
                FOREGROUND_INTERVAL
            } else {
                BACKGROUND_INTERVAL
            };
            tokio::select! {
                _ = sleep_until(started + interval) => break,
                changed = activity.changed() => {
                    if changed.is_err() {
                        return;
                    }
                }
            }
        }
    }
}

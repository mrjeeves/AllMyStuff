use std::collections::VecDeque;
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use allmystuff_node::node_control::NodeClient;
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter};
use tokio::sync::{mpsc, oneshot, watch};
use tokio::time::{sleep_until, timeout_at, Instant};

use crate::performance_settings::{Settings, MIN_INTERVAL_MS};
use crate::traffic_capture::{Action, Capture, Request, Status};

const CAPTURE_INTERVAL: Duration = Duration::from_secs(2);
const HISTORY_WINDOW_MS: u64 = 5 * 60 * 1000;
// The extra observation supplies the cumulative-counter baseline at the left edge.
const MAX_OBSERVATIONS: usize = (HISTORY_WINDOW_MS / MIN_INTERVAL_MS) as usize + 2;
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
    mut settings: watch::Receiver<Settings>,
    mut capture: Capture,
    mut capture_requests: mpsc::Receiver<Request>,
) {
    if activity.wait_for(Option::is_some).await.is_err() {
        return;
    }
    let epoch = Instant::now();
    let mut stop_reply: Option<oneshot::Sender<Status>> = None;
    loop {
        let started = Instant::now();
        let deadline = capture.deadline();
        let sample_limit = deadline.map_or(started + CAPTURE_INTERVAL, |end| {
            end.min(started + CAPTURE_INTERVAL)
        });
        let read_networks = async {
            let result = timeout_at(sample_limit, node.request("mesh_networks", json!({}))).await;
            (Instant::now(), result.ok().and_then(Result::ok))
        };
        let (sample, (mesh_at, mesh)) = tokio::join!(
            timeout_at(sample_limit, node.request("performance_sample", json!({}))),
            read_networks,
        );
        let networks = mesh
            .as_ref()
            .and_then(|value| value.get("networks"))
            .filter(|value| value.is_array());
        if deadline.is_some_and(|end| mesh_at < end) {
            capture.observe(networks);
        }
        if let Some(reply) = stop_reply.take() {
            capture.finish(&app, mesh_at);
            let _ = reply.send(capture.status());
        }
        let observation = Observation {
            time: started.duration_since(epoch).as_millis() as u64,
            sampled_at: SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_millis() as u64,
            sample: sample.ok().and_then(Result::ok),
            networks: mesh.as_ref().map(|_| {
                networks
                    .cloned()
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
            let now = Instant::now();
            if capture.deadline().is_some_and(|end| end <= now) {
                capture.finish(&app, now);
            } else {
                capture.update(&app, now);
            }
            let foreground = activity
                .borrow_and_update()
                .is_some_and(|mode| mode.main || mode.popout);
            let deadline = capture.deadline();
            let mut interval = settings.borrow_and_update().interval(foreground);
            if deadline.is_some() {
                interval = interval.min(CAPTURE_INTERVAL);
            }
            let next_sample = started + interval;
            let wake_at = capture
                .next_update()
                .into_iter()
                .chain(deadline)
                .fold(next_sample, Instant::min);
            tokio::select! {
                _ = sleep_until(wake_at) => {
                    let now = Instant::now();
                    if next_sample <= now && deadline.is_none_or(|end| now < end) {
                        break;
                    }
                }
                changed = activity.changed() => {
                    if changed.is_err() {
                        return;
                    }
                }
                changed = settings.changed() => {
                    if changed.is_err() {
                        return;
                    }
                }
                Some(request) = capture_requests.recv() => {
                    match request.action {
                        Action::Start if deadline.is_none() => {
                            capture.start(&app);
                            let _ = request.reply.send(capture.status());
                            break;
                        }
                        Action::Stop if deadline.is_some() => {
                            stop_reply = Some(request.reply);
                            break;
                        }
                        _ => { let _ = request.reply.send(capture.status()); }
                    }
                }
            }
        }
    }
}

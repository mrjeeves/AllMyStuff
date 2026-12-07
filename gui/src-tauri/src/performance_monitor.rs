use std::collections::VecDeque;
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use allmystuff_node::node_control::NodeClient;
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};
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

#[derive(Clone, Serialize)]
pub(crate) struct TemperatureObservation {
    time: u64,
    readings: Option<Value>,
}

#[derive(Default)]
pub(crate) struct HistoryBuffer {
    observations: VecDeque<Observation>,
    temperatures: VecDeque<TemperatureObservation>,
}

#[derive(Default, Serialize)]
pub(crate) struct HistorySnapshot {
    observations: Vec<Observation>,
    temperatures: Vec<TemperatureObservation>,
}

impl HistoryBuffer {
    pub(crate) fn snapshot(&self) -> HistorySnapshot {
        HistorySnapshot {
            observations: self.observations.iter().cloned().collect(),
            temperatures: self.temperatures.iter().cloned().collect(),
        }
    }
}

pub(crate) type History = Arc<Mutex<HistoryBuffer>>;

fn retain_history<T>(history: &mut VecDeque<T>, now: u64, time: impl Fn(&T) -> u64) {
    let cutoff = now.saturating_sub(HISTORY_WINDOW_MS);
    while history.len() > MAX_OBSERVATIONS || history.get(1).is_some_and(|item| time(item) < cutoff)
    {
        history.pop_front();
    }
}

async fn observe_temperatures(app: AppHandle, node: Arc<NodeClient>, history: History, time: u64) {
    let readings = tokio::time::timeout(
        CAPTURE_INTERVAL,
        node.request("performance_temperatures", json!({})),
    )
    .await
    .ok()
    .and_then(Result::ok)
    .filter(Value::is_array);
    let observation = TemperatureObservation { time, readings };
    {
        let mut history = history.lock();
        history.temperatures.push_back(observation.clone());
        retain_history(&mut history.temperatures, time, |item| item.time);
    }
    let _ = app.emit_to(
        "main",
        "allmystuff://performance-temperatures",
        &observation,
    );
    if app.get_webview_window(WINDOW_LABEL).is_some() {
        let _ = app.emit_to(
            WINDOW_LABEL,
            "allmystuff://performance-temperatures",
            &observation,
        );
    }
}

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
    let mut last_temperature_start: Option<Instant> = None;
    let mut temperature_task: Option<tauri::async_runtime::JoinHandle<()>> = None;
    let mut stop_reply: Option<oneshot::Sender<Status>> = None;
    loop {
        let started = Instant::now();
        let time = started.duration_since(epoch).as_millis() as u64;
        let foreground = activity
            .borrow()
            .is_some_and(|mode| mode.main || mode.popout);
        // Share a probe between windows and keep a slow sensor off the resource
        // sample's critical path. Traffic capture may take extra samples.
        let interval = settings.borrow().interval(foreground);
        if last_temperature_start.is_none_or(|last| started.duration_since(last) >= interval)
            && temperature_task
                .as_ref()
                .is_none_or(|task| task.inner().is_finished())
        {
            last_temperature_start = Some(started);
            temperature_task = Some(tauri::async_runtime::spawn(observe_temperatures(
                app.clone(),
                node.clone(),
                history.clone(),
                time,
            )));
        }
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
            time,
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
            history.observations.push_back(observation.clone());
            retain_history(&mut history.observations, time, |item| item.time);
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

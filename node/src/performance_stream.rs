//! One local sampling schedule and history for all desktop clients.
use std::collections::{HashMap, VecDeque};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::sync::Notify;
use tokio::time::{sleep_until, Instant};

use crate::control_client::{ControlClient, Request};
use crate::mesh::Mesh;
use crate::node_control::{publish_event, Broadcaster, NodeEvent};

const BACKGROUND: Duration = Duration::from_secs(30);
const HEARTBEAT_GRACE: Duration = Duration::from_secs(15);
const READER_EXPIRY: Duration = Duration::from_secs(90);
const HISTORY: Duration = Duration::from_secs(300);
const MIN_INTERVAL_MS: u64 = 500;
const MAX_INTERVAL_MS: u64 = 60_000;
const MAX_READERS: usize = 32;
const RESOURCE_EVENT: &str = "allmystuff://performance-observation";
const TEMPERATURE_EVENT: &str = "allmystuff://performance-thermal";

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Observation {
    stream_id: String,
    time: u64,
    sampled_at: u64,
    interval_ms: u64,
    previous_time: Option<u64>,
    sample: Option<Value>,
    networks: Option<Value>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Temperature {
    stream_id: String,
    time: u64,
    readings: Option<Value>,
}

#[derive(Deserialize)]
pub(crate) struct Interest {
    pub(crate) reader: String,
    pub(crate) background_ms: u64,
    pub(crate) foreground_ms: Option<u64>,
    pub(crate) observed_at: Option<u64>,
}

struct Reader {
    expires: Instant,
    background: Duration,
    foreground: Option<(Duration, Instant)>,
    observed_at: Option<u64>,
}

#[derive(Default)]
struct State {
    readers: HashMap<String, Reader>,
    observations: VecDeque<Observation>,
    temperatures: VecDeque<Temperature>,
    completed_at: Option<Instant>,
    sample_requested: bool,
}

impl State {
    fn latest_sample(&self) -> Value {
        self.observations
            .back()
            .and_then(|observation| observation.sample.clone())
            .unwrap_or(Value::Null)
    }

    fn expire(&mut self, now: Instant) {
        self.readers.retain(|_, reader| reader.expires > now);
    }

    fn interval(&self, now: Instant) -> Duration {
        let background = self
            .readers
            .values()
            .map(|reader| reader.background)
            .min()
            .unwrap_or(BACKGROUND);
        let foreground = self.readers.values().filter_map(|reader| {
            reader
                .foreground
                .filter(|(_, until)| *until > now)
                .map(|(interval, _)| interval)
        });
        foreground
            .min()
            .map_or(background, |rate| rate.min(background))
    }

    fn next_expiry(&self, now: Instant) -> Option<Instant> {
        self.readers
            .values()
            .flat_map(|reader| {
                [
                    Some(reader.expires),
                    reader.foreground.map(|(_, until)| until),
                ]
            })
            .flatten()
            .filter(|until| *until > now)
            .min()
    }

    fn heartbeat(&mut self, interest: Interest, now: Instant) -> Result<(), String> {
        let valid_interval = |ms| (MIN_INTERVAL_MS..=MAX_INTERVAL_MS).contains(&ms);
        if interest.reader.is_empty()
            || interest.reader.len() > 64
            || !valid_interval(interest.background_ms)
            || interest.foreground_ms.is_some_and(|ms| !valid_interval(ms))
        {
            return Err("Invalid Performance reader or interval.".into());
        }
        self.expire(now);
        let observed_at = interest.observed_at.filter(|time| {
            self.observations
                .binary_search_by_key(time, |reading| reading.time)
                .is_ok()
        });
        if !self.readers.contains_key(&interest.reader) && self.readers.len() >= MAX_READERS {
            return Err("Too many local Performance readers.".into());
        }
        let entry = self.readers.entry(interest.reader).or_insert(Reader {
            expires: now,
            background: BACKGROUND,
            foreground: None,
            observed_at: None,
        });
        let progressed = observed_at.is_some_and(|time| Some(time) > entry.observed_at);
        let opening = entry.foreground.is_none();
        entry.expires = now + READER_EXPIRY;
        entry.background = Duration::from_millis(interest.background_ms);
        entry.foreground = interest.foreground_ms.map(|ms| {
            let interval = Duration::from_millis(ms);
            // Opening earns a short grace period. Subsequent renewals have to
            // acknowledge a newer observation that reached the webview.
            let until = if opening || progressed {
                now + HEARTBEAT_GRACE.max(interval * 2)
            } else {
                entry.foreground.unwrap().1
            };
            (interval, until.min(entry.expires))
        });
        if progressed {
            entry.observed_at = observed_at;
        }
        Ok(())
    }
}

#[derive(Default)]
pub(crate) struct Stream {
    state: Mutex<State>,
    changed: Notify,
    updated: Notify,
}

impl Stream {
    pub(crate) fn heartbeat(&self, interest: Interest) -> Result<Value, String> {
        self.state.lock().heartbeat(interest, Instant::now())?;
        self.changed.notify_one();
        Ok(Value::Null)
    }

    pub(crate) fn unsubscribe(&self, reader: &str) {
        self.state.lock().readers.remove(reader);
        self.changed.notify_one();
    }

    pub(crate) fn history(&self) -> Value {
        let state = self.state.lock();
        json!({ "observations": state.observations, "temperatures": state.temperatures })
    }

    /// Older clients pull samples. Coalesce simultaneous reads into the same
    /// stream so they keep updating without starting a second sampler.
    pub(crate) async fn read_sample(&self) -> Value {
        let updated = self.updated.notified();
        tokio::pin!(updated);
        updated.as_mut().enable();
        {
            let mut state = self.state.lock();
            if state
                .completed_at
                .is_some_and(|at| at.elapsed() < Duration::from_millis(MIN_INTERVAL_MS))
            {
                return state.latest_sample();
            }
            state.sample_requested = true;
        }
        self.changed.notify_one();
        let _ = tokio::time::timeout(Duration::from_millis(1_500), updated).await;
        self.state.lock().latest_sample()
    }

    pub(crate) fn latest_temperatures(&self) -> Value {
        self.state
            .lock()
            .temperatures
            .back()
            .and_then(|item| item.readings.clone())
            .unwrap_or_else(|| json!([]))
    }
}

fn retain<T>(history: &mut VecDeque<T>, now: u64, time: impl Fn(&T) -> u64) {
    let cutoff = now.saturating_sub(HISTORY.as_millis() as u64);
    let max = (HISTORY.as_millis() as u64 / MIN_INTERVAL_MS) as usize + 2;
    // Keep a baseline on the left for cumulative CPU and network counters.
    while history.len() > max || history.get(1).is_some_and(|item| time(item) < cutoff) {
        history.pop_front();
    }
}

async fn publish(broadcaster: &Broadcaster, event: &str, payload: Value) {
    publish_event(
        broadcaster,
        NodeEvent::Emit {
            event: event.into(),
            payload,
        },
    )
    .await;
}

pub(crate) async fn run(
    stream: Arc<Stream>,
    mesh: Arc<Mesh>,
    client: Arc<ControlClient>,
    broadcaster: Broadcaster,
) {
    let started = Instant::now();
    let epoch_ms = unix_ms();
    let stream_id = format!("{}:{epoch_ms}", std::process::id());
    let mut last_started = None;
    let mut previous_time = None;
    let mut thermal = None::<tokio::task::JoinHandle<()>>;
    loop {
        let now = Instant::now();
        let (interval, wake) = {
            let mut state = stream.state.lock();
            state.expire(now);
            let interval = state.interval(now);
            let delay = if state.sample_requested {
                Duration::from_millis(MIN_INTERVAL_MS)
            } else {
                interval
            };
            let due = last_started.map(|last| last + delay).unwrap_or(now);
            let wake = state.next_expiry(now).map_or(due, |expiry| expiry.min(due));
            (interval, wake)
        };
        if wake > now {
            tokio::select! {
                _ = sleep_until(wake) => {}
                _ = stream.changed.notified() => {}
            }
            continue;
        }
        last_started = Some(now);
        // Use monotonic offsets from startup so a clock adjustment cannot
        // reorder a running stream, and a typical restart preserves plot order.
        let time = epoch_ms + now.duration_since(started).as_millis() as u64;
        if thermal.as_ref().is_none_or(|task| task.is_finished()) {
            let stream_id = stream_id.clone();
            let stream = stream.clone();
            let broadcaster = broadcaster.clone();
            thermal = Some(tokio::spawn(async move {
                let readings = tokio::task::spawn_blocking(|| {
                    serde_json::to_value(crate::performance_temperatures::sample(false)).ok()
                })
                .await
                .ok()
                .flatten();
                let reading = Temperature {
                    stream_id,
                    time,
                    readings,
                };
                {
                    let mut state = stream.state.lock();
                    state.temperatures.push_back(reading.clone());
                    retain(&mut state.temperatures, time, |reading| reading.time);
                }
                publish(&broadcaster, TEMPERATURE_EVENT, json!(reading)).await;
            }));
        }
        let mesh = mesh.clone();
        let resource = tokio::task::spawn_blocking(move || {
            let mut sample = json!(crate::performance::sample());
            let mut storage =
                crate::performance::fleetfiles_usage(|| mesh.local_fleetfiles_content_bytes());
            storage.allocated_bytes = mesh.local_fleetfiles_budget();
            sample["fleetfiles_storage"] = json!(storage);
            sample
        });
        let networks = async {
            let response = client
                .request_with_timeout(&Request::NetworksList, Duration::from_secs(2))
                .await
                .ok()?;
            if !response.ok {
                return None;
            }
            Some(
                response
                    .data
                    .and_then(|mut data| data.get_mut("networks").map(Value::take))
                    .filter(Value::is_array)
                    .unwrap_or_else(|| json!([])),
            )
        };
        let (sample, networks) = tokio::join!(resource, networks);
        let observation = Observation {
            stream_id: stream_id.clone(),
            time,
            sampled_at: unix_ms(),
            interval_ms: interval.as_millis() as u64,
            previous_time,
            sample: sample.ok(),
            networks,
        };
        previous_time = Some(time);
        {
            let mut state = stream.state.lock();
            state.observations.push_back(observation.clone());
            state.sample_requested = false;
            state.completed_at = Some(Instant::now());
            retain(&mut state.observations, time, |reading| reading.time);
        }
        stream.updated.notify_waiters();
        publish(&broadcaster, RESOURCE_EVENT, json!(observation)).await;
    }
}

fn unix_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

#[cfg(test)]
mod tests {
    use super::*;

    fn interest(id: &str, interval: Option<u64>, observed_at: Option<u64>) -> Interest {
        Interest {
            reader: id.into(),
            background_ms: 30_000,
            foreground_ms: interval,
            observed_at,
        }
    }

    fn reading(time: u64) -> Observation {
        Observation {
            stream_id: "test".into(),
            time,
            sampled_at: time,
            interval_ms: 2_000,
            previous_time: None,
            sample: None,
            networks: None,
        }
    }

    #[test]
    fn readers_share_the_fastest_live_rate_until_each_lease_ends() {
        let start = Instant::now();
        let mut state = State::default();
        assert_eq!(state.interval(start), BACKGROUND);
        state
            .heartbeat(interest("ams", Some(1_000), None), start)
            .unwrap();
        state
            .heartbeat(interest("support", Some(2_000), None), start)
            .unwrap();
        assert_eq!(state.interval(start), Duration::from_secs(1));
        state.observations.push_back(reading(2));
        let later = start + Duration::from_secs(10);
        state
            .heartbeat(interest("support", Some(2_000), Some(2)), later)
            .unwrap();
        assert_eq!(
            state.interval(start + HEARTBEAT_GRACE),
            Duration::from_secs(2)
        );
        state
            .heartbeat(interest("support", None, Some(2)), later + HEARTBEAT_GRACE)
            .unwrap();
        assert_eq!(state.interval(later + HEARTBEAT_GRACE), BACKGROUND);
    }

    #[test]
    fn a_webview_that_stops_reading_cannot_renew_fast_sampling() {
        let start = Instant::now();
        let mut state = State::default();
        state.observations.push_back(reading(1));
        state
            .heartbeat(interest("ams", Some(2_000), Some(1)), start)
            .unwrap();
        let expired = start + HEARTBEAT_GRACE;
        assert_eq!(state.next_expiry(start), Some(expired));
        for seconds in [5, 10, 15, 20] {
            let now = start + Duration::from_secs(seconds);
            state
                .heartbeat(interest("ams", Some(2_000), Some(1)), now)
                .unwrap();
        }
        assert_eq!(state.interval(expired), BACKGROUND);
        let resumed = start + Duration::from_secs(21);
        state
            .heartbeat(interest("ams", Some(2_000), Some(2)), resumed)
            .unwrap();
        assert_eq!(state.interval(resumed), BACKGROUND);
        state.observations.push_back(reading(2));
        state
            .heartbeat(interest("ams", Some(2_000), Some(2)), resumed)
            .unwrap();
        assert_eq!(state.interval(resumed), Duration::from_secs(2));
    }

    #[tokio::test]
    async fn simultaneous_legacy_requests_use_the_shared_sample() {
        let stream = Stream::default();
        let mut observation = reading(2);
        observation.sample = Some(json!({ "cpu": 10 }));
        let publish = async {
            stream.changed.notified().await;
            {
                let mut state = stream.state.lock();
                assert!(state.sample_requested);
                state.observations.push_back(observation);
                state.sample_requested = false;
                state.completed_at = Some(Instant::now());
            }
            stream.updated.notify_waiters();
        };
        let (ams, cec, ()) = tokio::join!(stream.read_sample(), stream.read_sample(), publish);
        let snapshot = stream.history();
        assert_eq!(snapshot, stream.history());
        assert_eq!(ams, cec);
        assert_eq!(ams, snapshot["observations"][0]["sample"]);
        assert_eq!(ams, stream.read_sample().await);
    }
}

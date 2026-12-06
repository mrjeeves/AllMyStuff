use std::collections::BTreeMap;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Emitter};
use tokio::sync::{mpsc, oneshot, watch};
use tokio::time::Instant;

const LIMIT: Duration = Duration::from_secs(120);
const UPDATE_INTERVAL: Duration = Duration::from_secs(3);
const EVENT: &str = "allmystuff://traffic-capture";

#[derive(Clone, Default, Serialize)]
#[serde(
    tag = "status",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub(crate) enum Status {
    #[default]
    Idle,
    Running {
        ends_at: u64,
        partial: bool,
        meshes: Vec<MeshTotal>,
    },
    Complete {
        elapsed_ms: u64,
        partial: bool,
        meshes: Vec<MeshTotal>,
    },
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Action {
    Start,
    Stop,
}

pub(crate) struct Request {
    pub(crate) action: Action,
    pub(crate) reply: oneshot::Sender<Status>,
}

pub(crate) struct Control {
    requests: mpsc::Sender<Request>,
    status: watch::Receiver<Status>,
}

pub(crate) struct Capture {
    status: watch::Sender<Status>,
    active: Option<Session>,
}

pub(crate) fn channel() -> (Control, Capture, mpsc::Receiver<Request>) {
    let (requests, receiver) = mpsc::channel(4);
    let (publish, status) = watch::channel(Status::Idle);
    (
        Control { requests, status },
        Capture {
            status: publish,
            active: None,
        },
        receiver,
    )
}

impl Control {
    pub(crate) async fn request(&self, action: Option<Action>) -> Result<Status, String> {
        let Some(action) = action else {
            return Ok(self.status.borrow().clone());
        };
        let (reply, response) = oneshot::channel();
        let unavailable = || "Traffic capture is unavailable.".to_string();
        self.requests
            .send(Request { action, reply })
            .await
            .map_err(|_| unavailable())?;
        response.await.map_err(|_| unavailable())
    }
}

impl Capture {
    pub(crate) fn deadline(&self) -> Option<Instant> {
        self.active.as_ref().map(|session| session.started + LIMIT)
    }

    pub(crate) fn next_update(&self) -> Option<Instant> {
        self.active.as_ref().map(|session| session.next_update)
    }

    pub(crate) fn status(&self) -> Status {
        self.status.borrow().clone()
    }

    pub(crate) fn start(&mut self, app: &AppHandle) {
        let session = Session::new(Instant::now());
        let status = session.running_status();
        self.active = Some(session);
        self.publish(app, status);
    }

    pub(crate) fn observe(&mut self, networks: Option<&Value>) {
        if let Some(session) = &mut self.active {
            session.observe(networks.and_then(Value::as_array).map(Vec::as_slice));
        }
    }

    pub(crate) fn finish(&mut self, app: &AppHandle, ended: Instant) {
        if let Some(session) = self.active.take() {
            self.publish(app, session.report(ended));
        }
    }

    pub(crate) fn update(&mut self, app: &AppHandle, now: Instant) {
        if let Some(status) = self.active.as_mut().and_then(|session| session.update(now)) {
            self.publish(app, status);
        }
    }

    fn publish(&self, app: &AppHandle, status: Status) {
        self.status.send_replace(status.clone());
        let _ = app.emit(EVENT, status);
    }
}

#[derive(Clone, Copy, Default, Serialize)]
struct DirectionalCount {
    received: u64,
    sent: u64,
}

impl DirectionalCount {
    const fn new(received: u64, sent: u64) -> Self {
        Self { received, sent }
    }

    fn delta(self, before: Self) -> Option<Self> {
        Some(Self::new(
            self.received.checked_sub(before.received)?,
            self.sent.checked_sub(before.sent)?,
        ))
    }

    fn add(&mut self, delta: Self) {
        self.received = self.received.saturating_add(delta.received);
        self.sent = self.sent.saturating_add(delta.sent);
    }
}

#[derive(Deserialize)]
struct Lane {
    bytes: u64,
}

#[derive(Clone, Copy, Default, Deserialize, Serialize)]
struct AppLane {
    bytes: u64,
    frames: u64,
}

impl AppLane {
    fn delta(self, before: Self) -> Option<Self> {
        Some(Self {
            bytes: self.bytes.checked_sub(before.bytes)?,
            frames: self.frames.checked_sub(before.frames)?,
        })
    }

    fn add(&mut self, delta: Self) {
        self.bytes = self.bytes.saturating_add(delta.bytes);
        self.frames = self.frames.saturating_add(delta.frames);
    }
}

#[derive(Clone, Copy, Default, Deserialize, Serialize)]
struct AppTransfer {
    rx: AppLane,
    tx: AppLane,
}

impl AppTransfer {
    fn delta(self, before: Self) -> Option<Self> {
        Some(Self {
            rx: self.rx.delta(before.rx)?,
            tx: self.tx.delta(before.tx)?,
        })
    }

    fn add(&mut self, delta: Self) {
        self.rx.add(delta.rx);
        self.tx.add(delta.tx);
    }
}

#[derive(Clone, Copy, Default, Deserialize, Serialize)]
struct AppBreakdown {
    messages: AppTransfer,
    acknowledgments: AppTransfer,
    rpc: AppTransfer,
}

impl AppBreakdown {
    fn delta(self, before: Self) -> Option<Self> {
        Some(Self {
            messages: self.messages.delta(before.messages)?,
            acknowledgments: self.acknowledgments.delta(before.acknowledgments)?,
            rpc: self.rpc.delta(before.rpc)?,
        })
    }

    fn add(&mut self, delta: Self) {
        self.messages.add(delta.messages);
        self.acknowledgments.add(delta.acknowledgments);
        self.rpc.add(delta.rpc);
    }
}

#[derive(Deserialize)]
struct Counters {
    keepalive_rx: Lane,
    keepalive_tx: Lane,
    control_rx: Lane,
    control_tx: Lane,
    gossip_rx: Lane,
    gossip_tx: Lane,
    app_rx: Lane,
    app_tx: Lane,
    app_breakdown: Option<AppBreakdown>,
    other_rx: Lane,
    other_tx: Lane,
    announces_rx: u64,
    announces_tx: u64,
    negotiation_rx: u64,
    negotiation_tx: u64,
}

#[derive(Clone, Copy, Default, Serialize)]
struct Totals {
    keepalive: DirectionalCount,
    control: DirectionalCount,
    gossip: DirectionalCount,
    app: DirectionalCount,
    #[serde(skip_serializing_if = "Option::is_none")]
    app_breakdown: Option<AppBreakdown>,
    other: DirectionalCount,
    presence: DirectionalCount,
    negotiation: DirectionalCount,
}

impl From<Counters> for Totals {
    fn from(counters: Counters) -> Self {
        Self {
            keepalive: DirectionalCount::new(
                counters.keepalive_rx.bytes,
                counters.keepalive_tx.bytes,
            ),
            control: DirectionalCount::new(counters.control_rx.bytes, counters.control_tx.bytes),
            gossip: DirectionalCount::new(counters.gossip_rx.bytes, counters.gossip_tx.bytes),
            app: DirectionalCount::new(counters.app_rx.bytes, counters.app_tx.bytes),
            app_breakdown: counters.app_breakdown,
            other: DirectionalCount::new(counters.other_rx.bytes, counters.other_tx.bytes),
            presence: DirectionalCount::new(counters.announces_rx, counters.announces_tx),
            negotiation: DirectionalCount::new(counters.negotiation_rx, counters.negotiation_tx),
        }
    }
}

impl Totals {
    fn accumulate(&mut self, current: Self, before: Self) -> bool {
        let Some(delta) = current.delta(before) else {
            return false;
        };
        self.keepalive.add(delta.keepalive);
        self.control.add(delta.control);
        self.gossip.add(delta.gossip);
        self.app.add(delta.app);
        // Drop the optional detail if it would cover fewer intervals than
        // the bytes in the parent row.
        self.app_breakdown =
            self.app_breakdown
                .zip(delta.app_breakdown)
                .map(|(mut total, delta)| {
                    total.add(delta);
                    total
                });
        self.other.add(delta.other);
        self.presence.add(delta.presence);
        self.negotiation.add(delta.negotiation);
        true
    }

    fn delta(self, before: Self) -> Option<Self> {
        Some(Self {
            keepalive: self.keepalive.delta(before.keepalive)?,
            control: self.control.delta(before.control)?,
            gossip: self.gossip.delta(before.gossip)?,
            app: self.app.delta(before.app)?,
            app_breakdown: self
                .app_breakdown
                .zip(before.app_breakdown)
                .and_then(|(current, before)| current.delta(before)),
            other: self.other.delta(before.other)?,
            presence: self.presence.delta(before.presence)?,
            negotiation: self.negotiation.delta(before.negotiation)?,
        })
    }
}

#[derive(Clone, Deserialize, Serialize)]
pub(crate) struct MeshIdentity {
    config_id: String,
    network_id: String,
    label: String,
}

#[derive(Deserialize)]
struct MeshReading {
    #[serde(flatten)]
    identity: MeshIdentity,
    traffic: Counters,
}

#[derive(Clone, Serialize)]
pub(crate) struct MeshTotal {
    #[serde(flatten)]
    identity: MeshIdentity,
    totals: Totals,
}

struct Session {
    started: Instant,
    ends_at: u64,
    next_update: Instant,
    partial: bool,
    sampled: bool,
    count: BTreeMap<String, MeshTotal>,
    baselines: BTreeMap<String, Totals>,
}

impl Session {
    fn new(started: Instant) -> Self {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default();
        Self {
            started,
            ends_at: (now + LIMIT).as_millis() as u64,
            next_update: started + UPDATE_INTERVAL,
            partial: false,
            sampled: false,
            count: BTreeMap::new(),
            baselines: BTreeMap::new(),
        }
    }

    fn running_status(&self) -> Status {
        Status::Running {
            ends_at: self.ends_at,
            partial: self.partial,
            meshes: self.count.values().cloned().collect(),
        }
    }

    fn update(&mut self, now: Instant) -> Option<Status> {
        if now < self.next_update || now >= self.started + LIMIT {
            return None;
        }
        self.next_update = now + UPDATE_INTERVAL;
        Some(self.running_status())
    }

    fn observe(&mut self, networks: Option<&[Value]>) {
        let mut previous = std::mem::take(&mut self.baselines);
        let Some(networks) = networks else {
            self.partial = true;
            return;
        };
        for network in networks {
            let Ok(MeshReading { identity, traffic }) = MeshReading::deserialize(network) else {
                self.partial = true;
                continue;
            };
            let key = identity.config_id.clone();
            let current = Totals::from(traffic);
            let mesh = self.count.entry(key.clone()).or_insert_with(|| MeshTotal {
                identity: identity.clone(),
                totals: Totals {
                    app_breakdown: current.app_breakdown.map(|_| AppBreakdown::default()),
                    ..Totals::default()
                },
            });
            mesh.identity = identity;
            if let Some(before) = previous.remove(&key) {
                self.partial |= !mesh.totals.accumulate(current, before);
            } else if self.sampled {
                self.partial = true;
            }
            self.baselines.insert(key, current);
        }
        self.partial |= !previous.is_empty();
        self.sampled = true;
    }

    fn report(self, ended: Instant) -> Status {
        Status::Complete {
            elapsed_ms: ended.duration_since(self.started).min(LIMIT).as_millis() as u64,
            partial: self.partial || !self.sampled,
            meshes: self.count.into_values().collect(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn reading(id: &str, units: u64) -> Value {
        json!({
            "config_id": id, "network_id": id, "label": id,
            "traffic": {
                "keepalive_rx": { "frames": units, "bytes": units * 10 },
                "keepalive_tx": { "bytes": units * 15 },
                "control_rx": { "bytes": units * 20 },
                "control_tx": { "bytes": units * 25 },
                "gossip_rx": { "bytes": units * 30 },
                "gossip_tx": { "bytes": units * 35 },
                "app_rx": { "frames": units * 2, "bytes": units * 40 },
                "app_tx": { "frames": units * 3, "bytes": units * 45 },
                "app_breakdown": {
                    "messages": {
                        "rx": { "frames": units, "bytes": units * 30 },
                        "tx": { "frames": units * 2, "bytes": units * 35 }
                    },
                    "acknowledgments": {
                        "rx": { "frames": units, "bytes": units * 10 },
                        "tx": { "frames": units, "bytes": units * 10 }
                    },
                    "rpc": {
                        "rx": { "frames": 0, "bytes": 0 },
                        "tx": { "frames": 0, "bytes": 0 }
                    }
                },
                "other_rx": { "bytes": units * 50 },
                "other_tx": { "bytes": units * 55 },
                "announces_rx": units,
                "announces_tx": units * 2,
                "negotiation_rx": units * 3,
                "negotiation_tx": units * 4,
                "relayed_forwarded": units * 5,
                "reliable_pending": units * 6
            }
        })
    }

    #[test]
    fn publishes_running_totals_every_three_seconds_and_keeps_final_sample() {
        let start = Instant::now();
        let mut session = Session::new(start);
        let ends_at = session.ends_at;
        session.observe(Some(&[reading("fleet", 10)]));
        session.observe(Some(&[reading("fleet", 11)]));
        assert!(session.update(start + Duration::from_secs(2)).is_none());

        let Some(Status::Running {
            meshes,
            ends_at: end,
            partial,
        }) = session.update(start + Duration::from_secs(3))
        else {
            panic!("expected a running capture update");
        };
        assert_eq!(end, ends_at);
        assert!(!partial);
        assert_eq!(meshes[0].totals.app.received, 40);

        session.observe(Some(&[reading("fleet", 12)]));
        assert!(session.update(start + Duration::from_secs(5)).is_none());
        let Some(Status::Running { meshes, .. }) = session.update(start + Duration::from_secs(6))
        else {
            panic!("expected another running capture update");
        };
        assert_eq!(meshes[0].totals.app.received, 80);

        session.observe(Some(&[reading("fleet", 13)]));
        assert!(session.update(start + LIMIT).is_none());
        let Status::Complete {
            meshes, elapsed_ms, ..
        } = session.report(start + Duration::from_secs(7))
        else {
            panic!("expected the final capture report");
        };
        assert_eq!(elapsed_ms, 7_000);
        assert_eq!(meshes[0].totals.app.received, 120);
    }

    #[test]
    fn counts_only_deltas_within_the_capture_for_each_mesh() {
        let start = Instant::now();
        let mut session = Session::new(start);
        session.observe(Some(&[reading("fleet", 100), reading("studio", 550)]));
        session.observe(Some(&[reading("studio", 551), reading("fleet", 103)]));
        session.observe(Some(&[reading("fleet", 105), reading("studio", 552)]));
        let Status::Complete {
            elapsed_ms,
            partial,
            meshes,
        } = session.report(start + Duration::from_secs(6))
        else {
            panic!("expected a capture report")
        };
        assert_eq!(elapsed_ms, 6_000);
        assert!(!partial);
        assert_eq!(meshes.len(), 2);
        let fleet = &meshes[0].totals;
        assert_eq!(fleet.keepalive.received, 50);
        assert_eq!(fleet.control.sent, 125);
        assert_eq!(fleet.gossip.received, 150);
        assert_eq!(fleet.app.sent, 225);
        let breakdown = fleet.app_breakdown.unwrap();
        assert_eq!(breakdown.messages.rx.frames, 5);
        assert_eq!(breakdown.messages.rx.bytes, 150);
        assert_eq!(breakdown.acknowledgments.tx.frames, 5);
        assert_eq!(breakdown.acknowledgments.tx.bytes, 50);
        assert_eq!(breakdown.rpc.rx.bytes, 0);
        assert_eq!(fleet.other.received, 250);
        assert_eq!(fleet.presence.sent, 10);
        assert_eq!(fleet.negotiation.received, 15);
        assert_eq!(meshes[1].totals.keepalive.received, 20);
    }

    #[test]
    fn interrupted_application_frame_detail_preserves_the_byte_totals() {
        let start = Instant::now();
        let mut session = Session::new(start);
        session.observe(Some(&[reading("fleet", 100)]));
        let mut missing_detail = reading("fleet", 103);
        missing_detail["traffic"]
            .as_object_mut()
            .unwrap()
            .remove("app_breakdown");
        session.observe(Some(&[missing_detail]));
        session.observe(Some(&[reading("fleet", 105)]));
        let Status::Complete {
            meshes, partial, ..
        } = session.report(start + Duration::from_secs(4))
        else {
            panic!("expected a capture report");
        };
        assert!(!partial);
        assert!(meshes[0].totals.app_breakdown.is_none());
        assert_eq!(meshes[0].totals.app.received, 200);
        assert_eq!(meshes[0].totals.app.sent, 225);
    }

    #[test]
    fn keeps_measured_bytes_across_resets_departures_and_missing_readings() {
        let start = Instant::now();
        let mut session = Session::new(start);
        session.observe(Some(&[reading("fleet", 10), reading("studio", 5)]));
        session.observe(Some(&[reading("fleet", 12)]));
        session.observe(Some(&[reading("fleet", 1), reading("studio", 150)]));
        session.observe(Some(&[reading("fleet", 2), reading("studio", 152)]));
        session.observe(None);
        session.observe(Some(&[reading("fleet", 20), reading("studio", 160)]));
        session.observe(Some(&[reading("fleet", 21), reading("studio", 160)]));
        let Status::Complete {
            elapsed_ms,
            partial,
            meshes,
        } = session.report(start + LIMIT + Duration::from_secs(3))
        else {
            panic!("expected a capture report")
        };
        assert_eq!(elapsed_ms, 120_000);
        assert!(partial);
        assert_eq!(meshes[0].totals.keepalive.received, 40);
        assert_eq!(meshes[1].totals.keepalive.received, 20);
    }

    #[test]
    fn distinguishes_no_joined_meshes_from_missing_counters() {
        let start = Instant::now();
        let mut session = Session::new(start);
        session.observe(Some(&[]));
        session.observe(Some(&[]));
        assert!(
            matches!(session.report(start), Status::Complete { partial: false, meshes, .. } if meshes.is_empty())
        );

        let mut session = Session::new(start);
        session.observe(Some(&[json!({"config_id": "fleet", "label": "Fleet"})]));
        assert!(
            matches!(session.report(start), Status::Complete { partial: true, meshes, .. } if meshes.is_empty())
        );
    }
}

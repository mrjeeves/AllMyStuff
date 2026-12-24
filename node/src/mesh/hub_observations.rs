//! On-demand evidence for the local Hub card. One bounded round per fleet,
//! no broadcasts, no recursive requests, no mesh-wide telemetry table.
use super::{pubkey_part, AppControl, ControlMessage, Mesh};
use crate::service_profiles::{
    availability::{self, Report},
    ServiceProfile,
};
use parking_lot::Mutex;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    sync::Arc,
    time::{Duration, Instant},
};
use tokio::sync::Notify;

pub(super) const FEATURE: &str = "hub-observation-v1";
const LIMIT: usize = 3;
const CACHE: Duration = Duration::from_secs(15 * 60);

#[derive(Default)]
pub(super) struct Exchange {
    batch: Mutex<Option<Batch>>,
    replies: Mutex<HashMap<String, Instant>>,
}

struct Batch {
    network: String,
    me: String,
    started: Instant,
    request: u64,
    reports: HashMap<String, Option<Report>>,
    done: Arc<Notify>,
}

impl Batch {
    fn current(&self, network: &str, me: &str) -> bool {
        self.network == network && self.me == me && self.started.elapsed() < CACHE
    }

    fn receive(
        &mut self,
        network: &str,
        me: &str,
        peer: &str,
        request: u64,
        last: i64,
        data: &str,
    ) -> bool {
        if self.request != request
            || !self.current(network, me)
            || self.started.elapsed() > Duration::from_secs(10)
        {
            return false;
        }
        let Some(entry @ None) = self.reports.get_mut(peer) else {
            return false;
        };
        *entry = Report::decode(last, data);
        self.reports.values().all(Option::is_some)
    }
}

fn pick_observers(profiles: &[ServiceProfile], eligible: impl Fn(&str) -> bool) -> Vec<String> {
    let mut peers: Vec<_> = profiles
        .iter()
        .filter(|p| p.state == "online" && eligible(&p.peer))
        .collect();
    // Favor demonstrated reachable hours, discounting unreliable links.
    let weight = |p: &ServiceProfile| p.observed_hours * p.availability.powi(2);
    peers.sort_by(|a, b| {
        weight(b)
            .total_cmp(&weight(a))
            .then_with(|| a.peer.cmp(&b.peer))
    });
    peers
        .into_iter()
        .take(LIMIT)
        .map(|p| p.peer.clone())
        .collect()
}

impl Mesh {
    pub(super) fn spawn_runtime_sampler(self: &Arc<Self>) {
        let weak = Arc::downgrade(self);
        crate::spawn(async move {
            #[cfg(all(feature = "host", not(test)))]
            let mut bridge =
                (std::env::var("AMS_LAN_BRIDGE").as_deref() != Ok("off")).then(|| (0, None));
            while let Some(mesh) = weak.upgrade() {
                if let Err(e) = mesh.service_profiles.sample_runtime() {
                    tracing::debug!("sample local AMS runtime: {e}");
                }
                #[cfg(all(feature = "host", not(test)))]
                if let Some((samples, sender)) = &mut bridge {
                    if *samples == 0 {
                        let evidence = mesh.lan_evidence();
                        let tx = sender.get_or_insert_with(|| {
                            let (tx, rx) = tokio::sync::watch::channel(evidence);
                            crate::spawn(allmystuff_lan::run(rx, mesh.lan_status.clone()));
                            tx
                        });
                        tx.send_replace(evidence);
                    }
                    *samples = (*samples + 1) % (1800 / availability::SAMPLE_SECONDS);
                }
                drop(mesh);
                tokio::time::sleep(Duration::from_secs(availability::SAMPLE_SECONDS)).await;
            }
        });
    }

    #[cfg(all(feature = "host", not(test)))]
    fn lan_evidence(&self) -> allmystuff_lan::Evidence {
        // Runtime history is per installation. Its label is only for display.
        // The bridge can start before the daemon has established its identity.
        let profile = self.service_profiles.local_runtime("local");
        allmystuff_lan::Evidence {
            hours: profile.as_ref().map_or(0., |p| p.observed_hours),
            availability: profile.as_ref().map_or(0., |p| p.availability),
            always_on: std::env::args()
                .any(|a| matches!(a.as_str(), "--session-agent" | "--supervised" | "--service"))
                || std::env::var_os("INVOCATION_ID").is_some(),
        }
    }

    pub(super) async fn handle_hub_observation(
        &self,
        network: &str,
        from: &str,
        message: AppControl,
    ) {
        let peer = pubkey_part(from);
        let Some(id) = self.local_node_id() else {
            return;
        };
        let me = pubkey_part(&id);
        if me == peer
            || !self.is_fleet_network(network)
            || !self.fleet_authorized.lock().contains(peer)
        {
            return;
        }
        match message {
            AppControl::HubObservationRequest { request } => {
                {
                    let mut replies = self.hub_observations.replies.lock();
                    replies.retain(|_, time| time.elapsed() < Duration::from_secs(60));
                    if replies.contains_key(peer) {
                        return;
                    }
                    replies.insert(peer.into(), Instant::now());
                }
                let Ok((last_hour, hours)) = self.service_profiles.availability_report(peer) else {
                    return;
                };
                let response = ControlMessage::App(AppControl::HubObservation {
                    request,
                    last_hour,
                    hours,
                });
                let _ = self.send_control_on_network(peer, network, &response).await;
            }
            AppControl::HubObservation {
                request,
                last_hour,
                hours,
            } => {
                if let Some(batch) = self.hub_observations.batch.lock().as_mut() {
                    if batch.receive(network, me, peer, request, last_hour, &hours) {
                        batch.done.notify_one();
                    }
                }
            }
            _ => {}
        }
    }

    async fn request_observations(&self, network: &str, me: &str, profiles: &[ServiceProfile]) {
        let exchange = &self.hub_observations;
        let peers = pick_observers(profiles, |peer| {
            peer != me
                && self.fleet_authorized.lock().contains(peer)
                && self.peer_supports_feature(peer, FEATURE)
        });
        if peers.is_empty() {
            return;
        }
        let request = rand::random::<u64>();
        let done = Arc::new(Notify::new());
        {
            let mut batch = exchange.batch.lock();
            if batch.as_ref().is_some_and(|b| b.current(network, me)) {
                return;
            }
            *batch = Some(Batch {
                done: done.clone(),
                network: network.into(),
                me: me.into(),
                request,
                started: Instant::now(),
                reports: peers.iter().map(|p| (p.clone(), None)).collect(),
            });
        }
        let message = ControlMessage::App(AppControl::HubObservationRequest { request });
        // A sleeping peer cannot block the settings screen. Late replies still
        // update the cache for the screen's next normal local refresh.
        let _ = tokio::time::timeout(Duration::from_millis(800), async {
            futures_util::future::join_all(
                peers
                    .iter()
                    .map(|peer| self.send_control_on_network(peer, network, &message)),
            )
            .await;
            done.notified().await;
        })
        .await;
    }

    /// Only this GUI projection uses pooled observations. Ordinary callers of
    /// ServiceProfiles::snapshot (storage, placement, etc.) keep local evidence.
    pub(crate) async fn fleet_service_profiles(&self) -> Value {
        let mut profiles = self.service_profiles.snapshot();
        let mut drops = self.service_profiles.disconnect_hours();
        let mut observers = None;
        if let (Some(id), Some(network)) = (self.local_node_id(), self.fleet_network_id()) {
            let me = pubkey_part(&id);
            profiles.retain(|p| p.peer != me);
            self.request_observations(&network, me, &profiles).await;
            let pooled = self
                .hub_observations
                .batch
                .lock()
                .as_ref()
                .filter(|b| b.current(&network, me) && self.is_fleet_network(&network))
                .and_then(|b| {
                    availability::pool(
                        me,
                        b.reports
                            .iter()
                            .filter(|(peer, _)| self.fleet_authorized.lock().contains(*peer))
                            .filter_map(|(_, r)| r.as_ref()),
                    )
                });
            if let Some((profile, hours, count)) = pooled {
                profiles.push(profile);
                observers = Some(count);
                drops.insert(me.to_string(), hours);
            } else if let Some(local) = self.service_profiles.local_runtime(me) {
                profiles.push(local);
                observers = Some(0);
            }
        }
        json!({"profiles": profiles, "disconnectHours": drops, "selfObservers": observers})
    }
}

#[cfg(test)]
mod tests {
    use super::super::{tests::NoopSink, ControlClient, Ownership, Session, CHANNEL_CONTROL};
    use super::*;
    use crate::service_profiles::ServiceProfiles;
    use base64::{engine::general_purpose::STANDARD, Engine};

    fn round(network: &str) -> Batch {
        Batch {
            network: network.into(),
            me: "me".into(),
            started: Instant::now(),
            request: 27,
            reports: HashMap::from([("trusted".into(), None)]),
            done: Arc::new(Notify::new()),
        }
    }

    #[test]
    fn only_consume_one_matching_reply_per_observer_in_a_fresh_batch() {
        let mut batch = round("fleet");
        for (network, me, peer, request) in [
            ("someone", "me", "trusted", 27),
            ("fleet", "new", "trusted", 27),
            ("fleet", "me", "unknown", 27),
            ("fleet", "me", "trusted", 22),
        ] {
            assert!(!batch.receive(network, me, peer, request, 0, ""));
        }
        assert!(!batch.receive("fleet", "me", "trusted", 27, 0, "?"));
        assert!(batch.receive("fleet", "me", "trusted", 27, 0, ""));
        assert!(!batch.receive("fleet", "me", "trusted", 27, 0, ""));
        batch.started -= CACHE;
        assert!(!batch.current("fleet", "me"));
    }

    #[test]
    fn cap_the_round_and_favor_devices_with_reliable_history() {
        let store = ServiceProfiles::memory();
        for id in ["a", "b", "c", "d", "e", "f"] {
            store.note_state(id, id != "f");
        }
        let mut peers = store.snapshot();
        for peer in &mut peers {
            peer.observed_hours = if peer.peer == "d" { 10. } else { 100. };
            peer.availability = if peer.peer == "a" { 0.2 } else { 1. };
        }
        assert_eq!(pick_observers(&peers, |id| id != "e"), ["b", "c", "d"]);
        assert_eq!(pick_observers(&peers, |_| true), ["b", "c", "e"]);
    }

    #[tokio::test]
    async fn wire_reply_requires_current_membership_and_never_enters_placement_history() {
        let mut mesh = Mesh::new(Arc::new(ControlClient::new().unwrap()), Arc::new(NoopSink));
        let node = Arc::get_mut(&mut mesh).unwrap();
        node.ownership = Arc::new(Ownership::memory());
        node.service_profiles = ServiceProfiles::memory();
        node.ownership
            .start_fleet("me", "Owner", "Test fleet")
            .unwrap();
        node.state.lock().session = Some(Session::new("me"));
        let network = node.fleet_network_id().unwrap();
        *node.hub_observations.batch.lock() = Some(round(&network));
        let last_hour = super::super::unix_now_ms() as i64 / 3_600_000 - 1;
        let payload = json!(ControlMessage::App(AppControl::HubObservation {
            request: 27,
            last_hour,
            hours: STANDARD.encode([240, 180, 1])
        }));
        let deliver = |n: &str| {
            Box::pin(mesh.handle_channel(
                CHANNEL_CONTROL,
                "trusted".into(),
                n.into(),
                payload.clone(),
                Vec::new(),
            ))
        };
        deliver(&network).await;
        mesh.fleet_authorized.lock().insert("trusted".into());
        deliver("public").await;
        assert!(mesh.fleet_service_profiles().await["selfObservers"].is_null());
        deliver(&network).await;
        let projection = mesh.fleet_service_profiles().await;
        assert_eq!(projection["selfObservers"], 1);
        assert_eq!(projection["profiles"][0]["peer"], "me");
        assert_eq!(projection["profiles"][0]["availability"], 0.75);
        assert_eq!(projection["disconnectHours"]["me"], json!([last_hour]));
        assert!(mesh.service_profiles.snapshot().is_empty());
        mesh.fleet_authorized.lock().clear();
        assert!(mesh.fleet_service_profiles().await["profiles"]
            .as_array()
            .unwrap()
            .is_empty());
    }
}

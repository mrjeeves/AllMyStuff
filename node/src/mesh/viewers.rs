//! Host-side lifetime of remote desktops. A successful write to the local
//! media pipe says nothing about whether a window is still consuming it.
use super::{application_endpoint, node_of, pubkey_part, same_node, Mesh, State};
use allmystuff_graph::MediaKind;
use allmystuff_protocol::{ControlMessage, RouteControl};
use allmystuff_session::{Effect, LiveRoute, Origin, Session};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::time::{Duration, Instant};

// Fifteen missed two-second reports. Allow a brief path change or a slow
// renderer. Zero FPS is still a report (a static screen can be perfectly live).
const VIEWER_TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Default)]
pub(super) struct Viewers(HashMap<String, Viewer>);

struct Viewer {
    seen: Instant,
    // Advertised on new clients, learned on the first periodic report from older ones.
    expects_feedback: bool,
}

// The console shares audio, input and clipboard across its monitors. An
// application window has its own control endpoint. Neither owns call media.
#[derive(PartialEq, Eq, Hash)]
struct Scope<'a> {
    peer: &'a str,
    tool: Option<&'a str>,
}

fn scope<'a>(live: &'a LiveRoute, me: &str) -> Option<Scope<'a>> {
    if live.origin != Origin::Inbound || live.room.is_some() || !live.is_active() {
        return None;
    }
    let route = &live.route;
    let peer = pubkey_part(live.peer.as_str());
    let (host, viewer) = match route.media {
        MediaKind::Display | MediaKind::Video => (&route.from, &route.to),
        MediaKind::Audio if route.from.as_str().ends_with(":system-audio") => {
            (&route.from, &route.to)
        }
        MediaKind::Input
            if route.to.as_str().ends_with(":control")
                || application_endpoint(route, MediaKind::Input).is_some() =>
        {
            (&route.to, &route.from)
        }
        MediaKind::Clipboard if route.to.as_str().ends_with(":clipboard") => {
            (&route.to, &route.from)
        }
        _ => return None,
    };
    if same_node(peer, me)
        || !same_node(&node_of(host.as_str()), me)
        || !same_node(&node_of(viewer.as_str()), peer)
    {
        return None;
    }
    Some(Scope {
        peer,
        tool: application_endpoint(route, route.media).map(|(_, tool)| tool),
    })
}

fn picture(live: &LiveRoute) -> bool {
    matches!(live.route.media, MediaKind::Display | MediaKind::Video)
}

impl Viewers {
    // Observe only effects admitted by Session, under the same lock as the
    // state transition. No arbitrary control frame can keep a stream alive.
    pub(super) fn observe(&mut self, session: &Session, effects: &[Effect], now: Instant) {
        for effect in effects {
            match effect {
                Effect::Send {
                    peer,
                    message: ControlMessage::Route(RouteControl::Accept { route_id, .. }),
                } => {
                    // Also cover an accepted same-ID re-offer. The session
                    // deliberately doesn't restart capture for a duplicate.
                    let Some(live) = session.route(route_id) else {
                        continue;
                    };
                    if &live.peer != peer
                        || !picture(live)
                        || scope(live, session.me().as_str()).is_none()
                    {
                        continue;
                    }
                    // Presence can include the five-character display suffix
                    // even when the authenticated route uses the bare key.
                    let expects_feedback = session.peers().any(|p| {
                        same_node(p.node.as_str(), peer.as_str())
                            && p.features
                                .iter()
                                .any(|f| f == allmystuff_protocol::FEATURE_VIEWER_FEEDBACK)
                    });
                    let view = self.0.entry(route_id.clone()).or_insert(Viewer {
                        seen: now,
                        expects_feedback,
                    });
                    view.seen = now;
                    // A freshly started window must not inherit an older
                    // console's feedback contract when an ID is reused.
                    if effects.iter().any(|e| matches!(e, Effect::StartMedia(_))) {
                        view.expects_feedback = expects_feedback;
                    }
                }
                Effect::VideoFeedback {
                    route_id,
                    lost_ts_us: None,
                    ..
                } => {
                    if let Some(viewer) = self.0.get_mut(route_id) {
                        viewer.seen = now;
                        viewer.expects_feedback = true;
                    }
                }
                _ => {}
            }
        }
    }

    fn needs_presence(&mut self, session: &Session, now: Instant) -> bool {
        self.0
            .retain(|id, _| session.route(id).is_some_and(|r| r.is_active()));
        self.0
            .values()
            .any(|v| !v.expects_feedback && now.duration_since(v.seen) >= VIEWER_TIMEOUT)
    }

    fn expire(
        &mut self,
        session: &mut Session,
        now: Instant,
        reachable: &HashSet<String>,
        daemon_lost: bool,
    ) -> Vec<Effect> {
        let me = session.me().as_str();
        let mut expired = HashSet::new();
        let mut abandoned = HashSet::new();
        for (id, viewer) in &mut self.0 {
            if !daemon_lost && now.duration_since(viewer.seen) < VIEWER_TIMEOUT {
                continue;
            }
            let Some(group) = session.route(id).and_then(|r| scope(r, me)) else {
                continue;
            };
            if !daemon_lost && !viewer.expects_feedback && reachable.contains(group.peer) {
                // Older standalone popouts never sent feedback. Only these
                // silent viewers may fall back to local daemon reachability.
                viewer.seen = now;
                continue;
            }
            expired.insert(id.clone());
            abandoned.insert(group);
        }
        if expired.is_empty() {
            return Vec::new();
        }
        for r in session.active_routes().filter(|r| picture(r)) {
            if !expired.contains(&r.route.id) {
                if let Some(group) = scope(r, me) {
                    abandoned.remove(&group);
                }
            }
        }
        for r in session.active_routes().filter(|r| !picture(r)) {
            if scope(r, me).is_some_and(|group| abandoned.contains(&group)) {
                expired.insert(r.route.id.clone());
            }
        }

        let mut effects = Vec::new();
        for id in expired {
            self.0.remove(&id);
            if session.teardown(&id).is_some() {
                tracing::info!(route = %id, daemon_lost, "retiring remote desktop route without a live viewer");
                effects.push(Effect::StopMedia(id));
            }
        }
        effects
    }
}

impl Mesh {
    pub(super) async fn reap_viewers(self: &Arc<Self>, daemon_lost: bool) {
        let now = Instant::now();
        let networks = {
            let mut state = self.state.lock();
            let State {
                session: Some(session),
                viewers,
                networks,
                ..
            } = &mut *state
            else {
                return;
            };
            if viewers.0.is_empty() {
                return;
            }
            if !daemon_lost && viewers.needs_presence(session, now) {
                networks.clone()
            } else {
                Vec::new()
            }
        };
        let mut reachable = HashSet::new();
        // One local lookup per mesh, only for legacy viewers. Never dial
        // the absent viewer, nor hold the state lock across daemon I/O.
        if !networks.is_empty() {
            let _ = tokio::time::timeout(Duration::from_secs(2), async {
                for network in networks {
                    reachable.extend(self.reachable_set(&network).await);
                }
            })
            .await;
        }
        let effects = {
            let mut state = self.state.lock();
            let State {
                session: Some(session),
                viewers,
                ..
            } = &mut *state
            else {
                return;
            };
            viewers.expire(session, now, &reachable, daemon_lost)
        };
        if !effects.is_empty() {
            // Stop capture, release held keys and invalidate media callbacks
            // locally even when no transport remains to deliver a teardown.
            self.process_effects(effects).await;
            self.emit_snapshot();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use allmystuff_graph::{MediaKind::*, Route};
    use allmystuff_session::RouteState;

    struct Host {
        session: Session,
        viewers: Viewers,
        now: Instant,
    }

    impl Host {
        fn new() -> Self {
            Self {
                session: Session::new("host"),
                viewers: Viewers::default(),
                now: Instant::now(),
            }
        }
        fn receive(&mut self, from: &str, msg: RouteControl) {
            let effects = self.session.handle(from.into(), ControlMessage::Route(msg));
            self.viewers.observe(&self.session, &effects, self.now);
        }
        fn offer(
            &mut self,
            peer: &str,
            id: &str,
            from: &str,
            to: &str,
            media: MediaKind,
            call: bool,
        ) {
            self.receive(
                peer,
                RouteControl::Offer {
                    route: Route {
                        id: id.into(),
                        from: from.into(),
                        to: to.into(),
                        media,
                    },
                    video: vec![],
                    audio: vec![],
                    session: None,
                    drive: None,
                    room: call.then(|| "call".into()),
                },
            );
        }
        fn desktop(&mut self) {
            for (id, from, to, kind) in [
                (
                    "screen",
                    "host-0A307:screen:3",
                    "phone-83BFF:display-in",
                    Display,
                ),
                ("sound", "host:system-audio", "phone:audio-out", Audio),
                ("keys", "phone:keyboard-mouse", "host:control", Input),
                ("clip", "phone:clipboard", "host:clipboard", Clipboard),
            ] {
                self.offer("phone", id, from, to, kind, false);
            }
        }

        fn feedback(&mut self, peer: &str, id: &str) {
            self.receive(
                peer,
                RouteControl::VideoFeedback {
                    route_id: id.into(),
                    recv_fps: 0,
                    decode_fails: 0,
                    queue_depth: 0,
                    lost_ts_us: None,
                    ext: serde_json::Value::Null,
                },
            );
        }
        fn reap(&mut self, online: bool) -> Vec<String> {
            let reachable = if online {
                HashSet::from(["phone".to_string()])
            } else {
                HashSet::new()
            };
            let effects = self
                .viewers
                .expire(&mut self.session, self.now, &reachable, false);
            let mut ids: Vec<_> = effects
                .into_iter()
                .map(|effect| {
                    let Effect::StopMedia(id) = effect else {
                        panic!("must stop locally")
                    };
                    assert_eq!(self.session.route(&id).unwrap().state, RouteState::TornDown);
                    id
                })
                .collect();
            ids.sort();
            ids
        }
    }

    #[test]
    fn a_frozen_phone_expires_even_if_the_mesh_is_alive() {
        let mut host = Host::new();
        host.desktop();
        host.feedback("phone", "screen");
        host.now += VIEWER_TIMEOUT - Duration::from_secs(1);
        assert!(host.reap(false).is_empty());
        host.feedback("phone", "screen"); // a zero-FPS report renews a static screen
        host.now += Duration::from_secs(2);
        assert!(host.reap(false).is_empty());
        host.feedback("other", "screen");
        host.now += VIEWER_TIMEOUT - Duration::from_secs(2);
        assert!(!host.viewers.needs_presence(&host.session, host.now));
        assert_eq!(host.reap(true), ["clip", "keys", "screen", "sound"]);
        assert!(host.reap(true).is_empty());
    }

    #[test]
    fn another_live_monitor_keeps_the_control_audio_and_clipboard() {
        let mut host = Host::new();
        host.desktop();
        host.feedback("phone", "screen");
        host.offer(
            "phone",
            "wing",
            "host:screen:1",
            "phone:display-in",
            Display,
            false,
        );
        host.now += VIEWER_TIMEOUT;
        host.feedback("phone", "wing");
        assert_eq!(host.reap(true), ["screen"]);
        host.now += VIEWER_TIMEOUT;
        assert_eq!(host.reap(true), ["clip", "keys", "sound", "wing"]);
    }

    #[test]
    fn desktop_expiry_is_scoped_to_one_hosted_console() {
        let mut host = Host::new();
        host.desktop();
        host.feedback("phone", "screen");
        for (id, from, to, kind) in [
            ("call", "host:screen:3", "phone:display", Display),
            ("mic", "host:microphone", "phone:speaker", Audio),
            ("shell", "host:terminal", "phone:term-view", Generic),
            ("reverse", "phone:screen", "host:display", Display),
            ("files", "host:files", "phone:files", Storage),
        ] {
            host.offer("phone", id, from, to, kind, id == "call");
        }
        host.now += VIEWER_TIMEOUT;
        host.offer(
            "other",
            "another",
            "host:screen:3",
            "other:display",
            Display,
            false,
        );
        host.offer(
            "phone",
            "app",
            "host:application:logs",
            "phone:display",
            Display,
            false,
        );
        host.offer(
            "phone",
            "input",
            "phone:keyboard-mouse",
            "host:app-control:logs",
            Input,
            false,
        );
        assert_eq!(host.reap(false), ["clip", "keys", "screen", "sound"]);
        host.now += VIEWER_TIMEOUT;
        host.feedback("other", "another");
        assert_eq!(host.reap(false), ["app", "input"]);
        assert_eq!(host.session.active_routes().count(), 6);
    }

    #[test]
    fn silent_legacy_popout_survives_only_while_reachable() {
        let mut host = Host::new();
        host.desktop();
        host.now += VIEWER_TIMEOUT;
        assert!(host.viewers.needs_presence(&host.session, host.now));
        assert!(host.reap(true).is_empty());
        assert!(!host.viewers.needs_presence(&host.session, host.now));
        host.now += VIEWER_TIMEOUT;
        assert_eq!(host.reap(false), ["clip", "keys", "screen", "sound"]);
    }

    #[test]
    fn advertised_viewers_must_report_even_if_the_first_frame_never_arrives() {
        let mut host = Host::new();
        host.session.apply_presence(
            serde_json::from_value(serde_json::json!({
                "node":"phone-83BFF", "features":[allmystuff_protocol::FEATURE_VIEWER_FEEDBACK]
            }))
            .unwrap(),
        );
        host.desktop();
        host.now += VIEWER_TIMEOUT;
        assert!(!host.viewers.needs_presence(&host.session, host.now));
        assert_eq!(host.reap(true), ["clip", "keys", "screen", "sound"]);
    }

    #[test]
    fn a_new_offer_or_report_during_a_presence_lookup_wins() {
        let mut host = Host::new();
        host.desktop();
        host.now += VIEWER_TIMEOUT;
        assert!(host.viewers.needs_presence(&host.session, host.now));
        host.feedback("phone", "screen");
        assert!(host.reap(false).is_empty());
        host.now += VIEWER_TIMEOUT;
        // A still-active duplicate is acknowledged without restarting capture.
        host.desktop();
        assert!(host.reap(false).is_empty());
        host.now += VIEWER_TIMEOUT;
        host.session.teardown("screen");
        host.desktop();
        assert!(host.reap(false).is_empty());
        assert_eq!(
            host.viewers
                .expire(&mut host.session, host.now, &HashSet::new(), true)
                .len(),
            4
        );
    }
}

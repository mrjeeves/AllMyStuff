//! A browser binding of the shared session and media engines. The browser
//! supplies sockets and WebRTC, carries the authenticated channel payloads,
//! and paints pixels. The host keeps its ordinary route authorization.

use allmystuff_graph::{MediaKind, Route};
use allmystuff_mobile_core::{
    connect::{offer_files, offer_terminal, route_id, AUDIO_CODECS, VIDEO_CODECS},
    list_terminal_sessions, mobile_capabilities, mobile_profile, refresh_video, tune,
    video_feedback, MobileNodeConfig, MobileScope,
};
use allmystuff_protocol::{ControlMessage, NodeProfile, RouteControl};
use allmystuff_session::{
    AudioFrame, InputAction, InputEvent, Session, TermEvent, TermFrame, VideoAssembler, VideoFrame,
    MAX_TERM_DATA_BYTES,
};
use serde::Serialize;

mod calls;
mod chat;
mod chat_visible;
mod commands;
mod fleet;
mod incoming;
mod mesh;
mod sharing;
mod support;
mod support_screen;
mod tls;
use wasm_bindgen::prelude::*;

fn to_json(value: &impl Serialize) -> String {
    serde_json::to_string(value).expect("AMS wire types serialize")
}

/// Reuse the mobile viewer's synthetic endpoints and publish only the
/// directions the browser currently implements.
#[wasm_bindgen]
pub fn browser_console_capabilities(node: &str) -> String {
    let caps: Vec<_> = mobile_capabilities(&node.into(), MobileScope::ViewerController)
        .into_iter()
        .filter(|cap| {
            matches!(
                cap.media,
                MediaKind::Display
                    | MediaKind::Input
                    | MediaKind::Audio
                    | MediaKind::Video
                    | MediaKind::Clipboard
            )
        })
        .chain(calls::sources(node))
        .collect();
    to_json(&caps)
}

/// Validate both directions of the room control plane with the native codec.
/// This never authorizes a display, file, microphone or input route.
#[wasm_bindgen]
pub fn browser_room_message(value: &str) -> Option<String> {
    if value.len() > 48 * 1024 {
        return None;
    }
    let message: allmystuff_protocol::RoomMessage = serde_json::from_str(value).ok()?;
    if message.room.is_empty() || message.room.len() > 512 || message.name.len() > 1024 {
        return None;
    }
    serde_json::to_string(&message).ok()
}

/// Build the same wire profile as the other viewer clients. Supply the exact
/// capability list for this link (e.g. an approved Support screen). Viewer
/// features must not advertise desktop hosting or native media lanes.
#[wasm_bindgen]
pub fn browser_profile(
    node: &str,
    label: &str,
    boot: u32,
    now: f64,
    details: &str,
) -> Option<String> {
    #[derive(serde::Deserialize)]
    struct Details {
        capabilities: Vec<allmystuff_graph::Capability>,
        owner: Option<allmystuff_graph::NodeId>,
        fleet_id: Option<String>,
        fleet_name: Option<String>,
        claimable: bool,
    }
    let data: Details = serde_json::from_str(details).ok()?;
    let cfg = MobileNodeConfig::new(label, "Browser");
    let mut profile = mobile_profile(
        &node.into(),
        &cfg,
        u64::from(boot),
        env!("CARGO_PKG_VERSION"),
    );
    profile.features = vec![
        allmystuff_protocol::FEATURE_ROOMS.into(),
        allmystuff_protocol::FEATURE_CHAT.into(),
        allmystuff_protocol::FEATURE_VIEWER_FEEDBACK.into(),
    ];
    profile.capabilities = data.capabilities;
    profile.summary.device_count = profile
        .capabilities
        .iter()
        .filter(|c| c.flow.can_source())
        .count() as u32;
    profile.owner = data.owner;
    profile.claimable = data.claimable;
    profile.fleet_id = data.fleet_id.unwrap_or_default();
    profile.fleet_name = data.fleet_name.unwrap_or_default();
    profile.sent_at = now as u64;
    Some(to_json(&profile))
}

#[wasm_bindgen]
pub struct BrowserRouteSession {
    session: Session,
    video: VideoAssembler,
    input_sequence: u32,
    terminal_sequence: u64,
}

#[wasm_bindgen]
impl BrowserRouteSession {
    #[wasm_bindgen(constructor)]
    pub fn new(node: &str) -> Self {
        Self {
            session: Session::new(node),
            video: VideoAssembler::new(),
            input_sequence: 0,
            terminal_sequence: 0,
        }
    }

    pub fn offer(
        &mut self,
        peer: &str,
        from: &str,
        to: &str,
        media: &str,
        attach: Option<String>,
    ) -> Option<String> {
        self.build_offer(peer, from, to, media, attach, false)
    }

    /// Only called when the authenticated link has a free negotiated RTP
    /// receiver. Host authorization and the route state machine are unchanged.
    pub fn offer_track(&mut self, peer: &str, from: &str, to: &str, media: &str) -> Option<String> {
        if !matches!(media, "display" | "video" | "audio") {
            return None;
        }
        self.build_offer(peer, from, to, media, None, true)
    }

    fn build_offer(
        &mut self,
        peer: &str,
        from: &str,
        to: &str,
        media: &str,
        attach: Option<String>,
        track: bool,
    ) -> Option<String> {
        let message = if media == "generic" {
            // The same synthetic endpoints and offer builders as the mobile client.
            // Only the authenticated remote end may host these sessions.
            let (host, service) = from.split_once(':')?;
            let (viewer, endpoint) = to.split_once(':')?;
            let (kind, nonce) = endpoint.split_once(':')?;
            let me = self.session.me().as_str();
            let bare = me.split('-').next()?;
            if host.split('-').next()? != peer
                || peer == bare
                || peer.is_empty()
                || (viewer != me && viewer != bare)
                || nonce.is_empty()
                || nonce.contains(':')
            {
                return None;
            }
            let offer = match (service, kind) {
                ("files", "files-view") if attach.is_none() => {
                    offer_files(&host.into(), &viewer.into(), nonce)
                }
                ("terminal", "term-view") => {
                    offer_terminal(&host.into(), &viewer.into(), attach, nonce)
                }
                _ => return None,
            };
            let ControlMessage::Route(RouteControl::Offer {
                route,
                video,
                audio,
                session,
                ..
            }) = offer
            else {
                return None;
            };
            self.session
                .offer_terminal(route, peer, video, audio, session)
        } else {
            let media = match media {
                "display" => MediaKind::Display,
                "video" => MediaKind::Video,
                "audio" => MediaKind::Audio,
                "input" => MediaKind::Input,
                "clipboard" => MediaKind::Clipboard,
                _ => return None,
            };
            let owns_endpoint = |id: &str, endpoint: &str| {
                endpoint.split_once(':').is_some_and(|(node, suffix)| {
                    !suffix.is_empty() && node.split('-').next() == id.split('-').next()
                })
            };
            let me = self.session.me().as_str();
            let (local, remote) = if matches!(media, MediaKind::Input | MediaKind::Clipboard) {
                (from, to)
            } else {
                (to, from)
            };
            if peer.is_empty()
                || owns_endpoint(me, remote)
                || !owns_endpoint(peer, remote)
                || !owns_endpoint(me, local)
            {
                return None;
            }
            let route = Route {
                id: route_id(from, to),
                from: from.into(),
                to: to.into(),
                media,
            };
            let codecs = |values: &[&str]| values.iter().map(|name| name.to_string()).collect();
            let (video, audio) = match route.media {
                MediaKind::Display | MediaKind::Video if track => (codecs(VIDEO_CODECS), vec![]),
                MediaKind::Audio if track => (vec![], codecs(AUDIO_CODECS)),
                _ => (vec![], vec![]),
            };
            self.session.offer(route, peer, video, audio)
        };
        self.session.prune_completed_routes(32);
        Some(to_json(&message))
    }

    /// Feed authenticated adverts through the shared session. An advert cannot
    /// register another peer's node or inject endpoints belonging to it.
    pub fn apply_presence(&mut self, peer: &str, payload: &str) -> Option<String> {
        let mut profile: NodeProfile = serde_json::from_str(payload).ok()?;
        let belongs = |id: &str| id.split('-').next() == Some(peer);
        if peer.is_empty() || !belongs(profile.node.as_str()) || belongs(self.session.me().as_str())
        {
            return None;
        }
        profile.capabilities.retain(|cap| {
            belongs(cap.node.as_str())
                && cap
                    .id
                    .as_str()
                    .split_once(':')
                    .is_some_and(|(node, _)| belongs(node))
        });
        let id = profile.node.clone();
        self.session.apply_presence(profile);
        self.session.peer(&id).map(to_json)
    }

    pub fn forget_profile(&mut self, peer: &str) {
        self.session.drop_peer(&peer.into());
    }

    pub fn terminal_send(&mut self, route: &str, payload: &str) -> Option<String> {
        let live = self.session.route(route)?;
        if !live.is_active() || !live.route.from.as_str().ends_with(":terminal") {
            return None;
        }
        let event = serde_json::from_str::<TermEvent>(payload).ok()?;
        let frames = match event {
            TermEvent::Data { bytes } => {
                TermFrame::data_frames(route, self.terminal_sequence, &bytes, MAX_TERM_DATA_BYTES)
            }
            TermEvent::Resize { cols, rows } if cols != 0 && rows != 0 => {
                vec![TermFrame::new(route, self.terminal_sequence, event)]
            }
            _ => return None,
        };
        self.terminal_sequence += frames.len() as u64;
        Some(to_json(&frames))
    }

    pub fn terminal_receive(&self, peer: &str, payload: &str) -> Option<BrowserTerminalFrame> {
        let frame = serde_json::from_str::<TermFrame>(payload).ok()?;
        let live = self.session.route(&frame.route)?;
        if !live.is_active()
            || live.peer.as_str() != peer
            || !live.route.from.as_str().ends_with(":terminal")
        {
            return None;
        }
        Some(BrowserTerminalFrame(frame.event))
    }

    pub fn receive_control(&mut self, peer: &str, payload: &str) -> Option<String> {
        let message = serde_json::from_str::<ControlMessage>(payload).ok()?;
        let route_id = match &message {
            ControlMessage::Route(
                RouteControl::Accept { route_id, .. }
                | RouteControl::Reject { route_id, .. }
                | RouteControl::Teardown { route_id, .. },
            ) => route_id.clone(),
            _ => return None,
        };
        let route = self.session.route(&route_id)?;
        if route.peer.as_str() != peer {
            return None;
        }
        self.session.handle(peer.into(), message);
        Some(to_json(self.session.route(&route_id)?))
    }

    pub fn teardown(&mut self, route: &str) -> Option<String> {
        self.video.drop_route(route);
        self.session
            .teardown(route)
            .map(|message| to_json(&message))
    }

    pub fn refresh(&self, route: &str) -> Option<String> {
        self.session.route(route).filter(|live| live.is_active())?;
        Some(to_json(&refresh_video(route)))
    }

    fn watching_video(&self, route: &str) -> bool {
        self.session.route(route).is_some_and(|live| {
            live.is_active() && matches!(live.route.media, MediaKind::Display | MediaKind::Video)
        })
    }

    pub fn tune(
        &self,
        route: &str,
        max_edge: Option<u32>,
        fps: Option<u32>,
        bitrate: Option<u32>,
        game: bool,
        mode: Option<String>,
    ) -> Option<String> {
        if !self.watching_video(route) {
            return None;
        }
        let mut msg = tune(route, max_edge, bitrate, fps);
        if let ControlMessage::Route(RouteControl::Tune {
            game: g, mode: m, ..
        }) = &mut msg
        {
            *g = game;
            *m = mode;
        }
        Some(to_json(&msg))
    }

    pub fn feedback(&self, route: &str, fps: u32, fails: u32, queued: u32) -> Option<String> {
        self.watching_video(route)
            .then(|| to_json(&video_feedback(route, fps, fails, queued)))
    }

    pub fn input(&mut self, route: &str, action: &str) -> Option<String> {
        let live = self.session.route(route)?;
        if !live.is_active() || live.route.media != MediaKind::Input {
            return None;
        }
        let action = serde_json::from_str::<InputAction>(action).ok()?;
        let sequence = self.input_sequence;
        self.input_sequence = self.input_sequence.wrapping_add(1);
        Some(to_json(&InputEvent::new(
            route,
            u64::from(sequence),
            action,
        )))
    }

    // Native hosts send the existing PCM channel format when no Opus lane
    // is negotiated. Decode only for an accepted sink and bound the buffer.
    pub fn audio(&self, peer: &str, payload: &str) -> Option<BrowserAudioFrame> {
        if payload.len() > 512 * 1024 {
            return None;
        }
        let frame: AudioFrame = serde_json::from_str(payload).ok()?;
        let live = self.session.route(&frame.route)?;
        if !live.is_active()
            || live.peer.as_str() != peer
            || live.route.media != MediaKind::Audio
            || !(1..=8).contains(&frame.channels)
            || !(8000..=96000).contains(&frame.sample_rate)
            || frame.pcm.is_empty()
            || !frame.pcm.len().is_multiple_of(usize::from(frame.channels))
            || frame.frame_count() > frame.sample_rate as usize / 2
        {
            return None;
        }
        Some(BrowserAudioFrame(frame))
    }

    pub fn video(&mut self, peer: &str, payload: &str) -> Option<BrowserVideoFrame> {
        let chunk = serde_json::from_str::<VideoFrame>(payload).ok()?;
        let live = self.session.route(&chunk.route)?;
        if !live.is_active()
            || live.peer.as_str() != peer
            || !matches!(live.route.media, MediaKind::Display | MediaKind::Video)
        {
            return None;
        }
        self.video.push(chunk).map(BrowserVideoFrame)
    }
}

#[wasm_bindgen]
pub struct BrowserAudioFrame(AudioFrame);

#[wasm_bindgen]
impl BrowserAudioFrame {
    pub fn rate(&self) -> u32 {
        self.0.sample_rate
    }
    pub fn channels(&self) -> u16 {
        self.0.channels
    }
    pub fn seq(&self) -> f64 {
        self.0.seq as f64
    }
    pub fn samples(self) -> Vec<i16> {
        self.0.pcm
    }
}

#[wasm_bindgen]
pub fn browser_terminal_sessions_request() -> String {
    to_json(&list_terminal_sessions())
}

#[wasm_bindgen]
pub fn browser_terminal_sessions_reply(payload: &str) -> Option<String> {
    if let ControlMessage::Route(RouteControl::TerminalSessions { sessions }) =
        serde_json::from_str(payload).ok()?
    {
        Some(to_json(&sessions))
    } else {
        None
    }
}

#[wasm_bindgen]
pub struct BrowserTerminalFrame(TermEvent);

#[wasm_bindgen]
impl BrowserTerminalFrame {
    pub fn is_data(&self) -> bool {
        matches!(self.0, TermEvent::Data { .. })
    }

    pub fn is_exit(&self) -> bool {
        matches!(self.0, TermEvent::Exit { .. })
    }

    pub fn cols(&self) -> u16 {
        if let TermEvent::Resize { cols, .. } = self.0 {
            cols
        } else {
            0
        }
    }

    pub fn rows(&self) -> u16 {
        if let TermEvent::Resize { rows, .. } = self.0 {
            rows
        } else {
            0
        }
    }

    pub fn code(&self) -> Option<i32> {
        if let TermEvent::Exit { code } = self.0 {
            code
        } else {
            None
        }
    }

    pub fn bytes(self) -> Vec<u8> {
        if let TermEvent::Data { bytes } = self.0 {
            bytes
        } else {
            Vec::new()
        }
    }
}

#[wasm_bindgen]
pub struct BrowserVideoFrame(VideoFrame);

#[wasm_bindgen]
impl BrowserVideoFrame {
    pub fn width(&self) -> u32 {
        self.0.width
    }
    pub fn height(&self) -> u32 {
        self.0.height
    }
    pub fn source_width(&self) -> u32 {
        self.0.source_width
    }
    pub fn source_height(&self) -> u32 {
        self.0.source_height
    }
    pub fn seq(&self) -> f64 {
        self.0.seq as f64
    }
    pub fn jpeg(self) -> Vec<u8> {
        self.0.jpeg
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn files_use_standard_offers_and_cannot_carry_terminal_data() {
        let mut viewer = BrowserRouteSession::new("viewer-ABCDE");
        let from = "host:files";
        let to = "viewer:files-view:1";
        let id = route_id(from, to);
        for (host, target) in [
            ("other", to),
            ("host", "other:files-view:1"),
            ("host", "viewer:term-view:1"),
            ("host", "viewer:files-view:"),
        ] {
            assert!(viewer.offer(host, from, target, "generic", None).is_none());
        }
        assert!(viewer
            .offer("host", from, to, "generic", Some("x".into()))
            .is_none());
        assert_eq!(
            viewer.offer("host", from, to, "generic", None),
            Some(to_json(&offer_files(&"host".into(), &"viewer".into(), "1")))
        );
        let accept = json!({"t":"route","kind":"accept","route_id":id}).to_string();
        assert!(viewer.receive_control("other", &accept).is_none());
        assert!(viewer.receive_control("host", &accept).is_some());
        assert!(viewer
            .terminal_send(&id, r#"{"kind":"data","bytes":"YQ=="}"#)
            .is_none());
        assert!(viewer.teardown(&id).is_some());
    }

    #[test]
    fn presence_is_bound_to_the_authenticated_peer() {
        let mut viewer = BrowserRouteSession::new("viewer");
        let profile = json!({"protocol":1,"node":"host","label":"Test","capabilities":[],"boot":1,"sent_at":42}).to_string();
        assert!(viewer.apply_presence("other", &profile).is_none());
        assert!(viewer.apply_presence("host", &profile).is_some());
        viewer.forget_profile("host");
        assert!(viewer.session.peer(&"host".into()).is_none());
    }

    #[test]
    fn terminal_is_outgoing_and_starts_only_after_its_host_accepts() {
        let mut viewer = BrowserRouteSession::new("viewer");
        let from = "host:terminal";
        let to = "viewer:term-view:1";
        let id = route_id(from, to);
        assert!(viewer
            .offer("viewer", "viewer:terminal", to, "generic", None)
            .is_none());
        assert!(viewer
            .offer("host", from, "other:term-view:1", "generic", None)
            .is_none());
        let offer: serde_json::Value = serde_json::from_str(
            &viewer
                .offer("host", from, to, "generic", Some("term-3".into()))
                .unwrap(),
        )
        .unwrap();
        assert_eq!(offer["session"], "term-3");
        let input = r#"{"kind":"data","bytes":"YQ=="}"#;
        assert!(viewer.terminal_send(&id, input).is_none());
        let accept = json!({"t": "route", "kind": "accept", "route_id": id, "session": "term-3"})
            .to_string();
        assert!(viewer.receive_control("other", &accept).is_none());
        assert!(viewer.receive_control("host", &accept).is_some());
        let frames: Vec<TermFrame> =
            serde_json::from_str(&viewer.terminal_send(&id, input).unwrap()).unwrap();
        assert!(matches!(&frames[0].event, TermEvent::Data { bytes } if bytes == b"a"));
        let output = to_json(&TermFrame::new(
            &id,
            0,
            TermEvent::Data {
                bytes: b"prompt".to_vec(),
            },
        ));
        assert!(viewer.terminal_receive("other", &output).is_none());
        assert_eq!(
            viewer.terminal_receive("host", &output).unwrap().bytes(),
            b"prompt"
        );
        viewer.teardown(&id);
        assert!(viewer.terminal_send(&id, input).is_none());
    }

    #[test]
    fn browser_profiles_match_the_desktop_display_id_without_exposing_credentials() {
        let key = "0123456789abcdef".repeat(4);
        let id = super::fleet::browser_fleet_display_id(&key);
        assert_eq!(
            id,
            "f67f1bfc20a7d4a08d3d7991560ca83ce1ca4266771cddff58e868d2eea6a4b4"
        );
        assert_ne!(id, super::fleet::browser_fleet_network(&key));
        let mut data = json!({"capabilities": [], "claimable": false});
        let profile = |details: &serde_json::Value| {
            browser_profile("viewer", "Laptop", 9, 1720000000000.0, &to_json(details)).unwrap()
        };
        assert!(!profile(&data).contains("fleet_id"));
        data["fleet_id"] = json!(id);
        let wire = profile(&data);
        assert!(!wire.contains(&key));
        let parsed: NodeProfile = serde_json::from_str(&wire).unwrap();
        assert_eq!(parsed.fleet_id, id);
    }

    #[test]
    fn browser_profile_only_advertises_the_links_endpoint_set() {
        let details = json!({"capabilities": [], "claimable": false, "owner": "owner", "fleet_name": "Studio"});
        let wire =
            browser_profile("viewer", "Laptop", 9, 1720000000000.0, &to_json(&details)).unwrap();
        let profile: NodeProfile = serde_json::from_str(&wire).unwrap();
        assert_eq!(profile.version, env!("CARGO_PKG_VERSION"));
        assert_eq!(profile.boot, 9);
        assert_eq!(profile.sent_at, 1720000000000);
        assert_eq!(profile.fleet_name, "Studio");
        assert_eq!(profile.owner.unwrap().as_str(), "owner");
        assert_eq!(
            profile.features,
            [
                allmystuff_protocol::FEATURE_ROOMS,
                allmystuff_protocol::FEATURE_CHAT,
                allmystuff_protocol::FEATURE_VIEWER_FEEDBACK
            ]
        );
        assert!(profile.capabilities.is_empty());
        assert_eq!(profile.summary.device_count, 0);
    }

    #[test]
    fn audio_requires_the_active_peer_and_an_interleaved_buffer() {
        let mut viewer = BrowserRouteSession::new("viewer");
        assert!(viewer
            .offer("host", "viewer:mic", "host:audio", "audio", None)
            .is_none());
        assert!(viewer
            .offer("host", "another:cam", "viewer:video-in", "video", None)
            .is_none());
        assert!(viewer
            .offer("host", "host:cam", "viewer:video-in", "video", None)
            .is_some());
        let wire = viewer
            .offer(
                "host",
                "host:system-audio",
                "viewer:audio-out",
                "audio",
                None,
            )
            .unwrap();
        let msg: serde_json::Value = serde_json::from_str(&wire).unwrap();
        let id = msg["route"]["id"].as_str().unwrap();
        let mut packet = AudioFrame::new(id, 1, 48000, 2, vec![7, -3, 8, -4]);
        assert!(viewer.audio("host", &to_json(&packet)).is_none());
        let accept = json!({"t":"route","kind":"accept","route_id":id}).to_string();
        viewer.receive_control("host", &accept).unwrap();
        assert!(viewer.audio("other", &to_json(&packet)).is_none());
        assert_eq!(
            viewer.audio("host", &to_json(&packet)).unwrap().samples(),
            packet.pcm
        );
        packet.channels = 0;
        assert!(viewer.audio("host", &to_json(&packet)).is_none());
        packet.channels = 3;
        assert!(viewer.audio("host", &to_json(&packet)).is_none());
        packet.channels = 2;
        viewer.teardown(id).unwrap();
        assert!(viewer.audio("host", &to_json(&packet)).is_none());
    }

    #[test]
    fn track_offers_keep_authorization_and_video_feedback_scoped_to_the_route() {
        let mut viewer = BrowserRouteSession::new("viewer");
        for (kind, codec) in [("display", "h264"), ("video", "h264"), ("audio", "opus")] {
            let from = format!("host:{kind}");
            let to = format!("viewer:{kind}-in");
            assert!(viewer.offer_track("other", &from, &to, kind).is_none());
            let offer = viewer.offer_track("host", &from, &to, kind).unwrap();
            let body: serde_json::Value = serde_json::from_str(&offer).unwrap();
            let field = if kind == "audio" { "audio" } else { "video" };
            assert_eq!(body[field], json!([codec]));
            let id = body["route"]["id"].as_str().unwrap();
            assert!(viewer.feedback(id, 10, 0, 0).is_none());
            let accept = json!({"t":"route","kind":"accept","route_id":id}).to_string();
            assert!(viewer.receive_control("other", &accept).is_none());
            viewer.receive_control("host", &accept).unwrap();
            let tune = viewer.tune(
                id,
                Some(1280),
                Some(60),
                Some(5000000),
                true,
                Some("game".into()),
            );
            if kind == "audio" {
                assert!(tune.is_none() && viewer.feedback(id, 10, 0, 0).is_none());
            } else {
                let options: serde_json::Value = serde_json::from_str(&tune.unwrap()).unwrap();
                assert_eq!(options["mode"], "game");
                assert_eq!(options["bitrate"], 5000000);
                assert_eq!(
                    viewer.feedback(id, 24, 1, 2).unwrap(),
                    to_json(&video_feedback(id, 24, 1, 2))
                );
            }
            viewer.teardown(id).unwrap();
            assert!(viewer.feedback(id, 10, 0, 0).is_none());
        }
        assert!(viewer
            .offer_track("host", "viewer:input", "host:control", "input")
            .is_none());
    }

    #[test]
    fn console_uses_channel_video_and_only_its_route_peer_can_activate_it() {
        let mut viewer = BrowserRouteSession::new("viewer");
        let offer = viewer
            .offer("host", "host:screen", "viewer:display-in", "display", None)
            .unwrap();
        let offer: ControlMessage = serde_json::from_str(&offer).unwrap();
        let ControlMessage::Route(RouteControl::Offer { route, video, .. }) = offer else {
            panic!("expected a display offer");
        };
        assert!(video.is_empty());
        let accept = json!({"t": "route", "kind": "accept", "route_id": route.id}).to_string();
        assert!(viewer.receive_control("another-peer", &accept).is_none());
        assert!(viewer.refresh(&route.id).is_none());
        assert!(viewer.receive_control("host", &accept).is_some());
        assert!(viewer.refresh(&route.id).is_some());
        assert!(viewer.teardown(&route.id).is_some());
        assert!(viewer.refresh(&route.id).is_none());
    }
}

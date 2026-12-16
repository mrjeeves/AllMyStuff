use super::{to_json, BrowserRouteSession};
use allmystuff_graph::{Capability, Flow, MediaKind, Route};
use allmystuff_mobile_core::connect::route_id;
use allmystuff_protocol::{ControlMessage, RouteControl};
use allmystuff_session::{AudioFrame, Effect, Origin, VideoFrame};
use wasm_bindgen::prelude::*;

const SOURCES: [(&str, &str, MediaKind); 3] = [
    ("call-mic", "Call microphone", MediaKind::Audio),
    ("call-camera", "Call camera", MediaKind::Video),
    ("call-screen", "Call screen", MediaKind::Display),
];

pub(super) fn sources(node: &str) -> impl Iterator<Item = Capability> + '_ {
    SOURCES.into_iter().map(move |(id, label, media)| {
        Capability::new(
            node,
            format!("{node}:{id}"),
            label,
            media,
            Flow::Source,
            "call",
        )
    })
}

fn owns(peer: &str, endpoint: &str) -> bool {
    !peer.is_empty()
        && endpoint.split_once(':').is_some_and(|(node, tail)| {
            node.split('-').next() == Some(peer)
                && !tail.is_empty()
                && !tail.starts_with("application:")
                && !tail.starts_with("app-control:")
        })
}

// The JS adapter owns the short membership lease and the user's capture.
// The same native Session as the console owns offers, accepts and teardown.
// A participant can push to a viewer. No inbound message can start a source.
#[wasm_bindgen]
impl BrowserRouteSession {
    pub fn offer_call(
        &mut self,
        peer: &str,
        room: &str,
        from: &str,
        to: &str,
        track: bool,
    ) -> Option<String> {
        let me = self.session.me().as_str();
        if room.is_empty() || room.len() > 512 || !owns(peer, to) || owns(peer, from) {
            return None;
        }
        let media = sources(me).find(|c| c.id.as_str() == from)?.media;
        let route = Route {
            id: route_id(from, to),
            from: from.into(),
            to: to.into(),
            media,
        };
        if self
            .session
            .route(&route.id)
            .is_some_and(|r| r.is_active() || r.state == allmystuff_session::RouteState::Offered)
        {
            return None;
        }
        self.session.prune_completed_routes(32);
        Some(to_json(&self.session.offer_room(
            route,
            peer,
            if track && media != MediaKind::Audio {
                vec!["h264".into()]
            } else {
                vec![]
            },
            if track && media == MediaKind::Audio {
                vec!["opus".into()]
            } else {
                vec![]
            },
            Some(room.into()),
        )))
    }

    pub fn accept_call(&mut self, peer: &str, room: &str, payload: &str) -> Option<String> {
        let message = serde_json::from_str::<ControlMessage>(payload).ok()?;
        let ControlMessage::Route(RouteControl::Offer {
            route,
            room: Some(id),
            session: None,
            drive: None,
            ..
        }) = &message
        else {
            return None;
        };
        let me = self.session.me().as_str();
        let sink = match route.media {
            MediaKind::Audio => "audio-out",
            MediaKind::Video => "video-in",
            MediaKind::Display => "display-in",
            _ => return None,
        };
        if room.is_empty()
            || room.len() > 512
            || id != room
            || route.id.len() > 1024
            || !owns(peer, route.from.as_str())
            || owns(peer, route.to.as_str())
            || route.to.as_str() != format!("{me}:{sink}")
            || route.id != route_id(route.from.as_str(), route.to.as_str())
        {
            return None;
        }
        if let Some(live) = self.session.route(&route.id) {
            if live.state == allmystuff_session::RouteState::Offered
                || (live.is_active()
                    && (live.origin != Origin::Inbound
                        || live.room.as_deref() != Some(room)
                        || live.peer.as_str() != peer
                        || live.route != *route))
            {
                return None;
            }
        }
        self.session.prune_completed_routes(32);
        self.session
            .handle(peer.into(), message)
            .into_iter()
            .find_map(|effect| match effect {
                Effect::Send { message, .. } => Some(to_json(&message)),
                _ => None,
            })
    }

    pub fn call_audio(
        &self,
        route: &str,
        seq: u32,
        rate: u32,
        samples: Vec<i16>,
    ) -> Option<String> {
        let live = self.session.route(route)?;
        if !live.is_active()
            || live.origin != Origin::Outbound
            || live.room.is_none()
            || live.route.media != MediaKind::Audio
            || !(8000..=96000).contains(&rate)
            || samples.is_empty()
            || samples.len() > rate as usize / 10
        {
            return None;
        }
        Some(to_json(&AudioFrame::new(
            route,
            seq.into(),
            rate,
            1,
            samples,
        )))
    }

    pub fn call_video(
        &self,
        route: &str,
        seq: u32,
        width: u32,
        height: u32,
        jpeg: Vec<u8>,
    ) -> Option<String> {
        let live = self.session.route(route)?;
        if !live.is_active()
            || live.origin != Origin::Outbound
            || live.room.is_none()
            || !matches!(live.route.media, MediaKind::Video | MediaKind::Display)
            || width == 0
            || height == 0
            || width.max(height) > 1920
            || jpeg.is_empty()
            || jpeg.len() > 192 * 1024
        {
            return None;
        }
        Some(to_json(
            &VideoFrame::new(route, seq.into(), width, height, width, height, jpeg)
                .into_chunks(super::support_screen::CHUNK_BYTES),
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use allmystuff_session::{MediaPayload, Session};
    const ROOM: &str = "room:desktop:meeting";

    fn native_offer(from: &str, to: &str, media: MediaKind) -> String {
        let route = Route {
            id: route_id(from, to),
            from: from.into(),
            to: to.into(),
            media,
        };
        to_json(&Session::new("desktop").offer_room(
            route,
            "web",
            vec!["h264".into()],
            vec![],
            Some(ROOM.into()),
        ))
    }

    #[test]
    fn accepts_only_joined_peer_pushes_to_the_matching_viewer() {
        let mut web = BrowserRouteSession::new("web-SHORT");
        let offer = native_offer("desktop:camera", "web-SHORT:video-in", MediaKind::Video);
        assert!(web.accept_call("other", ROOM, &offer).is_none());
        assert!(web.accept_call("desktop", "wrong", &offer).is_none());
        for (source, sink, kind) in [
            ("web-SHORT:call-mic", "desktop:speaker", MediaKind::Audio),
            ("desktop:camera", "other:video-in", MediaKind::Video),
            ("desktop:camera", "web-SHORT:audio-out", MediaKind::Video),
            (
                "desktop:application:admin",
                "web-SHORT:display-in",
                MediaKind::Display,
            ),
            (
                "desktop:clipboard",
                "web-SHORT:clipboard",
                MediaKind::Clipboard,
            ),
            (
                "desktop:control",
                "web-SHORT:keyboard-mouse",
                MediaKind::Input,
            ),
        ] {
            assert!(web
                .accept_call("desktop", ROOM, &native_offer(source, sink, kind))
                .is_none());
        }
        let reply = web.accept_call("desktop", ROOM, &offer).unwrap();
        assert_eq!(web.accept_call("desktop", ROOM, &offer).unwrap(), reply);
        let id = route_id("desktop:camera", "web-SHORT:video-in");
        assert!(web.call_video(&id, 1, 2, 2, vec![1]).is_none());
        let frame = VideoFrame::new(&id, 1, 2, 2, 2, 2, vec![1, 2]);
        assert!(web.video("desktop", &to_json(&frame)).is_some());
        web.teardown(&id).unwrap();
        assert!(web.video("desktop", &to_json(&frame)).is_none());
    }

    #[test]
    fn native_session_accepts_browser_call_and_decodes_its_channels() {
        let mut web = BrowserRouteSession::new("web-SHORT");
        let mut desktop = Session::new("desktop");
        assert!(web
            .offer_call("desktop", ROOM, "web-SHORT:files", "desktop:speaker", false)
            .is_none());
        assert!(web
            .offer_call(
                "desktop",
                ROOM,
                "web-SHORT:call-mic",
                "third:speaker",
                false
            )
            .is_none());
        for (source, sink) in [
            ("call-mic", "system-audio"),
            ("call-camera", "video-in"),
            ("call-screen", "display-view"),
        ] {
            let from = format!("web-SHORT:{source}");
            let to = format!("desktop:{sink}");
            let id = route_id(&from, &to);
            let offer = web.offer_call("desktop", ROOM, &from, &to, false).unwrap();
            assert!(web.call_audio(&id, 0, 24000, vec![1]).is_none());
            assert!(web.call_video(&id, 0, 1, 1, vec![1]).is_none());
            let effects = desktop.handle("web".into(), serde_json::from_str(&offer).unwrap());
            let live = desktop.route(&id).unwrap();
            assert_eq!(live.room.as_deref(), Some(ROOM));
            for effect in effects {
                if let Effect::Send { message, .. } = effect {
                    web.receive_control("desktop", &to_json(&message)).unwrap();
                }
            }
            if source == "call-mic" {
                let pcm = web.call_audio(&id, 1, 24000, vec![12, -9]).unwrap();
                assert!(
                    matches!(MediaPayload::decode(serde_json::from_str(&pcm).unwrap()),
                    Some(MediaPayload::Audio(f)) if f.pcm==vec![12,-9] && f.route==id)
                );
            } else {
                let chunks = web.call_video(&id, 1, 640, 480, vec![1; 50000]).unwrap();
                let packets: Vec<serde_json::Value> = serde_json::from_str(&chunks).unwrap();
                assert_eq!(packets.len(), 2);
                for packet in packets {
                    assert!(
                        matches!(MediaPayload::decode(packet),Some(MediaPayload::Video(f)) if f.route==id)
                    );
                }
            }
            web.teardown(&id).unwrap();
            assert!(web.call_audio(&id, 2, 24000, vec![1]).is_none());
            assert!(web.call_video(&id, 2, 1, 1, vec![1]).is_none());
        }
    }
}

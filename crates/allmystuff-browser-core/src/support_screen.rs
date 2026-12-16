use super::to_json;
use allmystuff_graph::{Capability, Flow, MediaKind};
use allmystuff_mobile_core::connect::route_id;
use allmystuff_protocol::{ControlMessage, RouteControl};
use allmystuff_session::{Effect, Session, VideoFrame, VideoStatusFrame, VideoStatusState};
use serde::Serialize;
use wasm_bindgen::prelude::*;

// Safe under the JSON data-channel limit even after base64 encoding.
pub(super) const CHUNK_BYTES: usize = 40_000;
const MAX_FRAME_BYTES: usize = 192 * 1024;

#[wasm_bindgen]
pub fn browser_support_display(node: &str) -> String {
    to_json(
        &Capability::new(
            node,
            source_id(node),
            "Shared screen",
            MediaKind::Display,
            Flow::Source,
            "screen",
        )
        .as_default(true),
    )
}

fn source_id(node: &str) -> String {
    format!("{node}:support-screen")
}

#[derive(Serialize)]
struct Update {
    reply: Vec<ControlMessage>,
    route: Option<String>,
}

/// Bound to one verified fleet peer or an approved Support technician.
/// Route negotiation does not grant capture. Only the local picker does.
#[wasm_bindgen]
pub struct BrowserSupportScreen {
    session: Session,
    peer: String,
    source: String,
    route: Option<String>,
    sequence: u64,
}

#[wasm_bindgen]
impl BrowserSupportScreen {
    #[wasm_bindgen(constructor)]
    pub fn new(node: &str, peer: &str) -> Self {
        Self {
            session: Session::new(node),
            peer: peer.into(),
            source: source_id(node),
            route: None,
            sequence: 0,
        }
    }

    pub fn receive(&mut self, peer: &str, payload: &str) -> Option<String> {
        if peer != self.peer {
            return None;
        }
        let msg = serde_json::from_str::<ControlMessage>(payload).ok()?;
        match &msg {
            ControlMessage::Route(RouteControl::Offer { route, .. }) => {
                let valid = route.media == MediaKind::Display
                    && route.from.as_str() == self.source
                    && route
                        .to
                        .as_str()
                        .split_once(':')
                        .is_some_and(|(node, sink)| {
                            node.split('-').next() == Some(peer) && !sink.is_empty()
                        })
                    && route.id.len() <= 512
                    && route.id == route_id(route.from.as_str(), route.to.as_str())
                    && self.route.as_ref().is_none_or(|active| active == &route.id);
                if !valid {
                    return Some(to_json(&Update {
                        reply: vec![ControlMessage::Route(RouteControl::Reject {
                            route_id: route.id.clone(),
                            reason: "Browser sharing provides screen viewing only. Install AllMyStuff for keyboard and mouse control.".into(),
                        })],
                        route: self.route.clone(),
                    }));
                }
            }
            ControlMessage::Route(
                RouteControl::Teardown { route_id, .. } | RouteControl::Reject { route_id, .. },
            ) if self.route.as_ref() == Some(route_id) => {}
            _ => return None,
        }
        let mut reply = Vec::new();
        for effect in self.session.handle(peer.into(), msg) {
            match effect {
                Effect::Send { message, .. } => reply.push(message),
                Effect::StartMedia(route) => self.route = Some(route.id),
                Effect::StopMedia(_) => self.route = None,
                _ => {}
            }
        }
        self.session.prune_completed_routes(2);
        Some(to_json(&Update {
            reply,
            route: self.route.clone(),
        }))
    }

    pub fn teardown(&mut self) -> Option<String> {
        let route = self.route.take()?;
        self.session
            .teardown(&route)
            .map(|message| to_json(&message))
    }

    pub fn status(&self, sharing: bool) -> Option<String> {
        let route = self.route.as_ref()?;
        let status = if sharing {
            VideoStatusFrame::new(route, VideoStatusState::Ok, None)
        } else {
            VideoStatusFrame::new(
                route,
                VideoStatusState::WaitingConsent,
                Some(
                    "Waiting for someone to choose what to share in the AllMyStuff browser tab."
                        .into(),
                ),
            )
        };
        Some(to_json(&status))
    }

    pub fn frames(
        &mut self,
        jpeg: Vec<u8>,
        width: u32,
        height: u32,
        source_width: u32,
        source_height: u32,
    ) -> Option<String> {
        let route = self.route.as_ref()?;
        if jpeg.is_empty() || jpeg.len() > MAX_FRAME_BYTES || width == 0 || height == 0 {
            return None;
        }
        self.sequence += 1;
        Some(to_json(
            &VideoFrame::new(
                route.clone(),
                self.sequence,
                width,
                height,
                source_width,
                source_height,
                jpeg,
            )
            .into_chunks(CHUNK_BYTES),
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    #[test]
    fn accepts_only_the_approved_peers_display_route() {
        let mut host = BrowserSupportScreen::new("customer-AB123", "technician");
        let from = "customer-AB123:support-screen";
        let to = "technician-123AB:screen-view";
        let id = route_id(from, to);
        let offer = |media| {
            json!({"t":"route","kind":"offer","route":{"id":id,"from":from,"to":to,"media":media}})
                .to_string()
        };
        assert!(host.receive("unrelated", &offer("display")).is_none());
        let result: Value =
            serde_json::from_str(&host.receive("technician", &offer("input")).unwrap()).unwrap();
        assert_eq!(result["reply"][0]["kind"], "reject");
        assert!(host.frames(vec![1], 1, 1, 1, 1).is_none());
        let result: Value =
            serde_json::from_str(&host.receive("technician", &offer("display")).unwrap()).unwrap();
        assert_eq!(result["reply"][0]["kind"], "accept");
        assert!(host.status(false).unwrap().contains("waiting_consent"));
        let result: Value = serde_json::from_str(
            &host
                .frames(vec![1; CHUNK_BYTES + 1], 80, 60, 80, 60)
                .unwrap(),
        )
        .unwrap();
        assert_eq!(result[1]["chunk"], 1);
        let end = json!({"t":"route","kind":"teardown","route_id":id});
        host.receive("technician", &end.to_string()).unwrap();
        assert!(host.frames(vec![1], 1, 1, 1, 1).is_none());
    }
}

//! WebAssembly boundary for MyOwnMesh. The browser supplies WebSocket,
//! DTLS fingerprints and monotonic / wall clock samples.
use crate::to_json;
use myownmesh_protocol::{
    exchange::{self, Exchange, Handshake},
    identity::{display_suffix, normalize_device_id},
    liveness,
    protocol::{features::peer_supports, AuthResponseMessage, Feature, HelloMessage, MeshMessage},
    recovery::{self, VenueKey, VenueRecovery},
    signing::{handshake_payload, hybrid_offer_payload},
    venue::Venue,
    PROTOCOL_VERSION,
};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
#[derive(Default)]
pub struct BrowserVenueRecovery(VenueRecovery);

#[wasm_bindgen]
impl BrowserVenueRecovery {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self::default()
    }

    pub fn update(&mut self, url: &str, admitted: bool, now: f64) {
        let key = VenueKey::nostr(url);
        if admitted {
            self.0.admitted(key, now as u64);
        } else {
            self.0.lost(&key, now as u64);
        }
    }
    pub fn next_ms(&self, active: bool, now: f64, grace: Option<u32>) -> Option<u32> {
        let grace = grace
            .map(u64::from)
            .unwrap_or(recovery::FALLBACK_ACTIVATION_GRACE_MS);
        let now = now as u64;
        match self.0.action(active, now, grace) {
            recovery::StandbyAction::Hold => self.0.next_ms(active, now, grace).map(|ms| ms as u32),
            recovery::StandbyAction::Activate | recovery::StandbyAction::Retire => Some(0),
        }
    }
}

#[wasm_bindgen]
pub fn mesh_handshake_timeout_ms() -> u32 {
    liveness::HANDSHAKE_TIMEOUT_MS as u32
}
#[wasm_bindgen]
pub fn mesh_replay_ms() -> u32 {
    recovery::INITIAL_OFFER_REPLAY_MS as u32
}
#[wasm_bindgen]
pub fn mesh_open_timeout_ms() -> u32 {
    recovery::DATA_CHANNEL_OPEN_TIMEOUT_MS as u32
}
#[wasm_bindgen]
pub fn mesh_candidate_limit() -> u32 {
    recovery::MAX_PENDING_REMOTE_CANDIDATES as u32
}
#[wasm_bindgen]
pub fn mesh_replay_due(age_ms: f64, remote: bool, open: bool) -> bool {
    recovery::replay_due(age_ms as u64, remote, open)
}
#[wasm_bindgen]
pub fn mesh_unanswered_delay_ms(attempt: usize) -> u32 {
    recovery::unanswered_delay_ms(attempt) as u32
}
#[wasm_bindgen]
pub fn mesh_yield_initial(
    local: &str,
    remote: &str,
    pending: bool,
    applied: bool,
    open: bool,
) -> bool {
    recovery::incoming_offer(local, remote, pending, applied, open) == recovery::InitialOffer::Yield
}
#[wasm_bindgen]
pub fn mesh_same_offer_generation(applied: &str, incoming: &str) -> bool {
    recovery::same_offer_generation(applied, incoming)
}

#[wasm_bindgen]
pub fn mesh_display_id(raw: &str) -> Result<String, String> {
    let id = normalize_device_id(raw).map_err(|e| e.to_string())?;
    Ok(format!("{id}-{}", display_suffix(id.as_bytes())))
}

#[wasm_bindgen]
pub struct BrowserVenue {
    venue: Venue,
}

#[wasm_bindgen]
impl BrowserVenue {
    #[wasm_bindgen(constructor)]
    pub fn new(mesh: &str, device: &str) -> Self {
        Self {
            venue: Venue::new(mesh, device.into()),
        }
    }

    pub fn subscriptions(&self, now: u32, discovery: bool) -> Vec<String> {
        self.venue.subscriptions(now.into(), discovery)
    }
    pub fn publish(&self, to: Option<String>, json: &str, now: u32) -> Option<String> {
        self.venue
            .publish(to, serde_json::from_str(json).ok()?, now.into())
    }
    pub fn receive(&mut self, raw: &str, now: u32) -> Option<String> {
        self.venue
            .receive(raw, now.into())
            .map(|message| to_json(&message))
    }
}

#[wasm_bindgen]
pub struct BrowserRelayRetry {
    retry: liveness::RelayRetryState,
    seed: String,
}

#[wasm_bindgen]
impl BrowserRelayRetry {
    #[wasm_bindgen(constructor)]
    pub fn new(mesh: &str, device: &str, relay: &str) -> Self {
        Self {
            retry: Default::default(),
            seed: format!("{device}:{mesh}:{relay}"),
        }
    }

    pub fn retry_ms(&mut self, admitted_ms: u32) -> u32 {
        if u64::from(admitted_ms) >= liveness::RELAY_STABLE_SESSION_MS {
            self.retry.note_stable();
        }
        self.retry.note_failure();
        self.retry.next_wait_ms(&self.seed) as u32
    }
}

#[wasm_bindgen]
pub fn mesh_heartbeat_ms() -> u32 {
    liveness::HEARTBEAT_INTERVAL_MS as u32
}

#[wasm_bindgen]
pub fn mesh_wake_gap(elapsed_ms: f64) -> bool {
    elapsed_ms as u64 > liveness::WAKE_DETECTION_THRESHOLD_MS
}

#[wasm_bindgen]
pub fn mesh_peer_timed_out(silence_ms: f64) -> bool {
    liveness::peer_timed_out(silence_ms as u64)
}

#[wasm_bindgen]
pub struct BrowserHandshake {
    local: String,
    peer: String,
    nonce: String,
    stage: Handshake,
    required: bool,
    pending: Option<Vec<u8>>,
}

#[wasm_bindgen]
impl BrowserHandshake {
    #[wasm_bindgen(constructor)]
    pub fn new(local: &str, peer: &str, nonce: &str) -> Result<Self, String> {
        if normalize_device_id(peer).as_deref().ok() != Some(peer) || local == peer {
            return Err("Invalid peer identity".into());
        }
        Ok(Self {
            local: local.into(),
            peer: peer.into(),
            nonce: nonce.into(),
            stage: Handshake::Waiting,
            required: false,
            pending: None,
        })
    }

    pub fn hello(
        &self,
        label: &str,
        code: &str,
        capabilities: &str,
        governance: bool,
    ) -> Result<String, String> {
        let mut features = vec![
            Feature::HYBRID_TLS_V1,
            Feature::TYPED_CHANNELS,
            Feature::CAPABILITIES_UPDATE,
        ];
        if governance {
            features.push(Feature::NETWORK_STATE_V1);
        }
        Ok(to_json(&MeshMessage::Hello(HelloMessage {
            protocol: PROTOCOL_VERSION,
            device_id: self.local.clone(),
            label: label.into(),
            nonce: self.nonce.clone(),
            verification_code: code.into(),
            capabilities: Some(serde_json::from_str(capabilities).map_err(|e| e.to_string())?),
            max_connections: None,
            features: features.into_iter().map(str::to_owned).collect(),
            app_version: Some(env!("CARGO_PKG_VERSION").into()),
        })))
    }

    pub fn challenge(&mut self, raw: &str, fingerprint: &str) -> Result<Vec<u8>, String> {
        let Ok(MeshMessage::Hello(hello)) = serde_json::from_str(raw) else {
            return Err("Expected hello".into());
        };
        if self.stage != Handshake::Waiting
            || self.pending.is_some()
            || hello.device_id != self.peer
            || hello.protocol != PROTOCOL_VERSION
            || fingerprint.is_empty()
            || data_encoding::BASE32_NOPAD
                .decode(hello.nonce.to_ascii_uppercase().as_bytes())
                .map_or(true, |v| v.len() != 32)
        {
            return Err("Unexpected hello".into());
        }
        self.required = peer_supports(&hello.features, Feature::HYBRID_TLS_V1);
        let payload = handshake_payload(&hello.nonce, &self.local, &self.peer, fingerprint);
        self.pending = Some(payload.clone());
        Ok(payload)
    }

    pub fn hybrid_challenge(&self) -> Result<Vec<u8>, String> {
        self.pending
            .as_deref()
            .map(hybrid_offer_payload)
            .ok_or_else(|| "Expected hello".into())
    }

    /// Accept only proofs made by this identity for this exact hello.
    pub fn answer(&mut self, signature: &[u8], hybrid: &[u8]) -> Result<String, String> {
        let payload = self.pending.take().ok_or("Expected hello")?;
        let encode = |s: &[u8]| data_encoding::BASE32_NOPAD.encode(s).to_lowercase();
        let response = AuthResponseMessage {
            signature: encode(signature),
            hybrid_signature: Some(encode(hybrid)),
        };
        if !exchange::verify_response(&self.local, &payload, &response)
            .map_err(|e| e.to_string())?
        {
            return Err("Expected hybrid signature".into());
        }
        self.stage = exchange::next_handshake(self.stage, Exchange::Responded, self.required)
            .map_err(|_| "Hybrid required")?;
        Ok(to_json(&MeshMessage::AuthResponse(response)))
    }

    pub fn verify(&mut self, raw: &str, fingerprint: &str) -> Result<bool, String> {
        if self.stage != Handshake::ResponseSent {
            return Err("Unexpected authentication response".into());
        }
        let Ok(MeshMessage::AuthResponse(response)) = serde_json::from_str(raw) else {
            return Err("Expected proof".into());
        };
        if fingerprint.is_empty() {
            return Err("Missing channel binding".into());
        }
        let payload = handshake_payload(&self.nonce, &self.peer, &self.local, fingerprint);
        let hybrid = exchange::verify_response(&self.peer, &payload, &response)
            .map_err(|e| e.to_string())?;
        self.stage =
            exchange::next_handshake(self.stage, Exchange::Verified { hybrid }, self.required)
                .map_err(|_| "Missing hybrid proof")?;
        match self.stage {
            Handshake::Classical => Ok(false),
            Handshake::NegotiatingHybrid => Ok(true),
            _ => Err("Unexpected authentication state".into()),
        }
    }
}

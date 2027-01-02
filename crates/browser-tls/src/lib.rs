//! Raw public key authentication, wire-compatible with native MoM. A TLS
//! instance can request a signature but never receives the device seed.
use bytes::Bytes;
use data_encoding::BASE32_NOPAD;
use ed25519_dalek::VerifyingKey;
use myownmesh_protocol::{
    exchange::{next_handshake, Exchange, Handshake},
    hybrid::{packets, HybridChannel, MAX_PACKET, PREFIX},
};
use rustls::{
    sign::{Signer, SigningKey},
    SignatureAlgorithm, SignatureScheme,
};
use std::sync::Arc;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(js_name = amsTlsSign)]
    fn request_signature(input: *const u8, length: usize, output: *mut u8) -> bool;
}

#[derive(Debug)]
struct DeviceSigner(VerifyingKey);

impl SigningKey for DeviceSigner {
    fn choose_scheme(&self, offered: &[SignatureScheme]) -> Option<Box<dyn Signer>> {
        offered
            .contains(&SignatureScheme::ED25519)
            .then(|| Box::new(Self(self.0)) as Box<dyn Signer>)
    }
    fn algorithm(&self) -> SignatureAlgorithm {
        SignatureAlgorithm::ED25519
    }
}

impl Signer for DeviceSigner {
    fn scheme(&self) -> SignatureScheme {
        SignatureScheme::ED25519
    }
    fn sign(&self, message: &[u8]) -> Result<Vec<u8>, rustls::Error> {
        let mut sig = [0u8; 64];
        if !request_signature(message.as_ptr(), message.len(), sig.as_mut_ptr())
            || self
                .0
                .verify_strict(message, &ed25519_dalek::Signature::from_bytes(&sig))
                .is_err()
        {
            return Err(rustls::Error::General("Device signing failed".into()));
        }
        Ok(sig.to_vec())
    }
}

#[wasm_bindgen]
pub struct BrowserTls {
    channel: HybridChannel,
    stage: Handshake,
    reply: Option<Bytes>,
    fragments: std::collections::VecDeque<Bytes>,
    // No JS-owned buffers or return values live across suspension.
    input: Option<Vec<u8>>,
    result: Option<Result<Option<Vec<u8>>, String>>,
    stack: Vec<u32>,
}

impl BrowserTls {
    fn packetize(&mut self, wire: Bytes) -> Vec<u8> {
        let mut packets = packets(wire);
        let first = packets.next().expect("prefixed flight");
        self.fragments.extend(packets);
        first.to_vec()
    }
    fn receive(&mut self, packet: &[u8]) -> Result<Option<Vec<u8>>, String> {
        if self.reply.is_some() || !self.fragments.is_empty() || packet.len() > MAX_PACKET {
            return Err("invalid record sequence or length".into());
        }
        let wire = packet.strip_prefix(PREFIX).ok_or("unprotected record")?;
        let received = self.channel.receive(wire).map_err(|e| e.to_string())?;
        self.reply = received.reply;
        if received.completed {
            self.stage = next_handshake(self.stage, Exchange::TlsEstablished, true)
                .map_err(|_| "TLS handshake failed")?;
        }
        Ok(received.payload.map(|data| data.to_vec()))
    }
}

#[wasm_bindgen]
impl BrowserTls {
    #[wasm_bindgen(constructor)]
    pub fn new(local: &str, peer: &str, offerer: bool) -> Result<Self, String> {
        let raw = BASE32_NOPAD
            .decode(local.to_ascii_uppercase().as_bytes())
            .map_err(|_| "invalid local identity")?;
        let public = VerifyingKey::try_from(raw.as_slice()).map_err(|_| "invalid local key")?;
        let mut channel =
            HybridChannel::with_signer(&public, Arc::new(DeviceSigner(public)), peer, offerer)
                .map_err(|e| e.to_string())?;
        let reply = channel.flush().map_err(|e| e.to_string())?;
        Ok(Self {
            channel,
            reply,
            stage: Handshake::NegotiatingHybrid,
            fragments: Default::default(),
            input: None,
            result: None,
            stack: vec![0; 32 * 1024],
        })
    }
    pub fn ready(&self) -> bool {
        self.stage.authenticated()
    }
    pub fn flight(&mut self) -> Option<Vec<u8>> {
        if let Some(packet) = self.fragments.pop_front() {
            return Some(packet.to_vec());
        }
        self.reply.take().map(|wire| self.packetize(wire))
    }
    pub fn begin(&mut self, packet: Vec<u8>) -> Result<usize, String> {
        if self.ready() || self.input.is_some() || self.result.is_some() {
            return Err("unexpected TLS flight".into());
        }
        self.input = Some(packet);
        let base = self.stack.as_ptr() as usize;
        self.stack[0] = (base + 8) as u32;
        self.stack[1] = (base + self.stack.len() * 4) as u32;
        Ok(base)
    }
    // Asyncify only ever unwinds through this void call.
    pub fn advance(&mut self) {
        let packet = self.input.take().expect("begin before advance");
        self.result = Some(self.receive(&packet));
    }
    pub fn finish(&mut self) -> Result<Option<Vec<u8>>, String> {
        if self.ready() {
            self.stack = Vec::new()
        }
        self.result.take().ok_or("missing TLS result")?
    }
    pub fn open(&mut self, packet: &[u8]) -> Result<Option<Vec<u8>>, String> {
        if !self.ready() {
            return Err("unfinished TLS handshake".into());
        }
        self.receive(packet)
    }
    pub fn seal(&mut self, frame: &[u8]) -> Result<Vec<u8>, String> {
        if self.reply.is_some() || !self.fragments.is_empty() {
            return Err("Previous flight not sent".into());
        }
        let packet = self.channel.seal(frame).map_err(|e| e.to_string())?;
        Ok(self.packetize(packet))
    }
}

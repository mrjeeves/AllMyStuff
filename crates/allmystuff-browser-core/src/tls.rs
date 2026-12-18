//! Thin bindings for the shared MyOwnMesh ordered channel.
use bytes::Bytes;
use ed25519_dalek::{pkcs8::DecodePrivateKey, SigningKey};
use myownmesh_protocol::{
    exchange::{next_handshake, Exchange, Handshake},
    hybrid::{packets, HybridChannel, MAX_PACKET, PREFIX},
};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub struct BrowserTls {
    channel: HybridChannel,
    stage: Handshake,
    reply: Option<Bytes>,
    fragments: std::collections::VecDeque<Bytes>,
}

impl BrowserTls {
    pub(crate) fn start(key: &SigningKey, peer: &str, offerer: bool) -> Result<Self, String> {
        let mut channel = HybridChannel::new(key, peer, offerer).map_err(|e| e.to_string())?;
        let reply = channel.flush().map_err(|e| e.to_string())?;
        Ok(Self {
            channel,
            reply,
            stage: Handshake::NegotiatingHybrid,
            fragments: Default::default(),
        })
    }

    fn packetize(&mut self, wire: Bytes) -> Vec<u8> {
        let mut packets = packets(wire);
        let first = packets.next().expect("prefixed flight");
        self.fragments.extend(packets);
        first.to_vec()
    }
}
#[wasm_bindgen]
impl BrowserTls {
    #[wasm_bindgen(constructor)]
    pub fn new(pkcs8: &mut [u8], peer: &str, offerer: bool) -> Result<Self, String> {
        let key = SigningKey::from_pkcs8_der(pkcs8);
        pkcs8.fill(0);
        Self::start(&key.map_err(|_| "invalid device key")?, peer, offerer)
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

    pub fn open(&mut self, packet: &[u8]) -> Result<Option<Vec<u8>>, String> {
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

    pub fn seal(&mut self, frame: &[u8]) -> Result<Vec<u8>, String> {
        if self.reply.is_some() || !self.fragments.is_empty() {
            return Err("Previous flight not sent".into());
        }
        let packet = self.channel.seal(frame).map_err(|e| e.to_string())?;
        Ok(self.packetize(packet))
    }
}

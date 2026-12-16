//! Browser entry point for the native MoM 0.4.0 hybrid data channel.
//! Keep the TLS stream, peer pins and framing inside the WASM instance.
use super::hybrid::{HybridChannel, MAX_PACKET, PREFIX};
use ed25519_dalek::{pkcs8::DecodePrivateKey, SigningKey};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub struct BrowserTls {
    channel: HybridChannel,
    established: bool,
    reply: Option<bytes::Bytes>,
}

#[wasm_bindgen]
impl BrowserTls {
    #[wasm_bindgen(constructor)]
    pub fn new(pkcs8: &mut [u8], peer: &str, offerer: bool) -> Result<Self, String> {
        let key = SigningKey::from_pkcs8_der(pkcs8);
        pkcs8.fill(0);
        let mut channel =
            HybridChannel::new(&key.map_err(|_| "invalid device key")?, peer, offerer)?;
        let reply = channel.flush()?;
        Ok(Self {
            channel,
            reply,
            established: false,
        })
    }

    pub fn ready(&self) -> bool {
        self.established
    }

    pub fn flight(&mut self) -> Option<Vec<u8>> {
        self.reply.take().map(|data| data.to_vec())
    }

    pub fn open(&mut self, packet: &[u8]) -> Result<Option<Vec<u8>>, String> {
        if self.reply.is_some() || packet.len() > MAX_PACKET {
            return Err("invalid record sequence or length".into());
        }
        let wire = packet.strip_prefix(PREFIX).ok_or("unprotected record")?;
        let received = self.channel.receive(wire)?;
        self.reply = received.reply;
        self.established |= received.completed;
        Ok(received.payload.map(|data| data.to_vec()))
    }

    pub fn seal(&mut self, frame: &[u8]) -> Result<Vec<u8>, String> {
        self.channel.seal(frame).map(|packet| packet.to_vec())
    }
}

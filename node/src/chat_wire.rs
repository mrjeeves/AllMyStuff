// Shared Chat v2 wire format, signatures and encryption. Both hosts supply
// the device key store, peer pins and their own persistent message types.
use anyhow::{ensure, Context};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B64, Engine as _};
use hpke::{
    aead::AesGcm256, kdf::HkdfSha256, kem::XWingRejectNonContrib as K, Deserializable, Kem,
    OpModeR, OpModeS, Serializable,
};
use ml_dsa::{KeyInit, Keypair, MlDsa65, Signature, Signer, SigningKey, Verifier, VerifyingKey};
use sha2::{Digest, Sha256};
use zeroize::Zeroizing;

const INFO: &[u8] =
    b"AllMyStuff Chat v2 / X-Wing ML-KEM-768 X25519 HKDF-SHA256 AES-256-GCM ML-DSA-65";
type Public = <K as Kem>::PublicKey;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub(super) struct Keys {
    pub signing: String,
    exchange: String,
}
#[derive(Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub(super) enum Packet {
    ChatKeyV2 {
        public: Keys,
        proof: String,
        reply: bool,
    },
    SealedV2 {
        enc: String,
        body: String,
        signature: String,
    },
}

struct Device {
    sk: <K as Kem>::PrivateKey,
    pk: Public,
    signer: SigningKey<MlDsa65>,
}
impl Device {
    fn new(secret: &[u8]) -> anyhow::Result<Self> {
        ensure!(secret.len() == 64, "Invalid Chat key");
        let (sk, pk) = K::derive_keypair(&secret[..32]);
        let signer = SigningKey::<MlDsa65>::new_from_slice(&secret[32..])
            .map_err(|_| anyhow::anyhow!("Invalid signing key"))?;
        Ok(Self { sk, pk, signer })
    }
    fn public(&self) -> Keys {
        Keys {
            signing: B64.encode(self.signer.verifying_key().encode()),
            exchange: B64.encode(self.pk.to_bytes()),
        }
    }
}
fn introduction(id: &str, public: &Keys) -> anyhow::Result<Vec<u8>> {
    Ok(serde_json::to_vec(&("ams-chat-keys-v2", id, public))?)
}

pub(super) fn hello(db: &Connection, b: &Book, reply: bool) -> anyhow::Result<Packet> {
    let local = Device::load(db, &b.me)?;
    let public = local.public();
    let proof = local.sign_bytes(&introduction(&b.me, &public)?)?;
    Ok(Packet::ChatKeyV2 {
        public,
        proof,
        reply,
    })
}

// Each end sees the same code. Derive it on demand, never on every inbox poll.
pub(super) fn comparison(db: &Connection, b: &Book, peer: &str) -> anyhow::Result<Value> {
    ensure!(
        b.peers.contains_key(peer),
        "Choose an available Chat device"
    );
    let other = keys(db, b, peer)?.context("Waiting for this device’s Chat key")?;
    let local = Device::load(db, &b.me)?.public();
    let mut pair = [(b.me.as_str(), local), (peer, other)];
    pair.sort_unstable_by_key(|p| p.0);
    let digest = Sha256::digest(serde_json::to_vec(&("ams-chat-compare-v2", pair))?);
    let code = digest
        .as_chunks::<2>()
        .0
        .iter()
        .map(|c| format!("{:02X}{:02X}", c[0], c[1]))
        .collect::<Vec<_>>()
        .join(" ");
    Ok(json!(code))
}

fn check(peer: &str, me: &str, public: &Keys) -> anyhow::Result<()> {
    ensure!(
        peer != me && public.signing.len() == 2603 && public.exchange.len() == 1622,
        "Invalid Chat identity"
    );
    ensure!(
        B64.decode(&public.signing)?.len() == 1952
            && Public::from_bytes(&B64.decode(&public.exchange)?).is_ok(),
        "Invalid public key"
    );
    Ok(())
}

fn aad(from: &str, to: &str, network: &str) -> anyhow::Result<Vec<u8>> {
    Ok(serde_json::to_vec(&(from, to, network))?)
}
pub(super) fn seal(
    db: &Connection,
    b: &Book,
    to: &str,
    network: &str,
    wire: &Wire,
) -> anyhow::Result<Packet> {
    let Some(recipient) = keys(db, b, to)? else {
        return hello(db, b, false);
    };
    let pk = Public::from_bytes(&B64.decode(recipient.exchange)?)
        .map_err(|_| anyhow::anyhow!("Invalid recipient"))?;
    let device = Device::load(db, &b.me)?;
    let plain = Zeroizing::new(serde_json::to_vec(wire)?);
    let (enc, body) = hpke::single_shot_seal::<AesGcm256, HkdfSha256, K>(
        &OpModeS::Base,
        &pk,
        INFO,
        &plain,
        &aad(&b.me, to, network)?,
    )
    .map_err(|_| anyhow::anyhow!("Could not seal Chat delivery"))?;
    let enc = B64.encode(enc.to_bytes());
    let body = B64.encode(body);
    let signature = device.sign_bytes(&serde_json::to_vec(&(
        "ams-packet-v2",
        &b.me,
        to,
        network,
        &enc,
        &body,
    ))?)?;
    Ok(Packet::SealedV2 {
        enc,
        body,
        signature,
    })
}
pub(super) fn open(
    db: &Connection,
    b: &Book,
    from: &str,
    network: &str,
    enc: &str,
    body: &str,
    signature: &str,
) -> anyhow::Result<Wire> {
    ensure!(
        enc.len() == 1494 && signature.len() == 4412 && body.len() <= 2_097_152,
        "Invalid Chat frame length"
    );
    let key = keys(db, b, from)?.context("Unknown Chat sender")?;
    ensure!(
        verify(
            &key.signing,
            &serde_json::to_vec(&("ams-packet-v2", from, &b.me, network, enc, body))?,
            signature
        ),
        "Invalid packet signature"
    );
    let enc = <K as Kem>::EncappedKey::from_bytes(&B64.decode(enc)?)
        .map_err(|_| anyhow::anyhow!("Invalid encapsulation"))?;
    let data = Zeroizing::new(
        hpke::single_shot_open::<AesGcm256, HkdfSha256, K>(
            &OpModeR::Base,
            &Device::load(db, &b.me)?.sk,
            &enc,
            INFO,
            &B64.decode(body)?,
            &aad(from, &b.me, network)?,
        )
        .map_err(|_| anyhow::anyhow!("Chat frame did not authenticate"))?,
    );
    Ok(serde_json::from_slice(&data)?)
}

pub(super) fn sign(db: &Connection, b: &Book, bytes: &[u8]) -> anyhow::Result<String> {
    let device = Device::load(db, &b.me)?;
    device.sign_bytes(bytes)
}
impl Device {
    fn sign_bytes(&self, bytes: &[u8]) -> anyhow::Result<String> {
        let sig: Signature<MlDsa65> = self
            .signer
            .try_sign(bytes)
            .map_err(|_| anyhow::anyhow!("Signing failed"))?;
        Ok(B64.encode(sig.encode()))
    }
}

pub(super) fn fingerprint(pk: &str) -> String {
    B64.encode(Sha256::digest(pk.as_bytes()))
}
pub(super) fn verify(key: &str, bytes: &[u8], sig: &str) -> bool {
    let (Ok(pk), Ok(signature)) = (B64.decode(key), B64.decode(sig)) else {
        return false;
    };
    let (Ok(vk), Ok(sig)) = (
        VerifyingKey::<MlDsa65>::new_from_slice(&pk),
        Signature::<MlDsa65>::try_from(signature.as_slice()),
    ) else {
        return false;
    };
    vk.verify(bytes, &sig).is_ok()
}

fn canonical(line: &Line, context: &str) -> anyhow::Result<Vec<u8>> {
    let mut copy = line.clone();
    copy.signature.clear();
    copy.handoff.clear();
    copy.relay.clear();

    Ok(serde_json::to_vec(&("ams-chat-author-v2", context, copy))?)
}
pub(super) fn sign_line(
    db: &Connection,
    b: &Book,
    line: &mut Line,
    context: &str,
) -> anyhow::Result<()> {
    ensure!(line.author == b.me, "Cannot sign for another device");
    let device = Device::load(db, &b.me)?;
    line.signature = format!(
        "{}.{}",
        device.public().signing,
        device.sign_bytes(&canonical(line, context)?)?
    );
    Ok(())
}

pub(super) fn valid_author(
    db: &Connection,
    b: &Book,
    peer: &str,
    line: &Line,
    context: &str,
) -> anyhow::Result<bool> {
    let sibling = b.peers.get(peer).is_some_and(|r| r.thread == OWN);
    // Only the authenticated mesh peer for this pair can attest an unknown
    // author. Keep checking the original signature and any existing pin.
    let attested = !line.relay.is_empty();
    if attested
        && (!context.is_empty()
            || line.group.is_some()
            || line.withdrawn.is_some()
            || peer == line.author
            || line.author == b.me
            || b.peers.get(peer).is_none_or(|r| r.thread != line.thread)
            || b.peers
                .get(&line.author)
                .is_some_and(|r| r.thread != line.thread)
            || !b.mesh_id.as_deref().is_some_and(|mine| {
                allmystuff_peer::chat::verified_relay(
                    mine,
                    &line.thread,
                    peer,
                    &line.signature,
                    &line.relay,
                )
            }))
    {
        return Ok(false);
    }
    // Pre-upgrade archive imports stay private to the signed home roster.
    if line.signature.is_empty() {
        return Ok(sibling && line.group.is_none());
    }
    let enrolled = line
        .group
        .as_ref()
        .and_then(|g| g.policy.as_ref())
        .and_then(|p| p.signers.get(&line.author));
    let pinned = signing(db, b, &line.author)?;
    let Some((key, sig)) = line.signature.split_once('.') else {
        return Ok(false);
    };
    if key.len() != 2603
        || sig.len() != 4412
        || pinned.as_deref().is_some_and(|p| p != key)
        || enrolled.is_some_and(|p| *p != fingerprint(key))
    {
        return Ok(false);
    }
    if pinned.is_none()
        && !attested
        && enrolled.is_none()
        && !(sibling
            && peer != line.author
            && line.group.is_none()
            && !b.peers.contains_key(&line.author))
    {
        return Ok(false);
    }
    Ok(verify(key, &canonical(line, context)?, sig))
}

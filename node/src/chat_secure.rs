//! Chat v2. Establish device-specific keys over an already authenticated
//! AMS route, pin them, and use signed X-Wing HPKE per recipient.
//! A separate ML-DSA-65 signature travels with the original message on relay.
use super::*;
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

pub(super) fn setup(db: &Connection) -> rusqlite::Result<()> {
    db.execute_batch("CREATE TABLE IF NOT EXISTS chat_local(device TEXT PRIMARY KEY, secret BLOB NOT NULL);
        CREATE TABLE IF NOT EXISTS chat_keys(space TEXT,device TEXT,public TEXT NOT NULL,PRIMARY KEY(space,device));")
}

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
    fn load(db: &Connection, me: &str) -> anyhow::Result<Self> {
        let seed: Option<Vec<u8>> = db
            .query_row("SELECT secret FROM chat_local WHERE device=?", [me], |r| {
                r.get(0)
            })
            .optional()?;
        let secret = Zeroizing::new(if let Some(seed) = seed {
            seed
        } else {
            let seed = rand::random::<[u8; 64]>().to_vec();
            db.execute("INSERT INTO chat_local VALUES(?,?)", params![me, seed])?;
            seed
        });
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
pub(super) fn signing(db: &Connection, b: &Book, id: &str) -> anyhow::Result<Option<String>> {
    if id == b.me {
        return Ok(Some(Device::load(db, id)?.public().signing));
    }
    Ok(keys(db, b, id)?.map(|k| k.signing))
}
fn keys(db: &Connection, b: &Book, peer: &str) -> anyhow::Result<Option<Keys>> {
    let raw: Option<String> = db
        .query_row(
            "SELECT public FROM chat_keys WHERE space=? AND device=?",
            params![b.space, peer],
            |r| r.get(0),
        )
        .optional()?;
    Ok(raw.map(|s| serde_json::from_str(&s)).transpose()?)
}
pub(super) fn peers(db: &Connection, b: &Book) -> anyhow::Result<Vec<String>> {
    let mut q = db.prepare("SELECT device FROM chat_keys WHERE space=?")?;
    let rows = q.query_map([&b.space], |r| r.get::<_, String>(0))?;
    Ok(rows
        .filter_map(Result::ok)
        .filter(|p| b.peers.contains_key(p))
        .collect())
}
// Bind both keys to this authenticated device. This proves possession of
// the signing key, without replacing the transport's first-contact trust.
fn introduction(id: &str, public: &Keys) -> anyhow::Result<Vec<u8>> {
    Ok(serde_json::to_vec(&("ams-chat-keys-v2", id, public))?)
}

pub(super) fn hello(db: &Connection, b: &Book, reply: bool) -> anyhow::Result<Packet> {
    let local = Device::load(db, &b.me)?;
    let public = local.public();
    let proof = sign_bytes(&local, &introduction(&b.me, &public)?)?;
    Ok(Packet::ChatKeyV2 {
        public,
        proof,
        reply,
    })
}

pub(super) fn accept(
    db: &Connection,
    b: &Book,
    peer: &str,
    public: Keys,
    proof: &str,
) -> anyhow::Result<bool> {
    ensure!(
        public.signing.len() == 2603
            && public.exchange.len() == 1622
            && proof.len() == 4412
            && verify(&public.signing, &introduction(peer, &public)?, proof),
        "Invalid Chat key proof"
    );
    pin(db, b, peer, public)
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

pub(super) fn pin(db: &Connection, b: &Book, peer: &str, public: Keys) -> anyhow::Result<bool> {
    ensure!(
        b.peers.contains_key(peer)
            && peer != b.me
            && public.signing.len() == 2603
            && public.exchange.len() == 1622,
        "Invalid Chat identity"
    );
    ensure!(
        B64.decode(&public.signing)?.len() == 1952
            && Public::from_bytes(&B64.decode(&public.exchange)?).is_ok(),
        "Invalid public key"
    );
    if let Some(prev) = keys(db, b, peer)? {
        ensure!(
            prev == public,
            "Chat key changed; verify this device before reconnecting"
        );
        return Ok(false);
    }
    db.execute(
        "INSERT INTO chat_keys VALUES(?,?,?)",
        params![b.space, peer, serde_json::to_string(&public)?],
    )?;
    Ok(true)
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
    let signature = sign_bytes(
        &device,
        &serde_json::to_vec(&("ams-packet-v2", &b.me, to, network, &enc, &body))?,
    )?;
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
    sign_bytes(&Device::load(db, &b.me)?, bytes)
}
fn sign_bytes(d: &Device, bytes: &[u8]) -> anyhow::Result<String> {
    let sig: Signature<MlDsa65> = d
        .signer
        .try_sign(bytes)
        .map_err(|_| anyhow::anyhow!("Signing failed"))?;
    Ok(B64.encode(sig.encode()))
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
        sign_bytes(&device, &canonical(line, context)?)?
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

#[cfg(test)]
mod tests {
    use super::super::tests::{book, database, line};
    use super::*;
    #[test]
    fn handshake_binds_both_keys_and_rejects_downgrade() -> anyhow::Result<()> {
        let (a, b) = (book("a", &[("b", OWN)]), book("b", &[("a", OWN)]));
        let (da, db) = (database(), database());
        let wire = Wire::Lines {
            lines: vec![line(1, "a")],
        };
        assert!(serde_json::from_value::<Packet>(json!(wire)).is_err());
        let Packet::ChatKeyV2 { public, proof, .. } = seal(&da, &a, "b", "net", &wire)? else {
            panic!("Sent content before authentication")
        };
        let mut altered = public.clone();
        altered.exchange = Device::load(&db, "b")?.public().exchange;
        assert!(accept(&db, &b, "a", altered, &proof).is_err());
        assert!(accept(&db, &b, "a", public, &proof)?);
        let Packet::ChatKeyV2 { public, proof, .. } = hello(&db, &b, true)? else {
            unreachable!()
        };
        assert!(accept(&da, &a, "b", public, &proof)?);
        assert_eq!(comparison(&da, &a, "b")?, comparison(&db, &b, "a")?);
        Ok(())
    }
    #[test]
    fn three_devices_seal_relay_and_reject_tampering() -> anyhow::Result<()> {
        let a = book("a", &[("b", OWN), ("c", "fleet:t")]);
        let b = book("b", &[("a", OWN), ("c", "fleet:t")]);
        let c = book("c", &[("a", "fleet:t"), ("b", "fleet:t")]);
        let (da, db, dc) = (database(), database(), database());
        for (src, s, dest, d) in [
            (&da, &a, &db, &b),
            (&db, &b, &da, &a),
            (&da, &a, &dc, &c),
            (&db, &b, &dc, &c),
            (&dc, &c, &db, &b),
        ] {
            pin(dest, d, &s.me, Device::load(src, &s.me)?.public())?;
        }
        assert!(pin(&dc, &c, "b", Device::load(&da, "a")?.public()).is_err());
        let mut m = line(42, "a");
        m.thread = "fleet:t".into();
        m.text = "hidden payload".into();
        sign_line(&da, &a, &mut m, "")?;
        for (src, s, dest, d) in [(&da, &a, &db, &b), (&db, &b, &dc, &c)] {
            let packet = seal(
                src,
                s,
                &d.me,
                "mesh",
                &Wire::Lines {
                    lines: vec![m.clone()],
                },
            )?;
            assert!(!serde_json::to_string(&packet)?.contains("hidden payload"));
            let Packet::SealedV2 {
                enc,
                body,
                signature,
            } = packet
            else {
                panic!()
            };
            assert!(open(dest, d, &s.me, "other", &enc, &body, &signature).is_err());
            assert!(open(
                dest,
                d,
                &s.me,
                "mesh",
                &enc,
                &format!("{body}A"),
                &signature
            )
            .is_err());
            let Wire::Lines { lines } = open(dest, d, &s.me, "mesh", &enc, &body, &signature)?
            else {
                panic!()
            };
            assert!(valid_author(dest, d, &s.me, &lines[0], "")?);
            m = lines[0].clone();
        }
        m.text = "edited by helper".into();
        assert!(!valid_author(&dc, &c, "b", &m, "")?);
        Ok(())
    }
}

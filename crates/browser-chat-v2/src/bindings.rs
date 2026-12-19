//! WebAssembly adapter for the desktop Chat wire protocol.
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeSet, HashMap};
use wasm_bindgen::prelude::*;
include!("../../allmystuff-browser-core/src/chat_model.rs");
type Wire = Value;
const OWN: &str = "own";
#[derive(Deserialize)]
struct Route {
    thread: String,
}
#[derive(Deserialize)]
pub(super) struct Book {
    mesh_id: Option<String>,
    me: String,
    peers: HashMap<String, Route>,
}

use serde_json::json;
include!("../../../node/src/chat_wire.rs");

impl Device {
    fn load<'a>(db: &'a Connection, me: &str) -> anyhow::Result<&'a Self> {
        ensure!(me == db.me, "Chat identity changed");
        Ok(&db.device)
    }
}

// One device per browser identity. JS persists its wrapped seed and per-space
// pins atomically before adding a verified public key to this cache.
#[wasm_bindgen]
pub struct ChatDevice {
    device: Device,
    me: String,
    pins: HashMap<String, Keys>,
}
type Connection = ChatDevice;
fn keys(db: &Connection, _: &Book, id: &str) -> anyhow::Result<Option<Keys>> {
    Ok(db.pins.get(id).cloned())
}
fn signing(db: &Connection, b: &Book, id: &str) -> anyhow::Result<Option<String>> {
    if id == b.me {
        return Ok(Some(db.device.public().signing));
    }
    Ok(db.pins.get(id).map(|k| k.signing.clone()))
}
impl Transfer {
    fn bytes(&self, thread: &str) -> anyhow::Result<Vec<u8>> {
        Ok(serde_json::to_vec(&(
            "ams-chat-transfer-v2",
            thread,
            self.revision,
            &self.from,
            &self.to,
            &self.successor,
        ))?)
    }
}

fn payload(thread: &str, g: &Group) -> anyhow::Result<Vec<u8>> {
    let mut copy = g.clone();
    copy.policy
        .as_mut()
        .context("Missing policy")?
        .signature
        .clear();
    Ok(serde_json::to_vec(&("ams-chat-group-v2", thread, copy))?)
}

fn issue(
    db: &Connection,
    b: &Book,
    thread: &str,
    g: &mut Group,
    prior: Option<&Group>,
    notice: &str,
) -> anyhow::Result<()> {
    ensure!(
        prior.map_or(g.host == b.me, |old| old.host == b.me),
        "Only the group owner can manage membership"
    );
    ensure!(
        g.members.contains(&g.host) && g.members.contains(&b.me) && g.members.len() <= 128,
        "Transfer ownership before leaving"
    );
    let mut signers = BTreeMap::new();
    for id in &g.members {
        if let Some(key) = signing(db, b, id)? {
            signers.insert(id.clone(), fingerprint(&key));
        }
    }
    let removed = prior
        .map(|old| old.members.difference(&g.members).cloned().collect())
        .unwrap_or_default();
    let rev = prior
        .and_then(|old| old.policy.as_ref())
        .map_or(1, |p| p.rev + 1);
    let mut transfers = prior
        .and_then(|g| g.policy.as_ref())
        .map(|p| p.transfers.clone())
        .unwrap_or_default();
    if g.host != b.me {
        // Keep verification and a full delivery page bounded, even for a
        // group with 128 members and a preview on every message.
        ensure!(
            transfers.len() < 8,
            "Start a new group before transferring ownership again"
        );
        let mut t = Transfer {
            revision: rev,
            from: b.me.clone(),
            to: g.host.clone(),
            public: signing(db, b, &b.me)?.context("Missing local key")?,
            successor: signers
                .get(&g.host)
                .context("Missing recipient key")?
                .clone(),
            signature: String::new(),
        };
        t.signature = sign(db, b, &t.bytes(thread)?)?;
        transfers.push(t);
    }
    g.policy = Some(Policy {
        transfers,
        rev,
        issuer: b.me.clone(),
        notice: notice.to_owned(),
        signers,
        removed,
        signature: String::new(),
    });
    let sig = sign(db, b, &payload(thread, g)?)?;
    g.policy.as_mut().unwrap().signature = sig;
    Ok(())
}

fn validate(
    db: &Connection,
    b: &Book,
    from: &str,
    l: &Line,
    known: Option<&Group>,
) -> anyhow::Result<bool> {
    let Some(g) = &l.group else { return Ok(false) };
    let Some(p) = &g.policy else { return Ok(false) };
    let mut path = l.thread.split(':');
    let Some("group") = path.next() else {
        return Ok(false);
    };
    let Some(founder) = path.next() else {
        return Ok(false);
    };
    if !path
        .next()
        .is_some_and(|v| v.len() == 32 && v.bytes().all(|x| x.is_ascii_hexdigit()))
        || path.next().is_some()
        || p.transfers.len() > 8
        || p.rev == 0
        || p.rev > 9_007_199_254_740_991
        || p.removed.len() > 128
        || p.signers.len() > 128
        || !p.removed.is_disjoint(&g.members)
        || !g.members.contains(&p.issuer)
        || !g.members.contains(&l.author)
        || !g.members.contains(&g.host)
        || !g.members.contains(from)
        || !(g.members.contains(&b.me) || notice(l) && p.removed.contains(&b.me))
        || p.signers
            .iter()
            .any(|(k, v)| !g.members.contains(k) || v.len() != 43)
    {
        return Ok(false);
    }
    if known == Some(g) {
        return Ok(true);
    }
    let prior = known.and_then(|g| g.policy.as_ref());
    let history = prior.map(|p| p.transfers.as_slice()).unwrap_or_default();
    if !p.transfers.starts_with(history) || prior.is_some_and(|old| old.rev >= p.rev) {
        return Ok(false);
    }
    let mut expected = known.map_or(founder, |g| g.host.as_str());
    let mut revision = prior.map_or(0, |old| old.rev);
    let mut trusted = signing(db, b, expected)?
        .map(|k| fingerprint(&k))
        .or_else(|| prior.and_then(|p| p.signers.get(expected)).cloned());
    let mut final_transfer = false;
    for t in &p.transfers[history.len()..] {
        if t.revision <= revision
            || t.revision > p.rev
            || t.from != expected
            || t.from == t.to
            || t.successor.len() != 43
            || t.public.len() != 2603
            || t.signature.len() != 4412
            || trusted.as_ref() != Some(&fingerprint(&t.public))
            || !verify(&t.public, &t.bytes(&l.thread)?, &t.signature)
        {
            return Ok(false);
        }
        revision = t.revision;
        if revision == p.rev {
            final_transfer = true;
            if t.to != g.host || p.signers.get(&g.host) != Some(&t.successor) {
                return Ok(false);
            }
        } else {
            expected = &t.to;
            trusted = Some(t.successor.clone());
        }
    }
    if (!final_transfer && g.host != expected) || p.issuer != expected {
        return Ok(false);
    }
    let Some(key) = signing(db, b, expected)? else {
        return Ok(false);
    };
    if trusted.as_ref() != Some(&fingerprint(&key)) {
        return Ok(false);
    }
    Ok(p.signers.get(expected) == trusted.as_ref()
        && verify(&key, &payload(&l.thread, g)?, &p.signature))
}

fn js(e: impl std::fmt::Display) -> JsError {
    JsError::new(&e.to_string())
}
impl ChatDevice {
    fn book(&self) -> Book {
        Book {
            mesh_id: None,
            me: self.me.clone(),
            peers: HashMap::new(),
        }
    }
    fn run(&self, operation: &str, book: &str, data: &str) -> anyhow::Result<String> {
        let b: Book = serde_json::from_str(book)?;
        ensure!(b.me == self.me, "Chat identity changed");
        let args: Value = serde_json::from_str(data)?;
        if operation == "compare_keys" {
            return Ok(comparison(self, &b, args["device"].as_str().unwrap_or(""))?.to_string());
        }
        if operation == "group" {
            let db = self;
            let b = &b;
            let thread = args["thread"].as_str().context("Choose a group")?;
            let command = args["operation"].as_str().unwrap_or("");
            let subject = args["device"].as_str().unwrap_or("");
            let fleet = args["fleet"].as_str().unwrap_or("");
            let old: Group = serde_json::from_value(args["known"].clone())?;
            ensure!(old.members.contains(&b.me), "You are no longer a member");
            let mut g = old.clone();
            let id = args["nonce"].as_str().context("Missing ID")?.to_owned();
            let text = match command {
                "invite" => {
                    ensure!(
                        fleet == OWN || fleet.starts_with("fleet:"),
                        "Choose a fleet"
                    );
                    let before = g.members.len();
                    for (peer, route) in &b.peers {
                        if route.thread == fleet {
                            g.members.insert(peer.clone());
                        }
                    }
                    ensure!(
                        g.members.len() > before,
                        "No additional devices in this fleet"
                    );
                    "Added devices to the group"
                }
                "remove" => {
                    ensure!(
                        subject != b.me && g.members.remove(subject),
                        "Choose another device"
                    );
                    "Removed a device from the group"
                }
                "remove_fleet" => {
                    ensure!(fleet.starts_with("fleet:"), "Choose another fleet");
                    let before = g.members.len();
                    g.members
                        .retain(|id| b.peers.get(id).is_none_or(|r| r.thread != fleet));
                    ensure!(g.members.len() < before, "Choose a participating fleet");
                    "Removed a fleet from the group"
                }
                "transfer" => {
                    ensure!(
                        subject != b.me
                            && old.members.contains(subject)
                            && signing(db, b, subject)?.is_some(),
                        "Choose an existing member with a verified Chat key"
                    );
                    g.host = subject.into();
                    "Transferred group ownership"
                }
                "rename" => {
                    let title = args["title"].as_str().unwrap_or("").trim();
                    ensure!(
                        !title.is_empty() && title.len() <= 256,
                        "Enter a shorter group name"
                    );
                    g.title = title.to_owned();
                    "Renamed the group"
                }
                "leave" => {
                    ensure!(
                        old.policy.is_some(),
                        "The owner needs to upgrade this group first"
                    );
                    ensure!(g.host != b.me, "Transfer ownership before leaving");
                    "Left the group"
                }
                _ => anyhow::bail!("Unknown group action"),
            };
            if command != "leave" {
                issue(db, b, thread, &mut g, Some(&old), &id)?;
            }
            let mut line = Line {
                id,
                thread: thread.into(),
                at: args["now"].as_u64().context("Missing timestamp")?,
                author: b.me.clone(),
                name: args["name"].as_str().unwrap_or("").into(),
                device: None,
                text: text.into(),
                group: Some(g),
                attachment: None,
                withdrawn: None,
                reply: None,
                card: None,
                signature: String::new(),
                relay: String::new(),
                handoff: vec![],
                leave: command == "leave",
            };

            sign_line(db, b, &mut line, "")?;
            return Ok(serde_json::to_string(&line)?);
        }
        let mut l: Line = serde_json::from_value(args["line"].clone())?;
        ensure!(
            l.card.as_ref().is_none_or(|c| c.valid()
                && c.device == l.author
                && l.attachment.is_none()
                && l.withdrawn.is_none()),
            "Invalid resource"
        );
        let prior: Option<Group> = serde_json::from_value(args["known"].clone())?;
        let context = args["context"].as_str().unwrap_or("");
        if operation == "sign" {
            if let Some(g) = l.group.as_mut() {
                if args["issue"] == true {
                    issue(self, &b, &l.thread, g, prior.as_ref(), &l.id)?;
                }
            }
            sign_line(self, &b, &mut l, context)?;
            return Ok(serde_json::to_string(&l)?);
        }
        let peer = args["peer"].as_str().context("No peer")?;
        if !b.peers.contains_key(peer) || !valid_author(self, &b, peer, &l, context)? {
            return Ok("false".into());
        }
        if let Some(g) = &l.group {
            if g.policy.is_none()
                || (!context.is_empty() && prior.as_ref() != Some(g))
                || !validate(self, &b, peer, &l, prior.as_ref())?
            {
                return Ok("false".into());
            }
        } else if l.leave {
            return Ok("false".into());
        }
        Ok("true".into())
    }
}
#[wasm_bindgen]
impl ChatDevice {
    #[wasm_bindgen(constructor)]
    pub fn create(me: String, mut secret: Vec<u8>) -> Result<ChatDevice, JsError> {
        let seed = Zeroizing::new(std::mem::take(&mut secret));
        Ok(Self {
            device: Device::new(&seed).map_err(js)?,
            me,
            pins: HashMap::new(),
        })
    }
    pub fn hello(&self, reply: bool) -> Result<String, JsError> {
        serde_json::to_string(&hello(self, &self.book(), reply).map_err(js)?).map_err(js)
    }
    pub fn authenticate(&self, peer: &str, frame: &str) -> Result<String, JsError> {
        let Packet::ChatKeyV2 { public, proof, .. } = serde_json::from_str(frame).map_err(js)?
        else {
            return Err(js("Expected a Chat key introduction"));
        };
        let raw = self.check(peer, &serde_json::to_string(&public).map_err(js)?)?;
        if proof.len() != 4412
            || !verify(
                &public.signing,
                &introduction(peer, &public).map_err(js)?,
                &proof,
            )
        {
            return Err(js("Invalid Chat key proof"));
        }
        Ok(raw)
    }
    fn check(&self, peer: &str, raw: &str) -> Result<String, JsError> {
        let k: Keys = serde_json::from_str(raw).map_err(js)?;
        check(peer, &self.me, &k).map_err(js)?;
        if self.pins.get(peer).is_some_and(|p| *p != k) {
            return Err(js(
                "Chat key changed. Verify this device before reconnecting.",
            ));
        }
        Ok(serde_json::to_string(&k).unwrap())
    }
    pub fn pin(&mut self, peer: &str, raw: &str) -> Result<(), JsError> {
        let normalized = self.check(peer, raw)?;
        self.pins
            .insert(peer.into(), serde_json::from_str(&normalized).map_err(js)?);
        Ok(())
    }
    pub fn seal(&self, peer: &str, network: &str, body: &str) -> Result<String, JsError> {
        if !self.pins.contains_key(peer) {
            return Err(js("Waiting for verified Chat keys"));
        }
        let packet = seal(
            self,
            &self.book(),
            peer,
            network,
            &serde_json::from_str(body).map_err(js)?,
        )
        .map_err(js)?;
        serde_json::to_string(&packet).map_err(js)
    }
    pub fn open(&self, peer: &str, network: &str, packet: &str) -> Result<String, JsError> {
        let Packet::SealedV2 {
            enc,
            body,
            signature,
        } = serde_json::from_str(packet).map_err(js)?
        else {
            return Err(js("Expected sealed Chat"));
        };
        Ok(
            open(self, &self.book(), peer, network, &enc, &body, &signature)
                .map_err(js)?
                .to_string(),
        )
    }
    pub fn line(&self, operation: &str, book: &str, data: &str) -> Result<String, JsError> {
        self.run(operation, book, data).map_err(js)
    }
}

//! Fleet conversations use a shared mesh or an approved direct link.
//! Only the signed home roster receives archive sync and identity changes.
//! Store before acknowledging. Replaying a batch after a lost ack is harmless.
//! Fleet conversations always address the full fleet.
use super::*;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeSet, HashMap};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

pub(super) use allmystuff_protocol::CHANNEL_CHAT as CHANNEL;
#[path = "chat_attachments.rs"]
mod attachments;
pub(super) use attachments::prune_previews;
#[path = "chat_delivery.rs"]
mod delivery;
#[path = "chat_groups.rs"]
mod groups;
#[path = "chat_library.rs"]
mod library;
#[path = "chat_push.rs"]
mod push;
#[path = "chat_secure.rs"]
mod secure;
#[path = "chat_stream.rs"]
pub(super) mod stream;
#[path = "chat_sync.rs"]
mod sync;
#[path = "chat_vault.rs"]
mod vault;
pub(super) use vault::protect_existing;
#[path = "chat_visible.rs"]
mod visible;
const PAGE: usize = 8;
const OWN: &str = "own";

#[derive(Clone, Serialize, Deserialize, Debug, PartialEq, Eq)]
struct Group {
    host: String,
    title: String,
    members: BTreeSet<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    policy: Option<groups::Policy>,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
#[serde(deny_unknown_fields)]
struct Card {
    kind: String,
    device: String,
    item: String,
    title: String,
}
impl Card {
    fn valid(&self) -> bool {
        matches!(
            self.kind.as_str(),
            "device" | "folder" | "drive" | "site" | "screen" | "control" | "terminal" | "support"
        ) && direct::valid_key(&self.device)
            && self.title.len() <= 200
            && !self.title.trim().is_empty()
            && self.item.len() <= 512
            && !self
                .item
                .chars()
                .chain(self.title.chars())
                .any(char::is_control)
    }
}

#[derive(Clone, Serialize, Deserialize, Debug)]
struct Line {
    #[serde(default, skip_serializing_if = "String::is_empty")]
    signature: String,
    #[serde(default, skip_serializing_if = "is_false")]
    leave: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    card: Option<Card>,
    id: String,
    thread: String,
    at: u64,
    author: String,
    name: String,
    device: Option<String>,
    text: String,
    group: Option<Group>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    attachment: Option<attachments::Attachment>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    withdrawn: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    reply: Option<String>,
    // Only populated in flight to a signed sibling. Never archive a delivery instruction.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    handoff: Vec<String>,
    // Hop-scoped fleet attestation, stripped before archiving.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    relay: String,
}

fn valid_handoff(thread: &str, data: &str) -> bool {
    thread == OWN
        && !data.is_empty()
        && data.len() <= 4096
        && data.bytes().all(|b| (32..=126).contains(&b))
}

#[derive(Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum Wire {
    Fetch {
        id: String,
        key: [u8; 32],
        // A forwarded fetch can only move towards the signed author.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        origin: Option<String>,
    },
    Push(push::Pairing),
    // One transient game-room identity check. Never archived or relayed.
    Play {
        data: String,
    },
    // Direct, pinned own-fleet session control. No Chat history or relay.
    GameHandoff {
        data: String,
    },
    // Direct, transient App Library traffic. Never enter history or the outbox.
    AppCatalog {
        data: String,
    },
    Changes {
        changes: Vec<sync::Change>,
    },
    Applied {
        ids: Vec<String>,
    },
    Lines {
        lines: Vec<Line>,
    },
    Saved {
        ids: Vec<String>,
    },
    Identity {
        reveal: bool,
        updated: u64,
    },
}

#[derive(Clone)]
struct Route {
    network: String,
    thread: String,
    name: String,
}

struct Book {
    me: String,
    space: String,
    name: String,
    peers: HashMap<String, Route>,
    // Saved direct conversations displaced by a live, independently verified
    // mesh. Keep their history and blocks without changing their audience.
    displaced: HashMap<String, Route>,
    mesh_id: Option<String>,
}

fn is_false(value: &bool) -> bool {
    !*value
}
fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

fn new_id() -> Result<String, String> {
    let mut bytes = [0u8; 16];
    getrandom::getrandom(&mut bytes).map_err(|e| e.to_string())?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

impl Book {
    fn allowed(&self, thread: &str) -> bool {
        thread == OWN || self.peers.values().any(|r| r.thread == thread)
    }

    fn validate(&self, from: &str, route: &Route, line: &mut Line, known: Option<&Group>) -> bool {
        if line.id.len() != 32
            || !line.id.bytes().all(|c| c.is_ascii_hexdigit())
            || line.card.as_ref().is_some_and(|c| {
                !c.valid()
                    || line.attachment.is_some()
                    || line.withdrawn.is_some()
                    || c.device != line.author
            })
            || !attachments::valid(line)
            || line.reply.as_ref().is_some_and(|v| {
                v == &line.id || v.len() != 32 || !v.bytes().all(|x| x.is_ascii_hexdigit())
            })
            || line.text.trim().is_empty()
            || line.text.len() > 8192
            || line.at > now_ms() + 300_000
            || line.name.len() > 512
            || line.author.len() > 256
            || line.thread.len() > 512
            || line.device.as_ref().is_some_and(|s| s.len() > 512)
        {
            return false;
        }
        if let Some(group) = &line.group {
            if group.policy.is_some() {
                // The signed roster and author were checked before dispatch.
                if group.members.len() > 128
                    || group.title.is_empty()
                    || group.title.len() > 256
                    || group
                        .members
                        .iter()
                        .any(|id| id.is_empty() || id.len() > 128)
                {
                    return false;
                }

                return true;
            }
            // Only the founding device can introduce the group and relay
            // other members' messages. A reply never changes its roster.
            if !line
                .thread
                .strip_prefix(&format!("group:{}:", group.host))
                .is_some_and(|id| id.len() == 32 && id.bytes().all(|c| c.is_ascii_hexdigit()))
                || group.members.iter().any(|v| v.is_empty() || v.len() > 128)
                || group.members.len() > 128
                || group.title.is_empty()
                || group.title.len() > 256
                || ![from, &self.me, &group.host, &line.author]
                    .iter()
                    .all(|id| group.members.contains(*id))
                || known.is_some_and(|g| g != group)
            {
                return false;
            }
            if from == group.host {
                // Other member bylines are relayed by the host. Never let
                // another fleet originate messages as us, even via a relay.
                if line.author == self.me {
                    return false;
                }
                if from != line.author {
                    return route.thread == OWN
                        || self.peers.get(&line.author).is_none_or(|r| r.thread != OWN);
                }
            } else if from != line.author
                || (group.host == self.me && known.is_none())
                || (group.host != self.me
                    && (route.thread != OWN || !self.peers.contains_key(&group.host)))
            {
                return false;
            }
        } else if route.thread == OWN {
            // Only a verified sibling may supply historical lines, and
            // only for local conversations and approved direct links.
            return self.archive_allowed(&line.thread)
                && (line.thread != OWN
                    || line.author == from
                    || self
                        .peers
                        .get(&line.author)
                        .is_some_and(|r| r.thread == OWN));
        } else if line.thread != route.thread
            // A mesh helper can vouch for an otherwise unseen device on
            // this one signed message. Never install a peer or override a route.
            || (line.author != from && (line.withdrawn.is_some() || line.author == self.me
                || match self.peers.get(&line.author) {
                    Some(r) => r.thread != route.thread,
                    None => !self.mesh_id.as_deref().is_some_and(|mine|
                        allmystuff_peer::chat::verified_relay(mine, &line.thread, from, &line.signature, &line.relay)),
                }))
        {
            return false;
        }
        line.relay.clear();
        if line.signature.is_empty() {
            line.name.clone_from(&route.name);
        }
        true
    }

    fn recipients(&self, line: &Line) -> Vec<String> {
        if line.group.is_none() && !self.archive_allowed(&line.thread) {
            return Vec::new();
        }
        self.peers
            .iter()
            .filter(|(peer, route)| {
                if let Some(g) = &line.group {
                    if let Some(policy) = &g.policy {
                        return (g.members.contains(*peer)
                            || (groups::notice(line) && policy.removed.contains(*peer)))
                            && *peer != &line.author;
                    }
                    if !g.members.contains(*peer) {
                        return false;
                    }
                    // Reply on the signed home mesh as well as to the host.
                    // A remote host may not speak for a sibling. Skip its
                    // redundant relay back to the fleet that wrote the line.
                    if g.host == self.me {
                        return route.thread == OWN
                            || self
                                .peers
                                .get(&line.author)
                                .is_none_or(|r| r.thread != route.thread);
                    }
                    return line.author == self.me && (**peer == g.host || route.thread == OWN);
                }
                route.thread == OWN || line.author == self.me && route.thread == line.thread
            })
            .map(|(peer, _)| peer.clone())
            .collect()
    }
}

#[derive(Default)]
pub(super) struct Chat {
    db: Mutex<Option<Connection>>,
    importing: tokio::sync::Mutex<()>,
    visible: Mutex<visible::Visible>,
    closed: AtomicBool,
    security_wake: Mutex<Option<(String, std::time::Instant)>>,
    wakes: Mutex<HashMap<(String, String), push::Batch>>,
    // A verified frame from a returning device can arrive before (or instead of)
    // a discovery event. Resume only the outboxes that ran out of fast retries.
    parked: Mutex<HashSet<String>>,
    // At most one outstanding batch per peer. No idle polling.
    active: Mutex<HashMap<String, tokio::sync::mpsc::Sender<()>>>,
}

fn setup(db: &Connection) -> rusqlite::Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS lines(
        space TEXT, id TEXT, thread TEXT, at INTEGER, body TEXT, PRIMARY KEY(space,id));
        CREATE INDEX IF NOT EXISTS history ON lines(space,thread,at,id);
        CREATE INDEX IF NOT EXISTS chat_replies ON lines(space,thread,json_extract(body,'$.reply'),at,id)
            WHERE json_extract(body,'$.reply') IS NOT NULL;
        CREATE INDEX IF NOT EXISTS arrivals ON lines(space,thread);
        CREATE INDEX IF NOT EXISTS chat_withdrawals ON lines(space,json_extract(body,'$.withdrawn'))
            WHERE json_extract(body,'$.withdrawn') IS NOT NULL;
        CREATE TABLE IF NOT EXISTS delivery(
        space TEXT, peer TEXT, id TEXT, done INTEGER DEFAULT 0, PRIMARY KEY(space,peer,id));
        CREATE INDEX IF NOT EXISTS pending ON delivery(space,peer,done);
        CREATE INDEX IF NOT EXISTS receipts ON delivery(space,id,done);
        CREATE TABLE IF NOT EXISTS attachment_via(
        space TEXT, id TEXT, peer TEXT, PRIMARY KEY(space,id));
        CREATE TABLE IF NOT EXISTS catchup(space TEXT,peer TEXT,through INTEGER,PRIMARY KEY(space,peer));
        CREATE TABLE IF NOT EXISTS web_push(space TEXT, peer TEXT, secret BLOB NOT NULL,
            endpoint TEXT, PRIMARY KEY(space,peer));
        CREATE TABLE IF NOT EXISTS identity(space TEXT PRIMARY KEY, reveal INTEGER, updated INTEGER, writer TEXT);",
    )?;
    db.execute_batch("CREATE INDEX IF NOT EXISTS group_revision ON lines(space,thread,coalesce(json_extract(body,'$.group.policy.rev'),0));CREATE TABLE IF NOT EXISTS chat_left(space TEXT,thread TEXT,device TEXT,revision INTEGER,PRIMARY KEY(space,thread,device))")?;
    delivery::setup(db)?;
    secure::setup(db)?;
    sync::setup(db)
}

fn group_of(db: &Connection, space: &str, thread: &str) -> anyhow::Result<Option<Group>> {
    let body: Option<String> = db
        .query_row(
            "SELECT body FROM lines WHERE space=? AND thread=? ORDER BY coalesce(json_extract(body,'$.group.policy.rev'),0) DESC,rowid DESC LIMIT 1",
            params![space, thread],
            |r| r.get(0),
        )
        .optional()?;
    Ok(body
        .map(|s| serde_json::from_str::<Line>(&s))
        .transpose()?
        .and_then(|l| l.group))
}

fn excluded_senders(b: &Book, own: bool) -> serde_json::Result<String> {
    serde_json::to_string(
        &std::iter::once(&b.me)
            .chain(
                b.peers
                    .iter()
                    .filter_map(|(key, route)| (!own && route.thread == OWN).then_some(key)),
            )
            .collect::<Vec<_>>(),
    )
}

// Follow-ups are ordinary signed replies, scoped to the same conversation.
// Use the archive rather than a visible page so older originals stay linked.
fn decorate_followups(
    db: &Connection,
    book: &Book,
    original: &Line,
    value: &mut Value,
) -> anyhow::Result<()> {
    if value["deleted"] == true || value["removed"] == true {
        return Ok(());
    }
    let mut q = db.prepare_cached(
        "SELECT body FROM lines WHERE space=? AND thread=? AND json_extract(body,'$.reply')=?
        AND json_extract(body,'$.reply') IS NOT NULL ORDER BY at,id",
    )?;
    for row in q.query_map(params![book.space, original.thread, original.id], |r| {
        r.get::<_, String>(0)
    })? {
        let line: Line = serde_json::from_str(&row?)?;
        if line.id == original.id
            || line.withdrawn.is_some()
            || line.card.is_some()
            || sync::has(db, &book.space, &line.thread, "delete", &line.id)?
            || (line.attachment.is_some() && attachments::removed(db, &book.space, &line)?)
        {
            continue;
        }
        if line
            .text
            .strip_prefix("Update · ")
            .is_some_and(|rest| !rest.is_empty())
        {
            value["updateId"] = json!(line.id);
        }
        if line.author == original.author && line.attachment.is_none() {
            match line.text.as_str() {
                "Marked this as outdated." => value["outdated"] = json!(true),
                "Marked this as current." => value["outdated"] = json!(false),
                _ => {}
            }
        }
    }
    Ok(())
}

fn visible_line(db: &Connection, space: &str, id: &str) -> anyhow::Result<Option<Line>> {
    let body: Option<String> = db
        .query_row(
            "SELECT body FROM lines WHERE space=? AND id=?",
            params![space, id],
            |r| r.get(0),
        )
        .optional()?;
    let Some(body) = body else { return Ok(None) };
    let line: Line = serde_json::from_str(&body)?;
    if line.withdrawn.is_some()
        || (line.attachment.is_some() && attachments::removed(db, space, &line)?)
    {
        return Ok(None);
    }
    Ok(Some(line))
}

fn can_relay_reply(db: &Connection, book: &Book, thread: &str) -> anyhow::Result<bool> {
    Ok(thread.starts_with(allmystuff_peer::chat::PREFIX)
        && book.archive_allowed(thread)
        && book.peers.values().any(|r| r.thread == OWN)
        && sync::setting(db, &book.space, thread, "block")? != "1"
        && db.query_row(
            "SELECT EXISTS(SELECT 1 FROM lines WHERE space=? AND thread=?)",
            params![book.space, thread],
            |r| r.get::<_, bool>(0),
        )?)
}

fn store(db: &mut Connection, book: &Book, line: &Line, from: &str) -> anyhow::Result<bool> {
    let tx = db.transaction()?;
    let mut line = line.clone();
    if from == book.me && line.author == book.me {
        secure::sign_line(&tx, book, &mut line, "")?;
        delivery::track_game(&tx, book, &line)?;
    }
    let added = insert_line(&tx, book, &line, from)?;
    tx.commit()?;
    Ok(added)
}

fn insert_line(
    tx: &rusqlite::Transaction<'_>,
    book: &Book,
    line: &Line,
    from: &str,
) -> anyhow::Result<bool> {
    let added = tx.execute(
        "INSERT OR IGNORE INTO lines VALUES(?,?,?,?,?)",
        params![
            book.space,
            line.id,
            line.thread,
            line.at,
            serde_json::to_string(line)?
        ],
    )?;
    if added == 0 {
        return Ok(false);
    }
    // Transport provenance is local. Never trust a hop supplied in a message
    // or forward it as part of the signed archive.
    if line.attachment.is_some() && line.group.is_none() && line.thread != OWN && from != book.me {
        tx.execute(
            "INSERT OR REPLACE INTO attachment_via VALUES(?,?,?)",
            params![book.space, line.id, from],
        )?;
    }
    // Remove the small inline preview from history and pending deliveries
    // in the same transaction, even when withdrawal arrived first.
    let revoked = if let Some(id) = &line.withdrawn {
        Some(id)
    } else if line.attachment.is_some() && attachments::removed(tx, &book.space, line)? {
        Some(&line.id)
    } else {
        None
    };
    if let Some(id) = revoked {
        tx.execute("DELETE FROM attachment_via WHERE space=?1 AND id=?2 AND EXISTS(
            SELECT 1 FROM lines WHERE space=?1 AND id=?2 AND thread=?3 AND json_extract(body,'$.author')=?4)",
            params![book.space, id, line.thread, line.author])?;
        tx.execute(
            "UPDATE lines SET body=json_remove(body,'$.attachment.preview')
             WHERE space=?1 AND id=?2 AND thread=?3 AND json_extract(body,'$.author')=?4",
            params![book.space, id, line.thread, line.author],
        )?;
    }
    if let Some(g) = line.group.as_ref().filter(|_| groups::notice(line)) {
        for id in &g.policy.as_ref().unwrap().removed {
            tx.execute(
                "DELETE FROM chat_left WHERE space=? AND thread=? AND device=?",
                params![book.space, line.thread, id],
            )?;
        }
    }
    if line.leave {
        if let Some(policy) = line.group.as_ref().and_then(|g| g.policy.as_ref()) {
            tx.execute(
                "INSERT OR REPLACE INTO chat_left VALUES(?,?,?,?)",
                params![book.space, line.thread, line.author, policy.rev],
            )?;
        }
    }
    // Reserve the pair key in the normal outbox for a new route-less reply.
    // It cannot collide with a device key. History alone never queues a send.
    if from == book.me
        && line.author == book.me
        && line.group.is_none()
        && !book.allowed(&line.thread)
        && book.archive_allowed(&line.thread)
    {
        tx.execute(
            "INSERT OR IGNORE INTO delivery VALUES(?,?,?,0)",
            params![book.space, line.thread, line.id],
        )?;
    }
    for peer in book.recipients(line) {
        tx.execute(
            "INSERT OR IGNORE INTO delivery VALUES(?,?,?,?)",
            params![
                book.space,
                peer,
                line.id,
                peer == from || peer == line.author
            ],
        )?;
    }
    Ok(true)
}

#[derive(Default)]
struct Receipt {
    saved: Vec<String>,
    wakes: Vec<String>,
    helpers: BTreeSet<String>,
    forward: BTreeSet<String>,
    threads: BTreeSet<String>,
}

// Commit one network batch atomically. The caller acknowledges only after
// SQLite has committed both the history and its forwarding obligations.
fn receive_lines(
    db: &mut Connection,
    book: &Book,
    peer: &str,
    route: &Route,
    lines: Vec<Line>,
) -> anyhow::Result<Receipt> {
    let tx = db.transaction()?;
    let mut receipt = Receipt::default();
    for mut line in lines {
        let known = if line.group.is_some() {
            group_of(&tx, &book.space, &line.thread)?
        } else {
            None
        };
        if line.group.as_ref().is_some_and(|g| g.policy.is_some()) {
            if !groups::validate(&tx, book, peer, &line, known.as_ref())?
                || (!groups::participates(&tx, book, &line.thread, &book.me)?
                    && !groups::notice(&line))
                || (known == line.group
                    && (!groups::participates(&tx, book, &line.thread, &line.author)?
                        || !groups::participates(&tx, book, &line.thread, peer)?))
            {
                continue;
            }
        } else if line.leave {
            continue;
        }
        let handoff = std::mem::take(&mut line.handoff);
        if !book.validate(peer, route, &mut line, known.as_ref()) {
            continue;
        }
        if route.thread != OWN && sync::setting(&tx, &book.space, &line.thread, "block")? == "1" {
            receipt.saved.push(line.id);
            continue;
        }
        let added = insert_line(&tx, book, &line, peer)?;
        // A sibling's archive copy may beat the original sender to us.
        // Adopt the sender's outstanding destinations once even in that case.
        if route.thread == OWN
            && line.author == peer
            && line.withdrawn.is_none()
            && line.group.is_none()
            && line.thread != OWN
            && !handoff.is_empty()
            && (added
                || visible_line(&tx, &book.space, &line.id)?.is_some_and(|saved| {
                    saved.author == peer && saved.thread == line.thread && saved.group.is_none()
                }))
            && !sync::has(&tx, &book.space, &line.thread, "delivered", &line.id)?
        {
            for to in handoff.into_iter().take(128) {
                if to.starts_with(allmystuff_peer::chat::PREFIX) {
                    if to != line.thread
                        || line.signature.is_empty()
                        || sync::setting(&tx, &book.space, &line.thread, "block")? == "1"
                    {
                        continue;
                    }
                    tx.execute(
                        "INSERT OR IGNORE INTO delivery VALUES(?,?,?,0)",
                        params![book.space, to, line.id],
                    )?;
                    receipt.helpers.extend(
                        book.peers
                            .iter()
                            .filter(|(_, r)| r.thread == to)
                            .map(|(id, _)| id.clone()),
                    );
                    continue;
                }
                if to.len() > 256
                    || to == book.me
                    || book.peers.get(&to).is_some_and(|r| r.thread != line.thread)
                {
                    continue;
                }
                if tx.execute(
                    "INSERT OR IGNORE INTO delivery VALUES(?,?,?,0)",
                    params![book.space, to, line.id],
                )? > 0
                {
                    receipt.helpers.insert(to);
                }
            }
        }
        if added {
            if push::incoming(book, &line) {
                receipt.wakes.push(line.id.clone());
            }
            receipt.forward.extend(book.recipients(&line));
            receipt.threads.insert(line.thread);
        }
        receipt.saved.push(line.id);
    }
    tx.commit()?;
    Ok(receipt)
}

fn pending(db: &Connection, book: &Book, peer: &str) -> anyhow::Result<Vec<Line>> {
    let mut q = db.prepare(
        "SELECT l.body FROM delivery d JOIN lines l ON l.space=d.space AND l.id=d.id
        WHERE d.space=? AND d.peer=? AND d.done=0 ORDER BY d.rowid",
    )?;
    let mut result = Vec::new();
    let Some(route) = book.peers.get(peer) else {
        return Ok(result);
    };
    // Resolve durable pair requests on demand, including after reconnect or
    // restart. Keep per-device receipts and normal retries. No archive scan.
    if route.thread.starts_with(allmystuff_peer::chat::PREFIX) {
        if sync::setting(db, &book.space, &route.thread, "block")? == "1" {
            return Ok(result);
        }
        db.execute(
            "INSERT OR IGNORE INTO delivery(space,peer,id)
            SELECT space,?1,id FROM delivery WHERE space=?2 AND peer=?3 AND done=0",
            params![peer, book.space, route.thread],
        )?;
    }
    for s in q.query_map(params![book.space, peer], |r| r.get::<_, String>(0))? {
        let mut line: Line = serde_json::from_str(&s?)?;
        if !groups::active(db, book, peer, &line)? {
            continue;
        }
        let helper = route.thread != OWN
            && line.group.is_none()
            && line.thread == route.thread
            && book
                .peers
                .get(&line.author)
                .is_some_and(|r| r.thread == OWN);
        if helper || book.recipients(&line).iter().any(|p| p == peer) {
            if line.attachment.is_some() && attachments::removed(db, &book.space, &line)? {
                continue;
            }
            if line.group.is_none() && line.thread != OWN && line.withdrawn.is_none() {
                if helper
                    && (sync::has(db, &book.space, &line.thread, "delivered", &line.id)?
                        || sync::has(db, &book.space, &line.thread, "delete", &line.id)?
                        || (line.attachment.is_some()
                            && attachments::removed(db, &book.space, &line)?))
                {
                    continue;
                }
                if route.thread == OWN
                    && line.author == book.me
                    && !sync::has(db, &book.space, &line.thread, "delivered", &line.id)?
                {
                    let mut destinations = db.prepare_cached(
                        "SELECT peer FROM delivery WHERE space=? AND id=? AND done=0",
                    )?;
                    for dest in destinations
                        .query_map(params![book.space, line.id], |r| r.get::<_, String>(0))?
                    {
                        let id = dest?;
                        if id == line.thread
                            || book.peers.get(&id).is_some_and(|r| r.thread == line.thread)
                        {
                            line.handoff.push(id);
                        }
                    }
                }
            }
            if line.author == book.me && line.signature.is_empty() {
                secure::sign_line(db, book, &mut line, "")?;
            }
            result.push(line);
            if result.len() == PAGE {
                break;
            }
        }
    }
    Ok(result)
}

// A device may have been added after messages were written, or been
// missing from the local roster during startup. Only scan the new tail.
fn catch_up(db: &mut Connection, book: &Book, peer: &str) -> anyhow::Result<()> {
    if book.peers.get(peer).is_none_or(|r| r.thread != OWN) {
        return Ok(());
    }
    let tx = db.transaction()?;
    let after: i64 = tx
        .query_row(
            "SELECT through FROM catchup WHERE space=? AND peer=?",
            params![book.space, peer],
            |r| r.get(0),
        )
        .optional()?
        .unwrap_or(0);
    let end: i64 = tx.query_row("SELECT COALESCE(MAX(rowid),0) FROM lines", [], |r| r.get(0))?;
    if end > after {
        tx.execute(
            "INSERT OR IGNORE INTO delivery(space,peer,id)
             SELECT space,?1,id FROM lines WHERE space=?2 AND rowid>?3 AND (thread NOT LIKE 'group:%' OR (json_extract(body,'$.group.policy.rev') IS NOT NULL AND EXISTS (SELECT 1 FROM json_each(body,'$.group.members') m WHERE m.value=?1)))",
            params![peer,book.space,after],
        )?;
        tx.execute(
            "INSERT OR REPLACE INTO catchup VALUES(?,?,?)",
            params![book.space, peer, end],
        )?;
    }
    sync::backfill(&tx, book, peer)?;
    tx.commit()?;
    Ok(())
}

#[cfg(test)]
fn acknowledge(
    db: &mut Connection,
    space: &str,
    peer: &str,
    ids: &[String],
) -> anyhow::Result<bool> {
    let tx = db.transaction()?;
    let mut count = 0;
    for id in ids {
        count += tx.execute(
            "UPDATE delivery SET done=1 WHERE space=? AND peer=? AND id=? AND done=0",
            params![space, peer, id],
        )?;
    }
    tx.commit()?;
    Ok(count > 0)
}

impl Chat {
    // Release Windows file handles before the daemon wipes state and
    // prevent a pending retry from recreating the archive during reset.
    pub(super) fn close_for_reset(&self) {
        self.closed.store(true, Ordering::SeqCst);
        self.db.lock().take();
        self.active.lock().clear();
        self.parked.lock().clear();
        self.wakes.lock().clear();
    }

    fn with<T>(&self, f: impl FnOnce(&mut Connection) -> anyhow::Result<T>) -> Result<T, String> {
        let mut slot = self.db.lock();
        if self.closed.load(Ordering::SeqCst) {
            return Err("Chat is shutting down".into());
        }
        if slot.is_none() {
            let dir =
                allmystuff_protocol::myownmesh_state_dir().ok_or("Chat storage is unavailable")?;
            std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
            let db = vault::open(&dir).map_err(|e| e.to_string())?;
            *slot = Some(db);
        }
        f(slot.as_mut().unwrap()).map_err(|e| e.to_string())
    }

    fn identity(&self, space: &str) -> Result<(bool, u64, String), String> {
        self.with(|db| {
            Ok(db
                .query_row(
                    "SELECT reveal,updated,writer FROM identity WHERE space=?",
                    [space],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                )
                .optional()?
                .unwrap_or_default())
        })
    }

    fn reveal(&self, space: &str) -> Result<bool, String> {
        Ok(self.identity(space)?.0)
    }

    fn save_identity(
        &self,
        space: &str,
        writer: &str,
        reveal: bool,
        updated: u64,
    ) -> Result<bool, String> {
        // Several owners can change this preference. Reconnecting an older
        // owner must never roll back a newer choice to hide device names.
        if updated > now_ms() + 300_000 {
            return Ok(false);
        }
        self.with(|db| {
            Ok(db.execute(
                "INSERT INTO identity VALUES(?,?,?,?) ON CONFLICT(space) DO UPDATE SET
                reveal=excluded.reveal,updated=excluded.updated,writer=excluded.writer
                WHERE excluded.updated > identity.updated OR
                      (excluded.updated = identity.updated AND excluded.reveal < identity.reveal)",
                params![space, reveal, updated, writer],
            )? > 0)
        })
    }

    // A receipt can race an inbox refresh. The latest preview can also be a
    // newer, outgoing line. Resolve only the IDs from the committed arrival
    // event, applying the same visibility and read rules as the conversation.
    fn arrivals(&self, b: &Book, ids: &[Value]) -> Result<Vec<Value>, String> {
        self.with(|db| {
            let mut result = vec![];
            for id in ids.iter().take(128).filter_map(Value::as_str) {
                let Some(l) = visible_line(db, &b.space, id)? else {continue};
                if !push::incoming(b, &l)
                    || (l.group.is_none() && !b.archive_allowed(&l.thread))
                    || sync::quiet(db, &b.space, &l.thread)?
                    || sync::has(db, &b.space, &l.thread, "read", id)?
                    || sync::has(db, &b.space, &l.thread, "delete", id)?
                {
                    continue;
                }
                let name = b.peers.get(&l.author).filter(|r|r.thread!=OWN)
                    .map_or(&l.name, |r| &r.name);
                result.push(json!({"id":id,"thread":l.thread,"author":l.author,
                    "name":name,"device":l.device,"at":l.at,"text":l.text.chars().take(200).collect::<String>(),
                    "group":l.group.map(|g|json!({"title":g.title}))}));
            }
            Ok(result)
        })
    }

    // Local arrival numbers never cross the wire. Resolve a bounded slice
    // of the displayed snapshot into the same exact IDs used by signed reads.
    fn read_window(&self, b: &Book, args: &Value) -> Result<Value, String> {
        let thread = args["thread"].as_str().ok_or("Choose a chat")?;
        let after = args["after"].as_i64().unwrap_or(0);
        let through = args["through"].as_i64().ok_or("Missing read boundary")?;
        self.with(|db| {
            anyhow::ensure!(b.archive_allowed(thread) || group_of(db, &b.space, thread)?.is_some(), "Conversation unavailable");
            let mut q = db.prepare_cached(
                "SELECT rowid,id FROM lines WHERE space=?1 AND thread=?2 AND rowid>?3 AND rowid<=?4
                 AND json_extract(body,'$.withdrawn') IS NULL
                 AND NOT EXISTS (SELECT 1 FROM chat_changes c WHERE c.space=?1 AND c.thread=?2 AND c.target=lines.id AND c.kind IN ('read','delete'))
                 AND json_extract(body,'$.author') NOT IN (SELECT value FROM json_each(?5))
                 ORDER BY rowid LIMIT 120",
            )?;
            let excluded = excluded_senders(b, thread == OWN)?;
            let mut rows = q.query(params![b.space, thread, after, through, excluded])?;
            let mut ids = vec![];
            let mut last = after;
            while let Some(row) = rows.next()? {
                last = row.get(0)?;
                ids.push(row.get::<_, String>(1)?);
            }
            Ok(json!({"through":if ids.len()<120 {through} else {last},"ids":ids}))
        })
    }

    // Resolve pending local notifications, including older pages and receipts
    // received while the GUI was closed. No message text leaves the database.
    fn read_status(&self, b: &Book, args: &Value) -> Result<Value, String> {
        let ids = args["ids"]
            .as_array()
            .filter(|ids| ids.len() <= 256)
            .ok_or("Invalid notification batch")?;
        self.with(|db| {
            let mut q = db.prepare_cached(
                "SELECT l.id FROM lines l WHERE l.space=?1 AND l.id IN (SELECT value FROM json_each(?2))
                 AND EXISTS (SELECT 1 FROM chat_changes c WHERE c.space=l.space
                  AND c.thread=l.thread AND c.target=l.id AND c.kind IN ('read','delete'))",
            )?;
            let found = q
                .query_map(params![b.space, serde_json::to_string(ids)?], |r| {
                    r.get::<_, String>(0)
                })?
                .collect::<Result<Vec<_>, _>>()?;
            Ok(json!(found))
        })
    }

    fn history(&self, book: &Book, args: &Value) -> Result<Value, String> {
        let thread = args["thread"].as_str();
        let before = args["before"].as_i64().unwrap_or(i64::MAX);
        self.with(|db| {
            let before=if let (Some(thread),Some(id))=(thread,args["around"].as_str()) {
                db.query_row("SELECT rowid FROM lines WHERE space=?1 AND thread=?2 AND (at,id) >
                    (SELECT at,id FROM lines WHERE space=?1 AND thread=?2 AND id=?3)
                    ORDER BY at,id LIMIT 1 OFFSET 24",params![book.space,thread,id],|row|row.get::<_,i64>(0)).optional()?.unwrap_or(i64::MAX)
            }else{before};
            // Use authored time for display, but local insertion order for
            // unread markers. A late replay must not replace a newer preview.
            let query = if thread.is_some() {
                "SELECT rowid,body FROM lines WHERE space=?1 AND thread=?2
                 AND (at,id) < (SELECT at,id FROM lines WHERE rowid=?3 AND space=?1 AND thread=?2
                                UNION ALL SELECT 9223372036854775807,'' LIMIT 1)
                 ORDER BY at DESC,id DESC LIMIT 60"
            } else {
                "SELECT recent.seq,(SELECT body FROM lines l WHERE l.space=?1 AND l.thread=recent.thread
                  ORDER BY at DESC,id DESC LIMIT 1) FROM
                 (SELECT thread,MAX(rowid) seq FROM lines WHERE space=?1 AND ?2 IS NULL AND rowid<?3
                  GROUP BY thread) recent ORDER BY recent.seq DESC"
            };
            let mut q = db.prepare(query)?;
            let mut receipts = db.prepare(
                "SELECT peer FROM delivery WHERE space=? AND id=? AND done=1",
            )?;
            // Combine local arrival cursors with exact message IDs seen on
            // sibling devices. Their SQLite row numbers are unrelated.
            // The arrivals index ends in SQLite's implicit rowid.
            let reads = args["reads"].as_object().filter(|_| thread.is_none());
            let mut unread = db.prepare_cached(
                "SELECT COUNT(*) FROM lines WHERE space=?1 AND thread=?2 AND rowid>?3
                 AND json_extract(body,'$.withdrawn') IS NULL
                 AND NOT EXISTS (SELECT 1 FROM chat_changes c WHERE c.space=?1 AND c.thread=?2 AND c.target=lines.id AND c.kind IN ('read','delete'))
                 AND json_extract(body,'$.author') NOT IN (SELECT value FROM json_each(?4))",
            )?;
            let me = excluded_senders(book, true)?;
            let mine = excluded_senders(book, false)?;
            let mut lines = Vec::new();
            let rows = q.query_map(params![book.space, thread, before], |r| {
                Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?))
            })?;
            for entry in rows {
                let (seq, body) = entry?;
                let line: Line = serde_json::from_str(&body)?;
                if line.group.is_none() && !book.archive_allowed(&line.thread) {
                    continue;
                }
                let mut value = serde_json::to_value(&line)?;
                value["seq"] = json!(seq);
                if thread.is_none() && line.group.is_none() && !book.allowed(&line.thread)
                    && book.peers.values().any(|r| r.thread == OWN) {
                    value["viaFleet"] = json!(true);
                }
                if line.attachment.is_some() {
                    value["removed"] = json!(attachments::removed(db, &book.space, &line)?);
                }
                if line.group.is_some() && thread.is_none() {
                    if let Some(mut current)=group_of(db,&book.space,&line.thread)?{
                        let mut left=db.prepare_cached("SELECT device FROM chat_left WHERE space=? AND thread=?")?;
                        for id in left.query_map(params![book.space,line.thread],|r|r.get::<_,String>(0))?{
                            current.members.remove(&id?);
                        }
                        value["inactive"]=json!(!current.members.contains(&book.me));
                        value["group"]=json!(current);
                    }
                }
                if let Some(reads) = reads {
                    let through = reads.get(&line.thread).and_then(Value::as_i64).unwrap_or(0);
                    // Sibling devices are senders in the private fleet chat,
                    // but copies of our own outgoing messages everywhere else.
                    let excluded = if line.thread == OWN { &me } else { &mine };
                    let count = if seq > through {
                        unread.query_row(params![book.space, line.thread, through, excluded], |r| r.get::<_, i64>(0))?
                    } else {
                        0
                    };
                    value["unread"] = json!(count);
                }
                if thread.is_some() && line.author == book.me {
                    let peers = receipts.query_map(params![book.space, line.id], |r| {
                        r.get::<_, String>(0)
                    })?;
                    // A local archive copy isn't a receipt from another fleet.
                    let mut saved = false;
                    for peer in peers {
                        let peer = peer?;
                        let route = book.peers.get(&peer);
                        if line.group.is_none() && line.thread!=OWN && route.is_some_and(|r|r.thread==OWN){
                            value["replicated"]=json!(true);
                        }
                        let delivered = match &line.group {
                            Some(g) if g.policy.is_some() => g.members.contains(&peer) && route.is_some_and(|r|r.thread!=OWN),
                            Some(g) if g.host != book.me => peer == g.host,
                            Some(_) => route.is_some_and(|r| r.thread != OWN),
                            None => route.is_some_and(|r| r.thread == line.thread),
                        };
                        if delivered {
                            saved = true;
                            break;
                        }
                    }
                    value["saved"] = json!(saved);
                }
                sync::decorate(db,book,&line,&mut value)?;
                if thread.is_some() { decorate_followups(db, book, &line, &mut value)?; }
                library::presentation(&mut value);
                if let Some(r)=book.peers.get(&line.author).filter(|r|r.thread!=OWN){
                    value["name"]=json!(r.name);
                }
                lines.push(value);
            }
            Ok(Value::Array(lines))
        })
    }
}
impl Mesh {
    fn chat_book(&self) -> Result<Book, String> {
        let me = pubkey_part(&self.local_node_id().ok_or("Chat is starting")?).to_owned();
        let network = self.fleet_network_id();
        let name = match self.ownership.fleet_name() {
            s if s.is_empty() => self.profile_label().unwrap_or_else(|| "My fleet".into()),
            s => s,
        };
        let mut peers = HashMap::new();
        for (link, label, remote) in self.direct.chat_contacts(&me, network.as_deref()) {
            peers.insert(
                remote,
                Route {
                    network: format!("ams-direct-{link}"),
                    thread: format!("fleet:{link}"),
                    name: label,
                },
            );
        }
        if let Some(network) = network {
            for peer in self
                .fleet_authorized
                .lock()
                .iter()
                .filter(|peer| **peer != me)
            {
                peers.insert(
                    peer.clone(),
                    Route {
                        network: network.clone(),
                        thread: OWN.into(),
                        name: name.clone(),
                    },
                );
            }
        }
        let space = format!("{}:{}", me, self.ownership.fleet_display_id());
        let mut book = Book {
            me,
            space,
            name,
            peers,
            displaced: HashMap::new(),
            mesh_id: None,
        };
        self.mesh_routes(&mut book);
        if !book.displaced.is_empty() {
            self.chat.with(|db| {
                for (peer, direct) in &book.displaced {
                    if sync::setting(db, &book.space, &direct.thread, "block")? == "1" {
                        book.peers.insert(peer.clone(), direct.clone());
                    }
                }
                Ok(())
            })?;
        }
        Ok(book)
    }

    fn chat_changed(&self, thread: &str) {
        self.sink
            .emit("allmystuff://chat-update", json!({"thread":thread}));
    }

    pub async fn chat_action(self: &Arc<Self>, args: &Value) -> Result<Value, String> {
        if args["action"] == "preview_settings" {
            return attachments::preview_settings(args).await;
        }
        let book = self.chat_book()?;
        let action = args["action"].as_str().unwrap_or_default();
        match action {
            "security_wake" => {
                let network = self.fleet_network_id().ok_or("No active fleet")?;
                if args["scope"].as_str() != Some(network.as_str()) {
                    return Err("Fleet changed".into());
                }
                self.notify_security(&book)?;
                return Ok(Value::Null);
            }
            "play" | "app_catalog" | "game_handoff" => {
                let handoff = action == "game_handoff";
                let library = action == "app_catalog";
                let peer = args["device"].as_str().unwrap_or_default();
                let data = args["value"].as_str().unwrap_or_default();
                let route = book.peers.get(peer).ok_or("Player unavailable")?;
                if (route.thread == OWN) != handoff
                    || args["thread"] != route.thread
                    || data.is_empty()
                    || if handoff {
                        !valid_handoff(&route.thread, data)
                    } else if library {
                        data.len() > 65_536
                    } else {
                        data.len() > 768 || !data.is_ascii()
                    }
                    || self
                        .chat
                        .with(|db| secure::signing(db, &book, peer))?
                        .is_none()
                {
                    return Err("Use an established Chat connection".into());
                }
                let wire = if handoff {
                    Wire::GameHandoff { data: data.into() }
                } else if library {
                    Wire::AppCatalog { data: data.into() }
                } else {
                    Wire::Play { data: data.into() }
                };
                self.chat_wire(peer, &route.network, wire).await?;
                return Ok(json!(true));
            }
            "read_window" => return self.chat.read_window(&book, args),
            "read_status" => return self.chat.read_status(&book, args),
            "list" | "history" => {
                let mut snapshot = json!({"lines":self.chat.history(&book,args)?,"reveal":self.chat.reveal(&book.space)?});
                if action == "list" {
                    snapshot["readWindow"] = json!(true);
                    if let Some(ids) = args["arrivals"].as_array() {
                        snapshot["arrivals"] = json!(self.chat.arrivals(&book, ids)?);
                    }
                    snapshot["visible"] = json!(book.mesh_contacts());
                    snapshot["securePeers"] =
                        json!(self.chat.with(|db| secure::peers(db, &book))?);
                    snapshot["preferences"] = self.chat.with(|db| sync::preferences(db, &book))?;
                }
                return Ok(snapshot);
            }
            "change" | "search" => return self.change_action(&book, args),
            "identity" => {
                let network = self.fleet_network_id().ok_or("Start a fleet first")?;
                if self.fleet_signed_role(&network).await.as_deref() != Some("owner")
                    && !self.ownership.is_fleet_founder()
                {
                    return Err("Only a fleet owner can change message identity".into());
                }
                let reveal = args["reveal"]
                    .as_bool()
                    .ok_or("Choose a message identity")?;
                let updated = now_ms().max(self.chat.identity(&book.space)?.1 + 1);
                if !self
                    .chat
                    .save_identity(&book.space, &book.me, reveal, updated)?
                {
                    return Err("The owner setting changed. Try again.".into());
                }
                self.chat_changed("");
                for (peer, r) in &book.peers {
                    if r.thread == OWN {
                        self.chat_background(
                            peer.clone(),
                            r.network.clone(),
                            Wire::Identity { reveal, updated },
                        );
                    }
                }
                return Ok(json!(true));
            }
            "photo_cache" => return self.photo_cache(args).await,
            "attachment_sources" => return self.attachment_sources(&book, args),
            "attachment_space" => return self.attachment_space(args),
            "trash_path" | "removed" => return self.remove_attachment(&book, args).await,
            "compare_keys" => {
                return self.chat.with(|db| {
                    secure::comparison(db, &book, args["device"].as_str().unwrap_or_default())
                })
            }
            "library" => return self.chat.with(|db| library::page(db, &book, args)),
            "group" => return self.manage_group(&book, args),
            "send" => {}
            _ => return Err("Unknown chat operation".into()),
        }
        let text = args["text"].as_str().unwrap_or_default().trim();
        if text.is_empty() || text.len() > 8192 {
            return Err("Enter a message up to 8 KiB".into());
        }
        let mut thread = args["thread"].as_str().unwrap_or_default().to_owned();
        let message_id = new_id()?;
        let group = if let Some(fleets) = args["fleets"].as_array() {
            let title = args["title"].as_str().unwrap_or_default().trim();
            if title.is_empty() || title.len() > 256 {
                return Err("Enter a group name".into());
            }
            if fleets.is_empty()
                || !fleets.iter().all(|key| {
                    key.as_str()
                        .is_some_and(|s| s.starts_with("fleet:") && book.allowed(s))
                })
            {
                return Err("Choose a visible or connected fleet".into());
            }
            let mut members = BTreeSet::from([book.me.clone()]);
            for (peer, r) in &book.peers {
                if r.thread == OWN || fleets.iter().any(|key| key.as_str() == Some(&r.thread)) {
                    members.insert(peer.clone());
                }
            }
            if !(2..=128).contains(&members.len()) {
                return Err("Choose a group with 2 to 128 devices".into());
            }
            thread = format!("group:{}:{}", book.me, new_id()?);
            let mut g = Group {
                host: book.me.clone(),
                title: title.into(),
                members,
                policy: None,
            };
            self.chat
                .with(|db| groups::issue(db, &book, &thread, &mut g, None, &message_id))?;
            Some(g)
        } else if thread.starts_with("group:") {
            let g = self
                .chat
                .with(|db| group_of(db, &book.space, &thread))?
                .ok_or("Group unavailable")?;
            if !self
                .chat
                .with(|db| groups::participates(db, &book, &thread, &book.me))?
            {
                return Err("You left this group".into());
            }
            let mut g = g;
            if g.policy.is_none() {
                if g.host == book.me {
                    self.chat
                        .with(|db| groups::issue(db, &book, &thread, &mut g, None, &message_id))?;
                } else if !book.peers.contains_key(&g.host) {
                    return Err("Reconnect the creator to upgrade this group".into());
                }
            }
            Some(g)
        } else {
            if !book.allowed(&thread)
                && !self.chat.with(|db| can_relay_reply(db, &book, &thread))?
            {
                return Err(
                    "This fleet is no longer visible. Rejoin a shared mesh or connect by number."
                        .into(),
                );
            }
            None
        };
        let card: Option<Card> =
            serde_json::from_value(args["card"].clone()).map_err(|_| "Invalid resource card")?;
        if card
            .as_ref()
            .is_some_and(|c| !c.valid() || c.device != book.me || !args["file"].is_null())
        {
            return Err("Send a reference to a resource on this device".into());
        }
        let mut line = Line {
            card,
            signature: String::new(),
            leave: false,
            id: message_id,
            attachment: None,
            withdrawn: None,
            reply: None,
            relay: String::new(),
            handoff: vec![],
            thread,
            at: now_ms(),
            author: book.me.clone(),
            name: book.name.clone(),
            device: if self.chat.reveal(&book.space)? {
                self.profile_label()
            } else {
                None
            },
            text: text.into(),
            group,
        };
        if let Some(id) = args["reply"].as_str() {
            let ok = self.chat.with(|db| {
                Ok(
                    visible_line(db, &book.space, id)?.is_some_and(|m| m.thread == line.thread)
                        && !sync::has(db, &book.space, &line.thread, "delete", id)?,
                )
            })?;
            if !ok {
                return Err("The message you’re replying to is unavailable".into());
            }
            line.reply = Some(id.to_string());
        }
        if !args["file"].is_null() {
            self.import_attachment(&book, &mut line, &args["file"])
                .await?;
        } else {
            self.host_turns(&book, &mut line).await?;
            self.chat.with(|db| {
                if line.group.as_ref().is_some_and(|g| g.policy.is_some()) && !groups::notice(&line)
                {
                    if line.text.starts_with("Game move · ") && line.text.contains("\nAMS-turn/1 ")
                    {
                        let left: bool = db.query_row(
                            "SELECT EXISTS(SELECT 1 FROM chat_left WHERE space=? AND thread=?)",
                            params![book.space, line.thread],
                            |r| r.get(0),
                        )?;
                        anyhow::ensure!(!left, "A player left. Update the group before playing.");
                    }
                    anyhow::ensure!(
                        group_of(db, &book.space, &line.thread)? == line.group
                            && groups::participates(db, &book, &line.thread, &book.me)?,
                        "The group changed. Reopen Chat."
                    );
                }
                store(db, &book, &line, &book.me)
            })?;
        }
        if action == "send" && line.author == book.me {
            if let Some(id) = line.thread.strip_prefix("fleet:") {
                self.reach_direct(id).await?;
            }
        }
        if push::incoming(&book, &line) {
            self.notify_browsers(&book, std::slice::from_ref(&line.id));
        }
        self.chat_changed(&line.thread);
        for peer in book.recipients(&line) {
            self.chat_flush(peer);
        }
        if args["receipt"] == true && line.attachment.is_some() {
            return Ok(json!({"thread":line.thread,"id":line.id}));
        }
        Ok(json!(line.thread))
    }

    fn chat_background(self: &Arc<Self>, peer: String, network: String, wire: Wire) {
        let mesh = self.clone();
        crate::spawn(async move {
            if let Err(e) = mesh.chat_wire(&peer, &network, wire).await {
                tracing::debug!("chat notification deferred: {e}");
            }
        });
    }

    async fn chat_wire(&self, peer: &str, network: &str, wire: Wire) -> Result<(), String> {
        let packet = self.chat_seal(peer, network, &wire)?;
        self.chat_packet(peer, network, packet).await
    }

    fn chat_seal(&self, peer: &str, network: &str, wire: &Wire) -> Result<secure::Packet, String> {
        let book = self.chat_book()?;
        let (_, wire_id) = self
            .chat_route(peer, network, &book)
            .ok_or("Not a chat participant")?;
        self.chat
            .with(|db| secure::seal(db, &book, peer, &wire_id, wire))
    }

    async fn chat_packet(
        &self,
        peer: &str,
        network: &str,
        packet: secure::Packet,
    ) -> Result<(), String> {
        let resp = self
            .client
            .request(&Request::ChannelSendTo {
                network: network.into(),
                channel: CHANNEL.into(),
                peer: peer.into(),
                payload: json!(packet),
            })
            .await
            .map_err(|e| e.to_string())?;
        if resp.ok {
            Ok(())
        } else {
            Err(resp.error.unwrap_or_default())
        }
    }

    pub(super) fn chat_peer_returned(self: &Arc<Self>, network: &str, peer: &str) {
        if self.chat.parked.lock().contains(pubkey_part(peer)) {
            self.chat_peer_ready(network, peer);
        }
    }

    pub(super) fn chat_peer_ready(self: &Arc<Self>, network: &str, peer: &str) {
        let peer = pubkey_part(peer);
        let Ok(book) = self.chat_book() else { return };
        let Some(route) = book.peers.get(peer).filter(|r| r.network == network) else {
            return;
        };
        self.chat_route_ready(&book, peer, route);
    }

    fn chat_route_ready(self: &Arc<Self>, book: &Book, peer: &str, route: &Route) {
        if self
            .chat
            .with(|db| Ok(secure::signing(db, book, peer)?.is_none()))
            .unwrap_or(false)
        {
            let mesh = self.clone();
            let id = peer.to_string();
            let net = route.network.clone();
            crate::spawn(async move {
                if let Ok(b) = mesh.chat_book() {
                    if b.peers.get(&id).is_some_and(|r| r.network == net) {
                        if let Ok(pkt) = mesh.chat.with(|db| secure::hello(db, &b, false)) {
                            let _ = mesh.chat_packet(&id, &net, pkt).await;
                        }
                    }
                }
            });
        }
        self.chat_resume(book, peer, route);
    }

    fn chat_resume(self: &Arc<Self>, book: &Book, peer: &str, route: &Route) {
        if route.thread == OWN {
            // A new fleet device needs the same archive as a returning
            // sibling. Never backfill old messages to a newly connected fleet.
            if let Err(e) = self.chat.with(|db| catch_up(db, book, peer)) {
                tracing::warn!("chat catch-up failed: {e}");
            }
            if let Ok((reveal, updated, writer)) = self.chat.identity(&book.space) {
                if updated > 0 && (writer == book.me || self.ownership.is_fleet_founder()) {
                    self.chat_background(
                        peer.into(),
                        route.network.clone(),
                        Wire::Identity { reveal, updated },
                    );
                }
            }
        }
        if route.thread != OWN {
            self.resume_turns(book, peer, route);
        }
        self.chat_flush(peer.into());
    }

    pub(super) fn chat_flush(self: &Arc<Self>, peer: String) {
        let mut active = self.chat.active.lock();
        self.chat.parked.lock().remove(&peer);
        if let Some(wake) = active.get(&peer) {
            // Coalesce acknowledgements, reconnects and newly queued messages.
            let _ = wake.try_send(());
            return;
        }
        let (tx, mut wake) = tokio::sync::mpsc::channel(1);
        active.insert(peer.clone(), tx);
        drop(active);
        let mesh = Arc::downgrade(self);
        crate::spawn(async move {
            let mut failures = 0;
            loop {
                let Some(current) = mesh.upgrade() else {
                    return;
                };
                let more = match current.chat_send_page(&peer, failures == 0).await {
                    Ok(more) => more,
                    Err(e) => {
                        tracing::debug!("chat delivery deferred: {e}");
                        true
                    }
                };
                if !more || failures >= 3 {
                    // Decide while holding the same lock used by chat_flush.
                    // A late wakeup either continues this worker or starts a new one.
                    let mut active = current.chat.active.lock();
                    if wake.try_recv().is_err() {
                        active.remove(&peer);
                        if more {
                            current.chat.parked.lock().insert(peer.clone());
                        }
                        return;
                    }
                    failures = 0;
                    continue;
                }
                drop(current);
                let delay = Duration::from_secs([2, 5, 15][failures]);
                match tokio::time::timeout(delay, wake.recv()).await {
                    Ok(Some(())) => failures = 0,
                    Ok(None) => return,
                    Err(_) => failures += 1,
                }
            }
        });
    }

    async fn chat_send_page(self: &Arc<Self>, peer: &str, first: bool) -> Result<bool, String> {
        let book = self.chat_book()?;
        let Some(r) = book.peers.get(peer) else {
            return Ok(false);
        };
        let mut lines = self.chat.with(|db| pending(db, &book, peer))?;
        if r.thread.starts_with(allmystuff_peer::chat::PREFIX) {
            for line in &mut lines {
                if line.author != book.me && line.group.is_none() {
                    let key = self
                        .ownership
                        .fleet_key()
                        .ok_or("Fleet membership changed")?;
                    line.relay =
                        allmystuff_peer::chat::attest_relay(&key, &book.me, &line.signature);
                }
            }
        }
        let changes = self.chat.with(|db| sync::page(db, &book, peer))?;
        let pending = !lines.is_empty() || !changes.is_empty();
        if !lines.is_empty() {
            if first {
                self.relay_turns(&book, peer, &lines);
                self.relay_unanswered(&book, peer, &lines);
            }
            self.chat_wire(peer, &r.network, Wire::Lines { lines })
                .await?;
        }
        if !changes.is_empty() {
            self.chat_wire(peer, &r.network, Wire::Changes { changes })
                .await?;
        }
        Ok(pending)
    }

    pub(super) async fn chat_receive(
        self: &Arc<Self>,
        network: &str,
        from: &str,
        payload: Value,
    ) -> Result<(), String> {
        let peer = pubkey_part(from);
        let book = self.chat_book()?;
        let Some((route, wire_id)) = self.chat_route(peer, network, &book) else {
            return Ok(());
        };
        // Only public keys are accepted before decryption. Never downgrade on
        // an unknown version or infer encryption support from a display label.
        let Ok(packet) = serde_json::from_value::<secure::Packet>(payload) else {
            return Ok(());
        };
        let wire = match packet {
            secure::Packet::ChatKeyV2 {
                public,
                proof,
                reply,
            } => {
                let changed = self
                    .chat
                    .with(|db| secure::accept(db, &book, peer, public, &proof))?;
                // A returning phone already has a pinned key. Its verified
                // introduction is a readiness signal even when nothing changed.
                let sent = if !reply {
                    let hello = self.chat.with(|db| secure::hello(db, &book, true))?;
                    self.chat_packet(peer, network, hello).await
                } else {
                    Ok(())
                };
                if changed {
                    self.chat_changed("");
                }
                if changed || !reply {
                    self.chat_resume(&book, peer, route);
                }
                sent?;
                return Ok(());
            }
            secure::Packet::SealedV2 {
                enc,
                body,
                signature,
            } => self
                .chat
                .with(|db| secure::open(db, &book, peer, &wire_id, &enc, &body, &signature))?,
        };
        if network != wire_id {
            self.chat.visible.lock().log_binding(peer);
        }
        // Only an authenticated peer can restart its parked delivery. Never
        // wake the other direction on every receipt (which would echo forever).
        let parked = self.chat.parked.lock().remove(peer);
        if parked {
            self.chat_flush(peer.into());
        }
        // An outside gateway can supply only one sealed turn. Re-enter the
        // ordinary receipt path under its independently authenticated author.
        let delivery;
        let mut ack = None;
        let (peer, route, network, wire) = match wire {
            Wire::Push(msg) if msg.action == "turn-mail" => {
                let Some(token) = msg
                    .key
                    .as_deref()
                    .filter(|s| allmystuff_peer::management::valid_id(s))
                else {
                    return Ok(());
                };
                delivery = match self.open_turn(&book, peer, &msg) {
                    Ok(data) => data,
                    Err(_) => {
                        self.next_turn(peer, network, Some(token.into()));
                        return Ok(());
                    }
                };
                let Some(r) = book.peers.get(&delivery.0) else {
                    return Ok(());
                };
                ack = Some((peer, network, token.to_owned()));
                (
                    delivery.0.as_str(),
                    r,
                    r.network.as_str(),
                    Wire::Lines {
                        lines: vec![delivery.1],
                    },
                )
            }
            Wire::Push(msg) if matches!(msg.action.as_str(), "turn-next" | "turn-drop") => {
                self.turn_request(&book, peer, msg);
                return Ok(());
            }
            wire => (peer, route, network, wire),
        };
        match wire {
            Wire::Fetch { .. } => return Ok(()),
            Wire::Push(msg) => self.pair_browser(&book, peer, network, msg),
            Wire::AppCatalog { data } => {
                if route.thread != OWN && data.len() <= 65_536 {
                    self.sink.emit(
                        "allmystuff://chat-library",
                        json!({"device":peer,"thread":route.thread,"data":data}),
                    );
                }
            }
            Wire::GameHandoff { data } => {
                if valid_handoff(&route.thread, &data) {
                    self.sink.emit(
                        "allmystuff://game-handoff",
                        json!({"device":peer,"thread":OWN,"data":data}),
                    );
                }
            }
            Wire::Play { data } => {
                if route.thread != OWN && data.len() <= 768 && data.is_ascii() {
                    self.sink.emit(
                        "allmystuff://chat-play",
                        json!({"device":peer,"thread":route.thread,"data":data}),
                    );
                }
            }
            Wire::Identity { reveal, updated } => {
                if route.thread == OWN
                    && self.fleet_role_for(network, peer).await.as_deref() == Some("owner")
                    && self
                        .chat
                        .save_identity(&book.space, peer, reveal, updated)?
                {
                    self.chat_changed("");
                }
            }
            Wire::Changes { changes } => self.receive_changes(&book, peer, route, changes)?,
            Wire::Applied { ids } => {
                if ids.len() > PAGE {
                    return Ok(());
                }
                let count = self.chat.with(|db| {
                    let tx = db.transaction()?;
                    let mut n = 0;
                    for id in ids {
                        n += tx.execute(
                            "DELETE FROM chat_queue WHERE space=? AND peer=? AND id=?",
                            params![book.space, peer, id],
                        )?;
                    }
                    tx.commit()?;
                    Ok(n)
                })?;
                if count > 0 {
                    self.chat_flush(peer.into());
                }
            }
            Wire::Saved { ids } => {
                if ids.len() > PAGE {
                    return Ok(());
                }
                let changed = self
                    .chat
                    .with(|db| sync::acknowledge_delivery(db, &book, peer, &ids))?;
                if changed {
                    self.chat_changed("");
                    self.chat_flush(peer.into());
                    if route.thread != OWN {
                        for (id, r) in &book.peers {
                            if r.thread == OWN {
                                self.chat_flush(id.clone());
                            }
                        }
                    }
                }
            }
            Wire::Lines { mut lines } => {
                if lines.len() > PAGE {
                    return Ok(());
                }
                self.chat.with(|db| {
                    lines.retain(|l| secure::valid_author(db, &book, peer, l, "").unwrap_or(false));
                    Ok(())
                })?;
                let Receipt {
                    saved,
                    wakes,
                    helpers,
                    forward,
                    threads,
                } = self
                    .chat
                    .with(|db| receive_lines(db, &book, peer, route, lines))?;
                if let Some((gateway, net, token)) = ack {
                    self.next_turn(gateway, net, Some(token));
                }
                self.notify_browsers(&book, &wakes);
                if !helpers.is_empty() {
                    // Give direct delivery and its receipt the first chance.
                    // Re-read the durable queue and route after the grace period.
                    let weak = Arc::downgrade(self);
                    crate::spawn(async move {
                        tokio::time::sleep(Duration::from_secs(2)).await;
                        if let Some(mesh) = weak.upgrade() {
                            for to in helpers {
                                mesh.chat_flush(to);
                            }
                        }
                    });
                }
                if !saved.is_empty() {
                    self.chat_background(peer.into(), network.into(), Wire::Saved { ids: saved });
                }
                // Preserve the per-thread event for older desktop clients.
                // Only one copy of the committed batch is needed per refresh.
                let mut arrivals = wakes;
                for thread in threads {
                    self.sink.emit(
                        "allmystuff://chat-update",
                        json!({"thread":thread,"arrivals":std::mem::take(&mut arrivals)}),
                    );
                }
                for other in forward {
                    if other != peer {
                        self.chat_flush(other);
                    }
                }
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const PAIR: &str = "fleet:ab";

    #[test]
    fn game_handoff_matches_browser_wire_and_stays_with_own_fleet() {
        let wire = json!({"type":"game_handoff","data":r#"{"op":"find"}"#});
        let packet: Wire = serde_json::from_value(wire.clone()).unwrap();
        let Wire::GameHandoff { ref data } = packet else {
            panic!("wrong wire type")
        };
        assert!(valid_handoff(OWN, data));
        assert!(!valid_handoff(PAIR, data));
        assert!(!valid_handoff(OWN, ""));
        assert!(!valid_handoff(OWN, "a\nb"));
        assert!(!valid_handoff(OWN, &"a".repeat(4097)));
        assert_eq!(serde_json::to_value(packet).unwrap(), wire);
    }

    pub(super) fn book(me: &str, roster: &[(&str, &str)]) -> Book {
        Book {
            me: me.into(),
            name: me.into(),
            space: format!("{me}:1"),
            displaced: HashMap::new(),
            mesh_id: None,
            peers: roster
                .iter()
                .map(|(peer, thread)| {
                    (
                        peer.to_string(),
                        Route {
                            network: format!("net-{thread}"),
                            thread: thread.to_string(),
                            name: format!("owner-{peer}"),
                        },
                    )
                })
                .collect(),
        }
    }

    pub(super) fn line(i: usize, author: &str) -> Line {
        Line {
            signature: String::new(),
            leave: false,
            card: None,
            id: format!("{i:032x}"),
            at: i as u64,
            author: author.into(),
            name: "claimed byline".into(),
            device: None,
            group: None,
            thread: PAIR.into(),
            text: format!("line {i}"),
            attachment: None,
            withdrawn: None,
            reply: None,
            relay: String::new(),
            handoff: vec![],
        }
    }

    pub(super) fn database() -> Connection {
        let db = Connection::open_in_memory().unwrap();
        setup(&db).unwrap();
        db
    }

    #[test]
    fn delivery_includes_both_fleets_and_excludes_other_fleets() {
        let a = book(
            "a",
            &[("laptop", OWN), ("b", PAIR), ("b2", PAIR), ("c", "fleet:c")],
        );
        let b = book("b", &[("a", PAIR), ("b2", OWN), ("c", "fleet:c")]);
        let mut msg = line(1, "a");
        assert!(json!(msg).get("target").is_none());
        assert_eq!(
            BTreeSet::from(["laptop".to_owned(), "b".into(), "b2".into()]),
            a.recipients(&msg).into_iter().collect()
        );
        assert!(b.validate("a", &b.peers["a"], &mut msg, None));
        assert_eq!(msg.name, "owner-a");
        assert_eq!(b.recipients(&msg), vec!["b2"]);
        msg.author = "b2".into();
        assert!(!b.validate("a", &b.peers["a"], &mut msg, None));
        msg.author = "a".into();
        msg.thread = OWN.into();
        assert!(!b.validate("a", &b.peers["a"], &mut msg, None));
    }

    #[test]
    fn returning_phone_resumes_parked_delivery_without_sending_a_message() {
        let mesh = Mesh::new(
            Arc::new(ControlClient::new().unwrap()),
            Arc::new(crate::mesh::tests::NoopSink),
        );
        let initial = book("desktop", &[("sender", PAIR)]);
        let mut db = database();
        let msg = line(1, "sender");
        store(&mut db, &initial, &msg, "sender").unwrap();
        let b = book("desktop", &[("sender", PAIR), ("phone", OWN)]);
        *mesh.chat.db.lock() = Some(db);
        // Substitute the existing delivery worker to inspect its wakeup.
        let (tx, mut wake) = tokio::sync::mpsc::channel(1);
        mesh.chat.active.lock().insert("phone".into(), tx);
        mesh.chat.parked.lock().insert("phone".into());
        mesh.chat_resume(&b, "phone", &b.peers["phone"]);
        wake.try_recv().unwrap();
        assert!(!mesh.chat.parked.lock().contains("phone"));
        mesh.chat
            .with(|db| {
                assert_eq!(pending(db, &b, "phone")?[0].id, msg.id);
                acknowledge(db, &b.space, "phone", &[msg.id])?;
                Ok(())
            })
            .unwrap();
        mesh.chat_resume(&b, "phone", &b.peers["phone"]);
        assert!(mesh
            .chat
            .with(|db| pending(db, &b, "phone"))
            .unwrap()
            .is_empty());
    }

    #[test]
    fn notifications_follow_committed_arrivals_even_after_a_newer_preview() {
        let chat = Chat::default();
        let b = book("desktop", &[("sender", PAIR), ("phone", OWN)]);
        let mut db = database();
        let mut msg = line(1, "sender");
        msg.at = now_ms();
        let mut newer = line(2, "desktop");
        newer.at = msg.at + 1;
        store(&mut db, &b, &newer, "desktop").unwrap();
        let receipt =
            receive_lines(&mut db, &b, "sender", &b.peers["sender"], vec![msg.clone()]).unwrap();
        let duplicate =
            receive_lines(&mut db, &b, "sender", &b.peers["sender"], vec![msg.clone()]).unwrap();
        assert!(duplicate.wakes.is_empty());
        let ids: Vec<_> = receipt.wakes.into_iter().map(Value::String).collect();
        *chat.db.lock() = Some(db);
        let arrivals = chat.arrivals(&b, &ids).unwrap();
        assert_eq!(arrivals[0]["id"], msg.id);
        assert!(arrivals[0].get("signature").is_none());
        assert_eq!(chat.history(&b, &json!({})).unwrap()[0]["id"], newer.id);
        assert!(chat.arrivals(&b, &[json!(newer.id)]).unwrap().is_empty());
        assert!(chat
            .arrivals(&book("other", &[("sender", PAIR)]), &ids)
            .unwrap()
            .is_empty());
    }

    #[test]
    fn offline_outbox_survives_restart_lost_ack_and_duplicate_replay() {
        let a = book("a", &[("b", PAIR), ("laptop", OWN)]);
        let b = book("b", &[("a", PAIR), ("b2", OWN)]);
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("chat.sqlite3");
        {
            let mut db = Connection::open(&path).unwrap();
            setup(&db).unwrap();
            for i in 0..PAGE + 2 {
                assert!(store(&mut db, &a, &line(i, "a"), "a").unwrap());
            }
        }
        let mut sender = Connection::open(&path).unwrap();
        let mut receiver = database();
        assert_eq!(pending(&sender, &a, "b").unwrap().len(), PAGE);
        for retry in 0..3 {
            let wire = Wire::Lines {
                lines: pending(&sender, &a, "b").unwrap(),
            };
            let Wire::Lines { lines } = serde_json::from_value(json!(wire)).unwrap() else {
                panic!()
            };
            let receipt = receive_lines(&mut receiver, &b, "a", &b.peers["a"], lines).unwrap();
            let ids = receipt.saved;
            assert_eq!(receipt.threads.is_empty(), retry == 1);
            assert_eq!(ids.len(), if retry == 2 { 2 } else { PAGE });
            if retry > 0 {
                assert!(acknowledge(&mut sender, &a.space, "b", &ids).unwrap());
                assert!(!acknowledge(&mut sender, &a.space, "b", &ids).unwrap());
            }
        }
        assert!(pending(&sender, &a, "b").unwrap().is_empty());
        assert_eq!(pending(&sender, &a, "laptop").unwrap().len(), PAGE);
        assert_eq!(pending(&receiver, &b, "b2").unwrap().len(), PAGE);
        assert_eq!(
            receiver
                .query_row("SELECT COUNT(*) FROM lines", [], |r| r.get::<_, usize>(0))
                .unwrap(),
            PAGE + 2
        );
        receiver.execute_batch("PRAGMA query_only=ON").unwrap();
        assert!(receive_lines(&mut receiver, &b, "a", &b.peers["a"], vec![line(42, "a")]).is_err());
    }

    #[test]
    fn backfill_only_to_signed_siblings_and_only_live_links() {
        let mut db = database();
        let mut a = book("a", &[("b", PAIR), ("c", "fleet:c")]);
        for i in 0..PAGE {
            store(&mut db, &a, &line(i, "a"), "a").unwrap();
        }
        catch_up(&mut db, &a, "c").unwrap();
        assert!(pending(&db, &a, "c").unwrap().is_empty());
        a.peers.insert(
            "laptop".into(),
            Route {
                thread: OWN.into(),
                name: "A".into(),
                network: "net-own".into(),
            },
        );
        catch_up(&mut db, &a, "laptop").unwrap();
        catch_up(&mut db, &a, "laptop").unwrap();
        assert_eq!(pending(&db, &a, "laptop").unwrap().len(), PAGE);
        a.peers.remove("b");
        let mut new = line(55, "a");
        new.thread = OWN.into();
        store(&mut db, &a, &new, "a").unwrap();
        assert!(pending(&db, &a, "b").unwrap().is_empty());
        assert_eq!(pending(&db, &a, "laptop").unwrap()[0].text, "line 55");
        a.space = "a:2".into();
        assert!(pending(&db, &a, "laptop").unwrap().is_empty());
    }

    #[test]
    fn group_replies_relay_without_expanding_or_forging_the_roster() {
        let a = book(
            "a",
            &[
                ("b", PAIR),
                ("b2", PAIR),
                ("c", "fleet:c"),
                ("d", "fleet:d"),
            ],
        );
        let b = book("b", &[("a", PAIR), ("b2", OWN)]);
        let c = book("c", &[("a", "fleet:c")]);
        let mut msg = line(1, "a");
        msg.thread = format!("group:a:{:032x}", 1);
        let g = Group {
            policy: None,
            host: "a".into(),
            title: "Team".into(),
            members: ["a", "b", "b2", "c"].map(str::to_string).into(),
        };
        msg.group = Some(g.clone());
        assert!(b.validate("a", &b.peers["a"], &mut msg, None));
        assert_eq!(a.recipients(&msg).len(), 3);
        let mut db = database();
        store(&mut db, &a, &msg, "a").unwrap();
        assert_eq!(
            group_of(&db, &a.space, &msg.thread).unwrap(),
            Some(g.clone())
        );
        msg.author = "b".into();
        assert_eq!(b.recipients(&msg).len(), 2);
        assert!(!a.validate("b", &a.peers["b"], &mut msg, None));
        assert!(a.validate("b", &a.peers["b"], &mut msg, Some(&g)));
        assert_eq!(a.recipients(&msg), vec!["c"]);
        assert!(c.validate("a", &c.peers["a"], &mut msg, Some(&g)));
        assert_eq!(msg.name, "owner-b");
        msg.group.as_mut().unwrap().members.insert("d".into());
        assert!(!a.validate("b", &a.peers["b"], &mut msg, Some(&g)));
        assert!(!c.validate("a", &c.peers["a"], &mut msg, Some(&g)));
    }

    #[test]
    fn identity_defaults_to_fleet_and_does_not_roll_back_on_reconnect() {
        let chat = Chat {
            db: Mutex::new(Some(database())),
            ..Default::default()
        };
        assert!(!chat.reveal("abc").unwrap());
        assert!(chat.save_identity("abc", "a", true, 10).unwrap());
        assert!(chat.reveal("abc").unwrap());
        assert!(!chat.reveal("other").unwrap());
        assert!(chat.save_identity("abc", "b", false, 12).unwrap());
        assert!(!chat.save_identity("abc", "a", true, 10).unwrap());
        assert!(!chat.reveal("abc").unwrap());
        chat.close_for_reset();
        assert!(chat.reveal("abc").is_err());
    }

    #[test]
    fn unread_counts_are_per_thread_and_include_late_arrivals_but_not_our_own_echoes() {
        let mut db = database();
        let a = book("a", &[("laptop", OWN), ("b", PAIR)]);
        let mut sibling = line(2, "laptop");
        sibling.thread = OWN.into();
        for msg in [
            line(1, "b"),
            sibling,
            line(4, "b"),
            line(6, "laptop"),
            line(7, "a"),
            line(3, "b"),
        ] {
            store(&mut db, &a, &msg, &msg.author).unwrap();
        }
        let chat = Chat {
            db: Mutex::new(Some(db)),
            ..Default::default()
        };
        let list = chat.history(&a, &json!({"reads":{(PAIR):1}})).unwrap();
        assert_eq!(list[0]["author"], "a");
        assert_eq!(list[0]["unread"], 2);
        assert_eq!(list[1]["thread"], OWN);
        assert_eq!(list[1]["unread"], 1);
        let read = chat
            .history(&a, &json!({"reads":{(PAIR):6,(OWN):2}}))
            .unwrap();
        assert!(read.as_array().unwrap().iter().all(|m| m["unread"] == 0));
        assert!(chat.history(&a, &json!({})).unwrap()[0]
            .get("unread")
            .is_none());
    }

    #[test]
    fn reads_cover_multiple_pages_without_clearing_a_racing_arrival() {
        let mut db = database();
        let a = book("a", &[("laptop", OWN), ("b", PAIR)]);
        for i in 1..=124 {
            let msg = line(i, if i == 2 { "laptop" } else { "b" });
            store(&mut db, &a, &msg, &msg.author).unwrap();
        }
        let chat = Chat {
            db: Mutex::new(Some(db)),
            ..Default::default()
        };
        let window = |after: i64| {
            chat.read_window(&a, &json!({"thread":PAIR,"after":after,"through":123}))
                .unwrap()
        };
        let page = window(0);
        assert_eq!(page["ids"].as_array().unwrap().len(), 120);
        assert_eq!(page["through"], 121);
        let last = window(121);
        assert_eq!(last["ids"], json!([line(122, "b").id, line(123, "b").id]));
        assert_eq!(last["through"], 123);
    }

    #[test]
    fn followups_allow_peer_updates_but_only_authors_change_status() {
        let mut db = database();
        let b = book("a", &[("b", PAIR)]);
        let original = line(1, "a");
        store(&mut db, &b, &original, "a").unwrap();
        let mut value = json!({});
        for (i, author, text) in [
            (2, "b", "Update · new details"),
            (3, "b", "Marked this as outdated."),
            (4, "a", "Marked this as outdated."),
            (5, "a", "Marked this as current."),
        ] {
            let mut next = line(i, author);
            next.reply = Some(original.id.clone());
            next.text = text.into();
            store(&mut db, &b, &next, author).unwrap();
            decorate_followups(&db, &b, &original, &mut value).unwrap();
            assert_eq!(value["updateId"], line(2, "b").id);
            assert_eq!(value["outdated"] == true, i == 4);
        }
    }

    #[test]
    fn history_pages_by_time_but_tracks_new_arrivals_and_real_receipts() {
        let mut db = database();
        let a = book("a", &[("laptop", OWN), ("b", PAIR)]);
        for i in (1..=61).rev() {
            store(&mut db, &a, &line(i, "a"), "a").unwrap();
        }
        let ids = [line(61, "a").id];
        acknowledge(&mut db, &a.space, "laptop", &ids).unwrap();
        let chat = Chat {
            db: Mutex::new(Some(db)),
            ..Default::default()
        };
        assert!(!chat.reveal(&a.space).unwrap());
        let list = chat.history(&a, &json!({})).unwrap();
        assert_eq!(list[0]["at"], 61);
        assert_eq!(list[0]["seq"], 61);
        let rows = chat.history(&a, &json!({"thread":PAIR})).unwrap();
        assert_eq!(rows.as_array().unwrap().len(), 60);
        assert_eq!(rows[0]["at"], 61);
        assert_eq!(rows[0]["saved"], false);
        let tail = chat
            .history(&a, &json!({"thread":PAIR,"before":rows[59]["seq"]}))
            .unwrap();
        assert_eq!(tail.as_array().unwrap().len(), 1);
        assert_eq!(tail[0]["at"], 1);
        chat.with(|db| acknowledge(db, &a.space, "b", &ids))
            .unwrap();
        assert_eq!(
            chat.history(&a, &json!({"thread":PAIR})).unwrap()[0]["saved"],
            true
        );
    }
}

//! Fleet chat protocol from the desktop node's chat.rs (AllMyStuff through PR 376 + signed group preview).
//! The browser supplies the clock, random id and scoped IndexedDB records.
//! Keep Book::validate, recipients, compose and receipt semantics in sync.
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeSet, HashMap};
use wasm_bindgen::prelude::*;

const PAGE: usize = 8;
const OWN: &str = "own";

include!("chat_model.rs");

#[derive(Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum Wire {
    Changes { changes: Vec<Change> },
    Applied { ids: Vec<String> },
    Lines { lines: Vec<Line> },
    Saved { ids: Vec<String> },
    Identity { reveal: bool, updated: u64 },
}

#[derive(Deserialize)]
struct Route {
    thread: String,
    name: String,
    #[serde(rename = "insteadOf")]
    instead_of: Option<String>,
}

#[derive(Deserialize)]
struct Book {
    me: String,
    now: u64,
    name: String,
    peers: HashMap<String, Route>,
    mesh_id: Option<String>,
}

impl Book {
    fn allowed(&self, thread: &str) -> bool {
        thread == OWN || self.peers.values().any(|r| r.thread == thread)
    }

    // An archived mesh conversation belongs to this exact pair. A sibling
    // may accept a queued reply, but only its verified route can send it.
    pub(super) fn archive_allowed(&self, thread: &str) -> bool {
        self.allowed(thread)
            || self
                .peers
                .values()
                .any(|r| r.instead_of.as_deref() == Some(thread))
            || self
                .mesh_id
                .as_deref()
                .is_some_and(|mine| allmystuff_peer::chat::counterpart(mine, thread).is_some())
    }

    fn validate(&self, from: &str, route: &Route, line: &mut Line, known: Option<&Group>) -> bool {
        if line.id.len() != 32
            || !line.id.bytes().all(|c| c.is_ascii_hexdigit())
            || !valid_attachment(line)
            || line.reply.as_ref().is_some_and(|v| {
                v == &line.id || v.len() != 32 || !v.bytes().all(|x| x.is_ascii_hexdigit())
            })
            || line.text.trim().is_empty()
            || line.text.len() > 8192
            || line.at > self.now + 300_000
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
                            || (notice(line) && policy.removed.contains(*peer)))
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

fn hex(s: &str, n: usize) -> bool {
    s.len() == n
        && s.bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}

fn portable(name: &str) -> bool {
    name.len() <= 180
        && !name.contains('/')
        && !name.is_empty()
        && !name.ends_with([' ', '.'])
        && !name
            .chars()
            .any(|c| c.is_control() || "\\:*?\"<>|".contains(c))
        && !matches!(
            name.split('.')
                .next()
                .unwrap_or("")
                .to_ascii_uppercase()
                .as_str(),
            "CON"
                | "NUL"
                | "AUX"
                | "PRN"
                | "COM1"
                | "COM2"
                | "COM3"
                | "COM4"
                | "COM5"
                | "COM6"
                | "COM7"
                | "COM8"
                | "COM9"
                | "LPT1"
                | "LPT2"
                | "LPT3"
                | "LPT4"
                | "LPT5"
                | "LPT6"
                | "LPT7"
                | "LPT8"
                | "LPT9"
        )
}

fn preview_ok(s: &str) -> bool {
    s.len() <= 8192
        && s.starts_with("/9j/")
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"+/=".contains(&b))
}

fn valid_attachment(line: &Line) -> bool {
    if line.card.as_ref().is_some_and(|c| {
        !c.valid()
            || line.attachment.is_some()
            || line.withdrawn.is_some()
            || c.device != line.author
    }) {
        return false;
    }
    match (&line.attachment, &line.withdrawn) {
        (Some(file), None) => {
            hex(&line.id, 32)
                && portable(&file.name)
                && hex(&file.sha256, 64)
                && file.size <= 9_007_199_254_740_991
                && file.preview.as_deref().is_none_or(preview_ok)
        }
        (None, Some(id)) => hex(id, 32) && id != &line.id,
        (None, None) => true,
        _ => false,
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Kind {
    Edit,
    React,
    Delete,
    Read,
    Delivered,
    Pin,
    Mute,
    Archive,
    Draft,
    Alias,
    Bookmark,
    Unread,
    Block,
}
use Kind::*;

impl Kind {
    fn public(self) -> bool {
        matches!(self, Edit | React | Delete)
    }
}
#[derive(Clone, Debug, Serialize, Deserialize)]
struct Change {
    #[serde(default, skip_serializing_if = "String::is_empty")]
    revision: String,
    kind: Kind,
    target: String,
    line: Line,
}

fn home(b: &Book, id: &str) -> bool {
    id == b.me || b.peers.get(id).is_some_and(|r| r.thread == OWN)
}
fn siblings(b: &Book) -> impl Iterator<Item = String> + '_ {
    b.peers
        .iter()
        .filter(|(_, r)| r.thread == OWN)
        .map(|(p, _)| p.clone())
}

impl Change {
    fn peers(&self, b: &Book) -> Vec<String> {
        if self.kind.public() {
            // Keep edits and reactions attributable to their originating
            // device. Fleet helpers carry messages, never edit as a sibling.
            b.recipients(&self.line)
        } else {
            siblings(b).collect()
        }
    }
    fn valid(&self, now: u64) -> bool {
        let l = &self.line;
        let v = &l.text;
        if l.id.len() != 32
            || !l.id.bytes().all(|x| x.is_ascii_hexdigit())
            || l.at > now + 300_000
            || l.thread.is_empty()
            || l.thread.len() > 512
            || l.leave
            || l.card.is_some()
            || l.attachment.is_some()
            || l.withdrawn.is_some()
            || l.reply.is_some()
            || !l.handoff.is_empty()
            || l.device.is_some()
            || l.name.len() > 512
            || l.author.len() > 256
            || (!self.kind.public() && l.group.is_some())
        {
            return false;
        }
        if matches!(
            self.kind,
            Edit | Delete | React | Read | Delivered | Bookmark
        ) {
            if self.target.len() != 32 || !self.target.bytes().all(|x| x.is_ascii_hexdigit()) {
                return false;
            }
        } else if !self.target.is_empty() {
            return false;
        }
        match self.kind {
            React => matches!(
                v.as_str(),
                "off" | "👍" | "❤️" | "😂" | "😮" | "😢" | "🙏" | "👎" | "🎉" | "🔥"
            ),
            Edit => !v.trim().is_empty() && v.len() <= 8192,
            Delete | Read => v == "1",
            Delivered => !v.is_empty() && v.len() <= 256,
            Mute | Pin => v.parse::<u64>().is_ok_and(|n| n <= 9_007_199_254_740_991),
            Draft => v.len() <= 8192,
            Alias => v.len() <= 160,
            _ => matches!(v.as_str(), "0" | "1"),
        }
    }
}

fn compose(book: &Book, args: &Value, known: Option<Group>) -> Result<Line, String> {
    let nonce = args["nonce"].as_str().ok_or("Missing message ID")?;
    let text = args["text"].as_str().unwrap_or_default().trim();
    if text.is_empty() || text.len() > 8192 {
        return Err("Enter a message up to 8 KiB".into());
    }
    let mut thread = args["thread"].as_str().unwrap_or_default().to_owned();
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
        thread = format!("group:{}:{}", book.me, nonce.to_owned());
        Some(Group {
            host: book.me.clone(),
            title: title.into(),
            members,
            policy: None,
        })
    } else if thread.starts_with("group:") {
        let g = known.ok_or("Group unavailable")?;
        if !g.members.contains(&book.me) {
            return Err("You are no longer a member".into());
        }
        if g.policy.is_none() && g.host != book.me && !book.peers.contains_key(&g.host) {
            return Err("Connect to the group host first".into());
        }
        Some(g)
    } else {
        let via_fleet = args["archived"] == true
            && thread.starts_with(crate::chat_visible::PREFIX)
            && book.archive_allowed(&thread)
            && siblings(book).next().is_some();
        if !book.allowed(&thread) && !via_fleet {
            return Err("This fleet is no longer connected".into());
        }
        None
    };
    let line = Line {
        signature: String::new(),
        leave: false,
        card: serde_json::from_value(args["card"].clone()).map_err(|_| "Invalid card")?,
        id: nonce.to_owned(),
        thread,
        at: book.now,
        author: book.me.clone(),
        name: book.name.clone(),
        device: if args["reveal"] == true {
            args["device"].as_str().map(str::to_owned)
        } else {
            None
        },
        text: text.into(),
        group,
        attachment: serde_json::from_value(args["attachment"].clone())
            .map_err(|_| "Invalid attachment")?,
        reply: args["reply"].as_str().map(str::to_owned),
        withdrawn: args["withdrawn"].as_str().map(str::to_owned),
        relay: String::new(),
        handoff: Vec::new(),
    };

    if !valid_attachment(&line) {
        return Err("Invalid attachment name or metadata".into());
    }
    Ok(line)
}

fn process(book: &Book, args: &Value) -> Result<Value, String> {
    let peer = args["peer"].as_str().unwrap_or_default();
    let known = serde_json::from_value::<Option<Group>>(args["known"].clone())
        .map_err(|e| e.to_string())?;
    let action = args["action"].as_str().ok_or("Missing operation")?;
    if action == "wire" {
        let wire: Wire = serde_json::from_value(args["wire"].clone()).map_err(|e| e.to_string())?;
        match &wire {
            Wire::Lines { lines } if lines.len() > PAGE => return Err("Invalid chat batch".into()),
            Wire::Changes { changes } if changes.len() > PAGE => {
                return Err("Invalid change batch".into())
            }
            Wire::Saved { ids } | Wire::Applied { ids } if ids.len() > PAGE => {
                return Err("Invalid receipt batch".into())
            }
            Wire::Identity { updated, .. } if *updated > book.now + 300_000 => {
                return Err("Invalid preference".into())
            }
            _ => return Ok(json!(wire)),
        }
    }
    if action == "change" {
        let mut change: Change =
            serde_json::from_value(args["change"].clone()).map_err(|e| e.to_string())?;
        if !change.valid(book.now) {
            return Ok(Value::Null);
        }
        if !peer.is_empty() {
            let r = book.peers.get(peer).ok_or("Unknown peer")?;
            if change.kind.public() {
                if (change.line.group.is_none() && r.thread != OWN && peer != change.line.author)
                    || !book.validate(peer, r, &mut change.line, known.as_ref())
                {
                    return Ok(Value::Null);
                }
            } else if r.thread != OWN || !home(book, &change.line.author) {
                return Ok(Value::Null);
            }
        }
        return Ok(json!({"recipients":change.peers(book),"change":change}));
    }
    let mut line = if action == "send" {
        compose(book, args, known.clone())?
    } else {
        serde_json::from_value::<Line>(args["line"].clone()).map_err(|e| e.to_string())?
    };
    let handoff = std::mem::take(&mut line.handoff);
    let mut helpers = vec![];
    if action == "receive" {
        let route = book.peers.get(peer).ok_or("Unknown peer")?;
        if !book.validate(peer, route, &mut line, known.as_ref()) {
            return Ok(Value::Null);
        }
        if route.thread == OWN
            && line.author == peer
            && line.withdrawn.is_none()
            && line.group.is_none()
            && line.thread != OWN
        {
            helpers = handoff
                .into_iter()
                .take(128)
                .filter(|id| {
                    if id.starts_with(crate::chat_visible::PREFIX) {
                        return *id == line.thread && !line.signature.is_empty();
                    }
                    id.len() <= 256
                        && id != &book.me
                        && book.peers.get(id).is_none_or(|r| r.thread == line.thread)
                })
                .collect();
        }
    }
    let saved = args["receipts"].as_array().is_some_and(|ids| {
        ids.iter().filter_map(Value::as_str).any(|peer| {
            let route = book.peers.get(peer);
            match &line.group {
                Some(g) if g.policy.is_none() && g.host != book.me => peer == g.host,
                Some(_) => route.is_some_and(|r| r.thread != OWN),
                None => route.is_some_and(|r| r.thread == line.thread),
            }
        })
    });
    Ok(
        json!({"helpers":helpers,"recipients":book.recipients(&line),"allowed":line.group.is_some()||book.archive_allowed(&line.thread),"line":line,"saved":saved}),
    )
}

#[wasm_bindgen]
pub fn browser_chat(book: &str, operation: &str) -> String {
    let r = serde_json::from_str::<Book>(book)
        .and_then(|b| serde_json::from_str::<Value>(operation).map(|v| (b, v)))
        .map_err(|e| e.to_string())
        .and_then(|(b, v)| process(&b, &v));
    match r {
        Ok(value) => value.to_string(),
        Err(error) => json!({"error":error}).to_string(),
    }
}

#[wasm_bindgen]
pub fn browser_chat_channel() -> String {
    allmystuff_protocol::CHANNEL_CHAT.into()
}

// Same stable fleet key and mutual confirmation code as node/src/direct.rs.
#[wasm_bindgen]
pub fn browser_connection_key(network_or_anchor: &str) -> String {
    allmystuff_peer::sharing::connection_key(network_or_anchor)
}

#[wasm_bindgen]
pub fn browser_connection_code(ticket: &str) -> String {
    allmystuff_cec_protocol::support_id_from_string(ticket)[..6].into()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn verify_route_scope_and_relay() {
        let book = Book {
            me: "me".into(),
            mesh_id: None,
            name: "Local".into(),
            now: 1234,
            peers: HashMap::from([
                (
                    "sibling".into(),
                    Route {
                        thread: "own".into(),
                        instead_of: None,
                        name: "Local".into(),
                    },
                ),
                (
                    "peer".into(),
                    Route {
                        thread: "fleet:link".into(),
                        instead_of: None,
                        name: "Studio".into(),
                    },
                ),
            ]),
        };
        let send = json!({"action":"send","thread":"own","target":"sibling","text":"test","nonce":"ab".repeat(16)});
        let mut result = process(&book, &send).unwrap();
        assert_eq!(result["recipients"], json!(["sibling"]));
        assert!(result["line"].get("target").is_none());
        let line = &mut result["line"];
        line["author"] = json!("peer");
        let mut op = json!({"action":"receive","peer":"peer","line":line});
        assert_eq!(process(&book, &op).unwrap(), Value::Null);
        op["line"]["thread"] = json!("fleet:link");
        let received = process(&book, &op).unwrap();
        assert_eq!(received["line"]["name"], "Studio");
        assert_eq!(received["recipients"], json!(["sibling"]));
        op["line"]["author"] = json!("sibling");
        assert_eq!(process(&book, &op).unwrap(), Value::Null);
    }
}

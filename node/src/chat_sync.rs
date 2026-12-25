//! Conversation changes are separate from message history. Keep only the
//! winning revision for each field, with a durable outbox for offline peers.
//! Private fields never take a group or a public mesh route.
use super::*;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(super) enum Kind {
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
    fn key(self) -> &'static str {
        match self {
            Edit => "edit",
            React => "react",
            Delete => "delete",
            Read => "read",
            Delivered => "delivered",
            Pin => "pin",
            Mute => "mute",
            Archive => "archive",
            Draft => "draft",
            Alias => "alias",
            Bookmark => "bookmark",
            Unread => "unread",
            Block => "block",
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub(super) struct Change {
    // Lets helpers relay the current text without retaining the superseded
    // plaintext or assuming the sender's identity.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    revision: String,
    kind: Kind,
    target: String,
    line: Line,
}

pub(super) fn setup(db: &Connection) -> rusqlite::Result<()> {
    db.execute_batch(
    "CREATE TABLE IF NOT EXISTS chat_changes(
        space TEXT, thread TEXT, kind TEXT, target TEXT, actor TEXT, stamp INTEGER, id TEXT, body TEXT,
        PRIMARY KEY(space,thread,kind,target,actor), UNIQUE(space,id));
     CREATE INDEX IF NOT EXISTS chat_target ON chat_changes(space,thread,target);
     CREATE TABLE IF NOT EXISTS chat_queue(space TEXT,peer TEXT,id TEXT,PRIMARY KEY(space,peer,id));
     CREATE INDEX IF NOT EXISTS chat_revisions ON chat_queue(space,id);
     CREATE TABLE IF NOT EXISTS chat_cursor(space TEXT,peer TEXT,through INTEGER,PRIMARY KEY(space,peer));
     CREATE INDEX IF NOT EXISTS chat_deliveries ON delivery(space,id,peer);
     CREATE VIRTUAL TABLE IF NOT EXISTS chat_search USING fts5(content,tokenize='unicode61 remove_diacritics 2');
     CREATE TRIGGER IF NOT EXISTS chat_index AFTER INSERT ON lines BEGIN
       INSERT INTO chat_search(rowid,content) VALUES(new.rowid,json_extract(new.body,'$.text')||' '||coalesce(json_extract(new.body,'$.attachment.name'),''));
     END;
     CREATE TRIGGER IF NOT EXISTS chat_reindex AFTER UPDATE OF body ON lines BEGIN
       UPDATE chat_search SET content=json_extract(new.body,'$.text')||' '||coalesce(json_extract(new.body,'$.attachment.name'),'') WHERE rowid=new.rowid;
     END;
     CREATE TRIGGER IF NOT EXISTS chat_unindex AFTER DELETE ON lines BEGIN
       DELETE FROM chat_search WHERE rowid=old.rowid;
     END;")?;
    db.execute("INSERT INTO chat_search(rowid,content)
        SELECT rowid,json_extract(body,'$.text')||' '||coalesce(json_extract(body,'$.attachment.name'),'')
        FROM lines WHERE rowid>coalesce((SELECT max(rowid) FROM chat_search),0)",[])?;
    Ok(())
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
    fn valid(&self) -> bool {
        let l = &self.line;
        let v = &l.text;
        if l.id.len() != 32
            || !l.id.bytes().all(|x| x.is_ascii_hexdigit())
            || l.at > now_ms() + 300_000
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

pub(super) fn setting(
    db: &Connection,
    space: &str,
    thread: &str,
    kind: &str,
) -> rusqlite::Result<String> {
    Ok(db
        .query_row(
            "SELECT json_extract(body,'$.line.text') FROM chat_changes
        WHERE space=? AND thread=? AND kind=? AND target='' AND actor=''",
            params![space, thread, kind],
            |r| r.get(0),
        )
        .optional()?
        .unwrap_or_default())
}
pub(super) fn quiet(db: &Connection, space: &str, thread: &str) -> rusqlite::Result<bool> {
    Ok(setting(db, space, thread, "mute")?
        .parse::<u64>()
        .unwrap_or(0)
        > now_ms()
        || setting(db, space, thread, "block")? == "1")
}
pub(super) fn has(
    db: &Connection,
    space: &str,
    thread: &str,
    kind: &str,
    id: &str,
) -> rusqlite::Result<bool> {
    db.query_row("SELECT EXISTS(SELECT 1 FROM chat_changes WHERE space=? AND thread=? AND kind=? AND target=?)",params![space,thread,kind,id],|r|r.get(0))
}

fn apply(db: &Connection, b: &Book, change: &Change, from: &str) -> anyhow::Result<bool> {
    let l = &change.line;
    let kind = change.kind;
    let target = &change.target;
    anyhow::ensure!(change.valid(), "Invalid Chat change");
    if db.query_row(
        "SELECT EXISTS(SELECT 1 FROM chat_changes WHERE space=? AND id=?)",
        params![b.space, l.id],
        |r| r.get::<_, bool>(0),
    )? {
        return Ok(false);
    }
    let actor = if kind.public() { l.author.as_str() } else { "" };
    let slot = params![b.space, l.thread, kind.key(), target, actor];
    let prev: Option<(u64, String)> = db.query_row("SELECT stamp,id FROM chat_changes WHERE space=? AND thread=? AND kind=? AND target=? AND actor=?",slot,|r|Ok((r.get(0)?,r.get(1)?))).optional()?;
    if let Some((t, id)) = prev {
        if (t, &id) >= (l.at, &l.id) || matches!(kind, Read | Delete | Delivered) {
            return Ok(false);
        }
        db.execute(
            "DELETE FROM chat_queue WHERE space=? AND id=?",
            params![b.space, id],
        )?;
    }
    if kind.public() {
        let original = visible_line(db, &b.space, target)?
            .ok_or_else(|| anyhow::anyhow!("Message unavailable"))?;
        anyhow::ensure!(
            original.thread == l.thread && original.group == l.group,
            "Wrong conversation"
        );
        if matches!(kind, Edit | Delete) {
            anyhow::ensure!(
                original.author == l.author && original.attachment.is_none(),
                "Only the author can change text"
            );
            if kind == Edit && has(db, &b.space, &l.thread, "delete", target)? {
                return Ok(false);
            }
            let body = if kind == Delete {
                "Message deleted"
            } else {
                &l.text
            };
            let mut updated = original;
            updated.text = body.into();
            if kind == Delete {
                updated.card = None;
            }
            updated.signature.clone_from(&change.revision);
            if !l.signature.is_empty()
                && (updated.signature.is_empty()
                    || !secure::valid_author(db, b, from, &updated, "")?)
            {
                return Ok(false);
            }
            db.execute(
                "UPDATE lines SET body=?1 WHERE space=?2 AND id=?3",
                params![serde_json::to_string(&updated)?, b.space, target],
            )?;
            if kind == Delete {
                // An older pending edit must never republish the deleted text.
                db.execute("DELETE FROM chat_queue WHERE space=?1 AND id IN (SELECT id FROM chat_changes WHERE space=?1 AND thread=?2 AND target=?3 AND kind='edit')",params![b.space,l.thread,target])?;
                db.execute("DELETE FROM chat_changes WHERE space=? AND thread=? AND target=? AND kind='edit'",params![b.space,l.thread,target])?;
            }
        }
    }
    db.execute("INSERT OR REPLACE INTO chat_changes(space,thread,kind,target,actor,stamp,id,body) VALUES(?,?,?,?,?,?,?,?)",
        params![b.space,l.thread,kind.key(),target,actor,l.at,l.id,serde_json::to_string(change)?])?;
    if matches!(kind, Delivered | Delete) && l.thread.starts_with(allmystuff_peer::chat::PREFIX) {
        db.execute(
            "DELETE FROM delivery WHERE space=? AND peer=? AND id=?",
            params![b.space, l.thread, target],
        )?;
    }
    for peer in change.peers(b) {
        if peer != from && peer != l.author {
            db.execute(
                "INSERT OR IGNORE INTO chat_queue VALUES(?,?,?)",
                params![b.space, peer, l.id],
            )?;
        }
    }
    Ok(true)
}

fn local(
    db: &Connection,
    b: &Book,
    kind: Kind,
    thread: &str,
    target: &str,
    value: &str,
) -> anyhow::Result<Change> {
    let group = if kind.public() {
        group_of(db, &b.space, thread)?
    } else {
        None
    };
    let prior:u64=db.query_row("SELECT coalesce(max(stamp),0) FROM chat_changes WHERE space=? AND thread=? AND kind=? AND target=?",
        params![b.space,thread,kind.key(),target],|r|r.get(0))?;
    let mut change = Change {
        revision: String::new(),
        kind,
        target: target.into(),
        line: Line {
            card: None,
            signature: String::new(),
            leave: false,
            id: new_id().map_err(anyhow::Error::msg)?,
            thread: thread.into(),
            at: now_ms().max(prior + 1),
            author: b.me.clone(),
            name: b.name.clone(),
            device: None,
            text: value.into(),
            group,
            attachment: None,
            withdrawn: None,
            reply: None,
            relay: String::new(),
            handoff: vec![],
        },
    };
    if matches!(kind, Edit | Delete) {
        if let Some(mut original) = visible_line(db, &b.space, target)?.filter(|m| m.author == b.me)
        {
            original.text = if kind == Delete {
                "Message deleted".into()
            } else {
                value.to_owned()
            };
            if kind == Delete {
                original.card = None;
            }
            secure::sign_line(db, b, &mut original, "")?;
            change.revision = original.signature;
        }
    }
    secure::sign_line(
        db,
        b,
        &mut change.line,
        &format!("{}:{}", kind.key(), target),
    )?;
    Ok(change)
}

fn receive(
    db: &mut Connection,
    b: &Book,
    peer: &str,
    r: &Route,
    changes: Vec<Change>,
) -> anyhow::Result<(Vec<String>, BTreeSet<String>)> {
    let tx = db.transaction()?;
    let mut saved = vec![];
    let mut wake = BTreeSet::new();
    for mut c in changes {
        if !c.valid() {
            continue;
        }
        if c.kind.public() {
            let known = group_of(&tx, &b.space, &c.line.thread)?;
            if c.line.group.is_none() && r.thread != OWN && peer != c.line.author {
                continue;
            }
            if c.line.group.as_ref().is_some_and(|g| g.policy.is_some())
                && (known != c.line.group
                    || !groups::validate(&tx, b, peer, &c.line, known.as_ref())?
                    || !groups::participates(&tx, b, &c.line.thread, &c.line.author)?
                    || !groups::participates(&tx, b, &c.line.thread, peer)?
                    || !groups::participates(&tx, b, &c.line.thread, &b.me)?)
            {
                continue;
            }
            if !b.validate(peer, r, &mut c.line, known.as_ref()) {
                continue;
            }
            let Some(original) = visible_line(&tx, &b.space, &c.target)? else {
                continue;
            };
            if original.thread != c.line.thread
                || original.group != c.line.group
                || (matches!(c.kind, Edit | Delete)
                    && (original.author != c.line.author || original.attachment.is_some()))
            {
                continue;
            }
        } else if r.thread != OWN || !home(b, &c.line.author) {
            continue;
        }
        if apply(&tx, b, &c, peer)? {
            if c.kind == Delivered {
                // A distinct, verified fleet device may already have completed
                // this exact destination's delivery while we were offline.
                tx.execute(
                    "UPDATE delivery SET done=1 WHERE space=?1 AND id=?2 AND peer=?3 AND EXISTS
                    (SELECT 1 FROM lines WHERE space=?1 AND id=?2 AND thread=?4)",
                    params![b.space, c.target, c.line.text, c.line.thread],
                )?;
            }
            wake.extend(c.peers(b));
        }
        saved.push(c.line.id);
    }
    tx.commit()?;
    Ok((saved, wake))
}

pub(super) fn backfill(db: &Connection, b: &Book, peer: &str) -> anyhow::Result<()> {
    let through: i64 = db
        .query_row(
            "SELECT through FROM chat_cursor WHERE space=? AND peer=?",
            params![b.space, peer],
            |r| r.get(0),
        )
        .optional()?
        .unwrap_or(0);
    let last: i64 = db.query_row("SELECT coalesce(max(rowid),0) FROM chat_changes", [], |r| {
        r.get(0)
    })?;
    if last > through {
        db.execute("INSERT OR IGNORE INTO chat_queue SELECT space,?1,id FROM chat_changes
            WHERE space=?2 AND rowid>?3 AND json_extract(body,'$.line.author')<>?1 AND json_extract(body,'$.line.group') IS NULL",
            params![peer,b.space,through])?;
        db.execute(
            "INSERT OR REPLACE INTO chat_cursor VALUES(?,?,?)",
            params![b.space, peer, last],
        )?;
    }
    Ok(())
}

pub(super) fn page(db: &Connection, b: &Book, peer: &str) -> anyhow::Result<Vec<Change>> {
    let mut q=db.prepare_cached("SELECT c.body FROM chat_queue q JOIN chat_changes c ON c.space=q.space AND c.id=q.id WHERE q.space=? AND q.peer=? ORDER BY q.rowid")?;
    let mut result = vec![];
    for row in q.query_map(params![b.space, peer], |r| r.get::<_, String>(0))? {
        let mut c: Change = serde_json::from_str(&row?)?;
        if c.line.author == b.me && c.line.signature.is_empty() {
            secure::sign_line(
                db,
                b,
                &mut c.line,
                &format!("{}:{}", c.kind.key(), c.target),
            )?;
        }
        if groups::active(db, b, peer, &c.line)? && c.peers(b).iter().any(|p| p == peer) {
            result.push(c);
        }
        if result.len() >= PAGE {
            break;
        }
    }
    Ok(result)
}

pub(super) fn acknowledge_delivery(
    db: &mut Connection,
    b: &Book,
    peer: &str,
    ids: &[String],
) -> anyhow::Result<bool> {
    let tx = db.transaction()?;
    let mut changed = false;
    for id in ids {
        if tx.execute(
            "UPDATE delivery SET done=1 WHERE space=? AND peer=? AND id=? AND done=0",
            params![b.space, peer, id],
        )? == 0
        {
            continue;
        }
        changed = true;
        if home(b, peer) {
            continue;
        }
        if let Some(l) = visible_line(&tx, &b.space, id)? {
            if l.group.is_none()
                && home(b, &l.author)
                && b.peers.get(peer).is_some_and(|r| r.thread == l.thread)
            {
                let c = local(&tx, b, Delivered, &l.thread, id, peer)?;
                apply(&tx, b, &c, &b.me)?;
            }
        }
    }
    tx.commit()?;
    Ok(changed)
}

pub(super) fn decorate(db: &Connection, b: &Book, l: &Line, v: &mut Value) -> anyhow::Result<()> {
    let mut q=db.prepare_cached("SELECT kind,actor,json_extract(body,'$.line.text') FROM chat_changes WHERE space=? AND thread=? AND target=?")?;
    let mut reactions = vec![];
    let mut rows = q.query(params![b.space, l.thread, l.id])?;
    while let Some(row) = rows.next()? {
        let kind: String = row.get(0)?;
        let value: String = row.get(2)?;
        match kind.as_str() {
            "edit" => v["edited"] = json!(true),
            "delete" => v["deleted"] = json!(true),
            "read" => v["seen"] = json!(true),
            "react" if value != "off" => {
                reactions.push(json!({"author":row.get::<_,String>(1)?,"emoji":value}))
            }
            "bookmark" => v["bookmarked"] = json!(value == "1"),
            "delivered" if home(b, &l.author) => v["saved"] = json!(true),
            _ => {}
        }
    }
    if !reactions.is_empty() && v["deleted"] != true {
        v["reactions"] = json!(reactions);
    }
    if let Some(reply) = &l.reply {
        if let Some(prev) = visible_line(db, &b.space, reply)? {
            if prev.thread == l.thread && !has(db, &b.space, &l.thread, "delete", reply)? {
                v["quote"] = json!({"name":prev.name,"author":prev.author,"text":prev.text.chars().take(180).collect::<String>()});
            }
        }
    }
    Ok(())
}

pub(super) fn preferences(db: &Connection, b: &Book) -> anyhow::Result<Value> {
    let mut fields = json!({});
    let mut q=db.prepare_cached("SELECT thread,kind,json_extract(body,'$.line.text') FROM chat_changes WHERE space=? AND target=''")?;
    let mut rows = q.query([&b.space])?;
    while let Some(r) = rows.next()? {
        let key: String = r.get(0)?;
        let field: String = r.get(1)?;
        fields[key][field] = json!(r.get::<_, String>(2)?);
    }
    Ok(fields)
}

fn search(db: &Connection, b: &Book, args: &Value) -> anyhow::Result<Value> {
    let term = args["query"].as_str().unwrap_or_default().trim();
    let thread = args["thread"].as_str();
    let saved = args["saved"].as_bool().unwrap_or(false);
    let from = args["before"].as_i64().unwrap_or(i64::MAX);
    anyhow::ensure!(term.len() <= 512, "Use a shorter search");
    let words = term
        .split_whitespace()
        .take(12)
        .map(|w| format!("\"{}\"*", w.replace('"', "\"\"")))
        .collect::<Vec<_>>()
        .join(" AND ");
    let mut results = vec![];
    let source = if saved {
        "JOIN chat_changes c ON l.space=c.space AND l.thread=c.thread AND l.id=c.target AND c.kind='bookmark' AND json_extract(c.body,'$.line.text')='1'"
    } else {
        "JOIN chat_search s ON l.rowid=s.rowid AND chat_search MATCH ?4"
    };
    let mut stmt=db.prepare(&format!("SELECT l.rowid,l.body FROM lines l {source} WHERE l.space=?1 AND (?2 IS NULL OR l.thread=?2) AND l.rowid<?3 ORDER BY l.rowid DESC"))?;
    if !saved && words.is_empty() {
        return Ok(json!([]));
    }
    let mut rows = if saved {
        stmt.query(params![b.space, thread, from])?
    } else {
        stmt.query(params![b.space, thread, from, words])?
    };
    while let Some(row) = rows.next()? {
        let line: Line = serde_json::from_str(&row.get::<_, String>(1)?)?;
        if line.withdrawn.is_some()
            || (line.group.is_none() && !b.archive_allowed(&line.thread))
            || has(db, &b.space, &line.thread, "delete", &line.id)?
            || (line.attachment.is_some() && attachments::removed(db, &b.space, &line)?)
        {
            continue;
        }
        results.push(json!({"seq":row.get::<_,i64>(0)?,"id":line.id,"thread":line.thread,"name":line.name,"author":line.author,"text":line.text.chars().take(240).collect::<String>(),"at":line.at}));
        if results.len() == 40 {
            break;
        }
    }
    Ok(json!(results))
}

impl Mesh {
    pub(super) fn change_action(self: &Arc<Self>, b: &Book, args: &Value) -> Result<Value, String> {
        if args["action"] == "search" {
            return self.chat.with(|db| search(db, b, args));
        }
        let kind: Kind =
            serde_json::from_value(args["kind"].clone()).map_err(|_| "Unknown Chat setting")?;
        if kind == Delivered {
            return Err("Reserved Chat operation".into());
        }
        let thread = args["thread"].as_str().ok_or("Choose a chat")?;
        let value = args["value"].as_str().unwrap_or("1");
        let wake = self.chat.with(|db| {
            let tx = db.transaction()?;
            anyhow::ensure!(
                b.archive_allowed(thread) || group_of(&tx, &b.space, thread)?.is_some(),
                "Conversation unavailable"
            );
            let ids = if kind == Read {
                args["ids"]
                    .as_array()
                    .ok_or_else(|| anyhow::anyhow!("Missing messages"))?
                    .iter()
                    .take(120)
                    .filter_map(Value::as_str)
                    .collect::<Vec<_>>()
            } else {
                vec![args["id"].as_str().unwrap_or_default()]
            };
            let mut wake = BTreeSet::new();
            for id in ids {
                if !id.is_empty() {
                    let Some(original) = visible_line(&tx, &b.space, id)? else {
                        continue;
                    };
                    anyhow::ensure!(original.thread == thread, "Wrong conversation");
                    if kind == Read
                        && (home(b, &original.author) && thread != OWN
                            || original.author == b.me
                            || has(&tx, &b.space, thread, "read", id)?)
                    {
                        continue;
                    }
                }
                if kind.public() && thread.starts_with("group:") {
                    anyhow::ensure!(
                        groups::participates(&tx, b, thread, &b.me)?,
                        "You left this group"
                    );
                }
                let c = local(&tx, b, kind, thread, id, value)?;
                if apply(&tx, b, &c, &b.me)? {
                    wake.extend(c.peers(b));
                }
            }
            tx.commit()?;
            Ok(wake)
        })?;
        self.chat_changed("");
        for peer in wake {
            self.chat_flush(peer);
        }
        Ok(json!(true))
    }

    pub(super) fn receive_changes(
        self: &Arc<Self>,
        b: &Book,
        peer: &str,
        r: &Route,
        mut changes: Vec<Change>,
    ) -> Result<(), String> {
        if changes.len() > PAGE {
            return Ok(());
        }
        self.chat.with(|db| {
            changes.retain(|c| {
                secure::valid_author(
                    db,
                    b,
                    peer,
                    &c.line,
                    &format!("{}:{}", c.kind.key(), c.target),
                )
                .unwrap_or(false)
            });
            Ok(())
        })?;
        let (ids, wake) = self.chat.with(|db| receive(db, b, peer, r, changes))?;
        if !ids.is_empty() {
            self.chat_background(peer.into(), r.network.clone(), Wire::Applied { ids });
            self.chat_changed("");
        }
        for other in wake {
            if other != peer {
                self.chat_flush(other);
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::super::tests::{book, database, line};
    use super::*;
    const PAIR: &str = "fleet:ab";

    #[tokio::test]
    async fn chat_api_roundtrip_survives_closing_the_archive() {
        let tmp = tempfile::tempdir().unwrap();
        let file = tmp.path().join("chat.sqlite3");
        let open = || {
            let db = Connection::open(&file).unwrap();
            super::super::setup(&db).unwrap();
            db
        };
        let me = "a".repeat(52);
        let mut mesh = Mesh::new(
            Arc::new(ControlClient::new().unwrap()),
            Arc::new(crate::mesh::tests::NoopSink),
        );
        let m = Arc::get_mut(&mut mesh).unwrap();
        m.ownership = Arc::new(Ownership::memory());
        m.ownership.start_fleet(&me, "PC", "Studio").unwrap();
        m.shares = Arc::new(Shares::load_at(None));
        *m.chat.db.lock() = Some(open());
        m.state.lock().session = Some(Session::new(me.as_str()));
        let history = json!({"action":"history","thread":"own"});
        mesh.chat_action(&json!({"action":"send","thread":"own","text":"First"}))
            .await
            .unwrap();
        let id = mesh.chat_action(&history).await.unwrap()["lines"][0]["id"].clone();
        let update = |kind: &str, value: &str| json!({"action":"change","kind":kind,"value":value,"thread":"own","id":id});
        mesh.chat_action(&update("edit", "Edited first"))
            .await
            .unwrap();
        mesh.chat_action(&update("react", "👍")).await.unwrap();
        mesh.chat_action(&update("bookmark", "1")).await.unwrap();
        mesh.chat_action(
            &json!({"action":"change","kind":"draft","value":"Unsent","thread":"own"}),
        )
        .await
        .unwrap();
        drop(mesh.chat.db.lock().take());
        *mesh.chat.db.lock() = Some(open());
        let list = mesh
            .chat_action(&json!({"action":"list","reads":{}}))
            .await
            .unwrap();
        assert_eq!(list["preferences"]["own"]["draft"], "Unsent");
        let item = &list["lines"][0];
        assert_eq!(item["edited"], true);
        assert_eq!(item["reactions"][0]["emoji"], "👍");
        assert_eq!(item["bookmarked"], true);
        let saved = json!({"action":"search","saved":true});
        assert_eq!(
            mesh.chat_action(&saved).await.unwrap()[0]["text"],
            "Edited first"
        );
        mesh.chat_action(&json!({"action":"send","thread":"own","text":"Response","reply":id}))
            .await
            .unwrap();
        let messages = mesh.chat_action(&history).await.unwrap();
        assert!(messages["lines"]
            .as_array()
            .unwrap()
            .iter()
            .any(|l| l["quote"]["text"] == "Edited first"));
        mesh.chat_action(&update("delete", "1")).await.unwrap();
        assert_eq!(mesh.chat_action(&saved).await.unwrap(), json!([]));
        let messages = mesh.chat_action(&history).await.unwrap();
        assert!(messages["lines"]
            .as_array()
            .unwrap()
            .iter()
            .all(|l| l["quote"].is_null()));
        let mut card = json!({"action":"send","thread":"own","text":"Terminal","card":{"device":"b".repeat(52),"kind":"terminal","item":"","title":"Studio"}});
        assert!(mesh.chat_action(&card).await.is_err());
        card["card"]["device"] = json!(me);
        mesh.chat_action(&card).await.unwrap();
        let resources = mesh
            .chat_action(&json!({"action":"library","thread":"own","tab":"Resources"}))
            .await
            .unwrap();
        assert_eq!(resources[0]["card"], card["card"]);
        assert!(resources[0].get("signature").is_none());
    }
    #[test]
    fn mesh_reply_survives_missing_route_reconnect_and_lost_receipt() -> anyhow::Result<()> {
        use allmystuff_peer::chat::{attest_relay, pair, proof};
        let ours = proof("home", "phone").key;
        let theirs = proof("away", "remote").key;
        let thread = pair(&ours, &theirs);
        let mut phone = book("phone", &[("desk", OWN)]);
        phone.mesh_id = Some(ours.clone());
        let mut desk = book(
            "desk",
            &[("phone", OWN), ("remote", &thread), ("other", "fleet:x")],
        );
        desk.mesh_id = Some(ours);
        let mut remote = book("remote", &[("desk", &thread)]);
        remote.mesh_id = Some(theirs);
        let (mut p, mut d, mut r) = (database(), database(), database());
        // Introduce keys only across actual links. Neither endpoint knows
        // the other's device ID, route or signing key.
        for (db, b, dst, receiver) in [
            (&p, &phone, &d, &desk),
            (&d, &desk, &p, &phone),
            (&r, &remote, &d, &desk),
            (&d, &desk, &r, &remote),
        ] {
            let super::super::secure::Packet::ChatKeyV2 { public, proof, .. } =
                secure::hello(db, b, false)?
            else {
                unreachable!()
            };
            secure::accept(dst, receiver, &b.me, public, &proof)?;
        }
        assert!(!can_relay_reply(&p, &phone, &thread)?);
        let mut first = line(1, "remote");
        first.thread = thread.clone();
        store(&mut r, &remote, &first, "remote")?;
        let incoming = pending(&r, &remote, "desk")?;
        assert!(secure::valid_author(&d, &desk, "remote", &incoming[0], "")?);
        receive_lines(&mut d, &desk, "remote", &desk.peers["remote"], incoming)?;
        let copy = pending(&d, &desk, "phone")?;
        assert!(secure::valid_author(&p, &phone, "desk", &copy[0], "")?);
        receive_lines(&mut p, &phone, "desk", &phone.peers["desk"], copy)?;
        assert!(can_relay_reply(&p, &phone, &thread)?);
        let mut reply = line(2, "phone");
        reply.thread = thread.clone();
        reply.reply = Some(first.id);
        store(&mut p, &phone, &reply, "phone")?;
        let handoff = pending(&p, &phone, "desk")?;
        assert_eq!(handoff[0].handoff, std::slice::from_ref(&thread));
        assert!(secure::valid_author(&d, &desk, "phone", &handoff[0], "")?);
        let route = desk.peers.remove("remote").unwrap();
        let receipt = receive_lines(&mut d, &desk, "phone", &desk.peers["phone"], handoff)?;
        assert!(receipt.helpers.is_empty());
        acknowledge_delivery(&mut p, &phone, "desk", &receipt.saved)?;
        assert!(!has(&p, &phone.space, &thread, "delivered", &reply.id)?);
        assert!(pending(&d, &desk, "other")?.is_empty());
        desk.peers.insert("remote".into(), route);
        let mut msg = pending(&d, &desk, "remote")?.remove(0);
        assert_eq!(msg.author, "phone");
        assert!(!secure::valid_author(&r, &remote, "desk", &msg, "")?);
        msg.relay = attest_relay("different fleet", "desk", &msg.signature);
        assert!(!secure::valid_author(&r, &remote, "desk", &msg, "")?);
        msg.relay = attest_relay("home", "desk", &msg.signature);
        assert!(secure::valid_author(&r, &remote, "desk", &msg, "")?);
        let mut altered = msg.clone();
        altered.text.push('!');
        assert!(!secure::valid_author(&r, &remote, "desk", &altered, "")?);
        for duplicate in [false, true] {
            let receipt = receive_lines(
                &mut r,
                &remote,
                "desk",
                &remote.peers["desk"],
                vec![msg.clone()],
            )?;
            assert_eq!(receipt.threads.is_empty(), duplicate);
            if duplicate {
                acknowledge_delivery(&mut d, &desk, "remote", &receipt.saved)?;
            }
        }
        assert!(visible_line(&r, &remote.space, &reply.id)?
            .unwrap()
            .relay
            .is_empty());
        let updates = page(&d, &desk, "phone")?;
        receive(&mut p, &phone, "desk", &phone.peers["desk"], updates)?;
        assert!(has(&p, &phone.space, &thread, "delivered", &reply.id)?);
        assert!(pending(&d, &desk, "remote")?.is_empty());
        Ok(())
    }

    #[test]
    fn game_turns_cross_both_fleet_archives_without_simultaneous_phones() -> anyhow::Result<()> {
        let phone = book("phone", &[("pc", OWN), ("other", PAIR), ("mac", PAIR)]);
        let pc = book(
            "pc",
            &[
                ("phone", OWN),
                ("other", PAIR),
                ("mac", PAIR),
                ("eve", "fleet:e"),
            ],
        );
        let mac = book("mac", &[("other", OWN), ("phone", PAIR), ("pc", PAIR)]);
        let other = book("other", &[("mac", OWN), ("phone", PAIR), ("pc", PAIR)]);
        let (mut a, mut b, mut c, mut d) = (database(), database(), database(), database());
        // These are established direct links. Pin known authors before play
        // exactly as for any other authenticated Chat delivery.
        let peers = [(&a, &phone), (&b, &pc), (&c, &mac), (&d, &other)];
        for (db, sender) in peers {
            let super::super::secure::Packet::ChatKeyV2 { public, proof, .. } =
                secure::hello(db, sender, false)?
            else {
                unreachable!()
            };
            for (archive, receiver) in peers {
                if receiver.me != sender.me {
                    secure::accept(archive, receiver, &sender.me, public.clone(), &proof)?;
                }
            }
        }
        // Deliver only one hop, then take the sender offline. Never connect
        // either phone to the other fleet. The PCs run no game code.
        fn hop(
            src: &mut Connection,
            from: &Book,
            dst: &mut Connection,
            to: &Book,
            id: &str,
        ) -> anyhow::Result<()> {
            let batch = pending(src, from, &to.me)?
                .into_iter()
                .filter(|m| m.id == id)
                .collect::<Vec<_>>();
            assert_eq!(batch.len(), 1);
            assert!(secure::valid_author(dst, to, &from.me, &batch[0], "")?);
            let receipt = receive_lines(dst, to, &from.me, &to.peers[&from.me], batch.clone())?;
            assert_eq!(receipt.saved.len(), 1);
            assert!(
                receive_lines(dst, to, &from.me, &to.peers[&from.me], batch)?
                    .threads
                    .is_empty()
            );
            acknowledge_delivery(src, from, &to.me, &receipt.saved)?;
            Ok(())
        }
        let mut first = line(1, "phone");
        first.at = now_ms();
        let game = "0123456789abcdef0123456789abcdef";
        let turn = |number, id, previous, data: Vec<u8>| {
            let body = json!({"id":id,"previous":previous,"number":number,"done":false,
                "app":"ams.examples.last-light","version":"1.0.0","data":data});
            format!("Game move · Last Light\nAMS-turn/1 {game}\n{body}")
        };
        first.text = turn(1, game, "", vec![2]);
        store(&mut a, &phone, &first, "phone")?;
        hop(&mut a, &phone, &mut b, &pc, &first.id)?;
        hop(&mut b, &pc, &mut c, &mac, &first.id)?;
        assert!(visible_line(&d, &other.space, &first.id)?.is_none());
        hop(&mut c, &mac, &mut d, &other, &first.id)?;
        assert_eq!(
            visible_line(&d, &other.space, &first.id)?.unwrap().text,
            first.text
        );
        let mut reply = line(2, "other");
        reply.at = now_ms();
        reply.text = turn(2, "abcdef0123456789abcdef0123456789", game, vec![2, 1]);
        store(&mut d, &other, &reply, "other")?;
        hop(&mut d, &other, &mut c, &mac, &reply.id)?;
        hop(&mut c, &mac, &mut b, &pc, &reply.id)?;
        assert!(pending(&b, &pc, "eve")?.is_empty());
        hop(&mut b, &pc, &mut a, &phone, &reply.id)?;
        let received = visible_line(&a, &phone.space, &reply.id)?.unwrap();
        assert_eq!(received.author, "other");
        assert_eq!(received.text, reply.text);
        // Reopening a card uses local, thread-scoped archive search.
        for (db, owner) in [(&a, &phone), (&b, &pc), (&c, &mac), (&d, &other)] {
            let hits = search(db, owner, &json!({"query":game,"thread":PAIR}))?;
            assert_eq!(hits.as_array().unwrap().len(), 2);
        }
        Ok(())
    }

    #[test]
    fn laptop_can_close_after_sync_and_receive_the_real_receipt_later() {
        let laptop = book("lap", &[("server", OWN), ("bob", PAIR)]);
        let mut server = book("server", &[("lap", OWN), ("bob", PAIR), ("eve", "fleet:e")]);
        let bob = book(
            "bob",
            &[("lap", PAIR), ("server", PAIR), ("eve", "fleet:e")],
        );
        let (mut a, mut s, mut b) = (database(), database(), database());
        let mut m = line(1, "lap");
        m.at = now_ms();
        store(&mut a, &laptop, &m, "lap").unwrap();
        let batch = pending(&a, &laptop, "server").unwrap();
        assert_eq!(batch[0].handoff, ["bob"]);
        let receipt = receive_lines(&mut s, &server, "lap", &server.peers["lap"], batch).unwrap();
        assert!(receipt.helpers.contains("bob"));
        acknowledge_delivery(&mut a, &laptop, "server", &receipt.saved).unwrap();
        assert!(!has(&a, &laptop.space, PAIR, "delivered", &m.id).unwrap());
        assert!(pending(&s, &server, "eve").unwrap().is_empty());
        let batch = pending(&s, &server, "bob").unwrap();
        assert_eq!(batch.len(), 1);
        assert!(batch[0].handoff.is_empty());
        assert!(
            receive_lines(&mut b, &bob, "eve", &bob.peers["eve"], batch.clone())
                .unwrap()
                .saved
                .is_empty()
        );
        let receipt =
            receive_lines(&mut b, &bob, "server", &bob.peers["server"], batch.clone()).unwrap();
        assert_eq!(receipt.saved.len(), 1);
        assert!(
            receive_lines(&mut b, &bob, "server", &bob.peers["server"], batch)
                .unwrap()
                .threads
                .is_empty()
        );
        acknowledge_delivery(&mut s, &server, "bob", &receipt.saved).unwrap();
        let updates = page(&s, &server, "lap").unwrap();
        assert_eq!(updates.len(), 1);
        assert!(page(&s, &server, "bob").unwrap().is_empty());
        receive(&mut a, &laptop, "server", &laptop.peers["server"], updates).unwrap();
        assert!(has(&a, &laptop.space, PAIR, "delivered", &m.id).unwrap());
        assert!(pending(&a, &laptop, "bob").unwrap().is_empty());
        server.peers.remove("lap");
        assert!(pending(&s, &server, "bob").unwrap().is_empty());
    }

    #[test]
    fn private_changes_never_follow_public_routes_or_clear_late_messages() {
        let a = book("a", &[("lap", OWN), ("b", PAIR)]);
        let lap = book("lap", &[("a", OWN), ("b", PAIR)]);
        let (mut x, mut y) = (database(), database());
        let msg = line(4, "b");
        store(&mut x, &a, &msg, "b").unwrap();
        store(&mut y, &lap, &msg, "b").unwrap();
        for (kind, id, text) in [
            (Draft, "", "private note"),
            (Pin, "", "100"),
            (Read, msg.id.as_str(), "1"),
            (Mute, "", "9000000000000"),
        ] {
            let c = local(&x, &a, kind, PAIR, id, text).unwrap();
            apply(&x, &a, &c, "a").unwrap();
        }
        let updates = page(&x, &a, "lap").unwrap();
        assert_eq!(updates.len(), 4);
        assert!(page(&x, &a, "b").unwrap().is_empty());
        assert!(receive(&mut y, &lap, "b", &lap.peers["b"], updates.clone())
            .unwrap()
            .0
            .is_empty());
        assert_eq!(preferences(&y, &lap).unwrap(), json!({}));
        receive(&mut y, &lap, "a", &lap.peers["a"], updates.clone()).unwrap();
        assert!(quiet(&y, &lap.space, PAIR).unwrap());
        assert!(has(&y, &lap.space, PAIR, "read", &msg.id).unwrap());
        assert!(!has(&y, &lap.space, PAIR, "read", &line(2, "b").id).unwrap());
        let clear = local(&y, &lap, Draft, PAIR, "", "").unwrap();
        apply(&y, &lap, &clear, "lap").unwrap();
        receive(&mut y, &lap, "a", &lap.peers["a"], updates).unwrap();
        assert_eq!(preferences(&y, &lap).unwrap()[PAIR]["draft"], "");
        assert_eq!(preferences(&y, &lap).unwrap()[PAIR]["pin"], "100");
    }

    #[test]
    fn no_public_edits_by_helpers_or_handoff_to_a_revoked_contact() {
        let a = book("a", &[("lap", OWN), ("b", PAIR)]);
        let mut lap = book("lap", &[("a", OWN), ("b", PAIR), ("server", OWN)]);
        let b = book("b", &[("lap", PAIR), ("a", PAIR)]);
        let (mut x, mut y, mut z) = (database(), database(), database());
        let msg = line(4, "a");
        store(&mut x, &a, &msg, "a").unwrap();
        store(&mut y, &lap, &msg, "server").unwrap();
        let batch = pending(&x, &a, "lap").unwrap();
        let ack = receive_lines(&mut y, &lap, "a", &lap.peers["a"], batch).unwrap();
        assert_eq!(ack.helpers.len(), 1);
        assert!(ack.threads.is_empty());
        assert_eq!(pending(&y, &lap, "b").unwrap().len(), 1);
        lap.peers.remove("a");
        assert!(pending(&y, &lap, "b").unwrap().is_empty());
        store(&mut z, &b, &msg, "a").unwrap();
        let edit = local(&x, &a, Edit, PAIR, &msg.id, "changed").unwrap();
        let (saved, _) = receive(&mut z, &b, "lap", &b.peers["lap"], vec![edit]).unwrap();
        assert!(saved.is_empty());
        assert_eq!(
            visible_line(&z, &b.space, &msg.id).unwrap().unwrap().text,
            msg.text
        );
    }

    #[test]
    fn history_jump_and_reads_do_not_use_foreign_sequence_numbers() {
        let a = book("a", &[("lap", OWN), ("b", PAIR)]);
        let lap = book("lap", &[("a", OWN), ("b", PAIR)]);
        let (mut x, mut y) = (database(), database());
        for i in 1..=112 {
            let m = line(i, "b");
            store(&mut x, &a, &m, "b").unwrap();
        }
        let m = line(7, "b");
        store(&mut y, &lap, &m, "b").unwrap();
        let change = local(&y, &lap, Read, PAIR, &m.id, "1").unwrap();
        receive(&mut x, &a, "lap", &a.peers["lap"], vec![change]).unwrap();
        let chat = Chat {
            db: Mutex::new(Some(x)),
            ..Default::default()
        };
        let status = chat
            .read_status(&a, &json!({"ids":[m.id,line(111,"b").id,"unknown"]}))
            .unwrap();
        assert_eq!(status, json!([m.id]));
        let history = chat
            .history(&a, &json!({"thread":PAIR,"around":m.id}))
            .unwrap();
        assert!(history
            .as_array()
            .unwrap()
            .iter()
            .any(|l| l["id"] == m.id && l["seen"] == true));
        assert_eq!(
            chat.history(&a, &json!({"reads":{}})).unwrap()[0]["unread"],
            111
        );
    }
    #[test]
    fn indexed_history_and_replies_reflect_author_edits_and_deletion() {
        let a = book("a", &[("b", PAIR), ("other", "fleet:other")]);
        let b = book("b", &[("a", PAIR)]);
        let mut db = database();
        let mut sender = database();
        let secure::Packet::ChatKeyV2 { public, .. } = secure::hello(&sender, &a, false).unwrap()
        else {
            unreachable!()
        };
        secure::pin(&db, &b, "a", public).unwrap();
        let mut m = line(1, "a");
        store(&mut sender, &a, &m, "a").unwrap();
        m = pending(&sender, &a, "b").unwrap().remove(0);
        let mut reply = line(2, "b");
        reply.reply = Some(m.id.clone());
        store(&mut db, &b, &m, "a").unwrap();
        store(&mut db, &b, &reply, "b").unwrap();
        let query = json!({"query":"résum"});
        let edit = local(&sender, &a, Edit, PAIR, &m.id, "Resume for Tuesday").unwrap();
        assert!(apply(
            &db,
            &b,
            &local(&db, &b, Edit, PAIR, &m.id, "impersonate").unwrap(),
            "b"
        )
        .is_err());
        receive(&mut db, &b, "a", &b.peers["a"], vec![edit.clone()]).unwrap();
        assert!(secure::valid_author(
            &db,
            &b,
            "a",
            &visible_line(&db, &b.space, &m.id).unwrap().unwrap(),
            ""
        )
        .unwrap());
        assert_eq!(search(&db, &b, &query).unwrap()[0]["id"], m.id);
        assert_eq!(
            search(&db, &b, &json!({"query":"résum","thread":"own"})).unwrap(),
            json!([])
        );
        let mut v = json!({});
        decorate(&db, &b, &reply, &mut v).unwrap();
        assert_eq!(v["quote"]["text"], edit.line.text);
        let reaction = local(&db, &b, React, PAIR, &m.id, "👍").unwrap();
        apply(&db, &b, &reaction, "b").unwrap();
        let mut v = json!({});
        decorate(&db, &b, &m, &mut v).unwrap();
        assert_eq!(v["reactions"][0]["emoji"], "👍");
        let delete = local(&sender, &a, Delete, PAIR, &m.id, "1").unwrap();
        receive(&mut db, &b, "a", &b.peers["a"], vec![delete, edit]).unwrap();
        assert_eq!(search(&db, &b, &query).unwrap(), json!([]));
        let mut v = json!({});
        decorate(&db, &b, &reply, &mut v).unwrap();
        assert!(v["quote"].is_null());
        assert_eq!(
            visible_line(&db, &b.space, &m.id).unwrap().unwrap().text,
            "Message deleted"
        );
    }
}

//! The current owner signs each membership revision. Delivery does not need
//! the owner online. A revision is scoped to this one group and cannot add
//! a messaging route, a file permission, or a member of the home fleet.
use super::*;
use anyhow::{ensure, Context};
use std::collections::BTreeMap;

#[derive(Clone, Serialize, Deserialize, Debug, PartialEq, Eq)]
struct Transfer {
    revision: u64,
    from: String,
    to: String,
    public: String,
    successor: String,
    signature: String,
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

#[derive(Clone, Serialize, Deserialize, Debug, PartialEq, Eq)]
pub(super) struct Policy {
    // A later invitee can verify the owner even if they missed the handover.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    transfers: Vec<Transfer>,
    pub rev: u64,
    pub issuer: String,
    pub signers: BTreeMap<String, String>,
    pub removed: BTreeSet<String>,
    pub notice: String,
    pub signature: String,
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

pub(super) fn issue(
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
        if let Some(key) = secure::signing(db, b, id)? {
            signers.insert(id.clone(), secure::fingerprint(&key));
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
            public: secure::signing(db, b, &b.me)?.context("Missing local key")?,
            successor: signers
                .get(&g.host)
                .context("Missing recipient key")?
                .clone(),
            signature: String::new(),
        };
        t.signature = secure::sign(db, b, &t.bytes(thread)?)?;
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
    let sig = secure::sign(db, b, &payload(thread, g)?)?;
    g.policy.as_mut().unwrap().signature = sig;
    Ok(())
}

pub(super) fn notice(l: &Line) -> bool {
    l.group
        .as_ref()
        .and_then(|g| g.policy.as_ref())
        .is_some_and(|p| p.notice == l.id && p.issuer == l.author)
}

pub(super) fn validate(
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
    let mut trusted = secure::signing(db, b, expected)?
        .map(|k| secure::fingerprint(&k))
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
            || trusted.as_ref() != Some(&secure::fingerprint(&t.public))
            || !secure::verify(&t.public, &t.bytes(&l.thread)?, &t.signature)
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
    let Some(key) = secure::signing(db, b, expected)? else {
        return Ok(false);
    };
    if trusted.as_ref() != Some(&secure::fingerprint(&key)) {
        return Ok(false);
    }
    Ok(p.signers.get(expected) == trusted.as_ref()
        && secure::verify(&key, &payload(&l.thread, g)?, &p.signature))
}

pub(super) fn participates(
    db: &Connection,
    b: &Book,
    thread: &str,
    id: &str,
) -> anyhow::Result<bool> {
    let Some(group) = group_of(db, &b.space, thread)? else {
        return Ok(true);
    };
    if !group.members.contains(id) {
        return Ok(false);
    }
    Ok(!db.query_row(
        "SELECT EXISTS(SELECT 1 FROM chat_left WHERE space=? AND thread=? AND device=?)",
        params![b.space, thread, id],
        |r| r.get::<_, bool>(0),
    )?)
}

pub(super) fn active(db: &Connection, b: &Book, peer: &str, l: &Line) -> anyhow::Result<bool> {
    let Some(g) = &l.group else { return Ok(true) };
    let Some(current) = group_of(db, &b.space, &l.thread)? else {
        return Ok(false);
    };
    if current.policy.is_none() {
        return Ok(current == *g);
    }
    if notice(l) && g.policy.as_ref().is_some_and(|p| p.removed.contains(peer)) {
        return Ok(true);
    }
    Ok(participates(db, b, &l.thread, peer)?
        && (l.leave || participates(db, b, &l.thread, &b.me)?)
        && (g == &current
            || (g.members.contains(peer)
                && (notice(l) || b.peers.get(peer).is_some_and(|r| r.thread == OWN)))))
}

impl Mesh {
    pub(super) fn manage_group(self: &Arc<Self>, b: &Book, args: &Value) -> Result<Value, String> {
        let thread = args["thread"].as_str().ok_or("Choose a group")?;
        let command = args["operation"].as_str().unwrap_or("");
        let subject = args["device"].as_str().unwrap_or("");
        let fleet = args["fleet"].as_str().unwrap_or("");
        let line = self.chat.with(|db| {
            let old = group_of(db, &b.space, thread)?.context("Group unavailable")?;
            ensure!(
                participates(db, b, thread, &b.me)?,
                "You are no longer a member"
            );
            let mut g = old.clone();
            let id = new_id().map_err(anyhow::Error::msg)?;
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
                            && participates(db, b, thread, subject)?
                            && secure::signing(db, b, subject)?.is_some(),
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
            let line = Line {
                id,
                thread: thread.into(),
                at: now_ms(),
                author: b.me.clone(),
                name: b.name.clone(),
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
            store(db, b, &line, &b.me)?;
            Ok(line)
        })?;
        self.chat_changed(thread);
        for id in b.recipients(&line) {
            self.chat_flush(id);
        }
        Ok(json!(true))
    }
}

#[cfg(test)]
mod tests {
    use super::super::tests::{book, database, line};
    use super::*;

    #[test]
    fn owner_can_go_offline_and_only_owner_can_revise_group() -> anyhow::Result<()> {
        let a = book("a", &[("b", "fleet:ab"), ("c", "fleet:ac")]);
        let mut b = book("b", &[("a", "fleet:ab"), ("c", "fleet:bc")]);
        let mut c = book("c", &[("a", "fleet:ac"), ("b", "fleet:bc")]);
        let (mut da, mut db, mut dc) = (database(), database(), database());
        for (src, s, dest, d) in [
            (&da, &a, &db, &b),
            (&db, &b, &da, &a),
            (&da, &a, &dc, &c),
            (&db, &b, &dc, &c),
            (&dc, &c, &db, &b),
            (&dc, &c, &da, &a),
        ] {
            let secure::Packet::ChatKeyV2 { public, .. } = secure::hello(src, s, false)? else {
                unreachable!()
            };
            secure::pin(dest, d, &s.me, public)?;
        }
        let mut m = line(1, "a");
        m.thread = format!("group:a:{:032x}", 777);
        let mut g = Group {
            host: "a".into(),
            title: "Studio".into(),
            policy: None,
            members: ["a", "b", "c"].map(String::from).into(),
        };
        issue(&da, &a, &m.thread, &mut g, None, &m.id)?;
        m.group = Some(g.clone());
        store(&mut da, &a, &m, "a")?;
        for (dest, d) in [(&mut db, &b), (&mut dc, &c)] {
            let batch = pending(&da, &a, &d.me)?;
            assert!(secure::valid_author(dest, d, "a", &batch[0], "")?);
            assert_eq!(
                receive_lines(dest, d, "a", &d.peers["a"], batch)?
                    .saved
                    .len(),
                1
            );
        }
        b.peers.remove("a");
        c.peers.remove("a");
        let mut reply = line(2, "b");
        reply.thread.clone_from(&m.thread);
        reply.group = Some(g.clone());
        store(&mut db, &b, &reply, "b")?;
        let batch = pending(&db, &b, "c")?
            .into_iter()
            .filter(|r| r.id == reply.id)
            .collect::<Vec<_>>();
        assert!(secure::valid_author(&dc, &c, "b", &batch[0], "")?);
        assert_eq!(
            receive_lines(&mut dc, &c, "b", &c.peers["b"], batch)?
                .saved
                .len(),
            1
        );
        let mut forged = g.clone();
        forged.members.insert("x".into());
        assert!(issue(&db, &b, &m.thread, &mut forged, Some(&g), &m.id).is_err());
        reply.group = Some(forged);
        assert!(!validate(&dc, &c, "b", &reply, Some(&g))?);
        let mut transfer = g.clone();
        transfer.host = "b".into();
        issue(&da, &a, &m.thread, &mut transfer, Some(&g), &m.id)?;
        let mut rename = transfer.clone();
        rename.title = "New group name".into();
        issue(&db, &b, &m.thread, &mut rename, Some(&transfer), &reply.id)?;
        reply.group = Some(rename);
        assert!(validate(&dc, &c, "b", &reply, None)?);
        assert!(validate(&dc, &c, "b", &reply, Some(&g))?);
        assert!(validate(&dc, &c, "b", &reply, Some(&transfer))?);
        reply
            .group
            .as_mut()
            .unwrap()
            .policy
            .as_mut()
            .unwrap()
            .transfers
            .clear();
        assert!(!validate(&dc, &c, "b", &reply, None)?);
        let mut update = line(3, "a");
        update.thread.clone_from(&m.thread);
        let mut next = g.clone();
        next.members.remove("c");
        issue(&da, &a, &m.thread, &mut next, Some(&g), &update.id)?;
        update.group = Some(next);
        store(&mut da, &a, &update, "a")?;
        let queue = pending(&da, &a, "c")?;
        assert_eq!(queue.len(), 1);
        assert!(notice(&queue[0]));
        assert!(!active(&da, &a, "c", &m)?);
        Ok(())
    }
}

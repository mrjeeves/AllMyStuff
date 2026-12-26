//! Store-and-forward for a single turn game. Only the hosting seat may
//! derive an address, bound to its delivery grant, the match and its audience.
//! Gateways never join the group. The player opens and verifies both layers.
use super::*;
use allmystuff_peer::management::valid_id;
use ring::hmac;

#[derive(Deserialize)]
struct Table {
    owner: String,
    members: Option<Vec<String>>,
    routes: Vec<PathToGame>,
}

#[derive(Serialize, Deserialize)]
struct PathToGame {
    gateway: String,
    key: String,
}

#[derive(Deserialize)]
struct Drop {
    game: String,
    owner: String,
    members: Vec<String>,
    packet: Value,
}

fn grant(game: &str, members: &[String]) -> String {
    format!("turn/{game}/{}", members.join(","))
}

fn sign_path(ticket: &str, game: &str, members: &[String], until: u64) -> String {
    let key = hmac::Key::new(hmac::HMAC_SHA256, ticket.as_bytes());
    let input = format!("ams.drop/v1/{}/{until}", grant(game, members));
    format!(
        "{until}.{}",
        B64.encode(hmac::sign(&key, input.as_bytes()).as_ref())
    )
}

fn turn(line: &Line) -> Option<(&str, Value)> {
    if line.card.is_some()
        || line.reply.is_some()
        || line.attachment.is_some()
        || line.withdrawn.is_some()
        || line.leave
        || line.text.len() > 8192
    {
        return None;
    }
    let (name, rest) = line
        .text
        .strip_prefix("Game move · ")?
        .split_once("\nAMS-turn/1 ")?;
    let (game, body) = rest.split_once('\n')?;
    let m: Value = serde_json::from_str(body).ok()?;
    let n = m["number"].as_u64()?;
    let id = m["id"].as_str()?;
    let previous = m["previous"].as_str()?;
    if name.is_empty()
        || name.chars().count() > 48
        || name.chars().any(char::is_control)
        || !valid_id(game)
        || !valid_id(id)
        || n == 0
        || !m["done"].is_boolean()
        || (if n == 1 {
            id != game || !previous.is_empty()
        } else {
            id == game || !valid_id(previous) || id == previous
        })
        || m["app"].as_str()?.len() > 80
        || m["version"].as_str()?.len() > 40
        || m.get("data")?.to_string().len() > 4096
    {
        return None;
    }
    match &line.group {
        Some(g) => {
            let policy = g.policy.as_ref()?;
            let order = m["seats"]["order"].as_array()?;
            if m["seats"]["rev"] != policy.rev || order.len() != g.members.len() {
                return None;
            }
            let count = order
                .iter()
                .map(Value::as_u64)
                .collect::<Option<BTreeSet<_>>>()?;
            let players = count.len() as u64;
            let seat = g.members.iter().position(|id| id == &line.author)?;
            if !(2..=8).contains(&count.len())
                || !count.into_iter().eq(1..=players)
                || order[seat] != (n - 1) % players + 1
            {
                return None;
            }
        }
        None if !line.thread.starts_with("fleet:") || m.get("seats").is_some() => return None,
        _ => {}
    }
    Some((game, m))
}

fn routes(line: &Line, to: &str) -> Option<(String, Table, Vec<String>)> {
    let (game, m) = turn(line)?;
    let t: Table = serde_json::from_value(m["table"].clone()).ok()?;
    let members: Vec<_> = match (&line.group, &t.members) {
        (Some(g), None) => g.members.iter().cloned().collect(),
        (None, Some(ids)) => ids.clone(),
        _ => return None,
    };
    if t.routes.is_empty()
        || t.routes.len() > 8
        || members.len() > 128
        || !members.contains(&t.owner)
        || !members.iter().any(|id| id == to)
        || !members.contains(&line.author)
        || (m["number"] == 1 && t.owner != line.author)
    {
        return None;
    }
    Some((game.to_owned(), t, members))
}

fn pending_copy(
    db: &Connection,
    space: &str,
    from: &str,
    to: &str,
    id: &str,
    game: &str,
) -> rusqlite::Result<bool> {
    db.query_row(
        "SELECT EXISTS(SELECT 1 FROM delivery_mail WHERE slot=? AND phone=? AND expires>?
        AND json_extract(packet,'$.origin')=? AND json_extract(packet,'$.line')=? AND json_extract(packet,'$.game')=?)",
        params![format!("turn/{space}"),to,now_ms(),from,id,game],|r|r.get(0))
}

fn deposit(
    db: &mut Connection,
    space: &str,
    from: &str,
    to: &str,
    id: &str,
    item: Drop,
    binding: (&str, &str),
) -> anyhow::Result<()> {
    let (host, bridge) = binding;
    let slot = format!("turn/{space}");
    // Retries of a pending line must not evict the rest of the game.
    if !pending_copy(db, space, from, to, id, &item.game)? {
        enqueue(
            db,
            &slot,
            to,
            &[item.packet],
            now_ms(),
            false,
            Some(json!({
                "origin":from,"line":id,"host":host,"bridge":bridge,"game":item.game
            })),
        )?;
    }
    Ok(())
}

fn authorize(
    db: &Connection,
    space: &str,
    from: &str,
    to: &str,
    item: &Drop,
    key: &str,
) -> anyhow::Result<(String, String)> {
    let ids = &item.members;
    anyhow::ensure!(
        from != to
            && valid_id(&item.game)
            && (2..=128).contains(&ids.len())
            && ids.iter().all(|id| valid_device(id))
            && ids.windows(2).all(|p| p[0] < p[1])
            && ids.contains(&item.owner)
            && ids.iter().any(|id| id == from)
            && ids.iter().any(|id| id == to),
        DENIED
    );
    destination(
        db,
        space,
        &item.owner,
        &grant(&item.game, ids),
        key,
        now_ms(),
    )?
    .ok_or_else(|| anyhow::anyhow!(DENIED))
}

fn unpack(
    db: &Connection,
    book: &Book,
    gateway: &str,
    game: &str,
    value: &str,
) -> anyhow::Result<(String, Line)> {
    anyhow::ensure!(valid_id(game) && value.len() <= MAX_PACKET);
    let inner: Value = serde_json::from_str(value)?;
    let origin = inner["origin"].as_str().unwrap_or_default();
    anyhow::ensure!(book.peers.contains_key(origin));
    let secure::Packet::SealedV2 {
        enc,
        body,
        signature,
    } = serde_json::from_value(inner["packet"].clone())?
    else {
        anyhow::bail!(DENIED)
    };
    let Wire::Lines { mut lines } = secure::open(
        db,
        book,
        origin,
        &format!("ams.turn/v1/{game}"),
        &enc,
        &body,
        &signature,
    )?
    else {
        anyhow::bail!(DENIED)
    };
    anyhow::ensure!(lines.len() == 1);
    let line = lines.pop().unwrap();
    let (found, t, _) = routes(&line, &book.me).ok_or_else(|| anyhow::anyhow!(DENIED))?;
    anyhow::ensure!(
        found == game
            && t.routes.iter().any(|r| r.gateway == gateway)
            && !line.signature.is_empty()
            && line.handoff.is_empty()
            && line.relay.is_empty()
            && line.author == origin
    );
    Ok((origin.into(), line))
}

// Keep reconnect work proportional to this gateway's outstanding games.
// Ordinary chats never require scanning a message archive for relay addresses.
pub(in crate::mesh::chat) fn track_game(
    db: &Connection,
    b: &Book,
    line: &Line,
) -> anyhow::Result<()> {
    let Some((_, body)) = turn(line) else {
        return Ok(());
    };
    let Ok(table) = serde_json::from_value::<Table>(body["table"].clone()) else {
        return Ok(());
    };
    db.execute("DELETE FROM turn_retry WHERE expires<=?", [now_ms()])?;
    for path in table.routes.into_iter().take(8) {
        if !valid_device(&path.gateway) {
            continue;
        }
        if let Some((expires, _)) = parse_address(&path.key, now_ms()) {
            db.execute(
                "INSERT OR IGNORE INTO turn_retry VALUES(?,?,?,?)",
                params![b.space, path.gateway, line.id, expires],
            )?;
        }
    }
    Ok(())
}

impl Mesh {
    pub(in crate::mesh::chat) async fn host_turns(
        self: &Arc<Self>,
        b: &Book,
        line: &mut Line,
    ) -> Result<(), String> {
        if let Some(g) = &line.group {
            if let Some((_, raw)) = line
                .text
                .split_once("\nAMS-turn/1 ")
                .and_then(|(_, s)| s.split_once('\n'))
            {
                if let Ok(body) = serde_json::from_str::<Value>(raw) {
                    if body["seats"]["rev"]
                        .as_u64()
                        .is_some_and(|rev| g.policy.as_ref().is_none_or(|p| p.rev != rev))
                    {
                        return Err("The group changed. Start a new game.".into());
                    }
                }
            }
        }
        let Some((game, m)) = turn(line) else {
            return Ok(());
        };
        let players = m["seats"]["order"]
            .as_array()
            .and_then(|ids| ids.iter().filter_map(Value::as_u64).max())
            .unwrap_or(2)
            .max(2);
        if (m["number"].as_u64().unwrap_or_default() - 1) % players != 0
            || m.get("table").is_some()
            || !line.text.ends_with('}')
        {
            return Ok(());
        }
        let members: Vec<_> = if let Some(g) = &line.group {
            g.members.iter().cloned().collect()
        } else {
            let mut ids = b.recipients(line);
            ids.push(b.me.clone());
            ids.sort();
            ids
        };
        if !(2..=128).contains(&members.len()) || !members.iter().all(|id| valid_device(id)) {
            return Ok(());
        }
        let choices = self.delivery_choices(&b.me).await.unwrap_or_default();
        let paths = futures_util::future::join_all(choices.iter().take(8).map(|choice| async {
            let gateway = choice["peer"].as_str()?;
            if members.iter().any(|id| id == gateway) || !b.peers.contains_key(gateway) {
                return None;
            }
            let issued = tokio::time::timeout(
                Duration::from_secs(2),
                self.delegate_delivery(
                    &b.me,
                    gateway,
                    choice["bridge"].as_str()?,
                    Delivery::Mailbox,
                ),
            )
            .await
            .ok()?
            .ok()?;
            Some(PathToGame {
                gateway: gateway.into(),
                key: sign_path(issued.as_str()?, game, &members, now_ms() + TTL),
            })
        }))
        .await
        .into_iter()
        .flatten()
        .collect::<Vec<_>>();
        if paths.is_empty() {
            return Ok(());
        }
        let mut table = json!({"owner":b.me,"routes":paths});
        if line.group.is_none() {
            table["members"] = json!(members)
        }
        let text = format!("{},\"table\":{table}}}", &line.text[..line.text.len() - 1]);
        // Reserve room for a full board and a parent ID on later moves.
        if text.len().saturating_sub(m["data"].to_string().len()) <= 4000 {
            line.text = text
        }
        Ok(())
    }

    pub(in crate::mesh::chat) fn relay_turns(self: &Arc<Self>, b: &Book, to: &str, lines: &[Line]) {
        for row in lines {
            if row.author != b.me || row.at.abs_diff(now_ms()) >= TTL || row.signature.is_empty() {
                continue;
            }
            let Some((game, t, members)) = routes(row, to) else {
                continue;
            };
            let Ok(packet @ secure::Packet::SealedV2 { .. }) = self.chat.with(|db| {
                anyhow::ensure!(
                    sync::setting(db, &b.space, &row.thread, "block")? != "1"
                        && !sync::has(db, &b.space, &row.thread, "delete", &row.id)?
                );
                let mut copy = row.clone();
                copy.handoff.clear();
                secure::seal(
                    db,
                    b,
                    to,
                    &format!("ams.turn/v1/{game}"),
                    &Wire::Lines { lines: vec![copy] },
                )
            }) else {
                continue;
            };
            let value =
                json!({"game":game,"members":members,"owner":t.owner,"packet":packet}).to_string();
            for path in t.routes {
                let Some(route) = b.peers.get(&path.gateway) else {
                    continue;
                };
                if path.gateway == to || parse_address(&path.key, now_ms()).is_none() {
                    continue;
                }
                self.chat_background(
                    path.gateway,
                    route.network.clone(),
                    Wire::Push(Pairing {
                        action: "turn-drop".into(),
                        request: row.id.clone(),
                        manager: Some(to.into()),
                        bridge: None,
                        value: Some(value.clone()),
                        key: Some(path.key),
                    }),
                );
            }
        }
    }

    pub(in crate::mesh::chat) fn open_turn(
        &self,
        book: &Book,
        gateway: &str,
        msg: &Pairing,
    ) -> Result<(String, Line), String> {
        self.chat.with(|db| {
            unpack(
                db,
                book,
                gateway,
                &msg.request,
                msg.value.as_deref().unwrap_or_default(),
            )
        })
    }
    pub(in crate::mesh::chat) fn resume_turns(
        self: &Arc<Self>,
        b: &Book,
        peer: &str,
        route: &Route,
    ) {
        self.next_turn(peer, &route.network, None);
        let Ok(targets) = self.chat.with(|db| {
            let mut q = db.prepare_cached(
                "SELECT DISTINCT d.peer FROM turn_retry t JOIN delivery d ON d.space=t.space AND d.id=t.id
                 WHERE t.space=? AND t.gateway=? AND t.expires>? AND d.done=0 LIMIT 128"
            )?;
            let rows = q.query_map(params![b.space,peer,now_ms()],|r|r.get::<_,String>(0))?;
            Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
        }) else {return};
        for to in targets {
            if !b.peers.contains_key(&to) {
                continue;
            }
            if let Ok(lines) = self.chat.with(|db| pending(db, b, &to)) {
                self.relay_turns(b, &to, &lines)
            }
        }
    }
    pub(in crate::mesh::chat) fn next_turn(
        self: &Arc<Self>,
        peer: &str,
        net: &str,
        token: Option<String>,
    ) {
        self.chat_background(
            peer.into(),
            net.into(),
            Wire::Push(Pairing {
                action: "turn-next".into(),
                request: new_id().unwrap_or_default(),
                key: token,
                manager: None,
                bridge: None,
                value: None,
            }),
        );
    }

    pub(in crate::mesh::chat) fn turn_request(
        self: &Arc<Self>,
        b: &Book,
        peer: &str,
        msg: Pairing,
    ) {
        if !valid_device(peer)
            || !valid_id(&msg.request)
            || msg.key.as_ref().is_some_and(|k| k.len() > 96)
        {
            return;
        }
        let mesh = self.clone();
        let scope = b.space.clone();
        let from = peer.to_owned();
        if msg.action == "turn-next" {
            if msg.key.as_deref().is_some_and(|k| !valid_id(k)) {
                return;
            }
            crate::spawn(async move { mesh.offer_turn(&scope, &from, msg.key).await });
            return;
        }
        let (Some(to), Some(key), Some(raw)) = (msg.manager, msg.key, msg.value) else {
            return;
        };
        if raw.len() > MAX_PACKET + 8192 || !valid_device(&to) {
            return;
        }
        let Ok(item) = serde_json::from_str::<Drop>(&raw) else {
            return;
        };
        let Ok((host, bridge)) = self
            .chat
            .with(|db| authorize(db, &scope, &from, &to, &item, &key))
        else {
            return;
        };
        crate::spawn(async move {
            if !mesh.delivery_provider(&host, &bridge).await {
                return;
            }
            let owner = to == item.owner;
            let game = item.game.clone();
            if mesh
                .chat
                .with(|db| deposit(db, &scope, &from, &to, &msg.request, item, (&host, &bridge)))
                .is_err()
            {
                return;
            }
            mesh.offer_turn(&scope, &to, None).await;
            // Guest moves can wake the paired host phone. No player receives
            // a push endpoint, and a game address cannot subscribe anyone.
            if !owner {
                return;
            }
            tokio::time::sleep(Duration::from_secs(5)).await;
            if !mesh.delivery_provider(&host, &bridge).await {
                return;
            }
            let space = slot(&scope, &host, &bridge);
            let pair = mesh.chat.with(|db| {
                if !pending_copy(db, &scope, &from, &to, &msg.request, &game)? {
                    return Ok(None);
                }
                take_wake(db, &space, &to)
            });
            if let Ok(Some((url, secret))) = pair {
                let _ = mesh.post_wake(&space, &to, url, secret).await;
            }
        });
    }

    async fn offer_turn(self: &Arc<Self>, scope: &str, to: &str, mut ack: Option<String>) {
        let slot = format!("turn/{scope}");
        for _ in 0..64 {
            let Ok(Some((token, raw))) = self
                .chat
                .with(|db| Ok(next(db, &slot, to, ack.as_deref(), now_ms())?))
            else {
                return;
            };
            let Ok(meta) = serde_json::from_str::<Value>(&raw) else {
                return;
            };
            let (Some(host), Some(bridge), Some(game)) = (
                meta["host"].as_str(),
                meta["bridge"].as_str(),
                meta["game"].as_str(),
            ) else {
                return;
            };
            if !self.delivery_provider(host, bridge).await {
                ack = Some(token);
                continue;
            }
            let Ok(book) = self.chat_book() else { return };
            let Some(route) = book.peers.get(to) else {
                return;
            };
            if book.space != scope {
                return;
            }
            let value = json!({"origin":meta["origin"],"packet":meta["packet"]}).to_string();
            self.chat_background(
                to.into(),
                route.network.clone(),
                Wire::Push(Pairing {
                    action: "turn-mail".into(),
                    request: game.into(),
                    key: Some(token),
                    manager: None,
                    bridge: None,
                    value: Some(value),
                }),
            );
            break;
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use crate::mesh::chat::tests::{book, database, line};

    #[test]
    fn guests_can_use_the_hosts_mailbox_only_for_their_game() -> anyhow::Result<()> {
        let ids = ["a", "b", "c", "d", "e"].map(|v| v.repeat(52));
        let [host, b, c, gateway, outsider] = &ids;
        let members = ids[..3].to_vec();
        let game = "1".repeat(32);
        let mut relay = database();
        let ticket = address(&relay, "space", "pc", "grant", host, now_ms())?;
        let key = sign_path(&ticket, &game, &members, now_ms() + TTL);
        let a = book(host, &[(b, "fleet:ab"), (c, "fleet:ac")]);
        let sender = book(b, &[(host, "fleet:ab"), (c, "fleet:bc")]);
        let recipient = book(c, &[(host, "fleet:ac"), (b, "fleet:bc")]);
        let (mut da, mut db, mut dc) = (database(), database(), database());
        for (src, s, dest, d) in [
            (&da, &a, &db, &sender),
            (&db, &sender, &da, &a),
            (&da, &a, &dc, &recipient),
            (&dc, &recipient, &da, &a),
            (&db, &sender, &dc, &recipient),
            (&dc, &recipient, &db, &sender),
        ] {
            let secure::Packet::ChatKeyV2 { public, .. } = secure::hello(src, s, false)? else {
                unreachable!()
            };
            secure::pin(dest, d, &s.me, public)?;
        }
        let mut initial = line(1, host);
        initial.thread = format!("group:{host}:{:032x}", 99);
        let mut group = Group {
            host: host.clone(),
            title: "Game night".into(),
            policy: None,
            members: members.iter().cloned().collect(),
        };
        groups::issue(&da, &a, &initial.thread, &mut group, None, &initial.id)?;
        initial.group = Some(group.clone());
        store(&mut da, &a, &initial, host)?;
        for (src, user) in [(&mut db, &sender), (&mut dc, &recipient)] {
            let batch = pending(&da, &a, &user.me)?;
            assert_eq!(
                receive_lines(src, user, host, &user.peers[host], batch)?
                    .saved
                    .len(),
                1
            );
        }
        drop(da);
        let mut play = line(2, b);
        play.thread = initial.thread;
        play.group = Some(group);
        play.at = now_ms();
        let body = json!({"id":"2".repeat(32),"number":2,"previous":game,"done":false,"app":"lights","version":"1.0.0","data":[2,1],
              "seats":{"rev":1,"order":[1,2,3]},"table":{"owner":host,"routes":[{"gateway":gateway,"key":key}]}});
        play.text = format!("Game move · Last Light\nAMS-turn/1 {game}\n{body}");
        store(&mut db, &sender, &play, b)?;
        assert_eq!(
            db.query_row(
                "SELECT id FROM turn_retry WHERE space=? AND gateway=?",
                params![sender.space, gateway],
                |r| r.get::<_, String>(0)
            )?,
            play.id
        );
        let signed = pending(&db, &sender, c)?
            .into_iter()
            .find(|l| l.id == play.id)
            .unwrap();
        let seal = |line: Line| {
            secure::seal(
                &db,
                &sender,
                c,
                &format!("ams.turn/v1/{game}"),
                &Wire::Lines { lines: vec![line] },
            )
        };
        let make = || Drop {
            owner: host.clone(),
            members: members.clone(),
            game: game.clone(),
            packet: json!(seal(signed.clone()).unwrap()),
        };
        let mut item = make();
        for (from, to) in [(outsider, c), (b, outsider), (b, b)] {
            assert!(authorize(&relay, "space", from, to, &item, &key).is_err());
        }
        item.members.push(outsider.clone());
        assert!(authorize(&relay, "space", b, c, &item, &key).is_err());
        item.members.pop();
        item.game = "f".repeat(32);
        assert!(authorize(&relay, "space", b, c, &item, &key).is_err());
        assert!(authorize(
            &relay,
            "space",
            b,
            c,
            &make(),
            &sign_path(&ticket, &game, &members, 1)
        )
        .is_err());
        for _ in 0..2 {
            let item = make();
            let (pc, grant) = authorize(&relay, "space", b, c, &item, &key)?;
            deposit(&mut relay, "space", b, c, &play.id, item, (&pc, &grant))?;
        }
        let slot = "turn/space";
        assert!(next(&relay, slot, outsider, None, now_ms())?.is_none());
        let (token, value) = next(&relay, slot, c, None, now_ms())?.unwrap();
        assert!(!value.contains("Last Light"));
        assert!(unpack(&dc, &recipient, outsider, &game, &value).is_err());
        assert!(unpack(&dc, &recipient, gateway, &"e".repeat(32), &value).is_err());
        let mut other = signed;
        other.text = "ordinary Chat".into();
        let wrong = json!({"origin":b,"packet":seal(other)?});
        assert!(unpack(&dc, &recipient, gateway, &game, &wrong.to_string()).is_err());
        let (origin, received) = unpack(&dc, &recipient, gateway, &game, &value)?;
        assert_eq!(&origin, b);
        assert!(secure::valid_author(&dc, &recipient, b, &received, "")?);
        assert_eq!(
            receive_lines(&mut dc, &recipient, b, &recipient.peers[b], vec![received])?.saved,
            std::slice::from_ref(&play.id)
        );
        assert!(next(&relay, slot, c, Some(&token), now_ms())?.is_none());
        assert!(!pending_copy(&relay, "space", b, c, &play.id, &game)?);
        assert!(waiting(&db, &sender.space, c, &play.id)?);
        let paired = super::slot("space", "pc", "grant");
        assert!(take_wake(&relay, &paired, host)?.is_none());
        relay.execute(
            "INSERT INTO web_push(space,peer,secret,endpoint) VALUES(?,?,?,?)",
            params![paired, host, vec![1u8; 32], "https://test.invalid"],
        )?;
        assert!(take_wake(&relay, &paired, c)?.is_none());
        assert!(take_wake(&relay, &paired, host)?.is_some());
        assert!(take_wake(&relay, &paired, host)?.is_none());
        Ok(())
    }
}

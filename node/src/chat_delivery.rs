//! A delivery provider is never a home peer. Pair via the pinned management
//! bridge. Keep the normal outbox until the actual phone signs a receipt.
use super::*;
use crate::mesh::management::Delivery;
use allmystuff_peer::management::valid_device;
use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B64, Engine as _};
use push::Pairing;

#[path = "chat_turns.rs"]
mod turns;
pub(super) use turns::track_game;

const TTL: u64 = 3 * 86400 * 1000;
const MAX_PACKET: usize = 65536;
const DENIED: &str = "Delivery unavailable";

pub(super) fn setup(db: &Connection) -> rusqlite::Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS turn_retry(
        space TEXT,gateway TEXT,id TEXT,expires INTEGER,PRIMARY KEY(space,gateway,id));
        CREATE TABLE IF NOT EXISTS delivery_sender(
        space TEXT,phone TEXT,manager TEXT,bridge TEXT,PRIMARY KEY(space,phone,manager,bridge));
        CREATE TABLE IF NOT EXISTS delivery_address(
        space TEXT,host TEXT,bridge TEXT,phone TEXT,ticket TEXT UNIQUE,expires INTEGER,
        PRIMARY KEY(space,host,bridge,phone));
        CREATE TABLE IF NOT EXISTS delivery_offer(
        space TEXT,phone TEXT,gateway TEXT,ticket TEXT,expires INTEGER,
        PRIMARY KEY(space,phone,gateway));
        CREATE TABLE IF NOT EXISTS delivery_mail(
        slot TEXT,phone TEXT,token TEXT,expires INTEGER,packet TEXT,
        PRIMARY KEY(slot,phone,token));
        CREATE INDEX IF NOT EXISTS delivery_expiry ON delivery_mail(expires);
        CREATE TABLE IF NOT EXISTS delivery_wake(
        slot TEXT,phone TEXT,expires INTEGER,PRIMARY KEY(slot,phone));",
    )?;
    // Preview builds kept only the last manager paired to a browser.
    if db.query_row(
        "SELECT count(*) FROM pragma_table_info('delivery_sender') WHERE pk>0",
        [],
        |r| r.get::<_, u32>(0),
    )? == 2
    {
        db.execute_batch(
            "BEGIN;
            ALTER TABLE delivery_sender RENAME TO delivery_single;
            CREATE TABLE delivery_sender(space TEXT,phone TEXT,manager TEXT,bridge TEXT,
                PRIMARY KEY(space,phone,manager,bridge));
            INSERT INTO delivery_sender SELECT * FROM delivery_single;
            DROP TABLE delivery_single;
            COMMIT;",
        )?;
    }
    db.execute("DELETE FROM delivery_mail WHERE expires<=?", [now_ms()])?;
    db.execute("DELETE FROM delivery_wake WHERE expires<=?", [now_ms()])?;
    Ok(())
}

fn slot(space: &str, host: &str, bridge: &str) -> String {
    format!("manager/{space}/{host}/{bridge}")
}

fn register(
    db: &Connection,
    space: &str,
    phone: &str,
    action: &str,
    endpoint: &str,
    public: &str,
) -> anyhow::Result<Value> {
    if action == "prepare" {
        let count: i64 = db.query_row(
            "SELECT count(*) FROM web_push WHERE space=? AND peer<>?",
            params![space, phone],
            |r| r.get(0),
        )?;
        anyhow::ensure!(count < 512, DENIED);
    }
    let (status, value) = push::pair_slot(db, space, phone, action, endpoint, public)?;
    // Removing Web Push must not discard unread Chat or game moves.
    Ok(json!({"action":status,"value":value}))
}

// Write-only addresses are issued via the actual grant, never by a Chat
// caller. Knowing one cannot fetch mail, acknowledge it or change settings.
fn address(
    db: &Connection,
    space: &str,
    host: &str,
    bridge: &str,
    phone: &str,
    now: u64,
) -> anyhow::Result<String> {
    db.execute("DELETE FROM delivery_address WHERE expires<=?", [now])?;
    db.execute(
        "INSERT INTO delivery_address VALUES(?,?,?,?,?,?) ON CONFLICT(space,host,bridge,phone)
        DO UPDATE SET expires=excluded.expires",
        params![
            space,
            host,
            bridge,
            phone,
            new_id().map_err(anyhow::Error::msg)?,
            now + TTL
        ],
    )?;
    Ok(db.query_row(
        "SELECT ticket FROM delivery_address WHERE space=? AND host=? AND bridge=? AND phone=?",
        params![space, host, bridge, phone],
        |r| r.get(0),
    )?)
}
fn parse_address(value: &str, now: u64) -> Option<(u64, Vec<u8>)> {
    let (until, tag) = value.split_once('.')?;
    let until = until.parse::<u64>().ok()?;
    let tag = B64.decode(tag).ok()?;
    (tag.len() == 32 && now < until && until <= now.saturating_add(TTL + 300_000))
        .then_some((until, tag))
}

fn destination(
    db: &Connection,
    space: &str,
    phone: &str,
    sender: &str,
    address: &str,
    now: u64,
) -> rusqlite::Result<Option<(String, String)>> {
    let Some((until, tag)) = parse_address(address, now) else {
        return Ok(None);
    };
    let mut stmt = db.prepare_cached(
        "SELECT host,bridge,ticket FROM delivery_address WHERE space=? AND phone=? AND expires>?",
    )?;
    let slots = stmt.query_map(params![space, phone, now], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, String>(2)?,
        ))
    })?;
    let input = format!("ams.drop/v1/{sender}/{until}");
    for row in slots {
        let (host, bridge, secret) = row?;
        let key = ring::hmac::Key::new(ring::hmac::HMAC_SHA256, secret.as_bytes());
        if ring::hmac::verify(&key, input.as_bytes(), &tag).is_ok() {
            return Ok(Some((host, bridge)));
        }
    }
    Ok(None)
}

fn queue(
    db: &mut Connection,
    slot: &str,
    phone: &str,
    packets: &[Value],
    now: u64,
    notify: bool,
    origin: Option<&str>,
) -> anyhow::Result<bool> {
    enqueue(
        db,
        slot,
        phone,
        packets,
        now,
        notify,
        origin.map(|id| json!({"origin":id})),
    )
}

fn enqueue(
    db: &mut Connection,
    slot: &str,
    phone: &str,
    packets: &[Value],
    now: u64,
    notify: bool,
    metadata: Option<Value>,
) -> anyhow::Result<bool> {
    anyhow::ensure!(!packets.is_empty() && packets.len() <= PAGE);
    let tx = db.transaction()?;
    tx.execute("DELETE FROM delivery_mail WHERE expires<=?", [now])?;
    for value in packets {
        let text = serde_json::to_string(value)?;
        anyhow::ensure!(text.len() <= MAX_PACKET);
        // Do not accept introductions, plaintext, arbitrary metadata or commands.
        let secure::Packet::SealedV2 {
            enc,
            signature,
            body,
        } = serde_json::from_value(value.clone())?
        else {
            anyhow::bail!(DENIED)
        };
        anyhow::ensure!(
            B64.decode(enc)?.len() == 1120
                && B64.decode(signature)?.len() == 3309
                && B64.decode(body)?.len() >= 16
                && value.as_object().is_some_and(|o| o.len() == 4)
        );
        let text = if let Some(mut wrapper) = metadata.clone() {
            let sender = wrapper["origin"].as_str().unwrap_or_default();
            anyhow::ensure!(valid_device(sender) && sender != phone);
            wrapper["packet"] = value.clone();
            let wrapped = wrapper.to_string();
            anyhow::ensure!(wrapped.len() <= MAX_PACKET);
            wrapped
        } else {
            text
        };
        tx.execute(
            "INSERT INTO delivery_mail VALUES(?,?,?,?,?)",
            params![
                slot,
                phone,
                new_id().map_err(anyhow::Error::msg)?,
                now + TTL,
                text
            ],
        )?;
    }
    // Limit both one subscription and the whole encrypted archive. Evicting
    // here never marks a message delivered or removes the home copy.
    tx.execute("DELETE FROM delivery_mail WHERE rowid IN (SELECT rowid FROM delivery_mail WHERE slot=? AND phone=? ORDER BY rowid DESC LIMIT -1 OFFSET 64)",params![slot,phone])?;
    tx.execute("DELETE FROM delivery_mail WHERE rowid IN (SELECT rowid FROM delivery_mail ORDER BY rowid DESC LIMIT -1 OFFSET 1024)",[])?;
    // Enforce coalescing on the provider as well as the managed PC. Keep
    // collecting messages during the cooldown without extra HTTP requests.
    tx.execute("DELETE FROM delivery_wake WHERE expires<=?", [now])?;
    let wake = notify
        && tx.execute(
            "INSERT OR IGNORE INTO delivery_wake VALUES (?,?,?)",
            params![slot, phone, now + 15_000],
        )? > 0;
    tx.commit()?;
    Ok(wake)
}

fn next(
    db: &Connection,
    slot: &str,
    phone: &str,
    ack: Option<&str>,
    now: u64,
) -> rusqlite::Result<Option<(String, String)>> {
    if let Some(token) = ack {
        db.execute(
            "DELETE FROM delivery_mail WHERE slot=? AND phone=? AND token=?",
            params![slot, phone, token],
        )?;
    }
    db.execute("DELETE FROM delivery_mail WHERE expires<=?", [now])?;
    db.query_row(
        "SELECT token,packet FROM delivery_mail WHERE slot=? AND phone=? ORDER BY rowid LIMIT 1",
        params![slot, phone],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )
    .optional()
}

fn waiting(db: &Connection, space: &str, phone: &str, id: &str) -> rusqlite::Result<bool> {
    db.query_row(
        "SELECT EXISTS(SELECT 1 FROM delivery WHERE space=? AND peer=? AND id=? AND done=0)",
        params![space, phone, id],
        |r| r.get(0),
    )
}

// A signed provider refresh replaces just this phone's routes. Notifications
// are independently authorized by the Web Push subscription at each sender.
fn replace_routes(
    db: &mut Connection,
    space: &str,
    phone: &str,
    options: &[Value],
) -> anyhow::Result<()> {
    let tx = db.transaction()?;
    tx.execute(
        "DELETE FROM delivery_sender WHERE space=? AND phone=?",
        params![space, phone],
    )?;
    for option in options {
        tx.execute(
            "INSERT OR IGNORE INTO delivery_sender VALUES(?,?,?,?)",
            params![
                space,
                phone,
                option["peer"].as_str(),
                option["bridge"].as_str()
            ],
        )?;
    }
    tx.commit()?;
    Ok(())
}

fn routes(db: &Connection, space: &str, phone: &str) -> rusqlite::Result<Vec<(String, String)>> {
    let mut q =
        db.prepare("SELECT manager,bridge FROM delivery_sender WHERE space=? AND phone=?")?;
    let items = q.query_map(params![space, phone], |r| Ok((r.get(0)?, r.get(1)?)))?;
    items.collect()
}

fn envelope(
    db: &Connection,
    book: &Book,
    phone: &str,
    bridge: &str,
    id: &str,
) -> anyhow::Result<Option<Value>> {
    if book.peers.get(phone).is_none_or(|r| r.thread != OWN)
        || secure::signing(db, book, phone)?.is_none()
        || !waiting(db, &book.space, phone, id)?
    {
        return Ok(None);
    }
    let Some(line) = visible_line(db, &book.space, id)? else {
        return Ok(None);
    };
    if line.signature.is_empty()
        || line.withdrawn.is_some()
        || sync::has(db, &book.space, &line.thread, "delete", id)?
        || !groups::active(db, book, phone, &line)?
        || !book.recipients(&line).iter().any(|p| p == phone)
    {
        return Ok(None);
    }
    let packet = secure::seal(
        db,
        book,
        phone,
        &format!("ams.delivery/v1/{bridge}"),
        &Wire::Lines { lines: vec![line] },
    )?;
    if !matches!(packet, secure::Packet::SealedV2 { .. }) {
        return Ok(None);
    }
    let value = serde_json::to_value(packet)?;
    Ok((serde_json::to_vec(&value)?.len() <= MAX_PACKET).then_some(value))
}

// Only use a subscription already paired to this exact management link.
fn take_wake(
    db: &Connection,
    space: &str,
    phone: &str,
) -> anyhow::Result<Option<(String, Vec<u8>)>> {
    let pair: Option<(String, Vec<u8>)> = db
        .query_row(
            "SELECT endpoint,secret FROM web_push
         WHERE space=? AND peer=? AND endpoint IS NOT NULL",
            params![space, phone],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    if pair.is_some() {
        let now = now_ms();
        db.execute("DELETE FROM delivery_wake WHERE expires<=?", [now])?;
        if db.execute(
            "INSERT OR IGNORE INTO delivery_wake VALUES (?,?,?)",
            params![space, phone, now + 15_000],
        )? > 0
        {
            return Ok(pair);
        }
    }

    Ok(None)
}

impl Mesh {
    // This operation is reached only via an enabled, direct, pinned bridge.
    pub(in crate::mesh) async fn accept_delivery(
        &self,
        bridge: &str,
        host: &str,
        phone: &str,
        request: Delivery,
    ) -> Result<Value, String> {
        let scope = self.chat_book()?.space;
        let space = slot(&scope, host, bridge);
        let (action, endpoint, public) = match request {
            Delivery::Mailbox => {
                return self
                    .chat
                    .with(|db| Ok(json!(address(db, &scope, host, bridge, phone, now_ms())?)))
            }
            Delivery::Prepare => ("prepare", String::new(), String::new()),
            Delivery::Subscribe { endpoint, public } => ("subscribe", endpoint, public),
            Delivery::Unsubscribe => ("unsubscribe", String::new(), String::new()),
            Delivery::Deposit { packets, notify } => {
                return self.store_mail(&space, phone, packets, notify, None).await
            }
        };
        self.chat
            .with(|db| register(db, &space, phone, action, &endpoint, &public))
            .map_err(|_| DENIED.into())
    }

    async fn store_mail(
        &self,
        space: &str,
        phone: &str,
        packets: Vec<Value>,
        notify: bool,
        origin: Option<&str>,
    ) -> Result<Value, String> {
        let pair = self
            .chat
            .with(|db| {
                let pair: Option<(String, Vec<u8>)> = db
                    .query_row(
                        "SELECT endpoint,secret FROM web_push
                 WHERE space=? AND peer=? AND endpoint IS NOT NULL",
                        params![space, phone],
                        |r| Ok((r.get(0)?, r.get(1)?)),
                    )
                    .optional()?;
                let wake = queue(
                    db,
                    space,
                    phone,
                    &packets,
                    now_ms(),
                    notify && pair.is_some(),
                    origin,
                )?;
                Ok(pair.filter(|_| wake))
            })
            .map_err(|_| DENIED)?;
        let Some((raw, secret)) = pair else {
            return Ok(json!(false));
        };
        match self.post_wake(space, phone, raw, secret).await {
            Ok(sent) => Ok(json!(sent)),
            Err(_) => {
                let _ = self.chat.with(|db| {
                    Ok(db.execute(
                        "DELETE FROM delivery_wake WHERE slot=? AND phone=?",
                        params![space, phone],
                    )?)
                });
                Err(DENIED.into())
            }
        }
    }

    pub(super) fn delivery_request(
        self: &Arc<Self>,
        book: &Book,
        peer: &str,
        network: &str,
        msg: Pairing,
    ) {
        let home =
            book.peers.get(peer).is_some_and(|r| r.thread == OWN) && self.is_fleet_network(network);
        // A sender may leave one sealed line in an address the recipient
        // supplied over authenticated Chat. A manager never acts as the author.
        if msg.action == "drop" {
            let (Some(ticket), Some(packet), Some(phone)) = (msg.key, msg.value, msg.manager)
            else {
                return;
            };
            if ticket.len() > 96
                || packet.len() > MAX_PACKET
                || !valid_device(peer)
                || !valid_device(&phone)
                || phone == peer
            {
                return;
            }
            let Ok(Some((host, bridge))) = self.chat.with(|db| {
                Ok(destination(
                    db,
                    &book.space,
                    &phone,
                    peer,
                    &ticket,
                    now_ms(),
                )?)
            }) else {
                return;
            };
            let Ok(packet) = serde_json::from_str::<Value>(&packet) else {
                return;
            };
            let mesh = self.clone();
            let scope = book.space.clone();
            let sender = peer.to_owned();
            crate::spawn(async move {
                if mesh.delivery_provider(&host, &bridge).await
                    && mesh.chat_book().is_ok_and(|b| b.space == scope)
                {
                    let _ = mesh
                        .store_mail(
                            &slot(&scope, &host, &bridge),
                            &phone,
                            vec![packet],
                            true,
                            Some(&sender),
                        )
                        .await;
                }
            });
            return;
        }
        if msg.action == "offer" {
            let (Some(ticket), Some(gateway)) = (msg.key, msg.manager) else {
                return;
            };
            if !valid_device(&gateway)
                || gateway == peer
                || gateway == book.me
                || !valid_device(peer)
                || ticket.len() > 96
                || parse_address(&ticket, now_ms()).is_none()
                || !book.peers.contains_key(&gateway)
            {
                return;
            }
            let _ = self.chat.with(|db| {
                db.execute("DELETE FROM delivery_offer WHERE expires<=?", [now_ms()])?;
                db.execute(
                    "INSERT OR REPLACE INTO delivery_offer VALUES(?,?,?,?,?)",
                    params![book.space, peer, gateway, ticket, now_ms() + TTL],
                )?;
                Ok(())
            });
            return;
        }
        let pull = msg.action == "pull";
        if home == pull
            || !valid_device(peer)
            || msg.key.as_ref().is_some_and(|k| k.len() > 128)
            || msg
                .value
                .as_ref()
                .is_some_and(|v| v.len() > if pull { 32 } else { 4096 })
        {
            return;
        }
        let mesh = self.clone();
        let peer = peer.to_owned();
        let network = network.to_owned();
        let space = book.space.clone();
        crate::spawn(async move {
            let Pairing {
                request,
                action,
                value,
                key,
                manager,
                bridge,
            } = msg;
            let mut response = Pairing {
                request,
                action: "error".into(),
                value: None,
                key: None,
                manager,
                bridge,
            };
            if action == "providers" && home {
                if let Ok(mut options) = mesh.delivery_choices(&peer).await {
                    if mesh
                        .chat
                        .with(|db| replace_routes(db, &space, &peer, &options))
                        .is_err()
                    {
                        return;
                    }
                    // A sleeping manager must not delay discovery of a live one.
                    let answers = futures_util::future::join_all(options.iter().map(|o| async {
                        tokio::time::timeout(
                            Duration::from_secs(2),
                            mesh.delegate_delivery(
                                &peer,
                                o["peer"].as_str()?,
                                o["bridge"].as_str()?,
                                Delivery::Mailbox,
                            ),
                        )
                        .await
                        .ok()?
                        .ok()
                    }))
                    .await;
                    for (option, answer) in options.iter_mut().zip(answers) {
                        if let Some(ticket) = answer {
                            option["ticket"] = ticket;
                        }
                    }
                    response.action = "providers".into();
                    response.value = Some(json!(options).to_string());
                }
            } else if let (Some(gateway), Some(binding)) = (&response.manager, &response.bridge) {
                if !valid_device(gateway) || binding.len() != 40 || !binding.starts_with("ams-mgr-")
                {
                    return;
                }
                if pull {
                    // A phone may only fetch its own boxes over a second
                    // authenticated Chat path. The host could now be asleep.
                    if !mesh.delivery_provider(gateway, binding).await {
                        return;
                    }
                    let slot = slot(&space, gateway, binding);
                    let Ok(Some((token, text))) = mesh
                        .chat
                        .with(|db| Ok(next(db, &slot, &peer, value.as_deref(), now_ms())?))
                    else {
                        return;
                    };
                    response.key = Some(token);
                    response.action = "envelope".into();
                    response.value = Some(text);
                } else {
                    let op = match action.as_str() {
                        "prepare" => Delivery::Prepare,
                        "subscribe" => Delivery::Subscribe {
                            endpoint: value.unwrap_or_default(),
                            public: key.unwrap_or_default(),
                        },
                        "unsubscribe" => Delivery::Unsubscribe,
                        _ => return,
                    };
                    if let Ok(reply) = mesh.delegate_delivery(&peer, gateway, binding, op).await {
                        let Some(status) = reply["action"].as_str() else {
                            return;
                        };
                        response.action = status.into();
                        response.value = reply["value"].as_str().map(String::from);
                    }
                }
            }
            let Ok(current) = mesh.chat_book() else {
                return;
            };
            if current.space != space
                || current
                    .peers
                    .get(&peer)
                    .is_none_or(|r| (r.thread == OWN) != home)
            {
                return;
            }
            mesh.chat_background(peer, network, Wire::Push(response));
        });
    }

    // This manager may itself be a player, or already hold the line for a
    // player in its own fleet. Use the normal Chat outbox for the body.
    async fn wake_managed_contact(
        &self,
        book: &Book,
        phone: &str,
        lines: &[Line],
        slots: Vec<(String, String)>,
    ) {
        for (host, bridge) in slots {
            if !self.delivery_provider(&host, &bridge).await {
                continue;
            }
            let space = slot(&book.space, &host, &bridge);
            let pair = self.chat.with(|db| {
                for line in lines {
                    if line.at.abs_diff(now_ms()) > 120_000
                        || !waiting(db, &book.space, phone, &line.id)?
                        || visible_line(db, &book.space, &line.id)?
                            .is_none_or(|v| v.signature != line.signature)
                        || sync::setting(db, &book.space, &line.thread, "block")? == "1"
                    {
                        continue;
                    }
                    return take_wake(db, &space, phone);
                }
                Ok(None)
            });
            let Ok(Some((url, secret))) = pair else {
                continue;
            };
            let _ = self.post_wake(&space, phone, url, secret).await;
        }
    }

    // A phone can tell an established correspondent where to leave a
    // sealed message. Keep the signed line and the usual delivery receipt.
    pub(super) fn relay_unanswered(self: &Arc<Self>, book: &Book, phone: &str, lines: &[Line]) {
        let paths = self.chat.with(|db| {
            let mut q=db.prepare_cached(
                "SELECT gateway,ticket FROM delivery_offer WHERE space=? AND phone=? AND expires>? LIMIT 8"
            )?;
            let rows=q.query_map(params![book.space,phone,now_ms()],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?)))?;
            let mut active=db.prepare_cached(
                "SELECT host,bridge FROM delivery_address WHERE space=? AND phone=? AND expires>? LIMIT 8"
            )?;
            let registered=active.query_map(params![book.space,phone,now_ms()],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?)))?;
            Ok((rows.collect::<rusqlite::Result<Vec<_>>>()?,registered.collect::<rusqlite::Result<Vec<_>>>()?))
        });
        let Ok((offers, slots)) = paths else { return };
        if offers.is_empty() && slots.is_empty() {
            return;
        }
        let space = book.space.clone();
        let phone = phone.to_owned();
        let lines: Vec<_> = lines
            .iter()
            .filter(|l| {
                (l.author == book.me
                    || (!slots.is_empty()
                        && book.peers.get(&l.author).is_some_and(|r| r.thread == OWN)))
                    && l.group.is_none()
                    && l.withdrawn.is_none()
                    && l.attachment.is_none()
                    && !l.signature.is_empty()
                    && l.at.abs_diff(now_ms()) < TTL
            })
            .cloned()
            .collect();
        if lines.is_empty() {
            return;
        }
        let mesh = self.clone();
        crate::spawn(async move {
            tokio::time::sleep(Duration::from_secs(2)).await;
            let Ok(book) = mesh.chat_book() else { return };
            if space != book.space {
                return;
            }
            if !slots.is_empty() && book.peers.get(&phone).is_some_and(|r| r.thread != OWN) {
                mesh.wake_managed_contact(&book, &phone, &lines, slots)
                    .await;
            }
            for line in lines {
                if offers.is_empty()
                    || line.author != book.me
                    || !book.recipients(&line).contains(&phone)
                {
                    continue;
                }
                let Ok(Some(packet)) = mesh.chat.with(|db| {
                    if !waiting(db, &space, &phone, &line.id)?
                        || sync::setting(db, &space, &line.thread, "block")? == "1"
                        || visible_line(db, &space, &line.id)?
                            .is_none_or(|v| v.signature != line.signature)
                    {
                        return Ok(None);
                    }
                    let value = secure::seal(
                        db,
                        &book,
                        &phone,
                        "ams.delivery/direct/v1",
                        &Wire::Lines {
                            lines: vec![line.clone()],
                        },
                    )?;
                    Ok(Some(serde_json::to_string(&value)?))
                }) else {
                    continue;
                };
                for (gateway, ticket) in &offers {
                    if let Some(route) = book.peers.get(gateway) {
                        mesh.chat_background(
                            gateway.clone(),
                            route.network.clone(),
                            Wire::Push(Pairing {
                                request: new_id().unwrap_or_default(),
                                action: "drop".into(),
                                key: Some(ticket.clone()),
                                value: Some(packet.clone()),
                                manager: Some(phone.clone()),
                                bridge: None,
                            }),
                        );
                    }
                }
            }
        });
    }

    pub(super) async fn delegate_batch(
        self: &Arc<Self>,
        book: &Book,
        phone: &str,
        batch: &push::Batch,
    ) -> anyhow::Result<bool> {
        let links = self
            .chat
            .with(|db| Ok(routes(db, &book.space, phone)?))
            .map_err(anyhow::Error::msg)?;
        let mut sent = false;
        for (gateway, bridge) in links {
            let packets = self
                .chat
                .with(|db| {
                    let mut items = Vec::new();
                    for id in &batch.0 {
                        if let Some(packet) = envelope(db, book, phone, &bridge, id)? {
                            let wake = push::targets(db, &book.space, id)?
                                .iter()
                                .any(|p| p == phone);
                            items.push((packet, wake));
                        }
                    }
                    Ok(items)
                })
                .map_err(anyhow::Error::msg)?;
            for chunk in packets.chunks(PAGE) {
                let req = Delivery::Deposit {
                    packets: chunk.iter().map(|(p, _)| p.clone()).collect(),
                    notify: chunk.iter().any(|(_, wake)| *wake),
                };
                // Each live grant is checked again by delegate_delivery. One
                // sleeping manager must never suppress other delivery paths.
                if let Ok(result) = self.delegate_delivery(phone, &gateway, &bridge, req).await {
                    sent |= result == true;
                }
            }
        }
        Ok(sent)
    }
}

#[cfg(test)]
mod tests {
    use super::super::tests::{book, database, line};
    use super::*;

    #[test]
    fn managed_delivery_is_private_bound_to_the_phone_and_never_a_receipt() -> anyhow::Result<()> {
        let (mut source, phone, mut gateway) = (database(), database(), database());
        let pc = book("pc", &[("phone", OWN), ("visitor", "fleet:ab")]);
        let mobile = book("phone", &[("pc", OWN)]);
        let mut entry = line(1, "pc");
        entry.thread = OWN.into();
        entry.at = now_ms();
        entry.text = "Private message for this phone".into();
        assert!(store(&mut source, &pc, &entry, "pc")?);
        assert!(push::targets(&source, &pc.space, &entry.id)?.is_empty());
        source.execute(
            "INSERT INTO delivery_sender VALUES(?,?,?,?)",
            params![pc.space, "phone", "gateway", "bridge"],
        )?;
        assert_eq!(push::targets(&source, &pc.space, &entry.id)?, ["phone"]);
        assert!(envelope(&source, &pc, "phone", "bridge", &entry.id)?.is_none());
        for (a, da, b, db) in [
            (&pc, &source, &mobile, &phone),
            (&mobile, &phone, &pc, &source),
        ] {
            let secure::Packet::ChatKeyV2 { public, proof, .. } = secure::hello(da, a, true)?
            else {
                unreachable!()
            };
            secure::accept(db, b, &a.me, public, &proof)?;
        }
        assert!(envelope(&source, &pc, "visitor", "bridge", &entry.id)?.is_none());
        let packet = envelope(&source, &pc, "phone", "bridge", &entry.id)?.unwrap();
        let mailbox = slot("gateway", "pc", "bridge");
        let put = |db: &mut Connection, now| {
            queue(
                db,
                &mailbox,
                "phone",
                std::slice::from_ref(&packet),
                now,
                true,
                None,
            )
        };
        assert!(put(&mut gateway, 1)?);
        assert!(!put(&mut gateway, 2)?);
        let (ticket, body) = next(&gateway, &mailbox, "phone", None, 3)?.unwrap();
        assert!(!body.contains(&entry.text));
        assert!(next(&gateway, &mailbox, "another", Some(&ticket), 3)?.is_none());
        assert!(next(&gateway, "other", "phone", Some(&ticket), 3)?.is_none());
        assert_eq!(
            next(&gateway, &mailbox, "phone", None, 4)?.unwrap().0,
            ticket
        );
        let secure::Packet::SealedV2 {
            enc,
            body,
            signature,
        } = serde_json::from_str(&body)?
        else {
            unreachable!()
        };
        assert!(secure::open(
            &phone,
            &mobile,
            "pc",
            "ams.delivery/v1/stale",
            &enc,
            &body,
            &signature
        )
        .is_err());
        let Wire::Lines { lines } = secure::open(
            &phone,
            &mobile,
            "pc",
            "ams.delivery/v1/bridge",
            &enc,
            &body,
            &signature,
        )?
        else {
            unreachable!()
        };
        assert_eq!(lines[0].text, entry.text);
        assert_ne!(
            next(&gateway, &mailbox, "phone", Some(&ticket), 4)?
                .unwrap()
                .0,
            ticket
        );
        assert!(next(&gateway, &mailbox, "phone", None, TTL + 2)?.is_none());
        assert_eq!(pending(&source, &pc, "phone")?.len(), 1);
        source.execute("UPDATE delivery SET done=1 WHERE peer='phone'", [])?;
        assert!(envelope(&source, &pc, "phone", "bridge", &entry.id)?.is_none());
        Ok(())
    }

    #[test]
    fn manager_accepts_a_sealed_turn_while_both_home_pcs_are_offline() -> anyhow::Result<()> {
        let (mut src, dst, mut gateway) = (database(), database(), database());
        let sender = "a".repeat(52);
        let phone = "b".repeat(52);
        let thread = "fleet:game";
        let a = book(&sender, &[(&phone, thread)]);
        let b = book(&phone, &[(&sender, thread)]);
        for (from, local, to, remote) in [(&a, &src, &b, &dst), (&b, &dst, &a, &src)] {
            let secure::Packet::ChatKeyV2 { public, proof, .. } = secure::hello(local, from, true)?
            else {
                unreachable!()
            };
            secure::accept(remote, to, &from.me, public, &proof)?;
        }
        let secret = address(&gateway, "space", "host", "grant", &phone, 1)?;
        let key = ring::hmac::Key::new(ring::hmac::HMAC_SHA256, secret.as_bytes());
        let tag = ring::hmac::sign(&key, format!("ams.drop/v1/{sender}/{TTL}").as_bytes());
        let ticket = format!("{TTL}.{}", B64.encode(tag.as_ref()));
        assert!(destination(&gateway, "wrong", &phone, &sender, &ticket, 2)?.is_none());
        assert!(destination(&gateway, "space", &phone, "other", &ticket, 2)?.is_none());
        assert!(destination(&gateway, "space", &phone, &sender, &ticket, TTL + 1)?.is_none());
        let (host, bridge) = destination(&gateway, "space", &phone, &sender, &ticket, 2)?.unwrap();
        let mut turn = line(1, &sender);
        turn.thread = thread.into();
        turn.at = now_ms();
        turn.text = "Game move · test board".into();
        assert!(store(&mut src, &a, &turn, &sender)?);
        let page = pending(&src, &a, &phone)?;
        assert_eq!(page.len(), 1);
        let sealed = secure::seal(
            &src,
            &a,
            &phone,
            "ams.delivery/direct/v1",
            &Wire::Lines { lines: page },
        )?;
        let path = slot("space", &host, &bridge);
        assert!(!queue(
            &mut gateway,
            &path,
            &phone,
            &[json!(sealed)],
            2,
            false,
            Some(&sender)
        )?);
        let (_, copy) = next(&gateway, &path, &phone, None, 3)?.unwrap();
        assert!(!copy.contains("test board"));
        let record: Value = serde_json::from_str(&copy)?;
        assert_eq!(record["origin"], sender);
        let secure::Packet::SealedV2 {
            enc,
            signature,
            body,
        } = serde_json::from_value(record["packet"].clone())?
        else {
            unreachable!()
        };
        let Wire::Lines { lines } = secure::open(
            &dst,
            &b,
            &sender,
            "ams.delivery/direct/v1",
            &enc,
            &body,
            &signature,
        )?
        else {
            unreachable!()
        };
        assert_eq!(lines[0].text, turn.text);
        assert!(waiting(&src, &a.space, &phone, &turn.id)?);
        Ok(())
    }

    #[test]
    fn destinations_coexist_and_do_not_require_notifications() -> anyhow::Result<()> {
        let mut db = database();
        let from = book("desktop", &[("phone", OWN)]);
        let one = json!({"peer":"manager1","bridge":"one"});
        let two = json!({"peer":"manager2","bridge":"two"});
        replace_routes(&mut db, &from.space, "phone", &[one.clone(), two])?;
        let key = push::pair_slot(&db, &from.space, "phone", "prepare", "", "")?
            .1
            .unwrap();
        push::pair_slot(
            &db,
            &from.space,
            "phone",
            "subscribe",
            "https://web.push.apple.com/example",
            &key,
        )?;
        assert_eq!(routes(&db, &from.space, "phone")?.len(), 2);
        push::pair_slot(&db, &from.space, "phone", "unsubscribe", "", "")?;
        assert_eq!(routes(&db, &from.space, "phone")?.len(), 2);
        replace_routes(&mut db, &from.space, "phone", &[one])?;
        assert_eq!(
            routes(&db, &from.space, "phone")?,
            [("manager1".into(), "one".into())]
        );
        replace_routes(&mut db, &from.space, "phone", &[])?;
        assert!(routes(&db, &from.space, "phone")?.is_empty());
        Ok(())
    }

    #[test]
    fn subscriptions_are_bound_to_one_bridge_and_removal_keeps_chat() -> anyhow::Result<()> {
        let db = database();
        let a = slot("gateway", "host", "first");
        let b = slot("gateway", "host", "next");
        let endpoint = "https://fcm.googleapis.com/fcm/send/synthetic";
        let key = register(&db, &a, "phone", "prepare", "", "")?;
        let key = key["value"].as_str().unwrap();
        register(&db, &b, "phone", "prepare", "", "")?;
        assert!(register(&db, &b, "phone", "subscribe", endpoint, key).is_err());
        assert!(register(&db, &a, "phone", "subscribe", "https://localhost", key).is_err());
        assert_eq!(
            register(&db, &a, "phone", "subscribe", endpoint, key)?["action"],
            "enabled"
        );
        db.execute(
            "INSERT INTO delivery_mail VALUES(?,?,?,?,?)",
            params![a, "phone", "receipt", TTL, "ciphertext"],
        )?;
        register(&db, &b, "phone", "unsubscribe", "", "")?;
        assert!(next(&db, &a, "phone", None, 1)?.is_some());
        register(&db, &a, "phone", "unsubscribe", "", "")?;
        assert!(next(&db, &a, "phone", None, 1)?.is_some());
        assert!(register(&db, &a, "phone", "subscribe", endpoint, key).is_err());
        Ok(())
    }

    #[test]
    fn mailbox_rejects_commands_and_oversized_batches_atomically() -> anyhow::Result<()> {
        let mut gateway = database();
        for packet in [
            json!({"type":"identity","reveal":true}),
            json!({"type":"sealed_v2","enc":"bad","signature":"","body":"text"}),
            json!({"type":"sealed_v2","body":"a".repeat(MAX_PACKET)}),
        ] {
            assert!(queue(&mut gateway, "slot", "phone", &[packet], 1, true, None).is_err());
        }
        assert!(queue(
            &mut gateway,
            "slot",
            "phone",
            &vec![Value::Null; PAGE + 1],
            1,
            true,
            None
        )
        .is_err());
        assert!(next(&gateway, "slot", "phone", None, 1)?.is_none());
        Ok(())
    }
}

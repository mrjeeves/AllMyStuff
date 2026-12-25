//! A delivery provider is never a home peer. Pair via the pinned management
//! bridge. Keep the normal outbox until the actual phone signs a receipt.
use super::*;
use crate::mesh::management::Delivery;
use allmystuff_peer::management::valid_device;
use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B64, Engine as _};
use push::Pairing;

const TTL: u64 = 3 * 86400 * 1000;
const MAX_PACKET: usize = 65536;
const DENIED: &str = "Delivery unavailable";

pub(super) fn setup(db: &Connection) -> rusqlite::Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS delivery_sender(
        space TEXT,phone TEXT,manager TEXT,bridge TEXT,PRIMARY KEY(space,phone));
        CREATE TABLE IF NOT EXISTS delivery_mail(
        slot TEXT,phone TEXT,token TEXT,expires INTEGER,packet TEXT,
        PRIMARY KEY(slot,phone,token));
        CREATE INDEX IF NOT EXISTS delivery_expiry ON delivery_mail(expires);
        CREATE TABLE IF NOT EXISTS delivery_wake(
        slot TEXT,phone TEXT,expires INTEGER,PRIMARY KEY(slot,phone));",
    )?;
    db.execute("DELETE FROM delivery_mail WHERE expires<=?", [now_ms()])?;
    db.execute("DELETE FROM delivery_wake WHERE expires<=?", [now_ms()])?;
    Ok(())
}

fn slot(space: &str, host: &str, bridge: &str) -> String {
    format!("manager/{space}/{host}/{bridge}")
}

pub(super) fn forget(db: &Connection, slot: &str, phone: &str) -> rusqlite::Result<()> {
    db.execute(
        "DELETE FROM delivery_wake WHERE slot=? AND phone=?",
        params![slot, phone],
    )?;
    db.execute(
        "DELETE FROM delivery_mail WHERE slot=? AND phone=?",
        params![slot, phone],
    )?;
    Ok(())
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
    if status == "removed" {
        forget(db, space, phone)?;
    }
    Ok(json!({"action":status,"value":value}))
}

fn queue(
    db: &mut Connection,
    slot: &str,
    phone: &str,
    packets: &[Value],
    now: u64,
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
    let wake = tx.execute(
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

fn envelope(
    db: &Connection,
    book: &Book,
    phone: &str,
    bridge: &str,
    id: &str,
) -> anyhow::Result<Option<Value>> {
    if book.peers.get(phone).is_none_or(|r| r.thread != OWN)
        || !push::targets(db, &book.space, id)?
            .iter()
            .any(|p| p == phone)
    {
        return Ok(None);
    }
    let Some(line) = visible_line(db, &book.space, id)? else {
        return Ok(None);
    };
    if line.signature.is_empty()
        || !push::incoming(book, &line)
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

impl Mesh {
    // This operation is reached only via an enabled, direct, pinned bridge.
    pub(in crate::mesh) async fn accept_delivery(
        &self,
        bridge: &str,
        host: &str,
        phone: &str,
        request: Delivery,
    ) -> Result<Value, String> {
        let space = slot(&self.chat_book()?.space, host, bridge);
        let (action, endpoint, public) = match request {
            Delivery::Prepare => ("prepare", String::new(), String::new()),
            Delivery::Subscribe { endpoint, public } => ("subscribe", endpoint, public),
            Delivery::Unsubscribe => ("unsubscribe", String::new(), String::new()),
            Delivery::Deposit { packets } => {
                let (raw, secret, wake) = self
                    .chat
                    .with(|db| {
                        let pair: (String, Vec<u8>) = db.query_row(
                            "SELECT endpoint,secret FROM web_push
                         WHERE space=? AND peer=? AND endpoint IS NOT NULL",
                            params![space, phone],
                            |r| Ok((r.get(0)?, r.get(1)?)),
                        )?;
                        let wake = queue(db, &space, phone, &packets, now_ms())?;
                        Ok((pair.0, pair.1, wake))
                    })
                    .map_err(|_| DENIED)?;
                if !wake {
                    return Ok(json!(false));
                }
                return match self.post_wake(&space, phone, raw, secret).await {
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
                };
            }
        };
        self.chat
            .with(|db| register(db, &space, phone, action, &endpoint, &public))
            .map_err(|_| DENIED.into())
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
                if let Ok(options) = mesh.delivery_choices(&peer).await {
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
                        "unsubscribe" => {
                            let _ = mesh.chat.with(|db| {
                                Ok(db.execute(
                                    "DELETE FROM delivery_sender
                                 WHERE space=? AND phone=? AND manager=? AND bridge=?",
                                    params![space, peer, gateway, binding],
                                )?)
                            });
                            Delivery::Unsubscribe
                        }
                        _ => return,
                    };
                    if let Ok(reply) = mesh.delegate_delivery(&peer, gateway, binding, op).await {
                        let Some(status) = reply["action"].as_str() else {
                            return;
                        };
                        if status == "enabled"
                            && action == "subscribe"
                            && mesh
                                .chat
                                .with(|db| {
                                    Ok(db.execute(
                                        "INSERT OR REPLACE INTO delivery_sender VALUES(?,?,?,?)",
                                        params![space, peer, gateway, binding],
                                    )?)
                                })
                                .is_err()
                        {
                            return;
                        }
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

    pub(super) async fn delegate_batch(
        self: &Arc<Self>,
        book: &Book,
        phone: &str,
        batch: &push::Batch,
    ) -> anyhow::Result<Option<bool>> {
        let job = self
            .chat
            .with(|db| {
                let Some((gateway, bridge)) = db
                    .query_row(
                        "SELECT manager,bridge FROM delivery_sender WHERE space=? AND phone=?",
                        params![book.space, phone],
                        |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
                    )
                    .optional()?
                else {
                    return Ok(None);
                };
                let mut packets = Vec::new();
                for id in &batch.0 {
                    if let Some(packet) = envelope(db, book, phone, &bridge, id)? {
                        packets.push(packet);
                    }
                }
                Ok(Some((gateway, bridge, packets)))
            })
            .map_err(anyhow::Error::msg)?;
        let Some((gateway, bridge, packets)) = job else {
            return Ok(None);
        };
        let mut sent = false;
        for chunk in packets.chunks(PAGE) {
            let req = Delivery::Deposit {
                packets: chunk.to_vec(),
            };
            let result = self
                .delegate_delivery(phone, &gateway, &bridge, req)
                .await
                .map_err(anyhow::Error::msg)?;
            sent |= result == true;
        }
        Ok(Some(sent))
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
            queue(db, &mailbox, "phone", std::slice::from_ref(&packet), now)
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
    fn subscriptions_are_bound_to_one_bridge_and_removed_with_its_mail() -> anyhow::Result<()> {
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
        assert!(next(&db, &a, "phone", None, 1)?.is_none());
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
            assert!(queue(&mut gateway, "slot", "phone", &[packet], 1).is_err());
        }
        assert!(queue(
            &mut gateway,
            "slot",
            "phone",
            &vec![Value::Null; PAGE + 1],
            1
        )
        .is_err());
        assert!(next(&gateway, "slot", "phone", None, 1)?.is_none());
        Ok(())
    }
}

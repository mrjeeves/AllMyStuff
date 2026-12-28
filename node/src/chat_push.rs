//! Optional wake-ups for a browser on the signed home roster or through an
//! eligible external manager. One restricted
//! VAPID key per pairing. The provider gets an empty POST, never a Chat frame.
use super::*;
use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B64, Engine as _};
use reqwest::Url;
use ring::{
    rand::SystemRandom,
    signature::{EcdsaKeyPair, KeyPair, ECDSA_P256_SHA256_FIXED_SIGNING},
};

fn endpoint(raw: &str) -> Option<Url> {
    if raw.len() > 4096 || !raw.is_ascii() || raw.contains(['\\', '\r', '\n', '\t', ' ']) {
        return None;
    }
    let url = Url::parse(raw).ok()?;
    if url.scheme() != "https"
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.fragment().is_some()
    {
        return None;
    }
    // A paired browser must never turn the node into an arbitrary HTTP client.
    let path = url.path();
    let valid = match url.host_str()? {
        "fcm.googleapis.com" => path.starts_with("/fcm/send/") || path.starts_with("/wp/"),
        "updates.push.services.mozilla.com" => path.starts_with("/wpush/"),
        "web.push.apple.com" => path.len() > 1,
        host if host.ends_with(".notify.windows.com") => path == "/w" && url.query().is_some(),
        _ => false,
    };
    valid.then_some(url)
}

fn keypair(bytes: &[u8]) -> anyhow::Result<EcdsaKeyPair> {
    EcdsaKeyPair::from_pkcs8(
        &ECDSA_P256_SHA256_FIXED_SIGNING,
        bytes,
        &SystemRandom::new(),
    )
    .map_err(|_| anyhow::anyhow!("invalid Web Push key"))
}

fn authorization(url: &Url, secret: &[u8]) -> anyhow::Result<String> {
    let key = keypair(secret)?;
    let header = B64.encode(br#"{"typ":"JWT","alg":"ES256"}"#);
    let claims = B64.encode(serde_json::to_vec(&json!({
        "aud":url.origin().ascii_serialization(),
        "exp":now_ms()/1000+43200,
        "sub":"https://allmystuff.works/"
    }))?);
    let token = format!("{header}.{claims}");
    let sig = key
        .sign(&SystemRandom::new(), token.as_bytes())
        .map_err(|_| anyhow::anyhow!("Web Push signing failed"))?;
    Ok(format!(
        "vapid t={token}.{}, k={}",
        B64.encode(sig.as_ref()),
        B64.encode(key.public_key().as_ref())
    ))
}

fn sibling(book: &Book, peer: &str) -> bool {
    book.peers.get(peer).is_some_and(|r| r.thread == OWN)
}

fn pair(
    db: &Connection,
    book: &Book,
    peer: &str,
    action: &str,
    value: &str,
    key: &str,
) -> anyhow::Result<(&'static str, Option<String>)> {
    anyhow::ensure!(sibling(book, peer));
    if let Some(action) = action.strip_prefix("security_") {
        return pair_slot(
            db,
            &format!("security:{}", book.space),
            peer,
            action,
            value,
            key,
        );
    }
    pair_slot(db, &book.space, peer, action, value, key)
}

pub(super) fn pair_slot(
    db: &Connection,
    space: &str,
    peer: &str,
    action: &str,
    value: &str,
    key: &str,
) -> anyhow::Result<(&'static str, Option<String>)> {
    let slot = params![space, peer];
    if action == "unsubscribe" {
        db.execute("DELETE FROM web_push WHERE space=?1 AND peer=?2", slot)?;
        return Ok(("removed", None));
    }
    let saved: Option<Vec<u8>> = db
        .query_row(
            "SELECT secret FROM web_push WHERE space=?1 AND peer=?2",
            slot,
            |r| r.get(0),
        )
        .optional()?;
    let secret = match saved {
        Some(s) => s,
        None if action == "prepare" => {
            let doc = EcdsaKeyPair::generate_pkcs8(
                &ECDSA_P256_SHA256_FIXED_SIGNING,
                &SystemRandom::new(),
            )
            .map_err(|_| anyhow::anyhow!("Web Push key generation failed"))?;
            db.execute(
                "INSERT INTO web_push(space,peer,secret) VALUES (?,?,?)",
                params![space, peer, doc.as_ref()],
            )?;
            doc.as_ref().to_vec()
        }
        _ => anyhow::bail!("pairing expired"),
    };
    let public = B64.encode(keypair(&secret)?.public_key().as_ref());
    if action == "prepare" {
        return Ok(("key", Some(public)));
    }
    anyhow::ensure!(action == "subscribe" && key == public && endpoint(value).is_some());
    db.execute(
        "UPDATE web_push SET endpoint=?3 WHERE space=?1 AND peer=?2",
        params![space, peer, value],
    )?;
    Ok(("enabled", None))
}

pub(super) fn incoming(book: &Book, line: &Line) -> bool {
    line.withdrawn.is_none()
        && !attachments::continuation(line)
        && line.at.abs_diff(now_ms()) <= 120_000
        && (line.thread == OWN || (line.author != book.me && !sibling(book, &line.author)))
}

// Check the actual per-peer outbox, both when scheduling and after the
// normal Chat delivery grace period. Catch-up batches never enter this path.
pub(super) fn targets(db: &Connection, space: &str, id: &str) -> anyhow::Result<Vec<String>> {
    let mut stmt = db.prepare_cached(
        "SELECT d.peer FROM delivery d WHERE d.space=?1 AND d.id=?2 AND d.done=0 AND
        (EXISTS(SELECT 1 FROM web_push p WHERE p.space=d.space AND p.peer=d.peer AND p.endpoint IS NOT NULL)
        OR EXISTS(SELECT 1 FROM delivery_sender s WHERE s.space=d.space AND s.phone=d.peer))",
    )?;
    let rows = stmt.query_map(params![space, id], |r| r.get(0))?;
    let peers = rows.collect::<Result<Vec<String>, _>>()?;
    // A withdrawal still needs delivery, but must not wake a browser or
    // leave a pending alert for a file removed during the grace period.
    if !peers.is_empty() {
        let Some(line) = visible_line(db, space, id)? else {
            return Ok(Vec::new());
        };
        if sync::quiet(db, space, &line.thread)?
            || sync::has(db, space, &line.thread, "read", id)?
            || sync::has(db, space, &line.thread, "delete", id)?
        {
            return Ok(Vec::new());
        }
    }
    Ok(peers)
}

// A burst is one pending wake per browser, independent of the number of
// conversations. A read/withdrawal of the newest ID must not hide earlier IDs.
#[derive(Default)]
pub(super) struct Batch(pub(super) std::collections::VecDeque<String>);
impl Batch {
    fn add(&mut self, id: String) {
        if self.0.len() >= 128 {
            self.0.pop_front();
        }
        self.0.push_back(id);
    }

    fn pending(&self, db: &Connection, space: &str, peer: &str) -> anyhow::Result<bool> {
        for id in self.0.iter().rev() {
            if targets(db, space, id)?.iter().any(|p| p == peer) {
                return Ok(true);
            }
        }
        Ok(false)
    }
}

#[derive(Serialize, Deserialize)]
pub(super) struct Pairing {
    pub(super) request: String,
    pub(super) action: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) value: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) key: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) manager: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) bridge: Option<String>,
}
impl Mesh {
    pub(super) fn pair_browser(
        self: &Arc<Self>,
        book: &Book,
        peer: &str,
        network: &str,
        msg: Pairing,
    ) {
        if msg.request.is_empty() || msg.request.len() > 64 {
            return;
        }
        if msg.action.starts_with("security_") && (msg.manager.is_some() || msg.bridge.is_some()) {
            return;
        }
        if msg.action == "pull"
            || msg.action == "drop"
            || msg.action == "offer"
            || msg.action == "providers"
            || msg.manager.is_some()
            || msg.bridge.is_some()
        {
            self.delivery_request(book, peer, network, msg);
            return;
        }
        let Pairing {
            request,
            action,
            value,
            key,
            ..
        } = msg;
        if !self.is_fleet_network(network)
            || !sibling(book, peer)
            || request.len() > 64
            || !matches!(
                action.strip_prefix("security_").unwrap_or(&action),
                "prepare" | "subscribe" | "unsubscribe"
            )
        {
            return;
        }
        let (status, value) = self
            .chat
            .with(|db| {
                pair(
                    db,
                    book,
                    peer,
                    &action,
                    value.as_deref().unwrap_or_default(),
                    key.as_deref().unwrap_or_default(),
                )
            })
            .unwrap_or(("error", None));
        self.chat_background(
            peer.into(),
            network.into(),
            Wire::Push(Pairing {
                request,
                action: status.into(),
                value,
                key: None,
                manager: None,
                bridge: None,
            }),
        );
    }

    // This separate subscription never enters the Chat outbox or a manager
    // handoff. The app has already synced the incident using fleet policy.
    pub(super) fn notify_security(self: &Arc<Self>, book: &Book) -> Result<(), String> {
        let space = format!("security:{}", book.space);
        let peers = self.chat.with(|db| {
            let mut q =
                db.prepare("SELECT peer FROM web_push WHERE space=? AND endpoint IS NOT NULL")?;
            let rows = q.query_map([&space], |row| row.get::<_, String>(0))?;
            Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
        })?;
        if peers.is_empty() {
            return Ok(());
        }
        {
            let mut last = self.chat.security_wake.lock();
            if last
                .as_ref()
                .is_some_and(|(s, t)| s == &space && t.elapsed() < Duration::from_secs(15))
            {
                return Ok(());
            }
            *last = Some((space.clone(), std::time::Instant::now()));
        }
        for peer in peers.into_iter().filter(|p| sibling(book, p)) {
            let mesh = self.clone();
            let slot = space.clone();
            crate::spawn(async move {
                let Ok(current) = mesh.chat_book() else {
                    return;
                };
                if slot != format!("security:{}", current.space) || !sibling(&current, &peer) {
                    return;
                }
                let Ok(Some((url,key))) = mesh.chat.with(|db| {
                    Ok(db.query_row("SELECT endpoint, secret FROM web_push WHERE space=? AND peer=? AND endpoint IS NOT NULL",
                        params![slot,peer], |r| Ok((r.get::<_,String>(0)?,r.get::<_,Vec<u8>>(1)?))).optional()?)
                }) else {return};
                // Identical empty provider request. Only the browser's own
                // service worker scope identifies this as a security wake.
                let _ = mesh.post_wake(&slot, &peer, url, key).await;
            });
        }
        Ok(())
    }

    pub(super) fn notify_browsers(self: &Arc<Self>, book: &Book, ids: &[String]) {
        if ids.is_empty() {
            return;
        }
        let items = self.chat.with(|db| {
            let mut items = HashMap::<String, Vec<String>>::new();
            for id in ids {
                let mut peers=targets(db,&book.space,id)?;
                // Muting alerts must not prevent delivery of the Chat itself.
                let mut q=db.prepare_cached(
                    "SELECT d.peer FROM delivery d WHERE d.space=? AND d.id=? AND d.done=0 AND
                     EXISTS(SELECT 1 FROM delivery_sender s WHERE s.space=d.space AND s.phone=d.peer)"
                )?;
                for p in q.query_map(params![book.space,id],|r|r.get::<_,String>(0))?{
                    let phone=p?;
                    if !peers.contains(&phone){peers.push(phone);}
                }
                for peer in peers {
                    if sibling(book, &peer) {
                        items.entry(peer).or_default().push(id.clone());
                    }
                }
            }
            Ok(items)
        });
        let Ok(items) = items else {
            return;
        };
        for (peer, ids) in items {
            let slot = (book.space.clone(), peer);
            {
                let mut wakes = self.chat.wakes.lock();
                let running = wakes.contains_key(&slot);
                let batch = wakes.entry(slot.clone()).or_default();
                for id in ids {
                    batch.add(id);
                }
                if running {
                    continue;
                }
            }
            let mesh = Arc::downgrade(self);
            crate::spawn(async move {
                // Fixed first deadline, then one reminder at most every 15s.
                // Merge arrivals during the HTTP request and the cooldown.
                let mut delay = 5;
                loop {
                    tokio::time::sleep(Duration::from_secs(delay)).await;
                    let Some(mesh) = mesh.upgrade() else { return };
                    let batch = {
                        let mut wakes = mesh.chat.wakes.lock();
                        let Some(batch) = wakes.get_mut(&slot) else {
                            return;
                        };
                        if batch.0.is_empty() {
                            wakes.remove(&slot);
                            return;
                        }
                        std::mem::take(batch)
                    };
                    for attempt in 0..3 {
                        match mesh.wake_browser(&slot.0, &slot.1, &batch).await {
                            Ok(true) => {
                                delay = 15;
                                break;
                            }
                            Ok(false) => {
                                delay = 5;
                                break;
                            }
                            Err(_) if attempt < 2 => {
                                tokio::time::sleep(Duration::from_secs([5, 15][attempt])).await;
                            }
                            // Never log provider endpoints, subscription secrets or message text.
                            Err(_) => tracing::debug!(
                                "Chat push deferred after transient provider failures"
                            ),
                        }
                    }
                }
            });
        }
    }

    // True only when the push provider accepted the wake. Each attempt
    // rechecks eligibility and the current subscription after waiting.
    async fn wake_browser(
        self: &Arc<Self>,
        space: &str,
        peer: &str,
        batch: &Batch,
    ) -> anyhow::Result<bool> {
        let Ok(book) = self.chat_book() else {
            return Ok(false);
        };
        if book.space != space || !sibling(&book, peer) {
            return Ok(false);
        }
        let (local, relayed) = tokio::join!(
            self.wake_local(space, peer, batch),
            self.delegate_batch(&book, peer, batch)
        );
        if matches!(local, Ok(true)) || matches!(relayed, Ok(true)) {
            return Ok(true);
        }
        local?;
        relayed
    }

    async fn wake_local(&self, space: &str, peer: &str, batch: &Batch) -> anyhow::Result<bool> {
        let Some((raw, secret)) = self
            .chat
            .with(|db| {
                if !batch.pending(db, space, peer)? {
                    return Ok(None);
                }
                Ok(db
                    .query_row(
                        "SELECT endpoint,secret FROM web_push WHERE space=?1 AND peer=?2 AND endpoint IS NOT NULL",
                        params![space, peer],
                        |r| Ok((r.get::<_, String>(0)?, r.get::<_, Vec<u8>>(1)?)),
                    )
                    .optional()?)
            })
            .map_err(anyhow::Error::msg)?
        else {
            return Ok(false);
        };
        self.post_wake(space, peer, raw, secret).await
    }

    pub(super) async fn post_wake(
        &self,
        space: &str,
        peer: &str,
        raw: String,
        secret: Vec<u8>,
    ) -> anyhow::Result<bool> {
        let Some(url) = endpoint(&raw) else {
            return Ok(false);
        };
        let auth = authorization(&url, &secret)?;
        let client = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(8))
            .build()?;
        let result = client
            .post(url)
            .header("Authorization", auth)
            .header("TTL", "120")
            .header("Topic", "ams-chat")
            .body(Vec::new())
            .send()
            .await?;
        if matches!(result.status().as_u16(), 404 | 410) {
            let _ = self.chat.with(|db| {
                db.execute(
                    "DELETE FROM web_push WHERE space=?1 AND peer=?2 AND endpoint=?3",
                    params![space, peer, raw],
                )?;
                Ok(())
            });
        }
        let status = result.status();
        anyhow::ensure!(
            !status.is_server_error() && status.as_u16() != 429 && status.as_u16() != 408,
            "Temporary push provider error"
        );
        if !status.is_success() {
            tracing::debug!(code = status.as_u16(), "Chat push rejected");
        }
        Ok(status.is_success())
    }
}

#[cfg(test)]
mod tests {
    use super::super::tests::{book, database, line};
    use super::*;
    const URL: &str = "https://fcm.googleapis.com/fcm/send/synthetic";

    #[test]
    fn endpoints_are_restricted_and_vapid_is_bound_to_provider_origin() {
        for bad in [
            "http://fcm.googleapis.com/fcm/send/test",
            "https://example.org/wpush/v2/abc",
            "https://127.0.0.1/fcm/send/a",
            "https://web.push.apple.com@localhost/",
            "https://fcm.googleapis.com:8000/fcm/send/test",
            "https://fcm.googleapis.com/admin",
            "https://evilnotify.windows.com/w?test",
            "https://web.push.apple.com.example.org/xyz",
        ] {
            assert!(endpoint(bad).is_none());
        }
        let secret =
            EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &SystemRandom::new())
                .unwrap();
        for raw in [
            URL,
            "https://updates.push.services.mozilla.com/wpush/v2/token",
            "https://web.push.apple.com/abc",
        ] {
            let url = endpoint(raw).unwrap();
            let auth = authorization(&url, secret.as_ref()).unwrap();
            let (jwt, key) = auth
                .strip_prefix("vapid t=")
                .unwrap()
                .split_once(", k=")
                .unwrap();
            let (data, sig) = jwt.rsplit_once('.').unwrap();
            let public = B64.decode(key).unwrap();
            assert_eq!(
                public,
                keypair(secret.as_ref()).unwrap().public_key().as_ref()
            );
            ring::signature::UnparsedPublicKey::new(
                &ring::signature::ECDSA_P256_SHA256_FIXED,
                public,
            )
            .verify(data.as_bytes(), &B64.decode(sig).unwrap())
            .unwrap();
            let claims: Value =
                serde_json::from_slice(&B64.decode(data.split_once('.').unwrap().1).unwrap())
                    .unwrap();
            assert_eq!(claims["aud"], url.origin().ascii_serialization());
            assert!(!claims
                .to_string()
                .contains(url.path().trim_start_matches('/')));
        }
    }

    #[test]
    fn newest_receipt_does_not_cancel_a_different_pending_wake() {
        let mut db = database();
        let book = book("pc", &[("phone", OWN), ("sender", "fleet:ab")]);
        let key = pair(&db, &book, "phone", "prepare", "", "")
            .unwrap()
            .1
            .unwrap();
        pair(&db, &book, "phone", "subscribe", URL, &key).unwrap();
        let mut batch = Batch::default();
        for i in 1..=2 {
            let mut l = line(i, "sender");
            l.at = now_ms();
            batch.add(l.id.clone());
            receive_lines(&mut db, &book, "sender", &book.peers["sender"], vec![l]).unwrap();
        }
        assert!(batch.pending(&db, &book.space, "phone").unwrap());
        for i in [2, 1] {
            sync::acknowledge_delivery(&mut db, &book, "phone", &[line(i, "sender").id]).unwrap();
            assert_eq!(batch.pending(&db, &book.space, "phone").unwrap(), i == 2);
        }
    }

    #[test]
    fn attachment_wakes_only_while_available_and_removal_is_silent() {
        let mut db = database();
        let b = book("desktop", &[("browser", OWN), ("sender", "fleet:ab")]);
        let key = pair(&db, &b, "browser", "prepare", "", "")
            .unwrap()
            .1
            .unwrap();
        pair(&db, &b, "browser", "subscribe", URL, &key).unwrap();
        let receive = |db: &mut Connection, msg| {
            receive_lines(db, &b, "sender", &b.peers["sender"], vec![msg]).unwrap()
        };
        let mut file = line(1, "sender");
        file.at = now_ms();
        file.attachment = Some(
            serde_json::from_value(json!({
                "name":"photo.jpg", "size":42, "sha256":"a".repeat(64)
            }))
            .unwrap(),
        );
        assert_eq!(receive(&mut db, file.clone()).wakes, [file.id.clone()]);
        assert_eq!(targets(&db, &b.space, &file.id).unwrap(), ["browser"]);
        assert!(receive(&mut db, file.clone()).wakes.is_empty());

        let mut removal = line(2, "sender");
        removal.at = now_ms();
        removal.withdrawn = Some(file.id.clone());
        let receipt = receive(&mut db, removal.clone());
        assert_eq!(receipt.saved, [removal.id.clone()]);
        assert!(receipt.wakes.is_empty());
        assert!(targets(&db, &b.space, &file.id).unwrap().is_empty());
        assert!(targets(&db, &b.space, &removal.id).unwrap().is_empty());
    }

    #[test]
    fn security_subscription_is_sibling_only_and_independent_of_chat() {
        let db = database();
        let b = book("desktop", &[("phone", OWN), ("guest", "fleet:abc")]);
        assert!(pair(&db, &b, "guest", "security_prepare", "", "").is_err());
        let key = pair(&db, &b, "phone", "security_prepare", "", "")
            .unwrap()
            .1
            .unwrap();
        let chat = pair(&db, &b, "phone", "prepare", "", "")
            .unwrap()
            .1
            .unwrap();
        assert_ne!(key, chat);
        assert!(pair(&db, &b, "phone", "security_subscribe", URL, &chat).is_err());
        pair(&db, &b, "phone", "security_subscribe", URL, &key).unwrap();
        pair(&db, &b, "phone", "security_unsubscribe", "", "").unwrap();
        assert_ne!(
            pair(&db, &b, "phone", "security_prepare", "", "")
                .unwrap()
                .1
                .unwrap(),
            key
        );
        assert_eq!(
            pair(&db, &b, "phone", "prepare", "", "")
                .unwrap()
                .1
                .unwrap(),
            chat
        );
    }

    #[test]
    fn pairing_is_private_and_revocable_and_delivery_receipts_suppress_wakes() {
        let mut db = database();
        let b = book(
            "desktop",
            &[("browser", OWN), ("other", OWN), ("guest", "fleet:abc")],
        );
        assert!(pair(&db, &b, "guest", "prepare", "", "").is_err());
        let key = pair(&db, &b, "browser", "prepare", "", "")
            .unwrap()
            .1
            .unwrap();
        assert_eq!(
            pair(&db, &b, "browser", "prepare", "", "")
                .unwrap()
                .1
                .unwrap(),
            key
        );
        assert_ne!(
            pair(&db, &b, "other", "prepare", "", "")
                .unwrap()
                .1
                .unwrap(),
            key
        );
        assert!(pair(&db, &b, "browser", "subscribe", URL, "wrong").is_err());
        assert!(pair(&db, &b, "browser", "subscribe", "https://localhost", &key).is_err());
        let msg: Wire =
            serde_json::from_value(json!({"type":"push","request":"r","action":"prepare"}))
                .unwrap();
        assert_eq!(json!(msg)["action"], "prepare");
        pair(&db, &b, "browser", "subscribe", URL, &key).unwrap();
        let mut l = line(1, "desktop");
        l.thread = OWN.into();
        assert!(!incoming(&b, &l));
        l.at = now_ms();
        assert!(incoming(&b, &l));
        assert!(store(&mut db, &b, &l, &b.me).unwrap());
        assert!(!store(&mut db, &b, &l, &b.me).unwrap());
        assert_eq!(targets(&db, &b.space, &l.id).unwrap(), ["browser"]);
        assert!(targets(&db, "desktop:2", &l.id).unwrap().is_empty());
        acknowledge(&mut db, &b.space, "browser", std::slice::from_ref(&l.id)).unwrap();
        assert!(targets(&db, &b.space, &l.id).unwrap().is_empty());
        l.id = new_id().unwrap();
        store(&mut db, &b, &l, &b.me).unwrap();
        assert_eq!(targets(&db, &b.space, &l.id).unwrap(), ["browser"]);
        pair(&db, &b, "browser", "unsubscribe", "", "").unwrap();
        assert!(targets(&db, &b.space, &l.id).unwrap().is_empty());
        l.thread = "fleet:abc".into();
        assert!(!incoming(&b, &l));
        l.author = "other".into();
        assert!(!incoming(&b, &l));
        l.author = "guest".into();
        assert!(incoming(&b, &l));
    }
}

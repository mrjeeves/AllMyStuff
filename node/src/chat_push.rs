//! Optional wake-ups for a browser on the signed home roster. One restricted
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
    let slot = params![book.space, peer];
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
                params![book.space, peer, doc.as_ref()],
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
        params![book.space, peer, value],
    )?;
    Ok(("enabled", None))
}

pub(super) fn incoming(book: &Book, line: &Line) -> bool {
    line.withdrawn.is_none()
        && line.at.abs_diff(now_ms()) <= 120_000
        && (line.thread == OWN || (line.author != book.me && !sibling(book, &line.author)))
}

// Check the actual per-peer outbox, both when scheduling and after the
// normal Chat delivery grace period. Catch-up batches never enter this path.
fn targets(db: &Connection, space: &str, id: &str) -> anyhow::Result<Vec<String>> {
    let mut stmt = db.prepare_cached(
        "SELECT p.peer FROM web_push p WHERE p.space=?1
        AND p.endpoint IS NOT NULL AND EXISTS (SELECT 1 FROM delivery d
        WHERE d.space=p.space AND d.peer=p.peer AND d.id=?2 AND d.done=0)",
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

#[derive(Serialize, Deserialize)]
pub(super) struct Pairing {
    request: String,
    action: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    value: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    key: Option<String>,
}
impl Mesh {
    pub(super) fn pair_browser(
        self: &Arc<Self>,
        book: &Book,
        peer: &str,
        network: &str,
        msg: Pairing,
    ) {
        let Pairing {
            request,
            action,
            value,
            key,
        } = msg;
        if !self.is_fleet_network(network)
            || !sibling(book, peer)
            || request.len() > 64
            || !matches!(action.as_str(), "prepare" | "subscribe" | "unsubscribe")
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
            }),
        );
    }

    pub(super) fn notify_browsers(self: &Arc<Self>, book: &Book, ids: &[String]) {
        if ids.is_empty() {
            return;
        }
        let Ok(items) = self.chat.with(|db| {
            let mut items = HashMap::new();
            for id in ids {
                for peer in targets(db, &book.space, id)? {
                    if sibling(book, &peer) {
                        items.insert(peer, id.clone());
                    }
                }
            }
            Ok(items)
        }) else {
            return;
        };
        for (peer, id) in items {
            let slot = (book.space.clone(), peer);
            if self.chat.wakes.lock().insert(slot.clone(), id).is_some() {
                continue;
            }
            let mesh = self.clone();
            crate::spawn(async move {
                tokio::time::sleep(Duration::from_secs(5)).await;
                let id = mesh.chat.wakes.lock().remove(&slot);
                if let Some(id) = id {
                    let _ = mesh.wake_browser(&slot.0, &slot.1, &id).await;
                }
            });
        }
    }

    async fn wake_browser(&self, space: &str, peer: &str, id: &str) -> anyhow::Result<()> {
        let Ok(book) = self.chat_book() else {
            return Ok(());
        };
        if book.space != space || !sibling(&book, peer) {
            return Ok(());
        }
        let Ok(Some((raw, secret))) = self.chat.with(|db| {
            if !targets(db, space, id)?.iter().any(|p| p == peer) {
                return Ok(None);
            }
            Ok(db
                .query_row(
                    "SELECT endpoint,secret FROM web_push WHERE space=?1 AND peer=?2",
                    params![space, peer],
                    |r| Ok((r.get::<_, String>(0)?, r.get::<_, Vec<u8>>(1)?)),
                )
                .optional()?)
        }) else {
            return Ok(());
        };
        let Some(url) = endpoint(&raw) else {
            return Ok(());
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
                Ok(db.execute(
                    "DELETE FROM web_push WHERE space=?1 AND peer=?2 AND endpoint=?3",
                    params![space, peer, raw],
                )?)
            });
        }
        Ok(())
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

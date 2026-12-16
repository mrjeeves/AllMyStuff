//! Chat v2. Establish device-specific keys over an already authenticated
//! AMS route, pin them, and use signed X-Wing HPKE per recipient.
//! A separate ML-DSA-65 signature travels with the original message on relay.
use super::*;
include!("chat_wire.rs");

pub(super) fn setup(db: &Connection) -> rusqlite::Result<()> {
    db.execute_batch("CREATE TABLE IF NOT EXISTS chat_local(device TEXT PRIMARY KEY, secret BLOB NOT NULL);
        CREATE TABLE IF NOT EXISTS chat_keys(space TEXT,device TEXT,public TEXT NOT NULL,PRIMARY KEY(space,device));")
}

impl Device {
    fn load(db: &Connection, me: &str) -> anyhow::Result<Self> {
        let seed: Option<Vec<u8>> = db
            .query_row("SELECT secret FROM chat_local WHERE device=?", [me], |r| {
                r.get(0)
            })
            .optional()?;
        let secret = Zeroizing::new(if let Some(seed) = seed {
            seed
        } else {
            let seed = rand::random::<[u8; 64]>().to_vec();
            db.execute("INSERT INTO chat_local VALUES(?,?)", params![me, seed])?;
            seed
        });
        Self::new(&secret)
    }
}
pub(super) fn signing(db: &Connection, b: &Book, id: &str) -> anyhow::Result<Option<String>> {
    if id == b.me {
        return Ok(Some(Device::load(db, id)?.public().signing));
    }
    Ok(keys(db, b, id)?.map(|k| k.signing))
}
fn keys(db: &Connection, b: &Book, peer: &str) -> anyhow::Result<Option<Keys>> {
    let raw: Option<String> = db
        .query_row(
            "SELECT public FROM chat_keys WHERE space=? AND device=?",
            params![b.space, peer],
            |r| r.get(0),
        )
        .optional()?;
    Ok(raw.map(|s| serde_json::from_str(&s)).transpose()?)
}
pub(super) fn peers(db: &Connection, b: &Book) -> anyhow::Result<Vec<String>> {
    let mut q = db.prepare("SELECT device FROM chat_keys WHERE space=?")?;
    let rows = q.query_map([&b.space], |r| r.get::<_, String>(0))?;
    Ok(rows
        .filter_map(Result::ok)
        .filter(|p| b.peers.contains_key(p))
        .collect())
}
// Bind both keys to this authenticated device. This proves possession of
// the signing key, without replacing the transport's first-contact trust.
pub(super) fn accept(
    db: &Connection,
    b: &Book,
    peer: &str,
    public: Keys,
    proof: &str,
) -> anyhow::Result<bool> {
    ensure!(
        public.signing.len() == 2603
            && public.exchange.len() == 1622
            && proof.len() == 4412
            && verify(&public.signing, &introduction(peer, &public)?, proof),
        "Invalid Chat key proof"
    );
    pin(db, b, peer, public)
}

pub(super) fn pin(db: &Connection, b: &Book, peer: &str, public: Keys) -> anyhow::Result<bool> {
    ensure!(b.peers.contains_key(peer), "Invalid Chat identity");
    check(peer, &b.me, &public)?;
    if let Some(prev) = keys(db, b, peer)? {
        ensure!(
            prev == public,
            "Chat key changed; verify this device before reconnecting"
        );
        return Ok(false);
    }
    db.execute(
        "INSERT INTO chat_keys VALUES(?,?,?)",
        params![b.space, peer, serde_json::to_string(&public)?],
    )?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::super::tests::{book, database, line};
    use super::*;
    #[test]
    fn handshake_binds_both_keys_and_rejects_downgrade() -> anyhow::Result<()> {
        let (a, b) = (book("a", &[("b", OWN)]), book("b", &[("a", OWN)]));
        let (da, db) = (database(), database());
        let wire = Wire::Lines {
            lines: vec![line(1, "a")],
        };
        assert!(serde_json::from_value::<Packet>(json!(wire)).is_err());
        let Packet::ChatKeyV2 { public, proof, .. } = seal(&da, &a, "b", "net", &wire)? else {
            panic!("Sent content before authentication")
        };
        let mut altered = public.clone();
        altered.exchange = Device::load(&db, "b")?.public().exchange;
        assert!(accept(&db, &b, "a", altered, &proof).is_err());
        assert!(accept(&db, &b, "a", public, &proof)?);
        let Packet::ChatKeyV2 { public, proof, .. } = hello(&db, &b, true)? else {
            unreachable!()
        };
        assert!(accept(&da, &a, "b", public, &proof)?);
        assert_eq!(comparison(&da, &a, "b")?, comparison(&db, &b, "a")?);
        Ok(())
    }
    #[test]
    fn three_devices_seal_relay_and_reject_tampering() -> anyhow::Result<()> {
        let a = book("a", &[("b", OWN), ("c", "fleet:t")]);
        let b = book("b", &[("a", OWN), ("c", "fleet:t")]);
        let c = book("c", &[("a", "fleet:t"), ("b", "fleet:t")]);
        let (da, db, dc) = (database(), database(), database());
        for (src, s, dest, d) in [
            (&da, &a, &db, &b),
            (&db, &b, &da, &a),
            (&da, &a, &dc, &c),
            (&db, &b, &dc, &c),
            (&dc, &c, &db, &b),
        ] {
            pin(dest, d, &s.me, Device::load(src, &s.me)?.public())?;
        }
        assert!(pin(&dc, &c, "b", Device::load(&da, "a")?.public()).is_err());
        let mut m = line(42, "a");
        m.thread = "fleet:t".into();
        m.text = "hidden payload".into();
        sign_line(&da, &a, &mut m, "")?;
        for (src, s, dest, d) in [(&da, &a, &db, &b), (&db, &b, &dc, &c)] {
            let packet = seal(
                src,
                s,
                &d.me,
                "mesh",
                &Wire::Lines {
                    lines: vec![m.clone()],
                },
            )?;
            assert!(!serde_json::to_string(&packet)?.contains("hidden payload"));
            let Packet::SealedV2 {
                enc,
                body,
                signature,
            } = packet
            else {
                panic!()
            };
            assert!(open(dest, d, &s.me, "other", &enc, &body, &signature).is_err());
            assert!(open(
                dest,
                d,
                &s.me,
                "mesh",
                &enc,
                &format!("{body}A"),
                &signature
            )
            .is_err());
            let Wire::Lines { lines } = open(dest, d, &s.me, "mesh", &enc, &body, &signature)?
            else {
                panic!()
            };
            assert!(valid_author(dest, d, &s.me, &lines[0], "")?);
            m = lines[0].clone();
        }
        m.text = "edited by helper".into();
        assert!(!valid_author(&dc, &c, "b", &m, "")?);
        Ok(())
    }
}

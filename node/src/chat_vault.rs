//! One random database key per installation. Never replace missing keys on
//! existing encrypted archives. SQLite stores the FTS index in the same file.
use super::*;
use anyhow::{ensure, Context};
use std::{
    fs,
    io::{Read, Write},
    path::Path,
};
use zeroize::Zeroizing;

#[cfg(windows)]
fn wrap(bytes: &[u8], encrypt: bool) -> anyhow::Result<Vec<u8>> {
    use windows::Win32::{
        Foundation::{LocalFree, HLOCAL},
        Security::Cryptography::*,
    };
    let input = CRYPT_INTEGER_BLOB {
        cbData: bytes.len().try_into()?,
        pbData: bytes.as_ptr().cast_mut(),
    };
    let mut output = CRYPT_INTEGER_BLOB::default();
    // Always On and the interactive process must open the same archive. Machine
    // scope protects an off-machine copy. The state directory ACL still matters.
    unsafe {
        if encrypt {
            CryptProtectData(
                &input,
                windows::core::PCWSTR::null(),
                None,
                None,
                None,
                CRYPTPROTECT_LOCAL_MACHINE | CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )?;
        } else {
            CryptUnprotectData(
                &input,
                None,
                None,
                None,
                None,
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )?;
        }
        let data = std::slice::from_raw_parts_mut(output.pbData, output.cbData as usize);
        let result = data.to_vec();
        zeroize::Zeroize::zeroize(data);
        let _ = LocalFree(Some(HLOCAL(output.pbData.cast())));
        Ok(result)
    }
}
#[cfg(not(windows))]
fn wrap(bytes: &[u8], _: bool) -> anyhow::Result<Vec<u8>> {
    Ok(bytes.to_vec())
}

fn create(path: &Path) -> std::io::Result<fs::File> {
    let mut opts = fs::OpenOptions::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    opts.create_new(true).write(true).open(path)
}

fn key(dir: &Path, allow_new: bool) -> anyhow::Result<Zeroizing<Vec<u8>>> {
    let secrets = dir.join(".secrets");
    let mut builder = fs::DirBuilder::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.recursive(true).create(&secrets)?;
    let path = secrets.join("ams-chat.key");
    if !path.try_exists()? {
        ensure!(
            allow_new,
            "Chat key missing. Restore the original .secrets/ams-chat.key with the archive."
        );
        let secret = Zeroizing::new(rand::random::<[u8; 32]>());
        let mut file = create(&path)?;
        let bytes = Zeroizing::new(wrap(secret.as_slice(), true)?);
        file.write_all(&bytes)?;
        file.sync_all()?;
    }
    let raw = Zeroizing::new(fs::read(path)?);
    let secret = Zeroizing::new(wrap(&raw, false)?);
    ensure!(secret.len() == 32, "Invalid Chat key");
    Ok(secret)
}

fn keyed(path: &Path, secret: &[u8]) -> anyhow::Result<Connection> {
    let db = Connection::open(path)?;
    let version: String = db
        .query_row("PRAGMA cipher_version", [], |r| r.get(0))
        .context("SQLCipher required for Chat")?;
    ensure!(!version.is_empty(), "SQLCipher missing");
    // Raw key mode. The key is already 256 random bits.
    let mut sql = Zeroizing::new(String::from("PRAGMA key = \"x'"));
    for byte in secret {
        use std::fmt::Write as _;
        write!(sql, "{byte:02x}")?;
    }
    sql.push_str("'\";");
    db.execute_batch(&sql)?;
    db.execute_batch("PRAGMA temp_store=MEMORY; PRAGMA secure_delete=ON;")?;
    db.query_row("SELECT count(*) FROM sqlite_master", [], |_| Ok(()))
        .context("Cannot decrypt Chat archive. The original file has been preserved.")?;
    Ok(db)
}

pub(super) fn open(dir: &Path) -> anyhow::Result<Connection> {
    let path = dir.join("chat.sqlite3");
    let lock = fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(false)
        .open(dir.join("chat-migrate.lock"))?;
    fs2::FileExt::lock_exclusive(&lock)?;
    let mut header = [0; 16];
    let empty = !path.try_exists()? || path.metadata()?.len() == 0;
    if !empty {
        fs::File::open(&path)?.read_exact(&mut header)?;
    }
    let legacy = header == *b"SQLite format 3\0";
    let secret = key(dir, empty || legacy)?;
    if legacy {
        let stage = dir.join(format!(
            "chat-{}.migrating",
            new_id().map_err(anyhow::Error::msg)?
        ));
        create(&stage)?;
        let result = (|| -> anyhow::Result<()> {
            let mut next = keyed(&stage, &secret)?;
            setup(&next)?;
            next.execute(
                "ATTACH DATABASE ? AS old KEY ''",
                [path.to_str().context("Invalid Chat path")?],
            )?;
            let mode: String =
                next.query_row("PRAGMA old.journal_mode=DELETE", [], |row| row.get(0))?;
            ensure!(
                mode == "delete",
                "Close other Chat clients before upgrading"
            );
            let tx = next.transaction_with_behavior(rusqlite::TransactionBehavior::Exclusive)?;
            // Preserve message and outbox cursors, including gaps. Rebuild FTS
            // with the normal insert trigger rather than copying shadow tables.
            for table in [
                "lines",
                "delivery",
                "catchup",
                "web_push",
                "delivery_sender",
                "delivery_mail",
                "delivery_wake",
                "identity",
                "chat_changes",
                "chat_queue",
                "chat_cursor",
            ] {
                if tx.query_row(
                    "SELECT EXISTS(SELECT 1 FROM old.sqlite_master WHERE name=?)",
                    [table],
                    |r| r.get::<_, bool>(0),
                )? {
                    let columns = tx
                        .prepare(&format!("SELECT * FROM main.{table} LIMIT 0"))?
                        .column_names()
                        .join(",");
                    tx.execute(&format!("INSERT INTO main.{table}(rowid,{columns}) SELECT rowid,* FROM old.{table} ORDER BY rowid"),[])?;
                }
            }
            tx.commit()?;
            next.execute_batch("DETACH DATABASE old")?;
            drop(next);
            let check = keyed(&stage, &secret)?;
            ensure!(
                check.query_row("PRAGMA integrity_check", [], |r| r.get::<_, String>(0))? == "ok",
                "Chat upgrade failed integrity check"
            );
            drop(check);
            fs::rename(&stage, &path)?;
            Ok(())
        })();
        if result.is_err() {
            let _ = fs::remove_file(&stage);
        }
        result?;
    }
    if !path.try_exists()? {
        create(&path)?;
    }
    let db = keyed(&path, &secret)?;
    setup(&db)?;
    Ok(db)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn encrypted_upgrade_keeps_cursors_and_search_and_fails_closed() -> anyhow::Result<()> {
        let tmp = tempfile::tempdir()?;
        let dir = tmp.path();
        let path = dir.join("chat.sqlite3");
        let db = Connection::open(&path)?;
        setup(&db)?;
        db.execute(
            "INSERT INTO lines (rowid,space,id,thread,at,body) VALUES(42,'s','msg','own',1,?)",
            [r#"{"text":"canary314159"}"#],
        )?;
        drop(db);
        for _ in 0..2 {
            let db = open(dir)?;
            assert_eq!(
                db.query_row(
                    "SELECT rowid FROM chat_search WHERE chat_search MATCH 'canary314159'",
                    [],
                    |r| r.get::<_, i64>(0)
                )?,
                42
            );
        }
        let bytes = fs::read(&path)?;
        assert!(!bytes.windows(12).any(|s| s == b"canary314159"));
        assert!(keyed(&path, &[4; 32]).is_err());
        fs::remove_file(dir.join(".secrets/ams-chat.key"))?;
        assert!(open(dir).is_err());
        assert_eq!(fs::read(path)?, bytes);
        Ok(())
    }
}

//! Local recovery, immutable source validation and per-device storage intent.
use super::*;
use std::time::{Duration, SystemTime};

type Uploads = HashMap<(String, String), (String, u64, u64)>;
type Verified = (u64, SystemTime, String);

#[derive(Default)]
pub(super) struct Recovery {
    pub native: Arc<AtomicBool>,
    pub verified: Mutex<HashMap<PathBuf, Verified>>,
    pub writes: Mutex<()>,
    pub pins: tokio::sync::Notify,
    pub uploads: Mutex<Uploads>,
    pub repair_cursor: Mutex<String>,
    pub scan: Mutex<Option<mpsc::SyncSender<LocalChange>>>,
    pub scanning: Arc<AtomicBool>,
    pub notice: Mutex<Option<String>>,
}

pub(super) fn resident(path: &Path) -> bool {
    #[cfg(windows)]
    if crate::windows_cloud_files::on_disk_attributes(path).is_none_or(|a| a & 0x0040_1000 != 0) {
        return false;
    }
    let Ok(meta) = std::fs::symlink_metadata(path) else {
        return false;
    };
    if !meta.is_file() {
        return false;
    }
    true
}

pub(super) fn init(db: &Connection) -> rusqlite::Result<()> {
    db.execute_batch("CREATE TABLE IF NOT EXISTS working_versions(path TEXT PRIMARY KEY,sha256 TEXT NOT NULL, size INTEGER NOT NULL, modified TEXT);
    CREATE TABLE IF NOT EXISTS local_evictions(path TEXT PRIMARY KEY);
    CREATE INDEX IF NOT EXISTS receipts_hash ON replica_receipts(sha256,size,device);
    CREATE TABLE IF NOT EXISTS file_intents(path TEXT PRIMARY KEY,mode TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS local_outbox(path TEXT NOT NULL,counter INTEGER NOT NULL,actor TEXT NOT NULL,PRIMARY KEY(path,counter,actor));
    CREATE TABLE IF NOT EXISTS file_issues(path TEXT PRIMARY KEY,detail TEXT NOT NULL,updated INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS current_body_hash ON path_versions(sha256,size);
    CREATE INDEX IF NOT EXISTS available_body_hash ON content_replicas(sha256,size);
    CREATE INDEX IF NOT EXISTS queued_body_hash ON content_version_queue(sha256);
    CREATE INDEX IF NOT EXISTS queued_path ON content_version_queue(path,counter,actor);")
}

pub(super) fn stamp(path: &Path) -> Option<String> {
    let md = std::fs::symlink_metadata(path).ok()?;
    let time = md
        .modified()
        .ok()?
        .duration_since(std::time::UNIX_EPOCH)
        .ok()?;
    Some(format!("{}:{}", md.len(), time.as_nanos()))
}

impl FleetfilesReplica {
    pub(crate) fn set_native_active(&self, active: bool) {
        if self.recovery.native.load(Ordering::Acquire) == active {
            return;
        }
        self.pins_changed().notify_one();
        self.recovery.native.store(active, Ordering::Release);
        self.logical_changes.send_replace(());
    }

    pub(super) fn sync_pin(&self, path: &str, target: &Path) -> Result<(), String> {
        #[cfg(windows)]
        if self.recovery.native.load(Ordering::Acquire) && resident(target) {
            let pin = availability::pinned(&self.connection.lock(), path)?;
            let flags = crate::windows_cloud_files::on_disk_attributes(target).unwrap_or_default();
            if pin != (flags & windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_PINNED != 0)
            {
                crate::windows_cloud_files::set_offline(target, path, pin, false)?;
            }
        }
        #[cfg(not(windows))]
        let _ = (path, target);
        Ok(())
    }
    pub(super) fn verify(&self, path: &Path, size: u64, hash: &str) -> bool {
        // Working files are editable. Two different saves can have the same
        // length and filesystem timestamp, even down to the reported nanos.
        resident(path)
            && path.metadata().is_ok_and(|md| md.len() == size)
            && hash_file(path).is_ok_and(|(n, h)| n == size && h == hash)
    }

    pub(super) fn verify_immutable(&self, path: &Path, size: u64, hash: &str) -> bool {
        // Only amortize hashing across repeated range reads of large,
        // content-addressed bodies. Small files fit in a single read.
        if size <= 1024 * 1024 {
            return self.verify(path, size, hash);
        }
        if !resident(path) {
            return false;
        }
        let Ok(md) = path.metadata() else {
            return false;
        };
        if md.len() != size {
            return false;
        }
        let Ok(modified) = md.modified() else {
            return false;
        };
        // Avoid reusing a result obtained within the filesystem's timestamp
        // resolution on coarse Unix mounts. Windows reads in 1 MiB ranges.
        #[cfg(unix)]
        if !modified
            .elapsed()
            .is_ok_and(|age| age >= Duration::from_secs(2))
        {
            return self.verify(path, size, hash);
        }
        if self
            .recovery
            .verified
            .lock()
            .get(path)
            .is_some_and(|(n, t, h)| *n == size && *t == modified && h == hash)
        {
            return true;
        }
        if !hash_file(path).is_ok_and(|(n, h)| n == size && h == hash) {
            return false;
        }
        let mut cache = self.recovery.verified.lock();
        if cache.len() >= 1024 {
            cache.clear()
        }
        cache.insert(path.to_owned(), (size, modified, hash.to_string()));
        true
    }

    fn sources(&self, hash: &str, size: u64, durable_only: bool) -> Result<Vec<PathBuf>, String> {
        validate_hash(hash)?;
        let db = self.connection.lock();
        let mut stmt=db.prepare("SELECT path FROM content_replicas WHERE sha256=?1 AND size=?2 ORDER BY verified_at DESC").map_err(err)?;
        let mut paths = stmt
            .query_map(params![hash, size], |row| {
                row.get::<_, String>(0).map(PathBuf::from)
            })
            .map_err(err)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(err)?;
        if !durable_only {
            if let Some(path) = db
                .query_row(
                    "SELECT path FROM content_cache WHERE sha256=?1 AND size=?2",
                    params![hash, size],
                    |row| row.get::<_, String>(0),
                )
                .optional()
                .map_err(err)?
            {
                paths.push(path.into())
            }
            paths.push(self.outbound_content_path(hash));
        }
        Ok(paths)
    }

    pub(super) fn verified_source(
        &self,
        hash: &str,
        size: u64,
        durable_only: bool,
    ) -> Result<Option<PathBuf>, String> {
        for path in self.sources(hash, size, durable_only)? {
            if self.verify_immutable(&path, size, hash) {
                if !durable_only && path.starts_with(self.root.join(".allmystuff-staging/cache-v1"))
                {
                    self.connection.lock().execute("UPDATE content_cache SET accessed_at=unixepoch() WHERE sha256=?1 AND accessed_at < unixepoch()-60",params![hash]).map_err(err)?;
                }
                return Ok(Some(path));
            }
            // A checked but damaged body must not keep advertising itself.
            if resident(&path) && hash_file(&path).is_ok_and(|(n, h)| n != size || h != hash) {
                let db = self.connection.lock();
                for table in ["content_replicas", "content_cache"] {
                    db.execute(
                        &format!("DELETE FROM {table} WHERE sha256=?1 AND path=?2"),
                        params![hash, path.to_string_lossy()],
                    )
                    .map_err(err)?;
                }
            }
        }
        Ok(None)
    }

    pub(crate) fn issue(&self, path: &str, detail: &str) {
        let db = self.connection.lock();
        let result = if detail.is_empty() {
            db.execute("DELETE FROM file_issues WHERE path=?1", [path])
        } else {
            db.execute("INSERT INTO file_issues VALUES (?1,?2,unixepoch()) ON CONFLICT(path) DO UPDATE SET detail=excluded.detail,updated=excluded.updated WHERE detail<>excluded.detail",params![path,detail])
        };
        if result.is_ok_and(|n| n > 0) {
            self.logical_changes.send_replace(());
        }
    }

    pub(super) fn expire(&self, timeout: Duration) {
        self.inbound.lock().retain(|_, t| {
            if t.touched.elapsed() < timeout {
                return true;
            }
            let _ = std::fs::remove_file(&t.staging);
            false
        });
    }

    pub(crate) fn discard_transfer(&self, peer: &str, operation: &str) {
        if let Some(t) = self
            .inbound
            .lock()
            .remove(&(peer.to_string(), operation.to_string()))
        {
            let _ = std::fs::remove_file(t.staging);
        }
    }
    pub(crate) fn progressing(&self, peer: &str, operation: &str, timeout: Duration) -> bool {
        self.inbound
            .lock()
            .get(&(peer.to_string(), operation.to_string()))
            .is_some_and(|t| t.touched.elapsed() < timeout)
    }
}
pub(super) fn err(e: rusqlite::Error) -> String {
    e.to_string()
}

pub(super) fn remember(
    db: &Connection,
    path: &str,
    file: &Path,
    hash: &str,
    size: u64,
) -> Result<(), String> {
    db.execute("DELETE FROM local_evictions WHERE path=?1", [path])
        .map_err(err)?;
    db.execute(
        "INSERT OR REPLACE INTO working_versions VALUES(?1,?2,?3,?4)",
        params![path, hash, size, stamp(file)],
    )
    .map_err(err)?;
    Ok(())
}

fn known(db: &Connection, path: &str, size: u64, hash: &str) -> Result<bool, String> {
    db.query_row(
        "SELECT COALESCE((SELECT sha256=?2 AND size=?3 FROM working_versions WHERE path=?1),
        EXISTS(SELECT 1 FROM version_history WHERE path=?1 AND sha256=?2 AND size=?3))",
        params![path, hash, size],
        |r| r.get(0),
    )
    .map_err(err)
}

pub(super) fn previous(
    db: &Connection,
    path: &str,
    size: u64,
    hash: &str,
    startup: bool,
) -> Result<bool, String> {
    if startup {
        return known(db, path, size, hash);
    }
    db.query_row(
        "SELECT EXISTS(SELECT 1 FROM working_versions WHERE path=?1 AND sha256=?2 AND size=?3)",
        params![path, hash, size],
        |r| r.get(0),
    )
    .map_err(err)
}

// Runs under the namespace write guard. Never discard a local write that
// has not yet passed through the debounced watcher.
pub(super) fn preserve(
    db: &Connection,
    path: &str,
    target: &Path,
    incoming: Option<&str>,
) -> Result<(), String> {
    #[cfg(windows)]
    if crate::windows_cloud_files::on_disk_attributes(target).is_none() {
        return Ok(());
    }
    let md = match std::fs::symlink_metadata(target) {
        Ok(md) => md,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(e.to_string()),
    };
    if !md.is_file() {
        return Err("The local item is not a regular file".into());
    }
    if !resident(target) {
        #[cfg(windows)]
        if crate::windows_cloud_files::is_in_sync(target) {
            return Ok(());
        }
        return Err("Waiting for local file changes to finish".into());
    }
    let before = stamp(target).ok_or("Cannot check the local file")?;
    let (size, hash) = hash_file(target)?;
    if incoming != Some(&hash) && !known(db, path, size, &hash)? {
        let name = target.file_stem().unwrap_or_default().to_string_lossy();
        let ext = target
            .extension()
            .map(|e| format!(".{}", e.to_string_lossy()))
            .unwrap_or_default();
        let sibling = format!("{name} (local edit {}){ext}", &hash[..10]);
        let copy = target.with_file_name(&sibling);
        if !resident(&copy) {
            let mut input = File::open(target).map_err(|e| e.to_string())?;
            let mut output =
                File::create_new(&copy).map_err(|e| format!("Cannot save a local edit: {e}"))?;
            std::io::copy(&mut input, &mut output).map_err(|e| e.to_string())?;
            crate::persist::sync_file(&output).map_err(|e| e.to_string())?;
        }
        if hash_file(&copy)? != (size, hash) {
            return Err("Local file changed while saving a conflict copy".into());
        }
        db.execute(
            "INSERT OR REPLACE INTO file_issues VALUES (?1,?2,unixepoch())",
            params![path, format!("Local edit saved as {sibling}")],
        )
        .map_err(err)?;
    }
    if stamp(target).as_ref() != Some(&before) {
        return Err("This file is changing. Try again when it finishes saving.".into());
    }
    Ok(())
}

pub(super) fn working(db: &Connection, path: &str, target: &Path, size: u64, hash: &str) -> bool {
    resident(target) && db.query_row("SELECT EXISTS(SELECT 1 FROM working_versions WHERE path=?1 AND sha256=?2 AND size=?3 AND modified=?4)",
        params![path,hash,size,stamp(target)],|r|r.get::<_,bool>(0)).unwrap_or(false)
}

impl FleetfilesReplica {
    pub(super) fn stored(&self, db: &Connection, hash: &str, size: u64) -> bool {
        let present = |p: &Path| resident(p) && p.metadata().is_ok_and(|m| m.len() == size);
        if validate_hash(hash).is_err() {
            return false;
        }
        if present(&self.outbound_content_path(hash)) {
            return true;
        }
        let Ok(mut stmt)=db.prepare_cached("SELECT path FROM content_replicas WHERE sha256=?1 AND size=?2 UNION ALL SELECT path FROM content_cache WHERE sha256=?1 AND size=?2") else{return false};
        let Ok(rows) = stmt.query_map(params![hash, size], |r| r.get::<_, String>(0)) else {
            return false;
        };
        let found = rows.flatten().any(|p| present(Path::new(&p)));
        found
    }

    pub(crate) fn pending_local(&self) -> Result<Vec<LocalMutation>, String> {
        let db = self.connection.lock();
        let mut stmt=db.prepare("SELECT path,counter,actor,kind,size,sha256 FROM local_outbox JOIN version_history USING(path,counter,actor) ORDER BY local_outbox.rowid LIMIT 32").map_err(err)?;
        let rows = stmt
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    VersionStamp {
                        counter: row.get(1)?,
                        actor: row.get(2)?,
                    },
                    row.get::<_, String>(3)?,
                    row.get::<_, u64>(4)?,
                    row.get::<_, Option<String>>(5)?,
                ))
            })
            .map_err(err)?;
        let mut changes = Vec::new();
        for row in rows {
            let (path, version, kind, size, hash) = row.map_err(err)?;
            let operation = operation_id(&version, &path);
            changes.push(match kind.as_str() {
                "file" => LocalMutation::File {
                    source: match self.queued_content_source(&db,&path,size,hash.as_deref()){
                        Ok(source)=>source,
                        Err(e)=>{
                            db.execute("INSERT OR REPLACE INTO file_issues VALUES(?1,?2,unixepoch())",params![path,e]).map_err(err)?;
                            db.execute("UPDATE local_outbox SET rowid=(SELECT MAX(rowid)+1 FROM local_outbox) WHERE path=?1 AND counter=?2 AND actor=?3",params![path,version.counter,version.actor]).map_err(err)?;
                            continue;
                        }
                    },
                    path,
                    version,
                    operation,
                    size,
                    sha256: hash.unwrap(),
                },
                "directory" => LocalMutation::Directory {
                    path,
                    version,
                    operation,
                },
                _ => LocalMutation::Delete {
                    path,
                    version,
                    operation,
                },
            });
        }
        Ok(changes)
    }

    pub(crate) fn published(&self, m: &FleetfilesMetadata) -> Result<(), String> {
        let durable = m
            .sha256
            .as_ref()
            .is_some_and(|hash| self.has_local_content(hash, m.size));
        let db = self.connection.lock();
        db.execute(
            "DELETE FROM local_outbox WHERE path=?1 AND counter=?2 AND actor=?3",
            params![m.path, m.version.counter, m.version.actor],
        )
        .map_err(err)?;
        if let Some(hash) = m.sha256.as_ref().filter(|_| durable) {
            self.release_snapshot(&db, hash);
        }
        self.logical_changes.send_replace(());
        Ok(())
    }
    pub(super) fn release_snapshot(&self, db: &Connection, hash: &str) {
        let needed:bool=db.query_row("SELECT EXISTS(SELECT 1 FROM content_version_queue WHERE sha256=?1 UNION ALL SELECT 1 FROM local_outbox JOIN version_history USING(path,counter,actor) WHERE sha256=?1)",[hash],|r|r.get(0)).unwrap_or(true);
        if !needed {
            let _ = std::fs::remove_file(self.outbound_content_path(hash));
        }
    }
}

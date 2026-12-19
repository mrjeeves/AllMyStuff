//! Availability on this device and independently acknowledged placement.
use super::recovery::err;
use super::*;
use serde_json::{json, Value};
use std::collections::HashSet;

pub(crate) struct Upload<'a> {
    replica: &'a FleetfilesReplica,
    key: (String, String),
}
impl Upload<'_> {
    pub(crate) fn update(&self, offset: u64) {
        if let Some(v) = self.replica.recovery.uploads.lock().get_mut(&self.key) {
            v.1 = offset
        }
    }
}
impl Drop for Upload<'_> {
    fn drop(&mut self) {
        self.replica.recovery.uploads.lock().remove(&self.key);
    }
}

pub(super) fn pinned(db: &Connection, path: &str) -> Result<bool, String> {
    let mut parent = path;
    let mut stmt = db
        .prepare_cached("SELECT mode='pin' FROM file_intents WHERE path=?1")
        .map_err(err)?;
    loop {
        if let Some(pin) = stmt
            .query_row([parent], |r| r.get(0))
            .optional()
            .map_err(err)?
        {
            return Ok(pin);
        }
        let Some((next, _)) = parent.rsplit_once('/') else {
            return Ok(false);
        };
        parent = next;
    }
}

fn pending(db: &Connection, path: &str) -> bool {
    db.query_row("SELECT EXISTS(SELECT 1 FROM local_outbox WHERE path=?1 UNION ALL SELECT 1 FROM content_version_queue WHERE path=?1)",[path],|r|r.get(0)).unwrap_or(true)
}
fn strings(db: &Connection, sql: &str, value: &str) -> Result<Vec<String>, String> {
    let mut stmt = db.prepare_cached(sql).map_err(err)?;
    let rows = stmt
        .query_map([value], |r| r.get::<_, String>(0))
        .map_err(err)?;
    rows.collect::<Result<Vec<_>, _>>().map_err(err)
}

impl FleetfilesReplica {
    pub(crate) fn upload(&self, peer: &str, operation: &str, path: &str, size: u64) -> Upload<'_> {
        let key = (peer.to_string(), operation.to_string());
        self.recovery
            .uploads
            .lock()
            .insert(key.clone(), (path.into(), 0, size));
        Upload { replica: self, key }
    }
    pub(crate) fn set_mount_error(&self, error: Option<String>) {
        let active = error.is_none();
        let mut notice = self.recovery.notice.lock();
        if *notice != error {
            if let Some(e) = &error {
                tracing::warn!("Waiting for the Fleetfiles provider: {e}");
            }
            *notice = error;
            self.logical_changes.send_replace(());
        }
        self.set_native_active(active);
    }
    pub(crate) fn mount_error(&self) -> Option<String> {
        self.recovery.notice.lock().clone()
    }
    pub(crate) fn pins_changed(&self) -> &tokio::sync::Notify {
        &self.recovery.pins
    }
    pub(crate) fn clear_transient(&self, path: &str) {
        if self
            .connection
            .lock()
            .execute(
                "DELETE FROM file_issues WHERE path=?1 AND detail NOT LIKE 'Local edit saved as %'",
                [path],
            )
            .is_ok_and(|n| n > 0)
        {
            self.logical_changes.send_replace(());
        }
    }
    pub(crate) fn sweep(&self) {
        self.expire(std::time::Duration::from_secs(120))
    }
    pub(crate) fn queued_targets(&self) -> Result<Vec<String>, String> {
        strings(&self.connection.lock(),"SELECT target FROM content_version_queue WHERE target<>?1 UNION SELECT target FROM metadata_history_queue WHERE target<>?1","")
    }
    pub(crate) fn defer(&self, target: &str, m: &FleetfilesMetadata, e: &str) {
        let _=self.connection.lock().execute("UPDATE content_version_queue SET queued_at=unixepoch()+1 WHERE target=?1 AND path=?2 AND counter=?3 AND actor=?4",params![target,m.path,m.version.counter,m.version.actor]);
        self.issue(&m.path, e);
    }
    pub(super) fn evicted(&self, path: &str) -> Result<bool, String> {
        self.connection
            .lock()
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM local_evictions WHERE path=?1)",
                [path],
                |r| r.get(0),
            )
            .map_err(err)
    }
    pub(crate) fn pin_page(&self, cursor: &str) -> Result<Vec<String>, String> {
        strings(&self.connection.lock(),"SELECT path FROM path_versions WHERE path>?1 AND kind='file' AND tombstone=0 AND EXISTS(SELECT 1 FROM file_intents WHERE mode='pin') ORDER BY path LIMIT 64",cursor)
    }
    pub(crate) fn needs_pin(&self, path: &str) -> Result<bool, String> {
        let db = self.connection.lock();
        if !pinned(&db, path)? {
            return Ok(false);
        }
        let Some(v) = read_current(&db, path)? else {
            return Ok(false);
        };
        let file = resolve_portable(&self.root, path)?;
        let needs = !v.tombstone
            && !recovery::working(
                &db,
                path,
                &file,
                v.size,
                v.sha256.as_deref().unwrap_or_default(),
            );
        #[cfg(windows)]
        if !needs && !v.tombstone && self.recovery.native.load(Ordering::Acquire) {
            return Ok(
                crate::windows_cloud_files::on_disk_attributes(&file).is_some_and(|flags| {
                    flags & windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_PINNED == 0
                }),
            );
        }
        Ok(needs)
    }

    pub(crate) fn selected_files(&self, paths: &[String]) -> Result<Vec<String>, String> {
        let db = self.connection.lock();
        let mut files = std::collections::BTreeSet::new();
        for path in paths {
            validate_portable_path(path)?;
            if read_current(&db, path)?.is_none_or(|v| v.tombstone) {
                return Err(format!("No longer in Fleetfiles: {path}"));
            }
            files.extend(strings(&db,"SELECT path FROM path_versions WHERE (path=?1 OR (path>=?1||'/' AND path<?1||'0')) AND kind='file' AND tombstone=0 LIMIT 4097",path)?);
            if files.len() > 4096 {
                return Err("Select a smaller folder (up to 4,096 files per operation)".into());
            }
        }
        Ok(files.into_iter().collect())
    }
    pub(crate) fn set_intent(&self, paths: &[String], pin: bool) -> Result<(), String> {
        let _guard = self.recovery.writes.lock();
        let db = self.connection.lock();
        let tx = db.unchecked_transaction().map_err(err)?;
        for path in paths {
            validate_portable_path(path)?;
            if read_current(&tx, path)?.is_none_or(|v| v.tombstone) {
                return Err(format!("No longer in Fleetfiles: {path}"));
            }
            tx.execute(
                "DELETE FROM file_intents WHERE path>=?1||'/' AND path<?1||'0'",
                [path],
            )
            .map_err(err)?;
            tx.execute(
                "INSERT OR REPLACE INTO file_intents VALUES (?1,?2)",
                params![path, if pin { "pin" } else { "default" }],
            )
            .map_err(err)?;
        }
        tx.commit().map_err(err)?;
        drop(db);
        #[cfg(windows)]
        if self.recovery.native.load(Ordering::Acquire) {
            for path in self.selected_files(paths)? {
                let file = resolve_portable(&self.root, &path)?;
                if !self.needs_pin(&path)? {
                    self.sync_pin(&path, &file)?;
                }
            }
        }
        self.pins_changed().notify_one();
        self.logical_changes.send_replace(());
        Ok(())
    }
    pub(crate) fn free(&self, path: &str, local: &str, devices: &[String]) -> Result<(), String> {
        let _guard = self.recovery.writes.lock();
        let file = resolve_portable(&self.root, path)?;
        let (_, size, hash) = self
            .current_file_version(path)?
            .ok_or("File no longer exists")?;
        let durable = self.verified_source(&hash, size, true)?.is_some();
        let db = self.connection.lock();
        if pinned(&db, path)? {
            return Err("Stop keeping this file offline first".into());
        }
        if pending(&db, path) {
            return Err("Wait for this file to finish syncing".into());
        }
        if !durable
            && !self
                .confirmed(&db, &hash, size, local, devices)?
                .iter()
                .any(|d| d != local)
        {
            return Err("Keep this copy until another storage device confirms it".into());
        }
        if !resident(&file) {
            return Err("No downloaded working file to release".into());
        }
        if !recovery::working(&db, path, &file, size, &hash)
            || hash_file(&file)? != (size, hash.clone())
        {
            return Err("Waiting for changes to be saved".into());
        }
        db.execute("INSERT OR IGNORE INTO local_evictions VALUES(?1)", [path])
            .map_err(err)?;
        // Eviction is local. The marker survives a restart and suppresses
        // watcher deletes until a real working copy is installed again.
        #[cfg(windows)]
        let removed = if self.recovery.native.load(Ordering::Acquire) {
            crate::windows_cloud_files::set_offline(&file, path, false, true)
        } else {
            Err("Waiting for Windows to connect Fleetfiles".to_string())
        };
        #[cfg(not(windows))]
        let removed = std::fs::remove_file(&file).map_err(|e| e.to_string());
        if let Err(e) = removed {
            db.execute("DELETE FROM local_evictions WHERE path=?1", [path])
                .map_err(err)?;
            return Err(e);
        }
        db.execute("DELETE FROM working_versions WHERE path=?1", [path])
            .map_err(err)?;
        // Only the opportunistic cache may be reclaimed. Allocations and
        // snapshots belong to placement, independent of this working file.
        let cache = self
            .root
            .join(".allmystuff-staging/cache-v1")
            .join(&hash[..2])
            .join(&hash);
        if !db
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM content_version_queue WHERE sha256=?1)",
                [&hash],
                |r| r.get::<_, bool>(0),
            )
            .unwrap_or(true)
            && std::fs::remove_file(cache).is_ok()
        {
            db.execute("DELETE FROM content_cache WHERE sha256=?1", [&hash])
                .map_err(err)?;
        }
        self.logical_changes.send_replace(());
        Ok(())
    }

    fn confirmed(
        &self,
        db: &Connection,
        hash: &str,
        size: u64,
        local: &str,
        devices: &[String],
    ) -> Result<Vec<String>, String> {
        let mut stmt=db.prepare_cached("SELECT DISTINCT device FROM replica_receipts WHERE sha256=?1 AND size=?2 AND verified_at>=unixepoch()-86400").map_err(err)?;
        let rows = stmt
            .query_map(params![hash, size], |r| r.get::<_, String>(0))
            .map_err(err)?;
        let mut copies = rows.collect::<Result<Vec<_>, _>>().map_err(err)?;
        copies.retain(|d| d != local && devices.contains(d));
        if devices.iter().any(|d| d == local) && self.durable_present(db, hash, size)? {
            copies.push(local.to_string())
        }
        Ok(copies)
    }
    fn durable_present(&self, db: &Connection, hash: &str, size: u64) -> Result<bool, String> {
        let mut stmt = db
            .prepare_cached("SELECT path FROM content_replicas WHERE sha256=?1 AND size=?2")
            .map_err(err)?;
        let rows = stmt
            .query_map(params![hash, size], |r| r.get::<_, String>(0))
            .map_err(err)?;
        let found = rows.flatten().any(|p| {
            resident(Path::new(&p)) && std::fs::metadata(p).is_ok_and(|m| m.len() == size)
        });
        Ok(found)
    }

    pub(crate) fn repair_candidates(
        &self,
        local: &str,
        devices: &[String],
        copies: u8,
    ) -> Result<Vec<LocalMutation>, String> {
        let mut candidates = Vec::new();
        if devices.is_empty() || local.is_empty() {
            return Ok(candidates);
        }
        // Advance the cursor even when the first page has no reachable body.
        let mut cursor = self.recovery.repair_cursor.lock();
        let paths = {
            let db = self.connection.lock();
            let mut stmt=db.prepare("SELECT path FROM path_versions WHERE tombstone=0 AND kind='file' AND actor=?1 AND path>?2
              AND NOT EXISTS(SELECT 1 FROM local_outbox o WHERE o.path=path_versions.path)
              AND NOT EXISTS(SELECT 1 FROM content_version_queue q WHERE q.path=path_versions.path)
              ORDER BY path LIMIT 64").map_err(err)?;
            let rows = stmt
                .query_map(params![local, *cursor], |r| r.get::<_, String>(0))
                .map_err(err)?;
            rows.collect::<Result<Vec<_>, _>>().map_err(err)?
        };
        let page_end = paths.len() < 64;
        for path in paths {
            cursor.clone_from(&path);
            let Some((version, size, hash)) = self.current_file_version(&path)? else {
                continue;
            };
            if self
                .confirmed(&self.connection.lock(), &hash, size, local, devices)?
                .len()
                >= copies as usize
            {
                continue;
            }
            if let Ok(m) =
                self.body_mutation(operation_id(&version, &path), &path, &version, size, &hash)
            {
                candidates.push(m)
            }
            if candidates.len() >= 8 {
                return Ok(candidates);
            }
        }
        if page_end {
            cursor.clear();
        }
        Ok(candidates)
    }

    pub(crate) fn activity(
        &self,
        paths: &[String],
        local: &str,
        devices: &[String],
        copies: u8,
        online: &HashSet<String>,
    ) -> Result<Value, String> {
        let mut active = Vec::new();
        for ((peer, _), t) in self.inbound.lock().iter() {
            active.push(json!({"path":t.path,"peer":peer,"sent":t.received,"total":t.size,"direction":"Download"}));
        }
        for ((peer, _), (path, sent, total)) in self.recovery.uploads.lock().iter() {
            active.push(
                json!({"path":path,"peer":peer,"sent":sent,"total":total,"direction":"Upload"}),
            );
        }
        let db = self.connection.lock();
        let mut items = serde_json::Map::new();
        for path in paths {
            validate_portable_path(path)?;
            let Some(v) = read_current(&db, path)? else {
                continue;
            };
            if v.tombstone {
                continue;
            }
            let pin = pinned(&db, path)?;
            let Some(hash) = v.sha256.as_deref() else {
                let (files,known):(u64,u64)=db.query_row("SELECT COUNT(*),COUNT(w.path) FROM path_versions p LEFT JOIN working_versions w ON p.path=w.path AND p.sha256=w.sha256 WHERE p.path>=?1||'/' AND p.path<?1||'0' AND p.kind='file' AND p.tombstone=0",[path],|r|Ok((r.get(0)?,r.get(1)?))).map_err(err)?;
                items.insert(
                    path.clone(),
                    json!({"state":"folder","pinned":pin,"files":files,"known":known}),
                );
                continue;
            };
            let target = resolve_portable(&self.root, path)?;
            let here = recovery::working(&db, path, &target, v.size, hash);
            let stored = self.stored(&db, hash, v.size);
            let holders = self.confirmed(&db, hash, v.size, local, devices)?;
            let queued = pending(&db, path);
            let issue = db
                .query_row(
                    "SELECT detail FROM file_issues WHERE path=?1",
                    [path],
                    |r| r.get::<_, String>(0),
                )
                .optional()
                .map_err(err)?;
            let active_download = active
                .iter()
                .find(|a| a["path"] == path.as_str() && a["direction"] == "Download");
            let state = if active_download.is_some() {
                "downloading"
            } else if here {
                if pin {
                    "pinned"
                } else {
                    "local"
                }
            } else if resident(&target) {
                "changed"
            } else if pin {
                "waiting"
            } else if stored {
                "stored"
            } else if holders.iter().any(|p| online.contains(p)) {
                "online"
            } else if issue.is_some() || !holders.is_empty() {
                "unavailable"
            } else {
                "unknown"
            };
            let blocked = if pin {
                Some("Stop keeping offline first")
            } else if !here {
                Some("No downloaded working copy")
            } else if queued {
                Some("Waiting for sync")
            } else if holders.is_empty() {
                Some("Waiting for a confirmed copy")
            } else {
                None
            };
            items.insert(path.clone(),json!({"state":state,"pinned":pin,"copies":holders.len(),"pending":queued,"issue":issue,"blocked":blocked,"bytes":v.size,"transfer":active_download}));
        }
        let counts:(u64,u64)=db.query_row("SELECT (SELECT COUNT(*) FROM content_version_queue)+(SELECT COUNT(*) FROM local_outbox),(SELECT COUNT(*) FROM metadata_history_queue)",[],|r|Ok((r.get(0)?,r.get(1)?))).map_err(err)?;
        let rows = |sql: &str| -> Result<Vec<Value>, String> {
            let mut stmt = db.prepare_cached(sql).map_err(err)?;
            let items=stmt.query_map([],|r|Ok(json!({"path":r.get::<_,String>(0)?,"detail":r.get::<_,String>(1)?,"time":r.get::<_,i64>(2)?}))).map_err(err)?;
            items.collect::<Result<Vec<_>, _>>().map_err(err)
        };
        let issues =
            rows("SELECT path,detail,updated FROM file_issues ORDER BY updated DESC LIMIT 20")?;
        let recent=rows("SELECT path,CASE WHEN tombstone THEN 'Removed' ELSE 'Version recorded' END,recorded_at FROM version_history ORDER BY recorded_at DESC LIMIT 10")?;
        let waiting=rows("SELECT path,'Waiting for storage',queued_at FROM content_version_queue UNION ALL SELECT path,'Preparing copy',0 FROM local_outbox LIMIT 20")?;
        Ok(
            json!({"items":items,"goal":copies,"active":active,"queued":counts.0,"metadata":counts.1,"issues":issues,"recent":recent,"waiting":waiting,"mountError":self.mount_error(),
            "scanning":self.recovery.scanning.load(Ordering::Acquire),
            "scanned":self.recovery.scanned.load(Ordering::Relaxed)}),
        )
    }
}

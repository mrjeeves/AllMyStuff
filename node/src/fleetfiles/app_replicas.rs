//! Private app bodies share the Fleetfiles allocation lock, ledger and hard
//! budget. Never publish a path, materialize into Desktop or make them eligible
//! for a Files lookup (even if a caller knows the digest).
use super::*;
use std::collections::HashSet;
use std::io::{Seek, SeekFrom, Write as _};

pub(crate) const CHUNK: u64 = 32 * 1024;
#[derive(Clone, Debug, Eq, PartialEq, Hash, Ord, PartialOrd)]
pub(crate) struct Object {
    pub area: Option<String>,
    pub hash: String,
    pub bytes: u64,
}
fn key(text: &str) -> String {
    format!("{:x}", Sha256::digest(text))
}
impl Object {
    fn key(&self) -> String {
        key(&format!(
            "{}:{}:{}",
            self.area.as_deref().unwrap_or("package"),
            self.hash,
            self.bytes
        ))
    }
    pub fn length(&self, index: u64) -> Option<usize> {
        let rest = self.bytes.checked_sub(index.checked_mul(CHUNK)?)?;
        (rest > 0).then_some(rest.min(CHUNK) as usize)
    }
}
fn path(a: &StorageAllocationRoot, fleet: &str, id: &str) -> PathBuf {
    a.root.join("apps-v1").join(fleet).join(id)
}
fn err(e: impl std::fmt::Display) -> String {
    format!("Fleetfiles app storage: {e}")
}
fn modified(meta: &std::fs::Metadata) -> Result<u64, String> {
    let duration = meta
        .modified()
        .map_err(err)?
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(err)?;
    u64::try_from(duration.as_nanos()).map_err(err)
}
pub(crate) struct Write {
    fleet: String,
    id: String,
    allocation: StorageAllocationRoot,
    expected: Object,
    file: File,
    offset: u64,
}
impl Write {
    pub fn next(&self) -> u64 {
        self.offset.div_ceil(CHUNK)
    }
    pub fn append(&mut self, index: u64, data: &[u8]) -> Result<(), String> {
        if !self.offset.is_multiple_of(CHUNK)
            || self.next() != index
            || self.expected.length(index) != Some(data.len())
        {
            return Err(err("invalid fragment"));
        }
        self.file.write_all(data).map_err(err)?;
        self.offset += data.len() as u64;
        Ok(())
    }
}
impl FleetfilesReplica {
    /// One body has to fit on a single allocation. Accounting also includes
    /// interrupted transfers, which have reserved their remaining bytes.
    pub(crate) fn app_room(&self) -> u64 {
        let roots = self.storage_allocations.lock().clone();
        roots
            .iter()
            .filter_map(|a| {
                self.allocation_usage(&a.id)
                    .ok()
                    .map(|used| a.quota_bytes.saturating_sub(used))
            })
            .max()
            .unwrap_or(0)
    }
    pub(crate) fn app_bytes(&self, scope: &str) -> u64 {
        self.connection
            .lock()
            .query_row(
                "SELECT COALESCE(SUM(size),0) FROM app_replicas WHERE fleet=?1 AND verified=1",
                [key(scope)],
                |row| row.get(0),
            )
            .unwrap_or(0)
    }
    pub(crate) fn app_reserved(&self, scope: &str, obj: &Object) -> bool {
        matches!(
            self.app_row(&key(scope), &obj.key(), obj.bytes),
            Ok(Some(_))
        )
    }
    fn allocation_usage(&self, id: &str) -> Result<u64, String> {
        self.connection
            .lock()
            .query_row(
                "SELECT (SELECT COALESCE(SUM(size),0) FROM content_replicas WHERE allocation_id=?1)
              + (SELECT COALESCE(SUM(size),0) FROM app_replicas WHERE allocation_id=?1)",
                [id],
                |row| row.get(0),
            )
            .map_err(err)
    }
    // Caller holds content_store_lock. Background copies cannot evict file history.
    pub(super) fn choose_allocation(
        &self,
        allocations: Vec<StorageAllocationRoot>,
        size: u64,
        reclaim: bool,
    ) -> Result<StorageAllocationRoot, String> {
        let mut eligible = Vec::new();
        for allocation in allocations {
            let mut used = self.allocation_usage(&allocation.id)?;
            if reclaim && used.saturating_add(size) > allocation.quota_bytes {
                used = self.reclaim_historical_content(&allocation, used, size)?;
            }
            if used.saturating_add(size) <= allocation.quota_bytes {
                eligible.push((allocation, used));
            }
        }
        eligible.sort_by(|(left, left_used), (right, right_used)| {
            (u128::from(*left_used) * u128::from(right.quota_bytes))
                .cmp(&(u128::from(*right_used) * u128::from(left.quota_bytes)))
                .then_with(|| left.id.cmp(&right.id))
        });
        let Some((allocation, _)) = eligible.into_iter().next() else {
            return Err("enabled Fleetfiles allocations have no remaining content budget".into());
        };

        Ok(allocation)
    }

    fn app_row(
        &self,
        fleet: &str,
        id: &str,
        bytes: u64,
    ) -> Result<Option<(StorageAllocationRoot, bool, u64)>, String> {
        let roots = self.storage_allocations.lock().clone();
        for a in roots {
            let verified=self.connection.lock().query_row(
                "SELECT verified,modified_ns FROM app_replicas WHERE fleet=?1 AND object=?2 AND allocation_id=?3 AND size=?4",
                params![fleet,id,a.id,bytes],|r|Ok((r.get(0)?,r.get(1)?))).optional().map_err(err)?;
            if let Some((ready, stamp)) = verified {
                return Ok(Some((a, ready, stamp)));
            }
        }
        Ok(None)
    }
    pub(crate) fn app_read(
        &self,
        scope: &str,
        obj: &Object,
        index: Option<u64>,
    ) -> Result<Vec<u8>, String> {
        let fleet = key(scope);
        let id = obj.key();
        let Some((a, true, stamp)) = self.app_row(&fleet, &id, obj.bytes)? else {
            return Err(err("missing copy"));
        };
        let p = path(&a, &fleet, &id);
        let mut file = File::open(p).map_err(err)?;
        let meta = file.metadata().map_err(err)?;
        if meta.len() != obj.bytes || modified(&meta)? != stamp {
            return Err(err("stored copy changed"));
        }
        let mut bytes = Vec::new();
        if let Some(index) = index {
            bytes.resize(obj.length(index).ok_or_else(|| err("invalid index"))?, 0);
            file.seek(SeekFrom::Start(index * CHUNK)).map_err(err)?;
            file.read_exact(&mut bytes).map_err(err)?;
        }
        Ok(bytes)
    }
    pub(crate) fn app_begin(&self, scope: &str, obj: &Object) -> Result<Write, String> {
        validate_hash(&obj.hash)?;
        let _guard = self.content_store_lock.lock();
        let fleet = key(scope);
        let id = obj.key();
        let a = match self.app_row(&fleet, &id, obj.bytes)? {
            Some((a, _, _)) => {
                if self.allocation_usage(&a.id)? > a.quota_bytes {
                    return Err(err("quota reduced"));
                }
                a
            }
            None => {
                self.choose_allocation(self.storage_allocations.lock().clone(), obj.bytes, false)?
            }
        };
        let p = path(&a, &fleet, &id);
        let parent = p.parent().ok_or_else(|| err("invalid path"))?;
        std::fs::create_dir_all(parent).map_err(err)?;
        self.connection
            .lock()
            .execute(
                "INSERT OR REPLACE INTO app_replicas (fleet,object,allocation_id,size,verified,touched) VALUES(?1,?2,?3,?4,0,?5)",
                params![fleet, id, a.id, obj.bytes, unix_now()],
            )
            .map_err(err)?;
        // Only the single worker writes. Incomplete rows reserve their full size
        // but cannot answer reads. Resume only at a complete packet boundary.
        let mut file = OpenOptions::new()
            .create(true)
            .truncate(false)
            .read(true)
            .write(true)
            .open(&p)
            .map_err(err)?;
        let size = file.metadata().map_err(err)?.len();
        let offset = if size >= obj.bytes {
            0
        } else {
            size / CHUNK * CHUNK
        };
        file.set_len(offset).map_err(err)?;
        file.seek(SeekFrom::Start(offset)).map_err(err)?;
        Ok(Write {
            file,
            fleet,
            id,
            allocation: a,
            expected: obj.clone(),
            offset,
        })
    }
    pub(crate) fn app_finish(&self, write: Write) -> Result<(), String> {
        let Write {
            fleet,
            id,
            allocation: a,
            expected: obj,
            file,
            offset,
        } = write;
        if offset != obj.bytes {
            return Err(err("incomplete"));
        }
        file.sync_all().map_err(err)?;
        drop(file);
        let p = path(&a, &fleet, &id);
        let stamp = modified(&std::fs::metadata(&p).map_err(err)?)?;
        let (len, hash) = hash_file(&p)?;
        if len != obj.bytes
            || hash != obj.hash
            || stamp != modified(&std::fs::metadata(&p).map_err(err)?)?
        {
            self.app_drop(&fleet, &a, &id)?;
            return Err(err("verification failed"));
        }
        let _guard = self.content_store_lock.lock();
        if !self.storage_allocations.lock().contains(&a)
            || self.allocation_usage(&a.id)? > a.quota_bytes
        {
            return Err(err("allocation changed"));
        }
        let n=self.connection.lock().execute("UPDATE app_replicas SET verified=1,touched=?4,modified_ns=?5 WHERE fleet=?1 AND object=?2 AND allocation_id=?3",
            params![fleet,id,a.id,unix_now(),stamp]).map_err(err)?;
        if n != 1 {
            return Err(err("reservation lost"));
        }
        Ok(())
    }
    fn app_drop(&self, fleet: &str, a: &StorageAllocationRoot, id: &str) -> Result<(), String> {
        validate_hash(fleet)?;
        validate_hash(id)?;
        match std::fs::remove_file(path(a, fleet, id)) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(err(e)),
            _ => {}
        }
        self.connection
            .lock()
            .execute(
                "DELETE FROM app_replicas WHERE fleet=?1 AND object=?2 AND allocation_id=?3",
                params![fleet, id, a.id],
            )
            .map_err(err)?;
        Ok(())
    }

    // Called between transfers. Deleted apps and superseded revisions cannot
    // be served as soon as their manifest disappears. Keep a grace period for
    // out-of-order index pages and restart recovery. Never sweep another fleet.
    pub(crate) fn app_sweep(
        &self,
        scope: &str,
        live: &HashSet<Object>,
        now: u64,
    ) -> Result<(), String> {
        let _guard = self.content_store_lock.lock();
        let fleet = key(scope);
        let keys = live.iter().map(Object::key).collect::<HashSet<_>>();
        for a in self.storage_allocations.lock().clone() {
            let rows = {
                let db = self.connection.lock();
                let mut q=db.prepare("SELECT object,verified,touched FROM app_replicas WHERE fleet=?1 AND allocation_id=?2").map_err(err)?;
                let rows = q
                    .query_map(params![fleet, a.id], |r| {
                        Ok((
                            r.get::<_, String>(0)?,
                            r.get::<_, bool>(1)?,
                            r.get::<_, u64>(2)?,
                        ))
                    })
                    .map_err(err)?;
                rows.collect::<Result<Vec<_>, _>>().map_err(err)?
            };
            for (id, verified, touched) in rows {
                if (!keys.contains(&id) && now.saturating_sub(touched) > 300)
                    || (!verified && now.saturating_sub(touched) > 3600)
                {
                    self.app_drop(&fleet, &a, &id)?;
                }
            }
        }
        Ok(())
    }
}

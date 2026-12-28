//! Attachment messages contain a descriptor. Fleetfiles owns all file bytes,
//! versioning and replication. Never accept a path from the wire.
use super::*;
use std::fs;

const PREFIX: &str = "Desktop/Attachments/";

#[derive(Clone, Debug, Serialize, Deserialize)]
pub(super) struct Attachment {
    name: String,
    pub(super) size: u64,
    pub(super) sha256: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    preview: Option<String>,
}

fn hex(s: &str, n: usize) -> bool {
    s.len() == n
        && s.bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}

fn portable(name: &str) -> bool {
    name.len() <= 180
        && !name.contains('/')
        && crate::fleetfiles::validate_portable_path(name).is_ok()
}

fn preview_ok(s: &str) -> bool {
    s.len() <= 8192
        && s.starts_with("/9j/")
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"+/=".contains(&b))
}

// Only the first file in one Send gets a notification. All parts
// remain independent signed messages for delivery and old clients.
pub(super) fn continuation(line: &Line) -> bool {
    let (Some(file), Some(_)) = (&line.attachment, &line.reply) else {
        return false;
    };
    let Some((part, name)) = line
        .text
        .strip_prefix("📎 ")
        .and_then(|s| s.split_once(" · "))
    else {
        return false;
    };
    let Some((i, n)) = part.split_once('/') else {
        return false;
    };
    let (Ok(i), Ok(n)) = (i.parse::<u32>(), n.parse::<u32>()) else {
        return false;
    };
    i > 1 && i <= n && n < 1_000_000 && name == file.name && part == format!("{i}/{n}")
}

pub(super) fn valid(line: &Line) -> bool {
    match (&line.attachment, &line.withdrawn) {
        (Some(file), None) => {
            hex(&line.id, 32)
                && portable(&file.name)
                && hex(&file.sha256, 64)
                && file.size <= 9_007_199_254_740_991
                && file.preview.as_deref().is_none_or(preview_ok)
        }
        (None, Some(id)) => hex(id, 32) && id != &line.id,
        (None, None) => true,
        _ => false,
    }
}

fn logical(line: &Line) -> Option<String> {
    let file = line.attachment.as_ref()?;
    valid(line).then(|| format!("{PREFIX}{}--{}", line.id, file.name))
}

// Tombstones travel through the same outbox, including delayed and out of
// order deliveries. A peer cannot retract another author's attachment.
pub(super) fn removed(db: &Connection, space: &str, line: &Line) -> rusqlite::Result<bool> {
    db.query_row(
        "SELECT EXISTS(SELECT 1 FROM lines WHERE space=?1
      AND json_extract(body,'$.withdrawn') IS NOT NULL AND json_extract(body,'$.withdrawn')=?2
      AND thread=?3 AND json_extract(body,'$.author')=?4)",
        params![space, line.id, line.thread, line.author],
        |r| r.get(0),
    )
}

fn lookup(db: &Connection, space: &str, id: &str) -> anyhow::Result<Option<Line>> {
    Ok(visible_line(db, space, id)?.filter(|line| logical(line).is_some()))
}

fn permitted(book: &Book, line: &Line, peer: &str) -> bool {
    let Some(route) = book.peers.get(peer) else {
        return false;
    };
    // An inbound message, even with a guessed hash, never publishes our files.
    if line.author != book.me && book.peers.get(&line.author).is_none_or(|r| r.thread != OWN) {
        return false;
    }
    if let Some(g) = &line.group {
        g.members.contains(peer) && g.members.contains(&book.me) && g.members.contains(&line.author)
    } else {
        route.thread == line.thread || route.thread == OWN
    }
}

pub(super) fn transferable(db: &Connection, book: &Book, id: &str) -> anyhow::Result<Option<Line>> {
    let Some(line) = lookup(db, &book.space, id)? else {
        return Ok(None);
    };
    if sync::has(db, &book.space, &line.thread, "delete", id)?
        || sync::setting(db, &book.space, &line.thread, "block")? == "1"
    {
        return Ok(None);
    }
    Ok(Some(line))
}

// Prefer the author, then the actual ingress, then sender-fleet replicas.
// Only our own authenticated ingress may bridge a gap.
fn sources(db: &Connection, book: &Book, line: &Line) -> anyhow::Result<Vec<String>> {
    let pair = line.group.is_none() && line.thread != OWN && book.archive_allowed(&line.thread);
    let mut via: Option<String> = db
        .query_row(
            "SELECT peer FROM attachment_via WHERE space=? AND id=?",
            params![book.space, line.id],
            |r| r.get(0),
        )
        .optional()?;
    if pair && via.is_none() {
        // Older archives already recorded which siblings hold this line.
        let mut stmt = db.prepare_cached(
            "SELECT peer FROM delivery WHERE space=? AND id=? AND done=1 ORDER BY rowid",
        )?;
        for row in stmt.query_map(params![book.space, line.id], |r| r.get::<_, String>(0))? {
            let peer = row?;
            if book.peers.get(&peer).is_some_and(|r| r.thread == OWN) {
                via = Some(peer);
                break;
            }
        }
    }
    let mut candidates = Vec::new();
    for (peer, route) in &book.peers {
        let ingress = via.as_ref() == Some(peer);
        let rank = if peer == &line.author
            && (line.group.is_some() || route.thread == line.thread || route.thread == OWN)
        {
            0
        } else if pair && ingress && (route.thread == line.thread || route.thread == OWN) {
            1
        } else if pair && route.thread == line.thread {
            2
        } else {
            continue;
        };
        candidates.push((rank, peer.clone()));
    }
    candidates.sort_unstable();
    Ok(candidates.into_iter().map(|(_, peer)| peer).collect())
}

// There are only two possible bridges. A recipient's sibling can reach
// the sender's fleet, and a sender's sibling can reach the actual author
// (e.g. a browser with no Fleetfiles replica). Never bounce between siblings.
fn upstream(
    db: &Connection,
    book: &Book,
    line: &Line,
    peer: &str,
    origin: Option<&str>,
) -> anyhow::Result<Vec<String>> {
    if line.group.is_some()
        || line.thread == OWN
        || line.author == book.me
        || line.signature.is_empty()
        || !book.allowed(&line.thread)
        || origin.is_some_and(|id| id != line.author)
    {
        return Ok(vec![]);
    }
    let Some(requester) = book.peers.get(peer) else {
        return Ok(vec![]);
    };
    if book
        .peers
        .get(&line.author)
        .is_some_and(|r| r.thread == OWN)
    {
        return Ok(if requester.thread == line.thread {
            vec![line.author.clone()]
        } else {
            vec![]
        });
    }
    if requester.thread != OWN || origin.is_some() {
        return Ok(vec![]);
    }
    let mut peers = sources(db, book, line)?;
    peers.retain(|p| book.peers[p].thread == line.thread);
    Ok(peers)
}

fn remaining(capacity: u64, used: u64, limit: Option<u64>, attachments: u64) -> u64 {
    capacity
        .saturating_sub(used)
        .min(limit.unwrap_or(u64::MAX).saturating_sub(attachments))
}

fn preview_root() -> Result<PathBuf, String> {
    Ok(dirs::cache_dir()
        .ok_or("No private photo cache is available")?
        .join("AllMyStuff")
        .join("chat-previews-v1"))
}

fn private_dir(dir: &Path) -> Result<(), String> {
    let mut builder = fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.create(dir).map_err(|e| e.to_string())
}

#[derive(Serialize, Deserialize)]
struct Limits {
    count: usize,
    mib: u64,
    days: u64,
}
impl Limits {
    fn valid(&self) -> bool {
        (1..=1000).contains(&self.count)
            && (64..=4096).contains(&self.mib)
            && (1..=90).contains(&self.days)
    }
    fn age(&self) -> Duration {
        Duration::from_secs(self.days * 86400)
    }

    fn load(root: &Path) -> Self {
        fs::read(root.join("limits.json"))
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .filter(Self::valid)
            .unwrap_or(Self {
                count: 100,
                mib: 384,
                days: 7,
            })
    }
}

pub(in crate::mesh) fn prune_previews(root: &Path, protected: Option<&Path>) -> (usize, u64) {
    let limits = Limits::load(root);
    prune_cache(
        root,
        protected,
        limits.count,
        limits.mib * 1024 * 1024,
        limits.age(),
    )
}

pub(super) async fn preview_settings(args: &Value) -> Result<Value, String> {
    let input = args["limits"].clone();
    let clear = args["clear"] == true;
    tokio::task::spawn_blocking(move || {
        let root = preview_root()?;
        if !input.is_null() {
            let limits: Limits = serde_json::from_value(input).map_err(|e| e.to_string())?;
            if !limits.valid() {
                return Err("Invalid preview cache limits".into());
            }
            private_dir(&root)?;
            crate::persist::write_atomic(
                &root.join("limits.json"),
                &serde_json::to_vec(&limits).unwrap(),
            )
            .map_err(|e| e.to_string())?;
        }
        let (count, bytes) = if clear {
            prune_cache(&root, None, 0, 0, Duration::MAX)
        } else {
            prune_previews(&root, None)
        };
        Ok(json!({"limits":Limits::load(&root),"count":count,"bytes":bytes}))
    })
    .await
    .map_err(|e| e.to_string())?
}

// Keep received previews outside both Downloads and replicated Fleetfiles.
// Only the node reads this cache (Always On can run as another OS user).
pub(super) fn photo_path(book: &Book, id: &str, file: &Attachment) -> Result<PathBuf, String> {
    use sha2::{Digest, Sha256};
    let ext = file
        .name
        .rsplit_once('.')
        .map(|x| x.1.to_ascii_lowercase())
        .unwrap_or_default();
    if !hex(id, 32)
        || !portable(&file.name)
        || !hex(&file.sha256, 64)
        || file.preview.is_none()
        || file.size > 64 * 1024 * 1024
        || !matches!(
            ext.as_str(),
            "png" | "jpg" | "jpeg" | "gif" | "webp" | "bmp" | "avif" | "heic" | "heif"
        )
    {
        return Err("This attachment has no full-size photo preview".into());
    }
    let key =
        Sha256::digest(serde_json::to_vec(&(&book.me, &book.space, id, &file.sha256)).unwrap());
    Ok(preview_root()?
        .join(format!("{key:x}"))
        .join(format!("photo.{ext}")))
}

// The caller holds the node's download registry lock and has checked for
// another writer. A .part left by a prior process is safe to replace.
pub(super) fn create_preview_sink(completed_path: PathBuf) -> Result<DownloadSink, String> {
    let entry = completed_path.parent().unwrap().to_owned();
    private_dir(&entry)?;
    let path = entry.join(".allmystuff.part");
    touch_open_cache_entry(&entry)?;
    if path.exists() {
        fs::remove_file(&path).map_err(|e| e.to_string())?;
    }
    let file = fs::File::create_new(&path).map_err(|e| format!("Start Chat preview: {e}"))?;
    Ok(DownloadSink {
        chat_stream: None,
        file,
        path,
        completed_path,
        cache_entry: Some(entry),
        written: 0,
        reported_total: None,
        last_progress: std::time::Instant::now(),
    })
}

fn cached_bytes(path: &Path, file: &Attachment) -> Result<Vec<u8>, String> {
    let entry = path.parent().unwrap();
    let result = crate::files::read_chat_image(&path.to_string_lossy(), file.size, &file.sha256);
    if result.is_ok() {
        let _ = touch_open_cache_entry(entry);
    } else {
        // Don't keep serving a damaged or incomplete cached copy.
        let _ = fs::remove_file(path);
    }
    result
}

fn save_photo(name: String, bytes: &[u8], folder: Option<PathBuf>) -> Result<PathBuf, String> {
    use std::io::Write;
    let (path, mut dest) = open_download_destination(name, folder)?;
    if let Err(e) = dest
        .write_all(bytes)
        .and_then(|_| crate::persist::sync_file(&dest))
    {
        drop(dest);
        discard_download(&path, false);
        return Err(format!("Save photo: {e}"));
    }
    Ok(path)
}

impl Mesh {
    pub(super) fn attachment_sources(&self, book: &Book, args: &Value) -> Result<Value, String> {
        let id = args["id"].as_str().ok_or("Missing attachment")?;
        self.chat.with(|db| {
            let line = transferable(db, book, id)?
                .ok_or_else(|| anyhow::anyhow!("Attachment unavailable"))?;
            let mut peers = sources(db, book, &line)?;
            let pinned = secure::peers(db, book)?;
            peers.retain(|peer| pinned.contains(peer));
            Ok(json!(peers))
        })
    }

    fn photo_info(&self, id: &str) -> Result<(PathBuf, Attachment), String> {
        let book = self.chat_book()?;
        let file = self
            .chat
            .with(|db| lookup(db, &book.space, id))?
            .and_then(|line| line.attachment)
            .ok_or("Attachment no longer available")?;
        Ok((photo_path(&book, id, &file)?, file))
    }

    pub(crate) async fn chat_preview(&self, id: &str) -> Result<Vec<u8>, String> {
        let (path, file) = self.photo_info(id)?;
        tokio::task::spawn_blocking(move || cached_bytes(&path, &file))
            .await
            .map_err(|e| e.to_string())?
    }

    // Look here before opening any peer route. A hit can be opened or saved
    // even if the sender has since gone offline.
    pub(super) async fn photo_cache(&self, args: &Value) -> Result<Value, String> {
        let (path, file) = self.photo_info(args["id"].as_str().ok_or("Missing photo ID")?)?;
        let save = args["save"] == true;
        let folder = args["folder"].as_str().map(PathBuf::from);
        tokio::task::spawn_blocking(move || {
            let entry = path.parent().unwrap();
            let limits = Limits::load(entry.parent().unwrap());
            if entry
                .join(".access")
                .metadata()
                .and_then(|m| m.modified())
                .ok()
                .and_then(|t| t.elapsed().ok())
                .is_some_and(|age| age > limits.age())
            {
                let _ = fs::remove_dir_all(entry);
                return Ok(Value::Null);
            }
            if !path.is_file() {
                return Ok(Value::Null);
            }
            if !save {
                return Ok(json!({"cached":true}));
            }
            let Ok(bytes) = cached_bytes(&path, &file) else {
                return Ok(Value::Null);
            };
            Ok(json!({"cached":true,"path":save_photo(file.name, &bytes, folder)?}))
        })
        .await
        .map_err(|e| e.to_string())?
    }

    fn check_space(&self, size: u64) -> Result<u64, String> {
        let (used, attachments) = self.fleetfiles.attachment_usage()?;
        let limit = self
            .storage_plan
            .snapshot()
            .policy
            .value
            .attachment_limit_bytes;
        let available = remaining(self.fleetfiles_capacity(), used, limit, attachments);
        if !self.fleetfiles_available || size > available {
            return Err(format!("attachment-space:{size}:{available}"));
        }
        Ok(available)
    }

    pub(super) fn attachment_space(&self, args: &Value) -> Result<Value, String> {
        let size = args["size"].as_u64().ok_or("Missing attachment size")?;
        let available = self.check_space(size)?;
        Ok(json!({"available":available,"root":self.fleetfiles.root(),"stage":new_id()?}))
    }

    pub(super) async fn import_attachment(
        self: &Arc<Self>,
        book: &Book,
        line: &mut Line,
        file: &Value,
    ) -> Result<(), String> {
        let stage = file["stage"]
            .as_str()
            .ok_or("Select the attachment again")?;
        let name = file["name"]
            .as_str()
            .filter(|s| portable(s))
            .ok_or("Choose a shorter filename valid on all Fleetfiles devices")?
            .to_owned();
        if !hex(stage, 32) {
            return Err("Invalid staged attachment".into());
        }
        let preview = file["preview"]
            .as_str()
            .filter(|s| preview_ok(s))
            .map(str::to_owned);
        let _guard = self.chat.importing.lock().await;
        let root = self.fleetfiles.root().to_owned();
        let staging = root.join(".allmystuff-staging");
        let dir = root.join("Desktop").join("Attachments");
        let source = staging.join(format!("chat-{stage}"));
        let path = dir.join(format!("{}--{name}", line.id));
        let meta = fs::symlink_metadata(&source).map_err(|e| e.to_string())?;
        if !meta.is_file() || meta.len() != file["size"].as_u64().ok_or("Missing size")? {
            return Err("The attachment changed while sending".into());
        }
        self.check_space(meta.len())?;
        if self.chat_book()?.space != book.space {
            return Err("The fleet changed. Select your conversation again.".into());
        }
        let actor = book.me.clone();
        let mesh = self.clone();
        let dest = path.clone();
        let (size, sha256) = tokio::task::spawn_blocking(move || -> Result<_, String> {
            mesh.reconcile_local_storage_allocations();
            fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
            let base = root.canonicalize().map_err(|e| e.to_string())?;
            for (folder, expected) in [
                (&dir, base.join("Desktop").join("Attachments")),
                (&staging, base.join(".allmystuff-staging")),
            ] {
                if folder.canonicalize().map_err(|e| e.to_string())? != expected {
                    return Err("The attachment directory cannot be redirected".into());
                }
            }
            mesh.capture_attachment(&dir, &actor)?;
            if fs::symlink_metadata(&dest).is_ok() {
                return Err("Attachment already exists".into());
            }
            fs::rename(source, &dest)
                .map_err(|e| format!("Save attachment to Fleetfiles · {e}"))?;
            let result = mesh.capture_attachment(&dest, &actor).and_then(|_| {
                let logical = format!("{PREFIX}{}", dest.file_name().unwrap().to_string_lossy());
                mesh.fleetfiles
                    .current_file_version(&logical)?
                    .map(|(_, size, hash)| (size, hash))
                    .ok_or("Fleetfiles could not index this attachment".to_owned())
            });
            if result.is_err() {
                mesh.rollback_import(&dest, &actor)
            }
            result
        })
        .await
        .map_err(|e| e.to_string())??;
        line.attachment = Some(Attachment {
            name,
            size,
            sha256,
            preview,
        });
        match self.chat.with(|db| store(db, book, line, &book.me)) {
            Ok(true) => Ok(()),
            result => {
                self.rollback_import(&path, &book.me);
                Err(result
                    .err()
                    .unwrap_or_else(|| "The message already exists".into()))
            }
        }
    }

    fn rollback_import(self: &Arc<Self>, path: &std::path::Path, actor: &str) {
        // Only a just-created, unpublished copy. Never unlink a user's original.
        if fs::remove_file(path).is_ok() {
            let _ = self.capture_attachment(path, actor);
        }
    }

    pub(in crate::mesh) fn capture_attachment(
        self: &Arc<Self>,
        path: &std::path::Path,
        actor: &str,
    ) -> Result<(), String> {
        if self.fleetfiles.capture(path, actor)?.is_some() {
            self.fleetfiles_repair.notify_one();
        }
        Ok(())
    }

    fn withdraw(self: &Arc<Self>, book: &Book, line: Line) -> Result<(), String> {
        let mut event = line;
        event.withdrawn = Some(event.id);
        event.id = new_id()?;
        event.at = now_ms();
        event.attachment = None;
        event.text = "Attachment removed".into();
        if self.chat.with(|db| {
            if lookup(db, &book.space, event.withdrawn.as_deref().unwrap())?.is_none() {
                return Ok(false);
            }
            store(db, book, &event, &book.me)
        })? {
            self.chat_changed(&event.thread);
            for peer in book.recipients(&event) {
                self.chat_flush(peer);
            }
        }
        Ok(())
    }

    pub(in crate::mesh) fn chat_file_deleted(self: &Arc<Self>, path: &str) {
        let Some((id, _)) = path.strip_prefix(PREFIX).and_then(|s| s.split_once("--")) else {
            return;
        };
        if !hex(id, 32) {
            return;
        }
        let Ok(book) = self.chat_book() else { return };
        if let Ok(Some(line)) = self.chat.with(|db| lookup(db, &book.space, id)) {
            if line.author == book.me && logical(&line).as_deref() == Some(path) {
                if let Err(e) = self.withdraw(&book, line) {
                    tracing::warn!("Could not withdraw attachment: {e}")
                }
            }
        }
    }

    pub(super) async fn remove_attachment(
        self: &Arc<Self>,
        book: &Book,
        args: &Value,
    ) -> Result<Value, String> {
        let id = args["id"].as_str().ok_or("Missing attachment")?;
        let Some(line) = self.chat.with(|db| lookup(db, &book.space, id))? else {
            return Ok(Value::Null);
        };
        if line.author != book.me {
            return Err("Only the sender can remove an attachment".into());
        }
        let logical = logical(&line).ok_or("Missing attachment")?;
        let path = self.fleetfiles.root().join(&logical);
        if args["action"] == "trash_path" {
            if !self.current_attachment(&line) {
                return Err("The file has changed. Check Attachments in Files & Drives.".into());
            }
            return self.fleetfiles_materialize(logical).await;
        }
        if path.try_exists().map_err(|e| e.to_string())? {
            return Err("Move the attachment to the Recycle Bin or Trash first".into());
        }
        self.capture_attachment(&path, &book.me)?;
        self.withdraw(book, line)?;
        Ok(Value::Null)
    }

    fn current_attachment(&self, line: &Line) -> bool {
        let Some(path) = logical(line) else {
            return false;
        };
        let file = line.attachment.as_ref().unwrap();
        self.fleetfiles
            .current_file_version(&path)
            .ok()
            .flatten()
            .is_some_and(|(_, size, hash)| size == file.size && hash == file.sha256)
    }

    fn authorize_attachment(&self, id: &str, peer: &str) -> Option<Line> {
        let book = self.chat_book().ok()?;
        let line = self
            .chat
            .with(|db| {
                let Some(line) = transferable(db, &book, id)? else {
                    return Ok(None);
                };
                Ok(groups::active(db, &book, pubkey_part(peer), &line)?.then_some(line))
            })
            .ok()??;
        (permitted(&book, &line, pubkey_part(peer)) && self.current_attachment(&line))
            .then_some(line)
    }

    async fn attachment_body(&self, id: &str, peer: &str) -> Option<PathBuf> {
        let line = self.authorize_attachment(id, peer)?;
        let path = logical(&line)?;
        let (version, size, hash) = self.fleetfiles.current_file_version(&path).ok()??;
        let file = line.attachment?;
        if file.sha256 != hash || file.size != size {
            return None;
        }
        // A sender without a local allocation may still be waiting for
        // the first replica. Verify its ordinary file into the Fleetfiles
        // cache on demand. Never open an online-only Windows placeholder.
        if line.author == self.chat_book().ok()?.me && !self.fleetfiles.has_body(&hash, size) {
            let replica = self.fleetfiles.clone();
            let logical = path.clone();
            let _ = tokio::task::spawn_blocking(move || {
                let source = replica.root().join(&logical);
                let Ok(meta) = source.symlink_metadata() else {
                    return;
                };
                if !meta.is_file() {
                    return;
                }
                #[cfg(windows)]
                {
                    use std::os::windows::fs::MetadataExt;
                    if meta.file_attributes() & 0x0040_1400 != 0 {
                        return;
                    }
                }
                let _ = replica.recover_body(&logical, &source);
            })
            .await;
        }
        self.fetch_fleetfiles_body(&path, &version, size, &hash)
            .await
            .ok()?;
        let source = self.fleetfiles.local_body_source(&hash, size).ok()??;
        // A revoke, delete or change while retrieving a replica wins.
        self.authorize_attachment(id, peer)?;
        Some(source)
    }

    fn attachment_route_live(&self, route: &str, peer: &str) -> bool {
        self.state
            .lock()
            .session
            .as_ref()
            .and_then(|s| s.route(route))
            .is_some_and(|r| {
                r.is_active()
                    && is_shared_route(&r.route)
                    && pubkey_part(r.peer.as_str()) == pubkey_part(peer)
            })
    }

    // Route a single authenticated fetch, without registering a GUI download,
    // materializing a path, or storing another copy in the recipient's fleet.
    async fn relay_attachment(
        self: &Arc<Self>,
        route: &str,
        peer: &str,
        req: u64,
        id: &str,
        origin: Option<&str>,
        stream: &mut stream::Stream,
    ) -> bool {
        let Ok(book) = self.chat_book() else {
            return false;
        };
        let viewer = pubkey_part(peer);
        let Ok((line, candidates)) = self.chat.with(|db| {
            let line =
                transferable(db, &book, id)?.ok_or_else(|| anyhow::anyhow!("Unavailable"))?;
            let mut candidates = upstream(db, &book, &line, viewer, origin)?;
            let pinned = secure::peers(db, &book)?;
            candidates.retain(|p| pinned.contains(p));
            Ok((line, candidates))
        }) else {
            return false;
        };
        let Some(source) = ({
            let st = self.state.lock();
            candidates
                .iter()
                .find(|p| st.peer_networks.contains_key(*p))
                .or_else(|| candidates.first())
        }) else {
            return false;
        };
        let Ok(nonce) = new_id() else { return false };
        let Ok(input) = self
            .connect(
                format!("{source}:shared"),
                format!("{}:shared-view:{nonce}", book.me),
                "generic".into(),
                vec![],
            )
            .await
        else {
            return false;
        };
        let request = self.next_file_request_id();
        let allowed = || {
            let now = self.chat_book().ok()?;
            if now.space != book.space || !self.attachment_route_live(route, peer) {
                return None;
            }
            self.chat
                .with(|db| {
                    let Some(current) = transferable(db, &now, id)? else {
                        return Ok(false);
                    };
                    Ok(current.author == line.author
                        && current.thread == line.thread
                        && current.attachment.as_ref().map(|f| &f.sha256)
                            == line.attachment.as_ref().map(|f| &f.sha256)
                        && upstream(db, &now, &current, viewer, origin)?.contains(source))
                })
                .ok()?
                .then_some(())
        };
        let send = |target: String, lane: &str, event| {
            let frame = FileFrame::new(lane, self.next_file_request_id(), event);
            async move {
                tokio::time::timeout(
                    Duration::from_secs(30),
                    self.send_file_frame(&target, frame),
                )
                .await
                .ok()?
                .ok()
            }
        };
        let result = async {
            if !self.await_route_active(&input).await || !self.attachment_route_live(&input, source)
            {
                return None;
            }
            allowed()?;
            let (token, mut upstream) = self
                .chat
                .with(|db| stream::fetch_token(db, &book, source, &input, request, &line, true))
                .ok()?;
            let mut replies = self.files.begin_stream(&input, request);
            send(
                source.clone(),
                &input,
                FileEvent::Fetch {
                    req: request,
                    token,
                },
            )
            .await?;
            let mut transferred = 0u64;
            let mut check = std::time::Instant::now();
            loop {
                let FileEvent::Chunk {
                    data, total, eof, ..
                } = tokio::time::timeout(Duration::from_secs(30), replies.recv())
                    .await
                    .ok()??
                else {
                    return None;
                };
                if !self.attachment_route_live(route, peer) {
                    return None;
                }
                if eof || check.elapsed() >= Duration::from_secs(2) {
                    allowed()?;
                    check = std::time::Instant::now();
                }
                let mut data = upstream.decrypt(&data, total, eof).ok()?;
                transferred = transferred.checked_add(data.len() as u64)?;
                if transferred > total
                    || (eof && transferred != total)
                    || (!eof && data.is_empty())
                    || !stream.seal(&mut data, total, eof)
                {
                    return None;
                }
                send(
                    peer.to_owned(),
                    route,
                    FileEvent::Chunk {
                        req,
                        data,
                        total,
                        eof,
                    },
                )
                .await?;
                if eof {
                    return Some(());
                }
            }
        }
        .await;
        self.files.cancel_rpc(&input, request);
        let _ = self.disconnect(input).await;
        result.is_some()
    }

    pub(in crate::mesh) fn fetch_chat_attachment(
        self: &Arc<Self>,
        route: &str,
        peer: &str,
        req: u64,
        id: &str,
    ) {
        let (mesh, route, peer, id) = (
            self.clone(),
            route.to_owned(),
            peer.to_owned(),
            id.to_owned(),
        );
        crate::spawn(async move {
            let Some((id, mut stream, origin)) = mesh.read_fetch(&route, &peer, req, &id) else {
                mesh.send_file_event(
                    route,
                    peer,
                    FileEvent::Err {
                        req,
                        reason: "Update both devices to download encrypted attachments.".into(),
                    },
                );
                return;
            };
            let source = if origin.as_ref().is_none_or(|author| {
                mesh.authorize_attachment(&id, &peer)
                    .is_some_and(|l| l.author == *author)
            }) {
                mesh.attachment_body(&id, &peer).await
            } else {
                None
            };
            if !mesh.attachment_route_live(&route, &peer) {
                return;
            }
            if let Some(source) = source {
                mesh.start_files_request_in_root(
                    &route,
                    &peer,
                    FileEvent::Read {
                        req,
                        path: source.to_string_lossy().into_owned(),
                    },
                    None,
                    Some(stream),
                );
            } else if !mesh
                .relay_attachment(&route, &peer, req, &id, origin.as_deref(), &mut stream)
                .await
            {
                mesh.send_file_event(route,peer,FileEvent::Err{req,reason:"Attachment removed or unavailable. Try again when the sender's fleet is online.".into()});
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mesh::chat::tests::{book, database, line};

    fn sample() -> Line {
        let mut item = line(1, "alice");
        item.attachment = Some(Attachment {
            name: "Notes.txt".into(),
            size: 4,
            sha256: "a".repeat(64),
            preview: None,
        });
        item
    }

    #[test]
    fn attachment_follows_signed_message_across_a_missing_mesh_link() -> anyhow::Result<()> {
        use allmystuff_peer::chat::{pair, proof};
        let ours = proof("home", "phone").key;
        let theirs = proof("away", "alice").key;
        let thread = pair(&ours, &theirs);
        let mut phone = book("phone", &[("desk", OWN), ("other", OWN)]);
        phone.mesh_id = Some(ours.clone());
        let mut desk = book(
            "desk",
            &[("phone", OWN), ("alice", &thread), ("unrelated", "fleet:x")],
        );
        desk.mesh_id = Some(ours);
        let mut sender = book("alice", &[("desk", &thread)]);
        sender.mesh_id = Some(theirs);
        let (mut s, mut d, mut p) = (database(), database(), database());
        for (db, b, dst, receiver) in [
            (&p, &phone, &d, &desk),
            (&d, &desk, &p, &phone),
            (&s, &sender, &d, &desk),
            (&d, &desk, &s, &sender),
        ] {
            let secure::Packet::ChatKeyV2 { public, proof, .. } = secure::hello(db, b, false)?
            else {
                unreachable!()
            };
            secure::accept(dst, receiver, &b.me, public, &proof)?;
        }
        let mut message = sample();
        message.thread = thread.clone();
        store(&mut s, &sender, &message, "alice")?;
        let incoming = pending(&s, &sender, "desk")?;
        assert!(secure::valid_author(&d, &desk, "alice", &incoming[0], "")?);
        receive_lines(&mut d, &desk, "alice", &desk.peers["alice"], incoming)?;
        let copy = pending(&d, &desk, "phone")?;
        assert!(secure::valid_author(&p, &phone, "desk", &copy[0], "")?);
        receive_lines(&mut p, &phone, "desk", &phone.peers["desk"], copy)?;
        let received = transferable(&p, &phone, &message.id)?.unwrap();
        assert_eq!(sources(&p, &phone, &received)?, ["desk"]);
        assert_eq!(upstream(&d, &desk, &received, "phone", None)?, ["alice"]);
        assert!(
            !permitted(&desk, &received, "phone"),
            "must never read an unrelated local file by hash"
        );
        assert!(upstream(&d, &desk, &received, "unrelated", None)?.is_empty());
        assert!(upstream(&d, &desk, &received, "phone", Some("alice"))?.is_empty());
        // No upgrades or source metadata are needed on the original sender.
        for (db, b, peer, dest, to, relayed) in [
            (&p, &phone, "desk", &d, &desk, false),
            (&d, &desk, "alice", &s, &sender, true),
        ] {
            let (token, _) = stream::fetch_token(db, b, peer, "lane", 1, &received, relayed)?;
            let secure::Packet::SealedV2 {
                enc,
                body,
                signature,
            } = serde_json::from_str(&token[5..])?
            else {
                unreachable!()
            };
            let Wire::Fetch { id, origin, .. } = secure::open(
                dest,
                to,
                &b.me,
                "attachment/lane/1",
                &enc,
                &body,
                &signature,
            )?
            else {
                unreachable!()
            };
            assert_eq!(id, message.id);
            assert_eq!(origin.as_deref(), relayed.then_some("alice"));
        }
        // A browser sender has no Fleetfiles replica on its own desktop.
        let mut reply = received.clone();
        reply.author = "phone".into();
        assert_eq!(
            upstream(&d, &desk, &reply, "alice", Some("phone"))?,
            ["phone"]
        );
        assert!(upstream(&d, &desk, &reply, "alice", Some("other"))?.is_empty());
        assert!(upstream(&d, &desk, &reply, "unrelated", None)?.is_empty());
        reply.group = Some(Group {
            host: "desk".into(),
            members: Default::default(),
            policy: None,
            title: "Group".into(),
        });
        assert!(upstream(&d, &desk, &reply, "alice", None)?.is_empty());
        desk.peers.remove("phone");
        assert!(upstream(&d, &desk, &received, "phone", None)?.is_empty());
        let mut withdrawal = line(2, "alice");
        withdrawal.thread = thread;
        withdrawal.withdrawn = Some(message.id.clone());
        store(&mut d, &desk, &withdrawal, "alice")?;
        assert!(transferable(&d, &desk, &message.id)?.is_none());
        Ok(())
    }

    #[test]
    fn preview_cache_is_private_scoped_and_disposable() {
        use sha2::{Digest, Sha256};
        let root = tempfile::tempdir().unwrap();
        let mut file = sample().attachment.unwrap();
        file.name = "pic.jpg".into();
        file.preview = Some("/9j/".into());
        file.sha256 = format!("{:x}", Sha256::digest(b"data"));
        let id = "b".repeat(32);
        let book = book("me", &[]);
        let name = photo_path(&book, &id, &file).unwrap();
        assert_ne!(name, photo_path(&book, &"a".repeat(32), &file).unwrap());
        let mut other = book;
        other.space = "new-fleet".into();
        assert_ne!(name, photo_path(&other, &id, &file).unwrap());
        assert!(photo_path(&other, "../oops", &file).is_err());

        let path = root.path().join("cached/photo.jpg");
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path.with_file_name(".allmystuff.part"), b"interrupted").unwrap();
        let mut staged = create_preview_sink(path.clone()).unwrap();
        staged.write_chunk(b"da", 4, false).unwrap();
        assert!(!path.exists());

        prune_cache(root.path(), None, 0, 0, Duration::MAX);
        assert!(
            staged.path.exists(),
            "clearing must leave active transfers alone"
        );
        staged.write_chunk(b"ta", 4, true).unwrap();
        drop(staged.file);
        fs::rename(staged.path, &path).unwrap();
        let bytes = cached_bytes(&path, &file).unwrap();
        assert_eq!(bytes, b"data");
        // Simulate an explicit save with the sender offline.
        #[cfg(unix)]
        let can_save = unsafe { libc::geteuid() } != 0;
        #[cfg(not(unix))]
        let can_save = true;
        if can_save {
            let user = tempfile::tempdir().unwrap();
            fs::write(user.path().join("pic.jpg"), b"mine").unwrap();
            let saved = save_photo(file.name.clone(), &bytes, Some(user.path().into())).unwrap();
            assert_eq!(saved, user.path().join("pic (2).jpg"));
            assert_eq!(fs::read(saved).unwrap(), b"data");
            assert_eq!(fs::read(user.path().join("pic.jpg")).unwrap(), b"mine");
        }
        fs::write(&path, b"junk").unwrap();
        assert!(cached_bytes(&path, &file).is_err());
        assert!(!path.exists());
        file.name = "../bad.jpg".into();
        assert!(photo_path(&other, &id, &file).is_err());
    }

    #[test]
    fn preview_cache_enforces_size_count_age_and_clear_without_changing_preferences() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        let defaults = Limits::load(root);
        assert_eq!((defaults.count, defaults.mib, defaults.days), (100, 384, 7));
        for n in 0..3 {
            let dir = root.join(n.to_string());
            fs::create_dir_all(&dir).unwrap();
            fs::write(dir.join("photo.jpg"), b"image").unwrap();
            let stamp = fs::File::create(dir.join(".access")).unwrap();
            stamp
                .set_modified(SystemTime::now() - Duration::from_secs(60 * (3 - n)))
                .unwrap();
        }
        let config = root.join("limits.json");
        fs::write(&config, br#"{"count":2,"mib":64,"days":3}"#).unwrap();
        assert_eq!(prune_previews(root, None), (2, 10));
        assert!(!root.join("0").exists());
        assert_eq!(prune_cache(root, None, 100, 5, Duration::MAX), (1, 5));
        assert!(root.join("2").exists());
        assert_eq!(
            prune_cache(root, None, 100, 5, Duration::from_secs(30)),
            (0, 0)
        );
        assert_eq!(Limits::load(root).days, 3);
        assert!(open_download_destination("file.jpg".into(), Some("relative".into())).is_err());
    }

    #[test]
    fn limit_is_nested_in_available_fleetfiles_space() {
        assert_eq!(remaining(100, 80, None, 10), 20);
        assert_eq!(remaining(100, 80, Some(15), 10), 5);
        assert_eq!(remaining(100, 110, Some(150), 10), 0);
        assert_eq!(remaining(100, 80, Some(5), 10), 0);
    }

    #[test]
    fn wire_never_selects_a_path_or_spoofs_a_local_share() {
        let owner = book(
            "alice",
            &[
                ("laptop", OWN),
                ("bob", "fleet:ab"),
                ("outsider", "fleet:cd"),
            ],
        );
        let mut item = sample();
        for name in [
            "..",
            "folder/file",
            "..\\secret",
            "file:stream",
            "con.txt",
            "bad.",
        ] {
            item.attachment.as_mut().unwrap().name = name.into();
            assert!(logical(&item).is_none(), "{name}");
        }
        let mut item = sample();
        assert!(permitted(&owner, &item, "bob"));
        assert!(!permitted(&owner, &item, "outsider"));
        assert!(!permitted(&owner, &item, "unlisted"));
        item.author = "laptop".into();
        assert!(permitted(&owner, &item, "bob"));
        item.author = "bob".into();
        assert!(!permitted(&owner, &item, "bob"));
        item.author = "alice".into();
        item.group = Some(Group {
            policy: None,
            host: "alice".into(),
            title: "Studio".into(),
            members: ["alice".into(), "bob".into()].into_iter().collect(),
        });
        assert!(!permitted(&owner, &item, "laptop"));
        assert!(permitted(&owner, &item, "bob"));
    }

    #[test]
    fn withdrawal_matches_author_space_and_conversation_even_on_replay() {
        let mut db = database();
        let b = book("bob", &[("alice", "fleet:ab")]);
        let mut item = sample();
        item.attachment.as_mut().unwrap().preview = Some("/9j/".into());
        let mut event = line(2, "someone");
        event.withdrawn = Some(item.id.clone());
        store(&mut db, &b, &event, "someone").unwrap();
        assert!(!removed(&db, &b.space, &item).unwrap());
        event.author = "alice".into();
        event.id = new_id().unwrap();
        event.thread = "fleet:other".into();
        store(&mut db, &b, &event, "alice").unwrap();
        assert!(!removed(&db, &b.space, &item).unwrap());
        event.id = new_id().unwrap();
        event.thread = item.thread.clone();
        store(&mut db, &b, &event, "alice").unwrap();
        store(&mut db, &b, &item, "alice").unwrap();
        assert!(lookup(&db, &b.space, &item.id).unwrap().is_none());
        assert!(!removed(&db, "another", &item).unwrap());
        let body: String = db
            .query_row("SELECT body FROM lines WHERE id=?1", [&item.id], |r| {
                r.get(0)
            })
            .unwrap();
        assert!(serde_json::from_str::<Line>(&body)
            .unwrap()
            .attachment
            .unwrap()
            .preview
            .is_none());
    }

    #[tokio::test]
    async fn staged_copy_is_fetchable_then_releases_space_after_os_trash() {
        // The engine keeps the first registered handle for the whole test
        // process, so it must outlive this individual Tokio test.
        static RUNTIME: std::sync::LazyLock<tokio::runtime::Runtime> =
            std::sync::LazyLock::new(|| {
                tokio::runtime::Builder::new_multi_thread()
                    .worker_threads(2)
                    .enable_all()
                    .build()
                    .unwrap()
            });
        crate::set_runtime(RUNTIME.handle().clone());
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("Fleetfiles");
        let mut mesh = Mesh::new(
            Arc::new(ControlClient::new().unwrap()),
            Arc::new(crate::mesh::tests::NoopSink),
        );
        let sender = "a".repeat(52);
        let sibling = "b".repeat(52);
        {
            let m = Arc::get_mut(&mut mesh).unwrap();
            m.fleetfiles = Arc::new(FleetfilesReplica::memory(root.clone()));
            m.storage_plan = StoragePlanStore::memory();
            m.ownership = Arc::new(Ownership::memory());
            m.ownership.start_fleet(&sender, "PC", "Studio").unwrap();
            *m.chat.db.lock() = Some(database());
            m.state.lock().session = Some(Session::new(sender.as_str()));
            m.fleet_authorized.lock().insert(sibling.clone());
            m.storage_plan
                .set_policy(
                    &sender,
                    StoragePolicy {
                        replicas: 1,
                        attachment_limit_bytes: Some(4),
                        ..Default::default()
                    },
                )
                .unwrap();
            m.storage_plan
                .set_allocation(&sender, sibling.clone(), "volume".into(), 1000, true)
                .unwrap();
        }
        let plan = mesh
            .chat_action(&json!({"action":"attachment_space","size":4}))
            .await
            .unwrap();
        let stage = plan["stage"].as_str().unwrap();
        let path = root
            .join(".allmystuff-staging")
            .join(format!("chat-{stage}"));
        fs::write(&path, b"data").unwrap();
        let args = json!({"action":"send","thread":"own","text":"Notes","file":{"stage":stage,"size":4,"name":"notes.txt"}});
        mesh.chat_action(&args).await.unwrap();
        assert_eq!(mesh.fleetfiles.attachment_usage().unwrap(), (4, 4));
        assert!(mesh.check_space(1).is_err());
        let history = mesh
            .chat_action(&json!({"action":"history","thread":"own"}))
            .await
            .unwrap();
        let id = history["lines"][0]["id"].as_str().unwrap();
        assert!(mesh.attachment_body(id, "outsider").await.is_none());
        let source = mesh.attachment_body(id, &sibling).await.unwrap();
        assert_eq!(fs::read(source).unwrap(), b"data");
        let trash = mesh
            .chat_action(&json!({"action":"trash_path","id":id}))
            .await
            .unwrap();
        let removed = json!({"action":"removed","id":id});
        assert!(mesh.chat_action(&removed).await.is_err());
        // Simulate the user's desktop moving the copy out, without touching their real Trash.
        let path = PathBuf::from(trash["path"].as_str().unwrap());
        fs::rename(&path, temp.path().join("recycled")).unwrap();
        mesh.chat_action(&removed).await.unwrap();
        assert_eq!(mesh.fleetfiles.attachment_usage().unwrap(), (0, 0));
        assert_eq!(mesh.check_space(4).unwrap(), 4);
        assert!(mesh.attachment_body(id, &sibling).await.is_none());
        fs::rename(temp.path().join("recycled"), &path).unwrap();
        mesh.fleetfiles.capture(&path, &sender).unwrap();
        assert!(mesh.attachment_body(id, &sibling).await.is_none());
    }
}

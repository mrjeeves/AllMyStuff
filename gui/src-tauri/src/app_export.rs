//! Save As uses a native picker. Automatic files stay inside Fleetfiles.
//! The frame never receives the path, a filesystem handle or an IPC token.
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};
use tauri_plugin_dialog::DialogExt;
use tempfile::NamedTempFile;

const INVALID: &str = "Choose a valid filename.";
const FAILED: &str = "Couldn’t save the file. Check the folder and available space.";
const EXPIRED: &str = "Save expired. Choose Save As again.";

struct Pending {
    token: String,
    target: PathBuf,
    file: NamedTempFile,
    remaining: u64,
    fleet: Option<FleetTarget>,
}

struct FleetTarget {
    desktop: PathBuf,
    folders: Vec<String>,
    expected: Option<String>,
    digest: String,
}

// Serialize the final check + replace across app windows. Never follow a
// symlink, junction, or a path chosen by the isolated page.
static COMMIT: Mutex<()> = Mutex::new(());

fn plain(path: &Path, directory: bool) -> bool {
    let Ok(meta) = path.symlink_metadata() else {
        return false;
    };
    // Fleetfiles cloud placeholders are reparse points on Windows too.
    // Compare the resolved child instead of rejecting every placeholder.
    let Some(parent) = path.parent().and_then(|p| p.canonicalize().ok()) else {
        return false;
    };
    let Some(leaf) = path.file_name() else {
        return false;
    };
    if meta.is_symlink() || path.canonicalize().ok() != Some(parent.join(leaf)) {
        return false;
    }
    if directory {
        meta.is_dir()
    } else {
        meta.is_file()
    }
}

impl FleetTarget {
    fn resolve(&self, name: &str, create: bool) -> Result<PathBuf, String> {
        if !leaf(name)
            || self.folders.is_empty()
            || self.folders.len() > 16
            || !plain(&self.desktop, true)
            || self.desktop.file_name() != Some("Desktop".as_ref())
        {
            return Err(INVALID.into());
        }
        let mut dir = self.desktop.clone();
        for folder in &self.folders {
            if !leaf(folder) {
                return Err(INVALID.into());
            }
            let child = dir.join(folder);
            if create && !child.exists() {
                folder_in(&dir, folder).ok_or(FAILED)?;
            }
            if !plain(&child, true) {
                return Err(INVALID.into());
            }
            dir = child;
        }
        Ok(dir.join(name))
    }
}

static PENDING: LazyLock<Mutex<HashMap<String, Pending>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

pub(crate) fn close(label: &str) {
    if let Ok(mut readers) = READERS.lock() {
        readers.remove(label);
    }
    if let Ok(mut pending) = PENDING.lock() {
        pending.remove(label);
    }
}

fn leaf(text: &str) -> bool {
    !text.is_empty()
        && text.len() <= 240
        && !text.starts_with('.')
        && !text.ends_with('.')
        && text == text.trim()
        && !text.contains(['/', '\\', ':', '*', '?', '"', '<', '>', '|'])
        && !text.chars().any(|c| {
            c.is_control() || matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
        })
        && !matches!(
            text.split('.')
                .next()
                .unwrap_or_default()
                .trim()
                .to_ascii_uppercase()
                .as_str(),
            "CON"
                | "PRN"
                | "AUX"
                | "NUL"
                | "CONIN$"
                | "CONOUT$"
                | "COM1"
                | "COM2"
                | "COM3"
                | "COM4"
                | "COM5"
                | "COM6"
                | "COM7"
                | "COM8"
                | "COM9"
                | "LPT1"
                | "LPT2"
                | "LPT3"
                | "LPT4"
                | "LPT5"
                | "LPT6"
                | "LPT7"
                | "LPT8"
                | "LPT9"
        )
}

fn folder_in(desktop: &Path, folder: &str) -> Option<PathBuf> {
    if !desktop.is_absolute() || !leaf(folder) {
        return None;
    }
    let dir = desktop.join(folder);
    if let Err(e) = std::fs::create_dir(&dir) {
        if e.kind() != std::io::ErrorKind::AlreadyExists {
            return None;
        }
    }
    let meta = dir.symlink_metadata().ok()?;
    (meta.is_dir() && dir.canonicalize().ok()?.parent()? == desktop.canonicalize().ok()?)
        .then_some(dir)
}

impl Pending {
    fn new(target: PathBuf, bytes: u64, desktop: Option<&Path>) -> Result<Self, String> {
        let parent = target.parent().ok_or(INVALID)?;
        // Keep partial exports outside the visible Fleetfiles tree.
        let stage = desktop
            .filter(|d| target.starts_with(d))
            .and_then(Path::parent)
            .map(|p| p.join(".allmystuff-staging"));
        let dir = stage.as_deref().unwrap_or(parent);
        if dir != parent {
            std::fs::create_dir_all(dir).map_err(|_| FAILED)?;
            if !plain(dir, true) {
                return Err(FAILED.into());
            }
        }
        let file = NamedTempFile::new_in(dir).map_err(|_| FAILED)?;
        Ok(Self {
            token: uuid::Uuid::new_v4().to_string(),
            target,
            file,
            remaining: bytes,
            fleet: None,
        })
    }

    fn append(&mut self, bytes: &[u8]) -> Result<(), String> {
        if bytes.is_empty() || bytes.len() > 512 * 1024 || bytes.len() as u64 > self.remaining {
            return Err(FAILED.into());
        }
        self.file.write_all(bytes).map_err(|_| FAILED)?;
        self.remaining -= bytes.len() as u64;
        Ok(())
    }

    fn commit(self) -> Result<String, String> {
        if self.remaining != 0 {
            return Err(FAILED.into());
        }
        self.file.as_file().sync_all().map_err(|_| FAILED)?;
        if let Some(fleet) = self.fleet {
            let _guard = COMMIT.lock().map_err(|_| FAILED)?;
            let name = self
                .target
                .file_name()
                .and_then(|v| v.to_str())
                .ok_or(INVALID)?;
            if fleet.resolve(name, false)? != self.target {
                return Err(INVALID.into());
            }
            if self.target.symlink_metadata().is_ok() {
                if !plain(&self.target, false) {
                    return Err(INVALID.into());
                }
                let mut old = std::fs::File::open(&self.target).map_err(|_| FAILED)?;
                let mut sha = Sha256::new();
                std::io::copy(&mut old, &mut sha).map_err(|_| FAILED)?;
                let current = format!("{:x}", sha.finalize());
                if current == fleet.digest {
                    return Ok(name.to_owned());
                }
                if fleet.expected.as_ref() != Some(&current) {
                    return Err("FILE_CHANGED".into());
                }
                drop(old);
                self.file.persist(&self.target).map_err(|_| FAILED)?;
            } else {
                self.file
                    .persist_noclobber(&self.target)
                    .map_err(|_| FAILED)?;
            }
            return Ok(name.to_owned());
        }
        self.file.persist(&self.target).map_err(|_| FAILED)?;
        Ok(self.target.to_string_lossy().into_owned())
    }
}

#[tauri::command]
pub(crate) async fn begin_fleet_export(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, crate::AppState>,
    folders: Vec<String>,
    name: String,
    bytes: u64,
    expected: Option<String>,
    digest: String,
) -> Result<String, String> {
    let desktop = crate::fleetfiles_local_desktop(state)
        .await
        .ok()
        .and_then(|r| r.get("path")?.as_str().map(PathBuf::from))
        .ok_or(FAILED)?;
    tokio::task::spawn_blocking(move || {
        let fleet = FleetTarget {
            desktop,
            folders,
            expected,
            digest,
        };
        let target = fleet.resolve(&name, true)?;
        let mut save = Pending::new(target, bytes, Some(&fleet.desktop))?;
        save.fleet = Some(fleet);
        let token = save.token.clone();
        let mut pending = PENDING.lock().map_err(|_| FAILED)?;
        if pending.contains_key(window.label()) {
            return Err(FAILED.into());
        }
        pending.insert(window.label().to_owned(), save);
        Ok(token)
    })
    .await
    .map_err(|_| FAILED)?
}

#[tauri::command]
pub(crate) async fn choose_app_export(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, crate::AppState>,
    folder: String,
    name: String,
    bytes: u64,
) -> Result<Option<String>, String> {
    if !leaf(&name) || !leaf(&folder) {
        return Err(INVALID.into());
    }
    let desktop = crate::fleetfiles_local_desktop(state)
        .await
        .ok()
        .and_then(|r| r.get("path")?.as_str().map(PathBuf::from));
    tokio::task::spawn_blocking(move || {
        let mut dialog = window
            .dialog()
            .file()
            .set_parent(&window)
            .set_title(format!("Save As · {folder}"))
            .set_file_name(&name);
        if let Some(dir) = desktop.as_deref().and_then(|d| folder_in(d, &folder)) {
            dialog = dialog.set_directory(dir);
        }
        let Some(file) = dialog.blocking_save_file() else {
            return Ok(None);
        };
        let target = file.into_path().map_err(|_| INVALID)?;
        let save = Pending::new(target, bytes, desktop.as_deref())?;
        let token = save.token.clone();
        PENDING
            .lock()
            .map_err(|_| FAILED)?
            .insert(window.label().to_owned(), save);
        Ok(Some(token))
    })
    .await
    .map_err(|_| FAILED)?
}

#[tauri::command]
pub(crate) fn append_app_export(
    window: tauri::Window,
    request: tauri::ipc::Request<'_>,
) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err(INVALID.into());
    };
    let token = request
        .headers()
        .get("x-ams-export")
        .and_then(|v| v.to_str().ok())
        .ok_or(EXPIRED)?;
    let mut pending = PENDING.lock().map_err(|_| FAILED)?;
    let save = pending
        .get_mut(window.label())
        .filter(|s| s.token == token)
        .ok_or(EXPIRED)?;
    save.append(bytes)
}

#[tauri::command]
pub(crate) async fn finish_app_export(
    window: tauri::Window,
    token: String,
    commit: bool,
) -> Result<Option<String>, String> {
    let label = window.label().to_owned();
    tokio::task::spawn_blocking(move || {
        let save = {
            let mut pending = PENDING.lock().map_err(|_| FAILED)?;
            if !pending.get(&label).is_some_and(|s| s.token == token) {
                return Err(EXPIRED.into());
            }
            pending.remove(&label).ok_or(EXPIRED)?
        };
        if commit {
            save.commit().map(Some)
        } else {
            Ok(None)
        }
    })
    .await
    .map_err(|_| FAILED)?
}

// A source is opened only in the local Fleetfiles tree. Do not expose a
// native path to the page. The trusted parent checks the full content digest
// before returning any bytes to the isolated app.
const MISSING: &str = "Original unavailable. Check Fleetfiles and try again.";
struct Reader {
    token: String,
    file: std::fs::File,
    left: u64,
}
static READERS: LazyLock<Mutex<HashMap<String, Reader>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

fn source_file(desktop: &Path, path: &str, size: u64) -> Option<std::fs::File> {
    let relative = path.strip_prefix("Desktop/")?;
    if size == 0
        || size > 256 * 1024 * 1024
        || desktop.file_name()? != "Desktop"
        || !plain(desktop, true)
    {
        return None;
    }
    let mut target = desktop.to_path_buf();
    let mut parts = relative.split('/').peekable();
    while let Some(part) = parts.next() {
        if !leaf(part) {
            return None;
        }
        target.push(part);
        if !plain(&target, parts.peek().is_some()) {
            return None;
        }
    }
    let file = std::fs::File::open(target).ok()?;
    let meta = file.metadata().ok()?;
    (meta.is_file() && meta.len() == size).then_some(file)
}

#[tauri::command]
pub(crate) async fn open_app_source(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, crate::AppState>,
    path: String,
    size: u64,
) -> Result<String, String> {
    let desktop = crate::fleetfiles_local_desktop(state)
        .await
        .ok()
        .and_then(|r| r.get("path")?.as_str().map(PathBuf::from))
        .ok_or(MISSING)?;
    tokio::task::spawn_blocking(move || {
        let file = source_file(&desktop, &path, size).ok_or(MISSING)?;
        let token = uuid::Uuid::new_v4().to_string();
        READERS.lock().map_err(|_| MISSING)?.insert(
            window.label().to_owned(),
            Reader {
                token: token.clone(),
                file,
                left: size,
            },
        );
        Ok(token)
    })
    .await
    .map_err(|_| MISSING)?
}

#[tauri::command]
pub(crate) async fn read_app_source(
    window: tauri::WebviewWindow,
    token: String,
    cancel: bool,
) -> Result<tauri::ipc::Response, String> {
    use std::io::Read;
    tokio::task::spawn_blocking(move || {
        let label = window.label();
        let mut readers = READERS.lock().map_err(|_| MISSING)?;
        if !readers.get(label).is_some_and(|r| r.token == token) {
            return Err(MISSING.into());
        }
        let mut r = readers.remove(label).ok_or(MISSING)?;
        drop(readers);
        if cancel {
            return Ok(tauri::ipc::Response::new(Vec::<u8>::new()));
        }
        let mut bytes = vec![0; r.left.min(1024 * 1024) as usize];
        r.file.read_exact(&mut bytes).map_err(|_| MISSING)?;
        r.left -= bytes.len() as u64;
        if r.left > 0 {
            READERS
                .lock()
                .map_err(|_| MISSING)?
                .entry(label.to_owned())
                .or_insert(r);
        }
        Ok(tauri::ipc::Response::new(bytes))
    })
    .await
    .map_err(|_| MISSING)?
}

const WIDGET_FOLDER: &str = "Widget snapshots";
const WIDGET_LIMIT: u64 = 120_000;

fn widget_name(name: &str) -> bool {
    let Some(rest) = name
        .strip_prefix("widget-")
        .and_then(|s| s.strip_suffix(".jpg"))
    else {
        return false;
    };
    let Some((app, id)) = rest.rsplit_once('-') else {
        return false;
    };
    !app.is_empty()
        && app.len() <= 64
        && app
            .bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || b"._-".contains(&c))
        && id.len() == 32
        && id.bytes().all(|c| c.is_ascii_hexdigit())
}

fn widget_bytes(desktop: &Path, name: &str, digest: &str) -> Option<String> {
    use base64::Engine;
    use std::io::Read;
    if !widget_name(name) {
        return None;
    }
    let folder = desktop.join(WIDGET_FOLDER);
    let file = folder.join(name);
    if !plain(desktop, true) || !plain(&folder, true) || !plain(&file, false) {
        return None;
    }
    let mut data = Vec::new();
    std::fs::File::open(file)
        .ok()?
        .take(WIDGET_LIMIT + 1)
        .read_to_end(&mut data)
        .ok()?;
    if data.len() as u64 > WIDGET_LIMIT
        || !data.starts_with(&[0xff, 0xd8, 0xff])
        || format!("{:x}", Sha256::digest(&data)) != digest
    {
        return None;
    }
    Some(base64::engine::general_purpose::STANDARD.encode(data))
}

// The layout reference can arrive before the ledger or its local body. Only
// hydrate a matching bounded JPEG. Never accept a path from a synced record.
#[tauri::command]
pub(crate) async fn read_widget_file(
    state: tauri::State<'_, crate::AppState>,
    name: String,
    digest: String,
) -> Result<Option<String>, String> {
    Ok(read_widget_body(&state, name, digest).await)
}

async fn read_widget_body(state: &crate::AppState, name: String, digest: String) -> Option<String> {
    if !widget_name(&name) || digest.len() != 64 || !digest.bytes().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    let path = format!("Desktop/{WIDGET_FOLDER}/{name}");
    let history = state
        .node
        .request(
            "fleetfiles_version_history",
            serde_json::json!({"path":path,"limit":1,"cursor":null}),
        )
        .await
        .ok()?;
    let head = history.get("entries")?.get(0)?;
    if head.get("sha256")?.as_str()? != digest
        || head.get("size")?.as_u64()? > WIDGET_LIMIT
        || head.get("tombstone")?.as_bool()?
    {
        return None;
    }
    let materialized = state
        .node
        .request("fleetfiles_materialize", serde_json::json!({"path":path}))
        .await
        .ok()?;
    let file = PathBuf::from(materialized.get("path")?.as_str()?);
    let desktop = file.parent()?.parent()?.to_owned();
    if desktop.file_name() != Some("Desktop".as_ref())
        || desktop.join(WIDGET_FOLDER).join(&name) != file
    {
        return None;
    }
    tokio::task::spawn_blocking(move || widget_bytes(&desktop, &name, &digest))
        .await
        .ok()?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fleet_sources_are_bounded_regular_files() {
        let root = tempfile::tempdir().unwrap();
        let desktop = root.path().join("Desktop");
        std::fs::create_dir_all(desktop.join("Songs")).unwrap();
        std::fs::write(desktop.join("Songs/Theme.wav"), b"abc").unwrap();
        assert!(source_file(&desktop, "Desktop/Songs/Theme.wav", 3).is_some());
        assert!(source_file(&desktop, "Desktop/Songs/Theme.wav", 4).is_none());
        for bad in [
            "Desktop/Songs",
            "Desktop/../Desktop/Songs/Theme.wav",
            "Desktop/Songs/../Songs/Theme.wav",
            "Desktop//Songs/Theme.wav",
            "Songs/Theme.wav",
        ] {
            assert!(source_file(&desktop, bad, 3).is_none());
        }
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(desktop.join("Songs"), desktop.join("Link")).unwrap();
            assert!(source_file(&desktop, "Desktop/Link/Theme.wav", 3).is_none());
        }
    }

    #[test]
    fn widgets_read_only_the_matching_bounded_file() {
        let root = tempfile::tempdir().unwrap();
        let desktop = root.path().join("Desktop");
        let folder = desktop.join(WIDGET_FOLDER);
        std::fs::create_dir_all(&folder).unwrap();
        let name = "widget-home.docs-123456789abcdef0123456789abcdef0.jpg";
        assert!(widget_name(name));
        for bad in [
            "../image.jpg",
            "widget-../other-123456789abcdef0123456789abcdef0.jpg",
            "widget-test-x.jpg",
        ] {
            assert!(!widget_name(bad));
        }
        let body = [0xff, 0xd8, 0xff, 0xd9];
        let hash = format!("{:x}", Sha256::digest(body));
        std::fs::write(folder.join(name), body).unwrap();
        assert!(widget_bytes(&desktop, name, &hash).is_some());
        assert!(widget_bytes(&desktop, name, &"f".repeat(64)).is_none());
        let bytes = vec![0xff; WIDGET_LIMIT as usize + 1];
        std::fs::write(folder.join(name), &bytes).unwrap();
        assert!(widget_bytes(&desktop, name, &format!("{:x}", Sha256::digest(bytes))).is_none());
    }

    #[test]
    fn only_one_safe_child_of_fleetfiles() {
        let root = tempfile::tempdir().unwrap();
        for invalid in [
            "",
            ".",
            "..",
            ".hidden",
            "/Docs",
            "a:b",
            "../PDF",
            r"..\Docs",
            "NUL.txt",
            "Bad.",
            "a\u{202e}b",
        ] {
            assert!(folder_in(root.path(), invalid).is_none());
        }
        let expected = root.path().join("Docs");
        assert_eq!(folder_in(root.path(), "Docs").unwrap(), expected);
        assert_eq!(folder_in(root.path(), "Docs").unwrap(), expected);
    }

    #[test]
    fn automatic_files_only_replace_the_last_saved_version() {
        let root = tempfile::tempdir().unwrap();
        let desktop = root.path().join("Desktop");
        std::fs::create_dir(&desktop).unwrap();
        let mut dest = FleetTarget {
            desktop: desktop.clone(),
            folders: vec!["Docs".into(), "..".into()],
            expected: None,
            digest: String::new(),
        };
        assert!(dest.resolve("x.txt", true).is_err());
        dest.folders.pop();
        assert!(dest.resolve("../x", true).is_err());
        let path = dest.resolve("Draft.txt", true).unwrap();
        let save = |data: &[u8], prev: Option<&[u8]>| {
            let mut p = Pending::new(path.clone(), data.len() as u64, Some(&desktop)).unwrap();
            p.fleet = Some(FleetTarget {
                desktop: desktop.clone(),
                folders: vec!["Docs".into()],
                expected: prev.map(|v| format!("{:x}", Sha256::digest(v))),
                digest: format!("{:x}", Sha256::digest(data)),
            });
            p.append(data).unwrap();
            p.commit()
        };
        save(b"draft", None).unwrap();
        save(b"draft", None).unwrap();
        assert!(save(b"other", None).is_err());
        save(b"next", Some(b"draft")).unwrap();
        std::fs::write(&path, b"external edit").unwrap();
        assert!(save(b"new", Some(b"next")).is_err());
        assert_eq!(std::fs::read(path).unwrap(), b"external edit");
    }

    #[test]
    fn cancellation_and_short_writes_keep_existing_file() {
        let root = tempfile::tempdir().unwrap();
        let desktop = root.path().join("Desktop");
        std::fs::create_dir(&desktop).unwrap();
        let path = folder_in(&desktop, "PDF").unwrap().join("Example.pdf");
        std::fs::write(&path, b"old").unwrap();
        let open = || Pending::new(path.clone(), 4, Some(&desktop)).unwrap();
        let mut cancelled = open();
        assert!(cancelled.append(b"too many").is_err());
        drop(cancelled);
        assert!(open().commit().is_err());
        assert_eq!(std::fs::read(&path).unwrap(), b"old");
        let mut save = open();
        save.append(b"ab").unwrap();
        save.append(b"cd").unwrap();
        save.commit().unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), b"abcd");
    }
}

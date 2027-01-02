//! Export a copy from an isolated app. Only a native picker can supply a target.
//! The frame never receives the path, a filesystem handle or an IPC token.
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
}

static PENDING: LazyLock<Mutex<HashMap<String, Pending>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

pub(crate) fn close(label: &str) {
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
        }
        let file = NamedTempFile::new_in(dir).map_err(|_| FAILED)?;
        Ok(Self {
            token: uuid::Uuid::new_v4().to_string(),
            target,
            file,
            remaining: bytes,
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
        self.file.persist(&self.target).map_err(|_| FAILED)?;
        Ok(self.target.to_string_lossy().into_owned())
    }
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

#[cfg(test)]
mod tests {
    use super::*;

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

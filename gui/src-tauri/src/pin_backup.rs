//! The caller cannot choose a path or ask us to return any file contents.
use std::io::{Read, Seek, Write};
use std::path::Path;
use tauri_plugin_dialog::DialogExt;

fn suggested_name(data: &str) -> Option<String> {
    if data.len() > 2048 {
        return None;
    }
    let value: serde_json::Value = serde_json::from_str(data).ok()?;
    let prefix = match value.get("format")?.as_str()? {
        "ams.recovery/v1" => "AMS-recovery",
        "ams.owner-recovery/v1" => "AMS-owner-recovery",
        _ => return None,
    };
    let id: String = value
        .get("id")?
        .as_str()?
        .chars()
        .filter(char::is_ascii_alphanumeric)
        .take(8)
        .collect();
    (id.len() == 8).then(|| format!("{prefix}-{id}.json"))
}

fn save_verified(path: &Path, data: &[u8]) -> Result<(), &'static str> {
    const WRITE: &str = "Couldn’t save the recovery file. Choose another location.";
    const VERIFY: &str = "Couldn’t verify the saved recovery file. Save a new copy.";
    if !path
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("json"))
    {
        return Err("Choose a filename ending in .json.");
    }
    // Keep the current backup usable if activation fails or is cancelled.
    let mut tmp =
        tempfile::NamedTempFile::new_in(path.parent().ok_or(WRITE)?).map_err(|_| WRITE)?;
    tmp.write_all(data).map_err(|_| WRITE)?;
    tmp.as_file().sync_all().map_err(|_| WRITE)?;
    let mut saved = tmp.persist_noclobber(path).map_err(|err| {
        if err.error.kind() == std::io::ErrorKind::AlreadyExists {
            "Choose a new filename to keep the existing backup."
        } else {
            WRITE
        }
    })?;
    saved.rewind().map_err(|_| VERIFY)?;
    let mut actual = Vec::new();
    saved
        .take(data.len() as u64 + 1)
        .read_to_end(&mut actual)
        .map_err(|_| VERIFY)?;
    if actual != data {
        return Err(VERIFY);
    }
    Ok(())
}

#[tauri::command]
pub(crate) async fn save_pin_backup(
    window: tauri::WebviewWindow,
    data: String,
) -> Result<bool, String> {
    let name = suggested_name(&data).ok_or("Invalid recovery file.")?;
    let dialog = window
        .dialog()
        .file()
        .set_parent(&window)
        .set_title("Save PIN recovery file")
        .set_file_name(name)
        .add_filter("AMS recovery file", &["json"]);
    tokio::task::spawn_blocking(move || {
        let Some(file) = dialog.blocking_save_file() else {
            return Ok(false);
        };
        let mut path = file.into_path().map_err(|_| "Choose a local folder.")?;
        if path.extension().is_none() {
            path.set_extension("json");
        }
        save_verified(&path, data.as_bytes())?;
        Ok(true)
    })
    .await
    .map_err(|_| "Couldn’t save the recovery file.")?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_the_previous_file_and_checks_saved_bytes() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("recovery.json");
        save_verified(&path, b"first backup").unwrap();
        assert!(save_verified(&path, b"replacement").is_err());
        assert_eq!(std::fs::read(&path).unwrap(), b"first backup");
        assert!(save_verified(&path.with_extension("exe"), b"invalid").is_err());
        assert_eq!(dir.path().read_dir().unwrap().count(), 1);
    }

    #[test]
    fn only_suggests_json_for_recognized_backups() {
        for (format, prefix) in [
            ("ams.recovery/v1", "AMS-recovery"),
            ("ams.owner-recovery/v1", "AMS-owner-recovery"),
        ] {
            let data = serde_json::json!({"format":format, "id":"../abc+D1234/"}).to_string();
            assert_eq!(
                suggested_name(&data),
                Some(format!("{prefix}-abcD1234.json"))
            );
        }
        assert_eq!(suggested_name("{}"), None);
        assert_eq!(suggested_name(&" ".repeat(2049)), None);
    }
}

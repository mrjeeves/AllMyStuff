//! Keep file selection, reads and OS Trash in the interactive user's session.
//! The service receives a random staging key, never a path to the original.
use super::{json, NodeClient, Value};
use base64::Engine;
use std::{
    fs,
    io::{self, Read, Write},
    path::{Path, PathBuf},
};

#[tauri::command]
pub(crate) async fn chat_download_exists(path: PathBuf, size: u64) -> bool {
    tokio::fs::metadata(path)
        .await
        .is_ok_and(|m| m.is_file() && m.len() == size)
}

#[derive(serde::Deserialize)]
pub(crate) struct ImageFile {
    name: String,
    size: u64,
    sha256: String,
}

// Only the interactive shell can choose a replacement target. A plain
// download uses a single filename and never replaces an existing file.
#[tauri::command]
pub(crate) async fn save_chat_image(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, super::AppState>,
    id: String,
    path: Option<PathBuf>,
    file: ImageFile,
    folder: Option<PathBuf>,
    save_as: bool,
) -> Result<Option<PathBuf>, String> {
    use tauri_plugin_dialog::DialogExt;
    let ImageFile { name, size, sha256 } = file;
    let ext = image_extension(&name)?;
    let dir = folder
        .or_else(dirs::download_dir)
        .or_else(dirs::home_dir)
        .filter(|dir| dir.is_absolute())
        .ok_or("Choose a download folder.")?;
    let destination = if save_as {
        let dialog = window
            .dialog()
            .file()
            .set_parent(&window)
            .set_title("Save image as")
            .set_directory(&dir)
            .set_file_name(&name)
            .add_filter("Image", &[ext]);
        let Some(file) = tokio::task::spawn_blocking(move || dialog.blocking_save_file())
            .await
            .map_err(|e| e.to_string())?
        else {
            return Ok(None);
        };
        let mut path = file.into_path().map_err(|e| e.to_string())?;
        if path.extension().is_none() {
            path.set_extension(ext);
            if path.exists() {
                return Err("That filename is already taken. Choose another name.".into());
            }
        }
        if !path
            .extension()
            .is_some_and(|s| s.eq_ignore_ascii_case(ext))
        {
            return Err(format!("Keep the .{ext} extension to save this image."));
        }
        path
    } else {
        dir.join(&name)
    };
    // A remote original may live in an Always On user's private cache.
    // Ask the node for its verified bytes, never a path into that cache.
    let input: Box<dyn Read + Send> = match path {
        Some(path) => {
            let file = tokio::fs::File::open(path)
                .await
                .map_err(|e| e.to_string())?;
            let meta = file.metadata().await.map_err(|e| e.to_string())?;
            if !meta.is_file() || meta.len() != size {
                return Err("The downloaded photo has changed.".into());
            }
            Box::new(file.into_std().await)
        }
        None => Box::new(io::Cursor::new(
            state
                .node
                .request_bytes("chat_preview", json!({"id":id}))
                .await
                .map_err(|e| e.to_string())?,
        )),
    };
    tokio::task::spawn_blocking(move || {
        write_image(input, size, &sha256, &destination, save_as).map(Some)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn image_extension(name: &str) -> Result<&str, String> {
    let ext = name.rsplit_once('.').map(|(_, ext)| ext).unwrap_or("");
    if name.contains(['/', '\\', ':', '\0'])
        || !matches!(
            ext.to_ascii_lowercase().as_str(),
            "png" | "jpg" | "jpeg" | "gif" | "webp" | "bmp" | "avif" | "heic" | "heif"
        )
    {
        return Err("Invalid image filename.".into());
    }
    Ok(ext)
}

fn write_image(
    input: impl Read,
    size: u64,
    sha256: &str,
    destination: &Path,
    replace: bool,
) -> Result<PathBuf, String> {
    use sha2::{Digest, Sha256};
    let folder = destination.parent().ok_or("Missing download folder.")?;
    let mut temp = tempfile::NamedTempFile::new_in(folder).map_err(|e| e.to_string())?;
    let mut hash = Sha256::new();
    let mut input = input.take(size.saturating_add(1));
    let mut buf = [0u8; 32768];
    let mut count = 0u64;
    loop {
        let n = input.read(&mut buf).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        temp.write_all(&buf[..n]).map_err(|e| e.to_string())?;
        hash.update(&buf[..n]);
        count += n as u64;
    }
    if count != size || format!("{:x}", hash.finalize()) != sha256 {
        return Err("This photo changed. Download it again.".into());
    }
    if replace {
        temp.persist(destination).map_err(|e| e.to_string())?;
        return Ok(destination.to_owned());
    }
    let stem = destination
        .file_stem()
        .ok_or("Missing image name.")?
        .to_string_lossy();
    let ext = destination
        .extension()
        .ok_or("Missing image type.")?
        .to_string_lossy();
    let mut target = destination.to_owned();
    for n in 2.. {
        match temp.persist_noclobber(&target) {
            Ok(_) => return Ok(target),
            Err(e) if e.error.kind() == io::ErrorKind::AlreadyExists => {
                temp = e.file;
                target = folder.join(format!("{stem} ({n}).{ext}"));
            }
            Err(e) => return Err(e.to_string()),
        }
    }
    unreachable!()
}

pub(crate) fn guard(path: &Path) -> Result<(), String> {
    let Some(parent) = path.parent() else {
        return Ok(());
    };
    if path
        .file_name()
        .is_some_and(|s| s.eq_ignore_ascii_case("Attachments"))
    {
        if let Some(home) = dirs::home_dir() {
            let desktop = home.join("Fleetfiles").join("Desktop");
            if parent == desktop
                || matches!((parent.canonicalize(),desktop.canonicalize()),(Ok(a),Ok(b)) if a==b)
            {
                return Err("The Attachments folder stays on your Fleetfiles desktop. You can remove individual files.".into());
            }
        }
    }
    Ok(())
}

struct Stage(PathBuf);
impl Drop for Stage {
    fn drop(&mut self) {
        // If the node accepted this copy it has already moved out of staging.
        let _ = fs::remove_file(&self.0);
    }
}

async fn request(node: &NodeClient, payload: Value) -> Result<Value, String> {
    node.request("chat_action", payload)
        .await
        .map_err(|e| e.to_string())
}

pub(crate) async fn action(node: &NodeClient, mut payload: Value) -> Result<Value, String> {
    if payload["action"] == "read_app_package" {
        return tokio::task::spawn_blocking(move || read_package(&payload))
            .await
            .map_err(|e| e.to_string())?;
    }
    if payload["action"] == "remove" {
        let id = payload["id"]
            .as_str()
            .ok_or("Missing attachment")?
            .to_owned();
        let result = request(node, json!({"action":"trash_path","id":id})).await?;
        if result.is_null() {
            return Ok(Value::Null);
        }
        let path = result["path"]
            .as_str()
            .ok_or("Fleetfiles could not retrieve this attachment")?;
        super::local_file_trash(vec![path.to_owned()]).await?;
        return request(node, json!({"action":"removed","id":id})).await;
    }
    if payload["action"] != "send" || payload["file"].is_null() {
        return request(node, payload).await;
    }
    let mut file = payload["file"].take();
    let preview = file["preview"].take();
    let (name, size, input) = tokio::task::spawn_blocking(move || source(file))
        .await
        .map_err(|e| e.to_string())??;
    let plan = request(node, json!({"action":"attachment_space","size":size})).await?;
    let stage = plan["stage"].as_str().ok_or("Missing staging key")?;
    let root = Path::new(plan["root"].as_str().ok_or("Missing Fleetfiles folder")?);
    let path = root
        .join(".allmystuff-staging")
        .join(format!("chat-{stage}"));
    let _copy = tokio::task::spawn_blocking(move || -> Result<Stage, String> {
        let mut dest =
            fs::File::create_new(&path).map_err(|e| format!("Prepare attachment · {e}"))?;
        let copy = Stage(path);
        let result = io::copy(&mut input.take(size.saturating_add(1)), &mut dest)
            .and_then(|n| dest.flush().map(|_| n));
        drop(dest);
        if result.map_err(|e| format!("Copy to Fleetfiles · {e}"))? != size {
            return Err("The file changed during the copy. Try again.".into());
        }
        Ok(copy)
    })
    .await
    .map_err(|e| e.to_string())??;
    payload["file"] = json!({"stage":stage,"name":name,"size":size,"preview":preview});
    request(node, payload).await
}

const MAX_PACKAGE: usize = 2 * 1024 * 1024 + 256 * 1024;

fn read_package(payload: &Value) -> Result<Value, String> {
    use sha2::{Digest, Sha256};
    let path = Path::new(payload["path"].as_str().ok_or("Missing app file")?);
    if path.extension().and_then(|e| e.to_str()) != Some("amsapp")
        || !path
            .symlink_metadata()
            .is_ok_and(|m| m.is_file() && m.len() <= MAX_PACKAGE as u64)
    {
        return Err("Choose a downloaded AMS app package.".into());
    }
    let mut body = String::new();
    fs::File::open(path)
        .and_then(|f| f.take(MAX_PACKAGE as u64 + 1).read_to_string(&mut body))
        .map_err(|e| e.to_string())?;
    if body.len() > MAX_PACKAGE
        || payload["sha256"] != format!("{:x}", Sha256::digest(body.as_bytes()))
    {
        return Err("The app package has changed.".into());
    }
    Ok(Value::String(body))
}

type Source = (String, u64, Box<dyn Read + Send>);
fn source(file: Value) -> Result<Source, String> {
    if let Some(body) = file["appPackage"].as_str() {
        if body.is_empty() || body.len() > MAX_PACKAGE {
            return Err("Invalid app package size.".into());
        }
        return Ok((
            "Application.amsapp".into(),
            body.len() as u64,
            Box::new(io::Cursor::new(body.as_bytes().to_vec())),
        ));
    }
    if let Some(path) = file["path"].as_str() {
        let path = Path::new(path);
        let meta = path.symlink_metadata().map_err(|e| e.to_string())?;
        if !meta.is_file() {
            return Err("Choose a regular file. Folders and links cannot be attached.".into());
        }
        let name = path
            .file_name()
            .and_then(|s| s.to_str())
            .ok_or("Invalid filename")?;
        let input = fs::File::open(path).map_err(|e| e.to_string())?;
        return Ok((name.to_owned(), meta.len(), Box::new(input)));
    }
    let encoded = file["png"]
        .as_str()
        .ok_or("Paste a screenshot or choose a file")?;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(encoded)
        .map_err(|e| e.to_string())?;
    if !bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Err("Paste a PNG screenshot".into());
    }
    Ok((
        "Screenshot.png".into(),
        bytes.len() as u64,
        Box::new(io::Cursor::new(bytes)),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn app_packages_use_a_fixed_filename_and_verified_utf8() {
        use sha2::{Digest, Sha256};
        let body = "🂡".repeat(75000);
        let (name, size, mut input) = source(json!({"appPackage":body,"name":"../bad"})).unwrap();
        assert_eq!(name, "Application.amsapp");
        assert_eq!(size, 300000);
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(name);
        io::copy(&mut input, &mut fs::File::create(&path).unwrap()).unwrap();
        let hash = format!("{:x}", Sha256::digest(body.as_bytes()));
        let payload = json!({"path":path,"sha256":hash});
        assert_eq!(read_package(&payload).unwrap(), body);
        fs::write(&path, "different").unwrap();
        assert!(read_package(&payload).is_err());
        assert!(source(json!({"appPackage":"x".repeat(MAX_PACKAGE + 1)})).is_err());
    }

    #[test]
    fn image_exports_preserve_existing_files_and_verify_originals() {
        use sha2::{Digest, Sha256};
        assert!(image_extension("../photo.png").is_err());
        assert!(image_extension("C:\\outside.jpg").is_err());
        assert!(image_extension("photo.png.exe").is_err());
        assert_eq!(image_extension("Photo.PNG").unwrap(), "PNG");
        let dir = tempfile::tempdir().unwrap();
        let dest = dir.path().join("photo.png");
        fs::write(&dest, b"existing").unwrap();
        let hash = format!("{:x}", Sha256::digest(b"image"));
        let copy = write_image(&b"image"[..], 5, &hash, &dest, false).unwrap();
        assert_eq!(copy, dir.path().join("photo (2).png"));
        assert_eq!(fs::read(copy).unwrap(), b"image");
        assert!(write_image(&b"other"[..], 5, &hash, &dest, true).is_err());
        assert!(write_image(&b"image!"[..], 5, &hash, &dest, true).is_err());
        assert_eq!(fs::read(&dest).unwrap(), b"existing");
        write_image(&b"image"[..], 5, &hash, &dest, true).unwrap();
        assert_eq!(fs::read(&dest).unwrap(), b"image");
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 2);
    }

    #[test]
    fn protect_only_the_fleetfiles_folder() {
        let root = dirs::home_dir().unwrap().join("Fleetfiles").join("Desktop");
        assert!(guard(&root.join("Attachments")).is_err());
        assert!(guard(&root.join("Attachments").join("Notes.txt")).is_ok());
        assert!(guard(&root.join("Projects").join("Attachments")).is_ok());
    }

    #[test]
    fn stage_keeps_original_and_discards_an_unclaimed_copy() {
        let temp = tempfile::tempdir().unwrap();
        let original = temp.path().join("notes.txt");
        fs::write(&original, b"test").unwrap();
        let (name, size, mut input) = source(json!({"path":original})).unwrap();
        assert_eq!((name.as_str(), size), ("notes.txt", 4));
        let path = temp.path().join("stage");
        {
            let _guard = Stage(path.clone());
            io::copy(&mut input, &mut fs::File::create_new(&path).unwrap()).unwrap();
            assert_eq!(fs::read(&path).unwrap(), b"test");
        }
        assert!(!path.exists());
        assert_eq!(fs::read(&original).unwrap(), b"test");
        assert!(source(json!({"path":temp.path()})).is_err());
        assert!(source(json!({"png":"ZmFrZQ=="})).is_err());
    }
}

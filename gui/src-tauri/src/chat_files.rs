//! Keep file selection, reads and OS Trash in the interactive user's session.
//! The service receives a random staging key, never a path to the original.
use super::{json, NodeClient, Value};
use base64::Engine;
use std::{
    fs,
    io::{self, Read, Write},
    path::{Path, PathBuf},
};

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

type Source = (String, u64, Box<dyn Read + Send>);
fn source(file: Value) -> Result<Source, String> {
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

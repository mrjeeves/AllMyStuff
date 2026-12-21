//! The phone picker gives the webview bytes, not paths. Keep one open staging
//! file, with a random key and a size budget supplied by the embedded node.
//! Never let a webview choose a destination on disk.
use crate::engine::Engine;
use serde_json::{json, Value};
use std::{
    fs::{self, File},
    io::Write,
    path::{Path, PathBuf},
    sync::Mutex,
};

#[derive(Default)]
pub struct Upload(Mutex<Option<Stage>>);
struct Stage {
    key: String,
    path: PathBuf,
    file: Option<File>,
    size: u64,
    written: u64,
}

impl Drop for Stage {
    fn drop(&mut self) {
        self.file.take();
        // An accepted attachment has already been moved into Fleetfiles.
        let _ = fs::remove_file(&self.path);
    }
}

impl Stage {
    fn start(plan: &Value, size: u64) -> Result<Self, String> {
        let key = plan["stage"].as_str().ok_or("Missing staging key")?;
        if key.len() != 32 || !key.bytes().all(|v| v.is_ascii_hexdigit()) {
            return Err("Invalid staging key".into());
        }
        let root = Path::new(plan["root"].as_str().ok_or("Missing staging area")?);
        let folder = root.join(".allmystuff-staging");
        if folder.canonicalize().map_err(|e| e.to_string())?
            != root
                .canonicalize()
                .map_err(|e| e.to_string())?
                .join(".allmystuff-staging")
        {
            return Err("Invalid staging area".into());
        }
        let path = folder.join(format!("chat-{key}"));
        let file = File::create_new(&path).map_err(|e| e.to_string())?;
        Ok(Self {
            key: key.to_string(),
            file: Some(file),
            path,
            size,
            written: 0,
        })
    }

    fn append(&mut self, offset: u64, chunk: &str) -> Result<(), String> {
        if offset != self.written || chunk.is_empty() || chunk.len() > 256 * 1024 {
            return Err("Invalid attachment chunk".into());
        }
        let bytes = data_encoding::BASE64
            .decode(chunk.as_bytes())
            .map_err(|_| "Invalid attachment data")?;
        if bytes.len() as u64 > self.size - self.written {
            return Err("Attachment grew while sending".into());
        }
        self.file
            .as_mut()
            .ok_or("Attachment closed")?
            .write_all(&bytes)
            .map_err(|e| e.to_string())?;
        self.written += bytes.len() as u64;
        Ok(())
    }
}

impl Upload {
    fn take(&self, key: &Value) -> Result<Stage, String> {
        let mut current = self.0.lock().map_err(|_| "Attachment unavailable")?;
        if current.is_none() || current.as_ref().map(|s| s.key.as_str()) != key.as_str() {
            return Err("Select the attachment again".into());
        }
        current
            .take()
            .ok_or_else(|| "Attachment unavailable".into())
    }

    pub async fn action(&self, engine: &Engine, mut payload: Value) -> Result<Value, String> {
        match payload["action"].as_str() {
            Some("mobile_begin") => {
                let size = payload["size"].as_u64().ok_or("Missing attachment size")?;
                let plan = engine
                    .request(
                        "chat_action",
                        json!({"action":"attachment_space","size":size}),
                    )
                    .await?;
                let stage = Stage::start(&plan, size)?;
                let key = json!(stage.key);
                *self.0.lock().map_err(|_| "Attachment unavailable")? = Some(stage);
                Ok(key)
            }
            Some("mobile_chunk") => {
                let mut current = self.0.lock().map_err(|_| "Attachment unavailable")?;
                let stage = current
                    .as_mut()
                    .filter(|s| Some(s.key.as_str()) == payload["stage"].as_str())
                    .ok_or("Select the attachment again")?;
                stage.append(
                    payload["offset"].as_u64().ok_or("Missing offset")?,
                    payload["chunk"].as_str().ok_or("Missing data")?,
                )?;
                Ok(Value::Null)
            }
            Some("mobile_cancel") => {
                drop(self.take(&payload["stage"])?);
                Ok(Value::Null)
            }
            Some("send") if !payload["file"].is_null() => {
                let mut stage = self.take(&payload["file"]["stage"])?;
                if stage.size != stage.written {
                    return Err("The attachment copy is incomplete".into());
                }
                stage.file.take();
                payload["file"]["size"] = json!(stage.size);
                engine.request("chat_action", payload).await
            }
            _ => engine.request("chat_action", payload).await,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn chunks_are_ordered_bounded_and_removed_on_cancel() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let dir = root.join(".allmystuff-staging");
        fs::create_dir_all(&dir).unwrap();
        let mut stage = Stage::start(&json!({"stage":"a".repeat(32),"root":root}), 3).unwrap();
        assert!(stage.append(1, "YQ==").is_err());
        stage.append(0, "YQ==").unwrap();
        assert!(stage.append(1, "YWJj").is_err());
        stage.append(1, "YmM=").unwrap();
        let path = stage.path.clone();
        drop(stage.file.take());
        assert_eq!(fs::read(&path).unwrap(), b"abc");
        drop(stage);
        assert!(!path.exists());
        fs::remove_dir(dir).unwrap();
        fs::remove_dir(root).unwrap();
    }
}

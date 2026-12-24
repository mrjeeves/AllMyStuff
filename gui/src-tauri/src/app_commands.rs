//! Only the main desktop can supply the app command handler. Use a private
//! Tauri channel, never an event that a popout can emit or listen for.
use allmystuff_service::app_channel::{respond, Listener, WAIT};
use parking_lot::Mutex;
use serde_json::{json, Value};
use std::sync::Arc;
use tauri::{ipc::Channel, State, WebviewWindow};
use tokio::{sync::oneshot, time::timeout};
use uuid::Uuid;

type Pending = Arc<Mutex<Option<(String, oneshot::Sender<Value>)>>>;

#[derive(Default)]
pub struct Commands {
    handler: Mutex<Option<tauri::async_runtime::JoinHandle<()>>>,
    pending: Pending,
    packages: Arc<Mutex<std::collections::HashMap<String, tempfile::TempDir>>>,
}

#[tauri::command]
pub async fn connect_app_commands(
    app: tauri::AppHandle,
    window: WebviewWindow,
    state: State<'_, Commands>,
    channel: Channel<Value>,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Main desktop required".into());
    }
    let mut handler = state.handler.lock();
    if let Some(task) = handler.take() {
        task.abort();
    }
    let ticket: String = (0..3)
        .map(|_| Uuid::new_v4().simple().to_string())
        .collect();
    let mut server = Listener::bind(ticket).map_err(|e| e.to_string())?;
    let packages = state.packages.clone();
    let pending = state.pending.clone();
    *handler = Some(tauri::async_runtime::spawn(async move {
        // Serialize commands through completion. Never replay a command if
        // the desktop disconnects after a grant or a send.
        while let Ok(mut stream) = server.accept().await {
            let Ok(mut request) = server.receive(&mut stream).await else {
                continue;
            };
            // Keep the OS user's path on the native side. The renderer only
            // resolves an installed app to its device-local program selection.
            let output = request["outputPath"].take();
            let program = (request["op"] == "program").then(|| {
                (
                    request["file"].take(),
                    request["dry-run"] == true,
                    request["yes"] == true,
                )
            });
            let id = Uuid::new_v4().to_string();
            let (send, receive) = oneshot::channel();
            *pending.lock() = Some((id.clone(), send));
            let expires = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_millis() as u64
                + 5000;
            if channel
                .send(json!({"id":id,"request":request,"expires":expires}))
                .is_err()
            {
                pending.lock().take();
                break;
            }
            let mut result = match timeout(WAIT, receive).await {
                Ok(Ok(reply)) => reply,
                _ => {
                    json!({"ok":false,"error":"No response. Check Apps and Chat before retrying."})
                }
            };
            if let Some(token) = result["result"]
                .as_object_mut()
                .and_then(|v| v.remove("__stage"))
            {
                let dir = packages.lock().remove(token.as_str().unwrap_or(""));
                let saved = tauri::async_runtime::spawn_blocking(move || -> Result<u64, String> {
                    let source = dir.ok_or("Export expired.")?;
                    let path = output.as_str().ok_or("Specify --out FILE.")?;
                    if !std::path::Path::new(path).is_absolute()
                        || path.starts_with(r"\\")
                        || path.starts_with("//")
                    {
                        return Err("Use a local output file.".into());
                    }
                    let mut input = std::fs::File::open(source.path().join(PACKAGE))
                        .map_err(|e| e.to_string())?;
                    let mut out = std::fs::File::create_new(path)
                        .map_err(|e| format!("Choose a new output file: {e}"))?;
                    std::io::copy(&mut input, &mut out).map_err(|e| e.to_string())
                })
                .await;
                match saved {
                    Ok(Ok(bytes)) => result["exportBytes"] = json!(bytes),
                    Ok(Err(error)) => result = json!({"ok":false,"error":error}),
                    Err(_) => result = json!({"ok":false,"error":"Cannot save app."}),
                }
            }
            if let Some((file, preview, confirmed)) = program.filter(|_| result["ok"] == true) {
                let handle = app.clone();
                let subject = result["result"]["subject"].take();
                let selection = tauri::async_runtime::spawn_blocking(move || {
                    let path = file.as_str().ok_or("Missing executable.")?;
                    if (!preview && !confirmed) || path.starts_with(r"\\") || path.starts_with("//")
                    {
                        return Err("Confirm a local program with --yes.".to_string());
                    }
                    crate::app_client::select_program(
                        &handle,
                        subject.as_str().ok_or("Missing installation.")?,
                        path.into(),
                        preview,
                    )
                })
                .await;
                result = match selection {
                    Ok(Ok(client)) => {
                        json!({"ok":true,"command":"program","dryRun":preview,"result":client})
                    }
                    Ok(Err(error)) => json!({"ok":false,"error":error}),
                    Err(_) => json!({"ok":false,"error":"Failed to check local program."}),
                };
            }
            {
                let mut current = pending.lock();
                if current.as_ref().is_some_and(|(key, _)| key == &id) {
                    current.take();
                }
            }
            let _ = timeout(
                std::time::Duration::from_secs(3),
                respond(&mut stream, &result),
            )
            .await;
        }
    }));
    Ok(())
}

#[tauri::command]
pub fn finish_app_command(
    window: WebviewWindow,
    state: State<'_, Commands>,
    id: String,
    reply: Value,
) -> Result<(), String> {
    let mut current = state.pending.lock();
    if window.label() != "main" || current.as_ref().is_none_or(|(key, _)| key != &id) {
        return Err("Expired app command".into());
    }
    if let Some((_, sender)) = current.take() {
        let _ = sender.send(reply);
    }
    Ok(())
}

const PACKAGE: &str = "Application.amsapp";

// Only allow bounded reads of our binary package format. Older JSON packages
// use the existing Chat reader that verifies the expected attachment digest.
#[tauri::command]
pub async fn app_package_read(
    path: String,
    offset: u64,
    size: u64,
) -> Result<tauri::ipc::Response, String> {
    use std::io::{Read, Seek, SeekFrom};
    if path.starts_with(r"\\") || path.starts_with("//") || offset >= size {
        return Err("Choose a local package.".into());
    }
    let mut file = std::fs::File::open(path).map_err(|e| e.to_string())?;
    let info = file.metadata().map_err(|e| e.to_string())?;
    if !info.is_file() || info.len() != size {
        return Err("Package changed.".into());
    }
    let mut magic = [0; 8];
    if file.read_exact(&mut magic).is_err() || &magic != b"AMSAPP2\n" {
        return Ok(tauri::ipc::Response::new(Vec::<u8>::new()));
    }
    file.seek(SeekFrom::Start(offset))
        .map_err(|e| e.to_string())?;
    let mut bytes = vec![0; (size - offset).min(1024 * 1024) as usize];
    file.read_exact(&mut bytes).map_err(|e| e.to_string())?;
    Ok(tauri::ipc::Response::new(bytes))
}

// The webview never supplies a destination. A random ticket addresses one
// temporary directory until Chat imports its contents or an export finishes.
#[tauri::command]
pub async fn app_package_stage(
    state: State<'_, Commands>,
    token: Option<String>,
    data: Option<String>,
    discard: bool,
) -> Result<Value, String> {
    use base64::Engine;
    use std::io::Write;
    let mut packages = state.packages.lock();
    let Some(key) = token else {
        if packages.len() >= 8 {
            return Err("Too many pending app transfers.".into());
        }
        let dir = tempfile::tempdir().map_err(|e| e.to_string())?;
        let path = dir.path().join(PACKAGE);
        std::fs::File::create_new(&path).map_err(|e| e.to_string())?;
        let ticket = Uuid::new_v4().to_string();
        packages.insert(ticket.clone(), dir);
        return Ok(json!({"token":ticket,"path":path}));
    };
    if discard {
        packages.remove(&key);
        return Ok(Value::Null);
    }
    let dir = packages.get(&key).ok_or("App transfer expired.")?;
    let chunk = data
        .filter(|s| s.len() <= 1024 * 1024)
        .ok_or("Invalid chunk.")?;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(chunk)
        .map_err(|e| e.to_string())?;
    std::fs::OpenOptions::new()
        .append(true)
        .open(dir.path().join(PACKAGE))
        .and_then(|mut f| f.write_all(&bytes))
        .map_err(|e| e.to_string())?;
    Ok(Value::Null)
}

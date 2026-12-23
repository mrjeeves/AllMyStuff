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

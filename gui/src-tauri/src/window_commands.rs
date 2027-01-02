//! Main owns the CLI. A secondary renderer can register only its own private
//! channel, and can reply only to a request addressed to that exact window.
use crate::console_window::ConsoleWindows;
use parking_lot::Mutex;
use serde_json::{json, Value};
use std::{collections::HashMap, time::Duration};
use tauri::{ipc::Channel, Manager, State, WebviewWindow};
use tokio::sync::oneshot;

#[derive(Default)]
pub struct WindowCommands {
    channels: Mutex<HashMap<String, Channel<Value>>>,
    pending: Mutex<HashMap<String, (String, oneshot::Sender<Value>)>>,
}

impl WindowCommands {
    pub(crate) fn remove(&self, label: &str) {
        self.channels.lock().remove(label);
        self.pending.lock().retain(|_, (to, _)| to != label);
    }

    fn finish(&self, label: &str, id: &str, reply: Value) -> Result<(), String> {
        let mut pending = self.pending.lock();
        if pending.get(id).is_none_or(|(to, _)| to != label) {
            return Err("Expired window request.".into());
        }
        if let Some((_, send)) = pending.remove(id) {
            let _ = send.send(reply);
        }
        Ok(())
    }
}

fn require_main(window: &WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Main desktop required.".into());
    }
    Ok(())
}

fn app_id(windows: &ConsoleWindows, label: &str) -> Option<String> {
    match label {
        "main" => Some("home".into()),
        crate::performance_monitor::WINDOW_LABEL => Some("builtin:performance".into()),
        _ => {
            let key = windows.app_key(label)?;
            let page = key.strip_prefix("ams-app-")?;
            Some(match page.strip_prefix("userApp-") {
                Some(id) => id.into(),
                None => format!("builtin:{page}"),
            })
        }
    }
}

fn valid_window(label: &str, windows: &ConsoleWindows, commands: &WindowCommands) -> bool {
    // App labels change on reopen. Do not target an old WebView after detach.
    if label.starts_with("ams-app-") {
        windows.app_key(label).is_some()
    } else {
        label == "main" || commands.channels.lock().contains_key(label)
    }
}

#[tauri::command]
pub async fn desktop_windows(
    window: WebviewWindow,
    commands: State<'_, WindowCommands>,
    windows: State<'_, ConsoleWindows>,
    action: String,
    label: Option<String>,
) -> Result<Value, String> {
    require_main(&window)?;
    let app = window.app_handle();
    if action == "list" {
        let mut rows = Vec::new();
        for (label, w) in app.webview_windows() {
            if valid_window(&label, &windows, &commands) {
                rows.push(json!({
                    "label": label, "app": app_id(&windows, &label),
                    "focused": w.is_focused().ok(), "visible": w.is_visible().ok(),
                    "minimized": w.is_minimized().ok(), "maximized": w.is_maximized().ok(),
                    "fullscreen": w.is_fullscreen().ok(),
                }));
            }
        }
        return Ok(json!(rows));
    }
    let label = label
        .filter(|l| valid_window(l, &windows, &commands))
        .ok_or("Window closed. List windows again.")?;
    let target = app.get_webview_window(&label).ok_or("Window closed.")?;
    // Use native close requests, never destroy. The renderer and the OS may
    // delay or cancel closing, or hide the main window in the tray.
    if action == "close" {
        target.close().map_err(|e| e.to_string())?;
    } else if action == "minimize" {
        target.minimize().map_err(|e| e.to_string())?;
    } else if matches!(
        action.as_str(),
        "focus" | "restore" | "maximize" | "fullscreen"
    ) {
        let show = || -> tauri::Result<()> {
            target.show()?;
            if target.is_minimized()? {
                target.unminimize()?;
            }
            if action == "fullscreen" {
                if !target.is_fullscreen()? {
                    target.set_fullscreen(true)?;
                }
            } else if action != "focus" {
                if target.is_fullscreen()? {
                    target.set_fullscreen(false)?;
                }
                if action == "maximize" {
                    if !target.is_maximized()? {
                        target.maximize()?;
                    }
                } else if target.is_maximized()? {
                    target.unmaximize()?;
                }
            }
            target.set_focus()
        };
        show().map_err(|e| e.to_string())?;
    } else {
        return Err("Unknown window action.".into());
    }
    Ok(json!({"requested":true}))
}

#[tauri::command]
pub fn connect_window_commands(
    window: WebviewWindow,
    state: State<'_, WindowCommands>,
    channel: Channel<Value>,
) -> Result<(), String> {
    if window.label() == "main" {
        return Err("Secondary window required.".into());
    }
    state.channels.lock().insert(window.label().into(), channel);
    Ok(())
}

#[tauri::command]
pub async fn route_window_command(
    window: WebviewWindow,
    state: State<'_, WindowCommands>,
    windows: State<'_, ConsoleWindows>,
    label: String,
    request: Value,
) -> Result<Value, String> {
    require_main(&window)?;
    if !valid_window(&label, &windows, &state)
        || !match request["op"].as_str() {
            Some("refresh") => true,
            Some("room") => request["id"].as_str().is_some_and(|id| {
                windows
                    .live_app_label(&format!("ams-app-userApp-{id}"))
                    .as_ref()
                    == Some(&label)
            }),
            _ => false,
        }
    {
        return Err("The target window changed.".into());
    }
    // Renderer startup can finish before its lazy command module mounts.
    // Wait only before dispatch. Never retry a delivered invitation or move.
    let channel = tokio::time::timeout(Duration::from_secs(4), async {
        loop {
            if !valid_window(&label, &windows, &state) {
                return Err("The target window closed.");
            }
            if let Some(channel) = state.channels.lock().get(&label).cloned() {
                return Ok(channel);
            }
            tokio::time::sleep(Duration::from_millis(40)).await;
        }
    })
    .await
    .map_err(|_| "Window is still starting.")??;
    let id = uuid::Uuid::new_v4().to_string();
    let (send, receive) = oneshot::channel();
    state.pending.lock().insert(id.clone(), (label, send));
    let reply = if channel.send(json!({"id":id,"request":request})).is_ok() {
        tokio::time::timeout(Duration::from_secs(90), receive)
            .await
            .ok()
            .and_then(Result::ok)
    } else {
        None
    };
    state.pending.lock().remove(&id);
    reply.ok_or_else(|| "Window did not respond. Check its state before retrying.".into())
}

#[tauri::command]
pub fn finish_window_command(
    window: WebviewWindow,
    state: State<'_, WindowCommands>,
    id: String,
    reply: Value,
) -> Result<(), String> {
    state.finish(window.label(), &id, reply)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn replies_are_private_single_use_and_retired_on_close() {
        let state = WindowCommands::default();
        let (tx, mut rx) = oneshot::channel();
        state.pending.lock().insert("1".into(), ("game".into(), tx));
        assert!(state.finish("other", "1", json!(false)).is_err());
        state.finish("game", "1", json!(true)).unwrap();
        assert_eq!(rx.try_recv().unwrap(), json!(true));
        assert!(state.finish("game", "1", json!(true)).is_err());
        let (tx, mut rx) = oneshot::channel();
        state.pending.lock().insert("2".into(), ("game".into(), tx));
        state.remove("game");
        assert!(matches!(
            rx.try_recv(),
            Err(oneshot::error::TryRecvError::Closed)
        ));
        assert!(state.finish("game", "2", json!(false)).is_err());
    }
}

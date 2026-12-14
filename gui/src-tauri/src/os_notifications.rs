//! Only the main webview forwards live events. A notification carries an opaque,
//! process-local route ID, never a session credential or an approval action.
use tauri::Manager;

#[tauri::command]
pub(super) async fn show_os_notification(
    window: tauri::WebviewWindow,
    id: i32,
    title: String,
    body: String,
    support_peer: Option<String>,
) -> Result<(), String> {
    if window.label() != "main" || title.len() > 512 || body.len() > 1024 {
        return Err("Invalid notification".into());
    }
    let app = window.app_handle().clone();
    if let Some(peer) = support_peer {
        let slug = super::window_slug(&peer);
        for prefix in ["toolbox-support", "chat"] {
            if app
                .get_webview_window(&format!("{prefix}-{slug}"))
                .is_some_and(|w| w.is_focused().unwrap_or(false))
            {
                return Ok(());
            }
        }
    }
    #[cfg(not(target_os = "macos"))]
    let activate = {
        use tauri::Emitter;
        let app = app.clone();
        move || {
            let handle = app.clone();
            let _ = app.run_on_main_thread(move || {
                super::show_main_window(&handle);
                let _ = handle.emit_to("main", "allmystuff://notification-click", id);
            });
        }
    };

    #[cfg(windows)]
    {
        tauri_winrt_notification::Toast::new(&app.config().identifier)
            .title(&title)
            .text1(&body)
            .on_activated(move |_| {
                activate();
                Ok(())
            })
            .show()
            .map_err(|e| e.to_string())
    }
    #[cfg(target_os = "linux")]
    {
        // Freedesktop notification bodies can contain markup.
        let body = body
            .replace('&', "&amp;")
            .replace('<', "&lt;")
            .replace('>', "&gt;");
        let handle = notify_rust::Notification::new()
            .appname("AllMyStuff")
            .summary(&title)
            .body(&body)
            .action("default", "Open AllMyStuff")
            .show_async()
            .await
            .map_err(|e| e.to_string())?;
        tauri::async_runtime::spawn(async move {
            let response = handle.wait_for_action_async(move |action| {
                if matches!(action, notify_rust::NotificationResponse::Default) {
                    activate();
                }
            });
            // Some notification servers never report dismissals.
            let _ = tokio::time::timeout(std::time::Duration::from_secs(120), response).await;
        });
        Ok(())
    }
    #[cfg(target_os = "macos")]
    {
        let _ = id;
        // Let Notification Center handle activation without blocking a worker
        // for every unread banner.
        static INIT: std::sync::Once = std::sync::Once::new();
        INIT.call_once(|| {
            let _ = notify_rust::set_application(&app.config().identifier);
        });
        notify_rust::Notification::new()
            .summary(&title)
            .body(&body)
            .show()
            .map(drop)
            .map_err(|e| e.to_string())
    }
}

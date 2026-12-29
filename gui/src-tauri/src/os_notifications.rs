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
    chat_alert: Option<u64>,
) -> Result<(), String> {
    // Settings can send the same fixed preview as Home. It cannot supply
    // live notification contents or a route into the main window.
    let settings_test = super::settings_writer(window.label())
        && id == -1
        && title == "AllMyStuff"
        && body == "Test notification · Chat and Support alerts appear here."
        && support_peer.is_none()
        && chat_alert.is_none();
    if (window.label() != "main" && !settings_test) || title.len() > 512 || body.len() > 1024 {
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
        if let Some(tag) = chat_alert {
            return chat_toast(&app.config().identifier, tag, &title, &body, activate)
                .map_err(|e| e.to_string());
        }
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
        let (cancel, mut cancelled) = tokio::sync::oneshot::channel();
        if let Some(tag) = chat_alert {
            linux_alerts().lock().unwrap().insert(tag, cancel);
        }
        tauri::async_runtime::spawn(async move {
            let response = handle.wait_for_action_async(move |action| {
                if matches!(action, notify_rust::NotificationResponse::Default) {
                    activate();
                }
            });
            // Some notification servers never report dismissals.
            tokio::select! {
                _ = tokio::time::timeout(std::time::Duration::from_secs(120), response) => {},
                Ok(()) = &mut cancelled, if chat_alert.is_some() => handle.close_async().await,
            }
            if let Some(tag) = chat_alert {
                linux_alerts().lock().unwrap().remove(&tag);
            }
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
        if let Some(tag) = chat_alert {
            mac_chat::show(tag, &title, &body);
            return Ok(());
        }
        notify_rust::Notification::new()
            .summary(&title)
            .body(&body)
            .show()
            .map(drop)
            .map_err(|e| e.to_string())
    }
}

// Use an opaque local history key, never a fleet, conversation or message ID.
// Windows retains tagged toasts across restarts. The high-level toast helper
// only exposes tags for progress bars, so use the native text template here.
#[cfg(windows)]
fn chat_toast(
    app_id: &str,
    tag: u64,
    title: &str,
    body: &str,
    activate: impl Fn() + Send + 'static,
) -> windows::core::Result<()> {
    use windows::{
        core::HSTRING,
        Foundation::TypedEventHandler,
        UI::Notifications::{
            ToastNotification, ToastNotificationManager as Manager, ToastTemplateType,
        },
    };
    let xml = Manager::GetTemplateContent(ToastTemplateType::ToastText02)?;
    let text = xml.GetElementsByTagName(&HSTRING::from("text"))?;
    text.Item(0)?.SetInnerText(&HSTRING::from(title))?;
    text.Item(1)?.SetInnerText(&HSTRING::from(body))?;
    let toast = ToastNotification::CreateToastNotification(&xml)?;
    toast.SetTag(&HSTRING::from(format!("{tag:x}")))?;
    toast.SetGroup(&HSTRING::from("ams-chat"))?;
    toast.Activated(&TypedEventHandler::new(move |_, _| {
        activate();
        Ok(())
    }))?;
    Manager::CreateToastNotifierWithId(&HSTRING::from(app_id))?.Show(&toast)
}

#[cfg(target_os = "linux")]
type LinuxAlerts =
    std::sync::Mutex<std::collections::HashMap<u64, tokio::sync::oneshot::Sender<()>>>;

#[cfg(target_os = "linux")]
fn linux_alerts() -> &'static LinuxAlerts {
    static ALERTS: std::sync::OnceLock<LinuxAlerts> = std::sync::OnceLock::new();
    ALERTS.get_or_init(Default::default)
}

#[tauri::command]
pub(super) async fn dismiss_chat_notifications(
    window: tauri::WebviewWindow,
    ids: Vec<u64>,
) -> Result<(), String> {
    if window.label() != "main" || ids.len() > 256 {
        return Err("Invalid notification batch".into());
    }
    #[cfg(windows)]
    {
        use windows::{core::HSTRING, UI::Notifications::ToastNotificationManager};
        let app_id = HSTRING::from(window.app_handle().config().identifier.as_str());
        let group = HSTRING::from("ams-chat");
        let history = ToastNotificationManager::History().map_err(|e| e.to_string())?;
        for id in ids {
            let _ =
                history.RemoveGroupedTagWithId(&HSTRING::from(format!("{id:x}")), &group, &app_id);
        }
    }
    #[cfg(target_os = "macos")]
    mac_chat::dismiss(&ids);
    #[cfg(target_os = "linux")]
    {
        let mut alerts = linux_alerts().lock().unwrap();
        for id in ids {
            if let Some(cancel) = alerts.remove(&id) {
                let _ = cancel.send(());
            }
        }
    }
    Ok(())
}

// Use the same Notification Center as notify-rust's macOS backend. Its
// wrapper does not expose a per-alert identifier on this backend.
#[cfg(target_os = "macos")]
#[allow(deprecated)]
mod mac_chat {
    use objc2_foundation::{NSString, NSUserNotification, NSUserNotificationCenter};

    pub(super) fn show(tag: u64, title: &str, body: &str) {
        let alert = NSUserNotification::new();
        alert.setIdentifier(Some(&NSString::from_str(&format!("ams-chat-{tag}"))));
        alert.setTitle(Some(&NSString::from_str(title)));
        alert.setInformativeText(Some(&NSString::from_str(body)));
        NSUserNotificationCenter::defaultUserNotificationCenter().deliverNotification(&alert);
    }

    pub(super) fn dismiss(ids: &[u64]) {
        let center = NSUserNotificationCenter::defaultUserNotificationCenter();
        let tags = ids
            .iter()
            .map(|id| format!("ams-chat-{id}"))
            .collect::<std::collections::HashSet<_>>();
        for alert in center.deliveredNotifications().iter() {
            if alert
                .identifier()
                .is_some_and(|id| tags.contains(&id.to_string()))
            {
                center.removeDeliveredNotification(&alert);
            }
        }
    }
}

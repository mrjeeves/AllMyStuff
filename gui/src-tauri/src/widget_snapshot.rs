//! Capture a bounded clip of the embedded page on Windows. This is a WebView2
//! compositor operation. No desktop capture, file access or arbitrary CDP API.
use serde::Deserialize;
use std::time::Duration;
use tauri::WebviewWindow;
use webview2_com::CallDevToolsProtocolMethodCompletedHandler;
use windows::core::{w, HSTRING};

#[derive(Deserialize)]
struct Screenshot {
    data: String,
}

#[tauri::command]
pub async fn widget_snapshot(
    window: WebviewWindow,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Option<String> {
    if !(window.label() == "main" || window.label().starts_with("ams-app-userApp-"))
        || !window.is_visible().ok()?
        || window.is_minimized().ok()?
        || !window.is_focused().ok()?
    {
        return None;
    }
    let dpi = window.scale_factor().ok()?;
    let size = window.inner_size().ok()?.to_logical::<f64>(dpi);
    if ![x, y, width, height].iter().all(|n| n.is_finite())
        || x < 0.0
        || y < 0.0
        || width < 64.0
        || height < 64.0
        || x + width > size.width + 1.0
        || y + height > size.height + 1.0
    {
        return None;
    }
    let scale = (480.0 / (width.max(height) * dpi)).min(1.0);
    let params = serde_json::json!({
        "format": "jpeg",
        "quality": 76,
        "captureBeyondViewport": false,
        "clip": { "x": x, "y": y, "width": width, "height": height, "scale": scale }
    })
    .to_string();

    let (send, receive) = tokio::sync::oneshot::channel();
    // SAFETY: with_webview confines the controller and its COM callbacks to
    // the owning UI thread. Only the encoded thumbnail crosses threads.
    window
        .with_webview(move |view| unsafe {
            let Ok(webview) = view.controller().CoreWebView2() else {
                return;
            };
            let handler = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(
                move |result, text| {
                    let data = result
                        .ok()
                        .and_then(|_| serde_json::from_str::<Screenshot>(&text).ok())
                        .map(|image| image.data)
                        .filter(|data| data.len() <= 160_000 && data.starts_with("/9j/"));
                    let _ = send.send(data);
                    Ok(())
                },
            ));
            let _ = webview.CallDevToolsProtocolMethod(
                w!("Page.captureScreenshot"),
                &HSTRING::from(params),
                &handler,
            );
        })
        .ok()?;
    tokio::time::timeout(Duration::from_secs(2), receive)
        .await
        .ok()?
        .ok()?
}

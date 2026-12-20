//! Keep the main webview alive for background events, but let WebView2 reclaim
//! resident pages while the window is in the tray or minimized. A visible
//! window on another monitor stays at normal priority even without focus.
use tauri::Manager;
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW,
    COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
};
use windows::core::Interface;

pub(crate) fn sync(app: &tauri::AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let (Ok(visible), Ok(minimized)) = (window.is_visible(), window.is_minimized()) else {
        return;
    };
    let target = if visible && !minimized {
        COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL
    } else {
        COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW
    };

    // SAFETY: with_webview runs on the owning UI thread. Keep the controller
    // and COM interfaces inside the callback. Older runtimes can lack _19.
    let _ = window.with_webview(move |view| unsafe {
        let Ok(webview) = view.controller().CoreWebView2() else {
            return;
        };
        let Ok(webview) = webview.cast::<ICoreWebView2_19>() else {
            return;
        };
        // Resizes also report ordinary window drags. Only request a change
        // when the runtime's current target differs.
        let mut current = COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL;
        if webview.MemoryUsageTargetLevel(&mut current).is_ok() && current != target {
            if let Err(error) = webview.SetMemoryUsageTargetLevel(target) {
                tracing::debug!(%error, "couldn't update WebView2 memory target");
            }
        }
    });
}

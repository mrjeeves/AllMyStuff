use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, WebviewWindow, Window, WindowEvent};
use tokio::sync::Notify;

use crate::{
    performance_monitor,
    secondary_window::{self, Frame},
    window_behavior,
};

/// Apply stacking and opacity to the native popout on the UI thread.
pub(crate) fn refresh_appearance(app: &AppHandle) {
    schedule_appearance(app, false);
}

#[cfg(windows)]
fn refresh_appearance_after_window_event(app: &AppHandle) {
    if app
        .state::<PerformanceWindow>()
        .appearance_queued
        .swap(true, Ordering::Relaxed)
    {
        return;
    }
    let handle = app.clone();
    // Post from the runtime so a resize or focus notification emitted inside a
    // native style transition cannot apply opacity before the transition ends.
    tauri::async_runtime::spawn(async move {
        schedule_appearance(&handle, true);
    });
}

fn schedule_appearance(app: &AppHandle, from_window_event: bool) {
    let main = app.clone();
    if let Err(error) = app.run_on_main_thread(move || {
        if from_window_event {
            main.state::<PerformanceWindow>()
                .appearance_queued
                .store(false, Ordering::Relaxed);
        }
        let Some(window) = main.get_webview_window(performance_monitor::WINDOW_LABEL) else {
            return;
        };
        let settings = main.state::<crate::AppState>().performance_settings.get();
        if !matches!(window.is_always_on_top(), Ok(current) if current == settings.always_on_top) {
            if let Err(error) = window.set_always_on_top(settings.always_on_top) {
                tracing::warn!(%error, "could not change Performance popout stacking");
            }
        }
        // Changing stacking can replace the Windows layered style.
        if let Err(error) = set_opacity(&window, settings.opacity) {
            tracing::warn!(%error, "could not apply Performance popout opacity");
        }
    }) {
        if from_window_event {
            app.state::<PerformanceWindow>()
                .appearance_queued
                .store(false, Ordering::Relaxed);
        }
        tracing::debug!(%error, "could not schedule Performance popout appearance");
    }
}

#[cfg(windows)]
fn set_opacity(window: &WebviewWindow, opacity: u8) -> Result<(), String> {
    use windows_sys::Win32::Foundation::{GetLastError, SetLastError};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetLayeredWindowAttributes, GetWindowLongW, SetLayeredWindowAttributes, SetWindowLongW,
        GWL_EXSTYLE, LWA_ALPHA, WS_EX_LAYERED,
    };

    let hwnd = window.hwnd().map_err(|error| error.to_string())?.0;
    if hwnd.is_null() {
        return Err("missing native window handle".into());
    }
    let layered = WS_EX_LAYERED as i32;
    let alpha = ((u16::from(opacity) * 255 + 50) / 100) as u8;

    // SAFETY: the UI thread owns this live HWND. Only its layered style
    // and the constant alpha are changed. A zero style can be valid.
    unsafe {
        SetLastError(0);
        let style = GetWindowLongW(hwnd, GWL_EXSTYLE);
        if style == 0 && GetLastError() != 0 {
            return Err(std::io::Error::last_os_error().to_string());
        }
        let needs_layer = style & layered == 0;
        if needs_layer && alpha == u8::MAX {
            return Ok(());
        }
        if !needs_layer {
            let mut current_alpha = 0;
            let mut flags = 0;
            if GetLayeredWindowAttributes(
                hwnd,
                std::ptr::null_mut(),
                &mut current_alpha,
                &mut flags,
            ) != 0
                && flags == LWA_ALPHA
                && current_alpha == alpha
            {
                return Ok(());
            }
        }
        if needs_layer {
            SetLastError(0);
            if SetWindowLongW(hwnd, GWL_EXSTYLE, style | layered) == 0 && GetLastError() != 0 {
                return Err(std::io::Error::last_os_error().to_string());
            }
        }
        if SetLayeredWindowAttributes(hwnd, 0, alpha, LWA_ALPHA) == 0 {
            let error = std::io::Error::last_os_error();
            if needs_layer {
                SetWindowLongW(hwnd, GWL_EXSTYLE, style);
            }
            return Err(error.to_string());
        }
    }
    Ok(())
}

#[cfg(target_os = "macos")]
fn set_opacity(window: &WebviewWindow, opacity: u8) -> Result<(), String> {
    let native = window.ns_window().map_err(|error| error.to_string())?;
    // SAFETY: Tauri returns the NSWindow for this live popout. It is used
    // immediately on the main thread while the webview window is held.
    let native = unsafe { native.cast::<objc2_app_kit::NSWindow>().as_ref() }
        .ok_or("missing native window handle")?;
    native.setAlphaValue(f64::from(opacity) / 100.0);
    Ok(())
}

#[cfg(target_os = "linux")]
fn set_opacity(window: &WebviewWindow, opacity: u8) -> Result<(), String> {
    use gtk::prelude::WidgetExt;

    let native = window.gtk_window().map_err(|error| error.to_string())?;
    WidgetExt::set_opacity(&native, f64::from(opacity) / 100.0);
    Ok(())
}

#[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
fn set_opacity(_window: &WebviewWindow, _opacity: u8) -> Result<(), String> {
    Err("native popout opacity is unavailable on this platform".into())
}

#[derive(Debug, Default, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(default)]
struct Preference {
    open: bool,
    frame: Option<Frame>,
    maximized: bool,
}

#[derive(Default)]
struct State {
    preference: Preference,
    dirty: bool,
    exiting: bool,
    close_generation: u64,
}

pub(crate) struct PerformanceWindow {
    path: Option<PathBuf>,
    state: Mutex<State>,
    changed: Notify,
    appearance_queued: AtomicBool,
    pub(crate) launch: tokio::sync::Mutex<()>,
}

impl PerformanceWindow {
    pub(crate) fn load() -> Self {
        Self::load_from(
            allmystuff_protocol::myownmesh_state_dir()
                .map(|path| path.join("allmystuff-performance-window.json")),
        )
    }

    fn load_from(path: Option<PathBuf>) -> Self {
        let preference = path
            .as_ref()
            .and_then(|path| std::fs::read(path).ok())
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default();
        Self {
            path,
            state: Mutex::new(State {
                preference,
                ..Default::default()
            }),
            changed: Notify::new(),
            appearance_queued: AtomicBool::new(false),
            launch: tokio::sync::Mutex::new(()),
        }
    }

    pub(crate) fn should_restore(&self) -> bool {
        let state = self.state.lock();
        state.preference.open && !state.exiting
    }

    pub(crate) fn begin_launch(
        &self,
        app: &AppHandle,
        restore: bool,
    ) -> Option<(u64, secondary_window::InitialPlacement)> {
        let state = self.state.lock();
        if state.exiting || (restore && !state.preference.open) {
            return None;
        }
        let generation = state.close_generation;
        let preference = state.preference;
        drop(state);

        let mut placement =
            secondary_window::InitialPlacement::from(performance_monitor::WIDGET_SIZE);
        placement.focus = !restore;
        placement.maximized = preference.maximized;
        if let Some(frame) = preference.frame {
            frame.apply(app, &mut placement);
        }
        Some((generation, placement))
    }

    pub(crate) fn launched(&self, generation: u64, window: &Window) {
        if self.mark_open(generation) {
            self.capture(window);
            self.flush();
        }
    }

    fn mark_open(&self, generation: u64) -> bool {
        let mut state = self.state.lock();
        if state.exiting || generation != state.close_generation {
            return false;
        }
        state.dirty |= !state.preference.open;
        state.preference.open = true;
        true
    }

    pub(crate) fn on_window_event(&self, window: &Window, event: &WindowEvent) {
        match event {
            WindowEvent::Moved(_) => self.capture(window),
            WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged { .. } => {
                self.capture(window);
                #[cfg(windows)]
                if matches!(window.is_visible(), Ok(true)) {
                    refresh_appearance_after_window_event(window.app_handle());
                }
            }
            #[cfg(windows)]
            WindowEvent::Focused(true) => {
                refresh_appearance_after_window_event(window.app_handle())
            }
            WindowEvent::CloseRequested { .. } => {
                self.capture(window);
                self.closed();
            }
            _ => {}
        }
    }

    fn closed(&self) {
        let mut state = self.state.lock();
        if state.exiting {
            return;
        }
        state.close_generation = state.close_generation.wrapping_add(1);
        state.dirty |= state.preference.open;
        state.preference.open = false;
        drop(state);
        self.flush();
    }

    fn capture(&self, window: &Window) {
        if !matches!(window.is_visible(), Ok(true)) || window.is_minimized().unwrap_or(false) {
            return;
        }
        let maximized = window.is_maximized().unwrap_or(false);
        let frame = (!maximized).then(|| Frame::capture(window)).flatten();
        self.record(frame, maximized);
    }

    fn record(&self, frame: Option<Frame>, maximized: bool) {
        let mut state = self.state.lock();
        if !state.preference.open || state.exiting {
            return;
        }
        let preference = Preference {
            frame: frame.or(state.preference.frame),
            maximized,
            ..state.preference
        };
        if preference != state.preference {
            state.preference = preference;
            state.dirty = true;
            self.changed.notify_one();
        }
    }

    pub(crate) fn begin_exit(&self) {
        self.state.lock().exiting = true;
        self.flush();
    }

    fn flush(&self) {
        let mut state = self.state.lock();
        if state.dirty {
            match window_behavior::persist(self.path.as_deref(), &state.preference) {
                Ok(()) => state.dirty = false,
                Err(error) => tracing::warn!(%error, "couldn't save the Performance window"),
            }
        }
    }

    pub(crate) async fn save_changes(app: AppHandle) {
        let store = app.state::<Self>();
        loop {
            store.changed.notified().await;
            loop {
                tokio::select! {
                    _ = store.changed.notified() => continue,
                    _ = tokio::time::sleep(Duration::from_millis(250)) => break,
                }
            }
            store.flush();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    use crate::secondary_window::test_frame as frame;

    #[test]
    fn shutdown_remembers_the_open_window_and_flushes_its_latest_size_and_position() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("performance.json");
        let store = PerformanceWindow::load_from(Some(path.clone()));
        assert!(!store.should_restore());
        assert!(store.mark_open(0));
        store.record(Some(frame(-625, 160)), false);
        store.record(None, true);
        store.begin_exit();
        store.closed(); // A later native window close belongs to shutdown.

        let reopened = PerformanceWindow::load_from(Some(path));
        assert!(reopened.should_restore());
        let preference = reopened.state.lock().preference;
        assert_eq!(preference.frame, Some(frame(-625, 160)));
        assert!(preference.maximized);
    }

    #[test]
    fn explicit_close_remembers_closed_and_rejects_a_stale_launch_completion() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("performance.json");
        let store = PerformanceWindow::load_from(Some(path.clone()));
        assert!(store.mark_open(0));
        store.record(Some(frame(225, 125)), false);
        store.closed();
        assert!(!store.mark_open(0));
        let reopened = PerformanceWindow::load_from(Some(path));
        assert!(!reopened.should_restore());
        assert_eq!(
            reopened.state.lock().preference.frame,
            Some(frame(225, 125))
        );
    }
}

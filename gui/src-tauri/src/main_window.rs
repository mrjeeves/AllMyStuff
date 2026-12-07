//! Remember the main desktop window's layout independently of its tray policy.
use std::{path::PathBuf, time::Duration};

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use tauri::{
    AppHandle, Manager, PhysicalPosition, PhysicalSize, WebviewWindow, Window, WindowEvent,
};
use tokio::sync::{oneshot, Notify};

use crate::{
    secondary_window::{Frame, Position},
    window_behavior,
};

#[derive(Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
struct Layout {
    frame: Option<Frame>,
    maximized: bool,
    maximized_display: Option<Position>,
}

#[derive(Default)]
struct State {
    layout: Layout,
    restored: bool,
    dirty: bool,
    exiting: bool,
}

pub(crate) struct MainWindow {
    path: Option<PathBuf>,
    state: Mutex<State>,
    changed: Notify,
}

impl MainWindow {
    pub(crate) fn load() -> Self {
        Self::load_from(
            allmystuff_protocol::myownmesh_state_dir()
                .map(|path| path.join("allmystuff-main-window.json")),
        )
    }

    fn load_from(path: Option<PathBuf>) -> Self {
        let layout = path
            .as_ref()
            .and_then(|path| std::fs::read(path).ok())
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default();
        Self {
            path,
            state: Mutex::new(State {
                layout,
                ..State::default()
            }),
            changed: Notify::new(),
        }
    }

    pub(crate) fn restore_once(&self, window: &WebviewWindow) {
        let layout = {
            let mut state = self.state.lock();
            if state.restored {
                return;
            }
            state.restored = true;
            state.layout
        };

        let display = layout.maximized_display.filter(|_| layout.maximized);
        if let Some(placement) = layout
            .frame
            .and_then(|frame| frame.placement(window.app_handle(), display))
        {
            if let Some((position, size)) = placement.bounds {
                let _ = window.set_position(position);
                let _ = window.set_size(size);
            } else {
                let (width, height) = placement.inner_size;
                let _ = window.set_size(tauri::LogicalSize::new(width, height));
            }
        } else if !layout.maximized {
            Self::place_default(window);
        }
        if layout.maximized {
            let _ = window.maximize();
        }
    }

    fn place_default(window: &WebviewWindow) {
        let Some(monitor) = window
            .current_monitor()
            .ok()
            .flatten()
            .or_else(|| window.app_handle().primary_monitor().ok().flatten())
        else {
            return;
        };
        let Ok(inner) = window.inner_size() else {
            return;
        };
        let outer = window.outer_size().unwrap_or(inner);
        let area = monitor.work_area();
        let (position, size) = default_bounds(
            area.position,
            area.size,
            inner,
            outer,
            monitor.scale_factor(),
        );
        let _ = window.set_size(size);
        let _ = window.set_position(position);
    }

    pub(crate) fn on_event(&self, window: &Window, event: &WindowEvent) {
        match event {
            WindowEvent::Moved(_)
            | WindowEvent::Resized(_)
            | WindowEvent::ScaleFactorChanged { .. }
            | WindowEvent::Focused(true) => self.changed.notify_one(),
            WindowEvent::CloseRequested { .. } => {
                self.capture(window);
                self.flush();
            }
            _ => {}
        }
    }

    fn capture_main(&self, app: &AppHandle) {
        if let Some(window) = app.get_webview_window("main") {
            self.capture(&window.as_ref().window());
        }
    }

    fn capture(&self, window: &Window) {
        if !matches!(window.is_visible(), Ok(true))
            || window.is_minimized().unwrap_or(false)
            || window.is_fullscreen().unwrap_or(false)
        {
            return;
        }
        if let Ok(maximized) = window.is_maximized() {
            let frame = if maximized {
                None
            } else {
                Frame::capture(window)
            };
            let display = if maximized {
                Position::active_display(window)
            } else {
                None
            };
            self.record(frame, maximized, display);
        }
    }

    fn record(&self, frame: Option<Frame>, maximized: bool, display: Option<Position>) {
        let mut state = self.state.lock();
        if state.exiting || !state.restored {
            return;
        }
        let layout = Layout {
            frame: frame.or(state.layout.frame),
            maximized,
            maximized_display: if maximized {
                display.or(state.layout.maximized_display)
            } else {
                None
            },
        };
        if layout != state.layout {
            state.layout = layout;
            state.dirty = true;
        }
    }

    pub(crate) fn begin_exit(&self, app: &AppHandle) {
        self.capture_main(app);
        self.state.lock().exiting = true;
        self.flush();
    }

    fn flush(&self) {
        let mut state = self.state.lock();
        if state.dirty {
            match window_behavior::persist(self.path.as_deref(), &state.layout) {
                Ok(()) => state.dirty = false,
                Err(error) => tracing::warn!(%error, "couldn't save the main window layout"),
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
            // Native geometry can change before the maximize flag catches up.
            // Capture after the transition and keep the file write off the UI thread.
            let (done, captured) = oneshot::channel();
            let main = app.clone();
            if app
                .run_on_main_thread(move || {
                    main.state::<Self>().capture_main(&main);
                    let _ = done.send(());
                })
                .is_ok()
                && captured.await.is_ok()
            {
                store.flush();
            }
        }
    }
}

fn default_bounds(
    origin: PhysicalPosition<i32>,
    available: PhysicalSize<u32>,
    inner: PhysicalSize<u32>,
    outer: PhysicalSize<u32>,
    scale: f64,
) -> (PhysicalPosition<i32>, PhysicalSize<u32>) {
    let width = available
        .width
        .saturating_sub(outer.width.saturating_sub(inner.width));
    let height = available
        .height
        .saturating_sub(outer.height.saturating_sub(inner.height));
    let size = PhysicalSize::new(
        inner.width.min(width.max(1)),
        inner.height.min(height.max(1)),
    );
    let offset_x = ((51.0 * scale).round() as u32).min(width.saturating_sub(size.width));
    let offset_y = ((55.0 * scale).round() as u32).min(height.saturating_sub(size.height));
    let position = PhysicalPosition::new(
        origin.x.saturating_add(offset_x as i32),
        origin.y.saturating_add(offset_y as i32),
    );
    (position, size)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::secondary_window::test_frame;

    #[test]
    fn first_run_window_keeps_its_default_inset_when_it_fits() {
        let inner = PhysicalSize::new(1335, 946);
        let bounds = default_bounds(
            PhysicalPosition::new(0, 0),
            PhysicalSize::new(1920, 1040),
            inner,
            PhysicalSize::new(1351, 985),
            1.0,
        );
        assert_eq!(bounds, (PhysicalPosition::new(51, 55), inner));
    }

    #[test]
    fn first_run_window_fits_a_smaller_work_area() {
        let origin = PhysicalPosition::new(-1024, 40);
        let bounds = default_bounds(
            origin,
            PhysicalSize::new(1024, 728),
            PhysicalSize::new(1335, 946),
            PhysicalSize::new(1351, 985),
            1.0,
        );
        assert_eq!(bounds, (origin, PhysicalSize::new(1008, 689)));
    }

    #[test]
    fn restart_restores_maximization_and_the_last_windowed_frame() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("main-window.json");
        let store = MainWindow::load_from(Some(path.clone()));
        let windowed = test_frame(-830, 150);
        store.record(Some(windowed), false, None);
        assert!(store.state.lock().layout.frame.is_none());

        store.state.lock().restored = true;
        store.record(Some(windowed), false, None);
        store.record(None, true, None);
        store.state.lock().exiting = true;
        store.flush();
        store.record(Some(test_frame(0, 0)), false, None);

        let saved = MainWindow::load_from(Some(path)).state.lock().layout;
        assert_eq!(saved.frame, Some(windowed));
        assert!(saved.maximized);
    }
}

use std::path::PathBuf;
use std::time::Duration;

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, Window, WindowEvent};
use tokio::sync::Notify;

use crate::{
    performance_monitor,
    secondary_window::{self, Frame},
    window_behavior,
};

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
            WindowEvent::Moved(_)
            | WindowEvent::Resized(_)
            | WindowEvent::ScaleFactorChanged { .. } => self.capture(window),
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

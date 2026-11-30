use std::path::PathBuf;
use std::time::Duration;

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize, Window, WindowEvent};
use tokio::sync::Notify;

use crate::{performance_monitor, secondary_window, window_behavior};

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
struct Position {
    x: i32,
    y: i32,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
struct Frame {
    position: Option<Position>,
    width: u32,
    height: u32,
    frame_width: u32,
    frame_height: u32,
    scale: f64,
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
        if let Some(frame) = preference.frame.filter(Frame::valid) {
            placement.inner_size = (
                frame.width as f64 / frame.scale,
                frame.height as f64 / frame.scale,
            );
            let monitors = app.available_monitors().unwrap_or_default();
            let areas: Vec<_> = monitors.iter().map(WorkArea::from).collect();
            let primary = app
                .primary_monitor()
                .ok()
                .flatten()
                .as_ref()
                .map(WorkArea::from);
            if let Some((position, size)) = frame.restore_position(&areas, primary) {
                placement.bounds = Some((position, size));
            }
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

#[derive(Clone, Copy)]
struct WorkArea {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    scale: f64,
}

impl From<&tauri::window::Monitor> for WorkArea {
    fn from(monitor: &tauri::window::Monitor) -> Self {
        let area = monitor.work_area();
        Self {
            x: area.position.x,
            y: area.position.y,
            width: area.size.width,
            height: area.size.height,
            scale: monitor.scale_factor(),
        }
    }
}

impl Frame {
    fn valid(&self) -> bool {
        self.width > 0 && self.height > 0 && self.scale.is_finite() && self.scale > 0.0
    }

    fn capture(window: &Window) -> Option<Self> {
        let inner = window.inner_size().ok()?;
        let outer = window.outer_size().unwrap_or(inner);
        let frame = Self {
            position: window.outer_position().ok().map(|position| Position {
                x: position.x,
                y: position.y,
            }),
            width: inner.width,
            height: inner.height,
            frame_width: outer.width.saturating_sub(inner.width),
            frame_height: outer.height.saturating_sub(inner.height),
            scale: window.scale_factor().ok()?,
        };
        frame.valid().then_some(frame)
    }

    fn restore_position(
        self,
        areas: &[WorkArea],
        primary: Option<WorkArea>,
    ) -> Option<(PhysicalPosition<i32>, PhysicalSize<u32>)> {
        let position = self.position?;
        let outer_width = self.width.saturating_add(self.frame_width);
        let outer_height = self.height.saturating_add(self.frame_height);
        let overlap = |area: &WorkArea| {
            let overlap_width = intersection(position.x, outer_width, area.x, area.width);
            let overlap_height = intersection(position.y, outer_height, area.y, area.height);
            overlap_width * overlap_height
        };
        let old_display = areas
            .iter()
            .filter(|area| overlap(area) > 0)
            .max_by_key(|area| overlap(area))
            .copied();
        let area = old_display.or(primary).or_else(|| areas.first().copied())?;
        let scale = area.scale / self.scale;
        // Keep exact coordinates when the title bar is reachable, including
        // snapped windows and windows spanning two displays.
        let title_width = self.width.min(120);
        let title_height = outer_height.min(24);
        let title_y = position.y.saturating_add((self.frame_width / 2) as i32);
        if scale == 1.0
            && areas.iter().any(|area| {
                intersection(position.x, outer_width, area.x, area.width) >= u64::from(title_width)
                    && intersection(title_y, title_height, area.y, area.height)
                        == u64::from(title_height)
            })
        {
            return Some((
                PhysicalPosition::new(position.x, position.y),
                PhysicalSize::new(self.width, self.height),
            ));
        }
        let size = |size: u32| (size as f64 * scale).round() as u32;
        let frame_width = size(self.frame_width);
        let frame_height = size(self.frame_height);
        let width = size(self.width).clamp(1, area.width.saturating_sub(frame_width).max(1));
        let height = size(self.height).clamp(1, area.height.saturating_sub(frame_height).max(1));
        let remaining_x = i64::from(area.width.saturating_sub(width.saturating_add(frame_width)));
        let remaining_y = i64::from(
            area.height
                .saturating_sub(height.saturating_add(frame_height)),
        );
        let offset = |saved: i32, start: i32, remaining: i64| {
            if old_display.is_some() {
                (i64::from(saved) - i64::from(start)).clamp(0, remaining)
            } else {
                remaining / 2
            }
        };
        let x = i64::from(area.x) + offset(position.x, area.x, remaining_x);
        let y = i64::from(area.y) + offset(position.y, area.y, remaining_y);
        Some((
            PhysicalPosition::new(
                x.clamp(i64::from(i32::MIN), i64::from(i32::MAX)) as i32,
                y.clamp(i64::from(i32::MIN), i64::from(i32::MAX)) as i32,
            ),
            PhysicalSize::new(width, height),
        ))
    }
}

fn intersection(first: i32, first_size: u32, second: i32, second_size: u32) -> u64 {
    let first = i64::from(first);
    let second = i64::from(second);
    let end = (first + i64::from(first_size)).min(second + i64::from(second_size));
    (end - first.max(second)).max(0) as u64
}

#[cfg(test)]
mod tests {
    use super::*;

    fn frame(x: i32, y: i32) -> Frame {
        Frame {
            position: Some(Position { x, y }),
            width: 517,
            height: 291,
            frame_width: 16,
            frame_height: 40,
            scale: 1.0,
        }
    }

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

    #[test]
    fn preserves_a_manual_size_and_position_on_a_secondary_display() {
        let secondary = WorkArea {
            x: -1600,
            y: 0,
            width: 1600,
            height: 960,
            scale: 1.0,
        };
        let saved = frame(-873, 125);
        let (position, size) = saved.restore_position(&[secondary], None).unwrap();
        assert_eq!(position, PhysicalPosition::new(-873, 125));
        assert_eq!(size, PhysicalSize::new(517, 291));
    }

    #[test]
    fn keeps_the_exact_size_and_position_of_a_window_spanning_displays() {
        let left = WorkArea {
            x: -800,
            y: 0,
            width: 800,
            height: 600,
            scale: 1.0,
        };
        let right = WorkArea { x: 0, ..left };
        let saved = Frame {
            width: 945,
            ..frame(-440, 125)
        };
        let (position, size) = saved.restore_position(&[left, right], Some(right)).unwrap();
        assert_eq!(position, PhysicalPosition::new(-440, 125));
        assert_eq!(size, PhysicalSize::new(945, 291));
    }

    #[test]
    fn a_disconnected_monitor_falls_back_to_a_visible_window_on_the_primary_display() {
        let primary = WorkArea {
            x: 0,
            y: 0,
            width: 800,
            height: 550,
            scale: 1.25,
        };
        let saved = Frame {
            width: 900,
            ..frame(-2048, 125)
        };
        let (position, size) = saved.restore_position(&[primary], Some(primary)).unwrap();
        assert_eq!(position, PhysicalPosition::new(0, 68));
        assert_eq!(size, PhysicalSize::new(780, 364));
    }
}

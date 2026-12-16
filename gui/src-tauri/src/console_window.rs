//! Local layouts for Remote Control windows. Persist the windowed frame
//! separately from fullscreen and maximize so either mode can be exited.
use std::{
    collections::{BTreeMap, HashMap},
    path::PathBuf,
    time::Duration,
};

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, Window, WindowEvent};
use tokio::sync::Notify;

use crate::{
    secondary_window::{Frame, InitialPlacement, Position},
    window_behavior, window_slug,
};

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
pub(crate) struct VideoWindow {
    pub(crate) console: String,
    pub(crate) source: String,
    pub(crate) decoder: String,
}

#[derive(Clone)]
pub(crate) enum ConsoleWindow {
    Main,
    Video { video: VideoWindow, restoring: bool },
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(default)]
struct SavedWindow {
    open: bool,
    frame: Option<Frame>,
    maximized: bool,
    fullscreen: bool,
    mode_display: Option<Position>,
    video: Option<VideoWindow>,
}

impl SavedWindow {
    fn capture(
        &mut self,
        frame: Option<Frame>,
        maximized: bool,
        fullscreen: bool,
        display: Option<Position>,
    ) {
        self.fullscreen = fullscreen;
        self.mode_display = if maximized || fullscreen {
            display.or(self.mode_display)
        } else {
            None
        };
        if !fullscreen {
            self.maximized = maximized;
            if !maximized {
                self.frame = frame.or(self.frame);
            }
        }
    }
}

struct LiveWindow {
    kind: ConsoleWindow,
    opened: bool,
}

#[derive(Default)]
struct State {
    saved: BTreeMap<String, SavedWindow>,
    // Attach at successful renderer startup, before revealing the native window.
    live: HashMap<String, LiveWindow>,
    dirty: bool,
    exiting: bool,
}

pub(crate) struct ConsoleWindows {
    path: Option<PathBuf>,
    state: Mutex<State>,
    changed: Notify,
}

pub(crate) fn device_key(id: &str) -> &str {
    if let Some((key, suffix)) = id.rsplit_once('-') {
        if !key.is_empty() && suffix.len() == 5 && suffix.bytes().all(|b| b.is_ascii_alphanumeric())
        {
            return key;
        }
    }
    id
}

pub(crate) fn main_label(node: &str) -> String {
    format!("console-{}", window_slug(device_key(node)))
}

pub(crate) fn source_key(id: &str) -> String {
    match id.split_once(':') {
        Some((node, source)) => format!("{}:{source}", device_key(node)),
        None => id.to_owned(),
    }
}

impl ConsoleWindows {
    pub(crate) fn load() -> Self {
        Self::load_from(
            allmystuff_protocol::myownmesh_state_dir()
                .map(|path| path.join("allmystuff-console-windows.json")),
        )
    }

    fn load_from(path: Option<PathBuf>) -> Self {
        let saved = path
            .as_ref()
            .and_then(|p| std::fs::read(p).ok())
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default();
        Self {
            path,
            state: Mutex::new(State {
                saved,
                ..State::default()
            }),
            changed: Notify::new(),
        }
    }

    pub(crate) fn open_popouts(&self, console: &str) -> Vec<VideoWindow> {
        self.state
            .lock()
            .saved
            .values()
            .filter_map(|window| {
                let video = window.video.as_ref()?;
                (window.open && video.console == console).then(|| video.clone())
            })
            .collect()
    }

    pub(crate) fn should_launch(&self, label: &str, window: &ConsoleWindow) -> bool {
        let state = self.state.lock();
        if state.exiting {
            return false;
        }
        match window {
            ConsoleWindow::Video {
                video,
                restoring: true,
            } => state
                .saved
                .get(label)
                .is_some_and(|saved| saved.open && saved.video.as_ref() == Some(video)),
            _ => true,
        }
    }

    pub(crate) fn placement(
        &self,
        app: &AppHandle,
        label: &str,
        size: (f64, f64),
        tracked: ConsoleWindow,
    ) -> InitialPlacement {
        let mut placement = InitialPlacement::from(size);
        placement.focus = !matches!(
            tracked,
            ConsoleWindow::Video {
                restoring: true,
                ..
            }
        );
        placement.console = Some(tracked);
        let saved = self.state.lock().saved.get(label).cloned();
        if let Some(saved) = saved {
            placement.maximized = saved.maximized;
            placement.fullscreen = saved.fullscreen;
            let frame = saved.frame.or_else(|| {
                saved
                    .mode_display
                    .map(|origin| Frame::on_display(origin, size))
            });
            if let Some(frame) = frame {
                frame.apply_on_display(app, &mut placement, saved.mode_display);
            }
        }
        placement
    }

    pub(crate) fn attach(&self, label: &str, window: ConsoleWindow) {
        let mut state = self.state.lock();
        if !state.exiting {
            state.live.insert(
                label.to_string(),
                LiveWindow {
                    kind: window,
                    opened: false,
                },
            );
        }
    }

    pub(crate) fn detach(&self, label: &str) {
        self.state.lock().live.remove(label);
    }

    pub(crate) fn opened(&self, label: &str) {
        let mut state = self.state.lock();
        if state.exiting {
            return;
        }
        let Some(binding) = state.live.get_mut(label) else {
            return;
        };
        binding.opened = true;
        let video = match &binding.kind {
            ConsoleWindow::Main => None,
            ConsoleWindow::Video { video, .. } => Some(video.clone()),
        };
        let saved = state.saved.entry(label.to_string()).or_default();
        if !saved.open || saved.video != video {
            saved.open = true;
            saved.video = video;
            state.dirty = true;
        }
        self.flush(&mut state);
    }

    pub(crate) fn on_event(&self, window: &Window, event: &WindowEvent) {
        match event {
            WindowEvent::Moved(_)
            | WindowEvent::Resized(_)
            | WindowEvent::ScaleFactorChanged { .. }
            | WindowEvent::Focused(true) => self.capture(window),
            WindowEvent::CloseRequested { .. } => {
                self.capture(window);
                self.closed(window.label());
            }
            // The console toolbar and Return video here destroy the native
            // window after tearing down their routes.
            WindowEvent::Destroyed => self.closed(window.label()),
            _ => {}
        }
    }

    pub(crate) fn capture(&self, window: &Window) {
        let label = window.label();
        if !self
            .state
            .lock()
            .live
            .get(label)
            .is_some_and(|window| window.opened)
            || !matches!(window.is_visible(), Ok(true))
            || window.is_minimized().unwrap_or(false)
        {
            return;
        }
        let (Ok(maximized), Ok(fullscreen)) = (window.is_maximized(), window.is_fullscreen())
        else {
            return;
        };
        let frame = if maximized || fullscreen {
            None
        } else {
            Frame::capture(window)
        };
        let display = if maximized || fullscreen {
            Position::active_display(window)
        } else {
            None
        };
        self.record(label, frame, maximized, fullscreen, display);
    }

    fn record(
        &self,
        label: &str,
        frame: Option<Frame>,
        maximized: bool,
        fullscreen: bool,
        display: Option<Position>,
    ) {
        let mut state = self.state.lock();
        if state.exiting || !state.live.contains_key(label) {
            return;
        }
        let Some(saved) = state.saved.get_mut(label).filter(|saved| saved.open) else {
            return;
        };
        let previous = saved.clone();
        saved.capture(frame, maximized, fullscreen, display);
        if *saved != previous {
            state.dirty = true;
            self.changed.notify_one();
        }
    }

    fn closed(&self, label: &str) {
        let mut state = self.state.lock();
        if state.live.remove(label).is_none() || state.exiting {
            return;
        }
        if let Some(saved) = state.saved.get_mut(label).filter(|saved| saved.open) {
            saved.open = false;
            state.dirty = true;
            self.flush(&mut state);
        }
    }

    pub(crate) fn begin_exit(&self) {
        let mut state = self.state.lock();
        state.exiting = true;
        self.flush(&mut state);
    }

    fn flush(&self, state: &mut State) {
        if state.dirty {
            match window_behavior::persist(self.path.as_deref(), &state.saved) {
                Ok(()) => state.dirty = false,
                Err(error) => tracing::warn!(%error, "couldn't save Remote Control window layouts"),
            }
        }
    }

    pub(crate) async fn save_changes(app: AppHandle) {
        let windows = app.state::<Self>();
        loop {
            windows.changed.notified().await;
            tokio::time::sleep(Duration::from_millis(250)).await;
            windows.flush(&mut windows.state.lock());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::secondary_window::test_frame;

    fn video(console: &str, source: &str, restoring: bool) -> ConsoleWindow {
        ConsoleWindow::Video {
            video: VideoWindow {
                console: console.into(),
                source: source.into(),
                decoder: "software".into(),
            },
            restoring,
        }
    }

    #[test]
    fn restores_open_sources_for_only_the_requested_console() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("console.json");
        let windows = ConsoleWindows::load_from(Some(path.clone()));
        windows.attach("monitor", video("desktop", "desktop:display:0", false));
        windows.opened("monitor");
        windows.attach("camera", video("desktop", "desktop:camera:0", false));
        windows.opened("camera");
        windows.attach("laptop", video("laptop", "laptop:display:0", false));
        windows.opened("laptop");
        windows.closed("camera");
        windows.begin_exit();
        windows.closed("monitor");

        let reopened = ConsoleWindows::load_from(Some(path));
        let layout = reopened.open_popouts("desktop");
        assert_eq!(layout.len(), 1);
        assert_eq!(layout[0].source, "desktop:display:0");
        assert_eq!(layout[0].decoder, "software");
        assert_eq!(reopened.open_popouts("laptop").len(), 1);
        assert!(reopened.should_launch("monitor", &video("desktop", "desktop:display:0", true)));
        assert!(!reopened.should_launch("camera", &video("desktop", "desktop:camera:0", true)));
    }

    #[test]
    fn remembers_windowed_frame_and_maximized_mode_under_fullscreen() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("console.json");
        let windows = ConsoleWindows::load_from(Some(path.clone()));
        let label = main_label("desktop-A1B2C");
        let frame = test_frame(-600, 120);
        windows.attach(&label, ConsoleWindow::Main);
        windows.opened(&label);
        windows.record(&label, Some(frame), false, false, None);
        windows.record(&label, Some(test_frame(0, 0)), true, false, None);
        windows.record(&label, Some(test_frame(0, 0)), false, true, None);
        windows.closed(&label);

        let reopened = ConsoleWindows::load_from(Some(path));
        let stable_label = main_label("desktop-Z5Y4X");
        let state = reopened.state.lock();
        let saved = &state.saved[&stable_label];
        assert!(!saved.open);
        assert_eq!(saved.frame, Some(frame));
        assert!(saved.maximized);
        assert!(saved.fullscreen);
    }

    #[test]
    fn manually_reopening_a_closed_monitor_keeps_its_own_layout() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("console.json");
        let windows = ConsoleWindows::load_from(Some(path.clone()));
        let source = source_key("desktop-A1B2C:display:1");
        let label = format!("video-cap-{}", window_slug(&source));
        let wing = test_frame(-1400, 80);
        windows.attach(&label, video("desktop", &source, false));
        windows.opened(&label);
        windows.record(&label, Some(wing), false, false, None);
        windows.record(&label, None, true, false, None);
        windows.record(&label, None, false, true, None);
        windows.closed(&label);

        let reopened = ConsoleWindows::load_from(Some(path));
        let source = source_key("desktop-Y2Z3A:display:1");
        assert!(reopened.open_popouts("desktop").is_empty());
        assert!(reopened.should_launch(&label, &video("desktop", &source, false)));
        let state = reopened.state.lock();
        let saved = &state.saved[&format!("video-cap-{}", window_slug(&source))];
        assert_eq!(saved.frame, Some(wing));
        assert!(saved.maximized && saved.fullscreen);
    }

    #[test]
    fn closed_popout_cannot_reopen_from_a_stale_layout() {
        let dir = tempfile::tempdir().unwrap();
        let windows = ConsoleWindows::load_from(Some(dir.path().join("console.json")));
        let source = source_key("desktop-A1B2C:display:1");
        assert_eq!(source, source_key("desktop-Z5Y4X:display:1"));
        let restoring = video("desktop", &source, true);
        windows.attach("monitor", video("desktop", &source, false));
        windows.opened("monitor");
        assert!(windows.should_launch("monitor", &restoring));
        windows.closed("monitor");
        assert!(!windows.should_launch("monitor", &restoring));
    }
}

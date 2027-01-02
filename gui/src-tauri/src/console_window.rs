//! Local layouts for Remote Control and app windows. Persist the windowed frame
//! separately from fullscreen and maximize so either mode can be exited.
use std::{
    collections::{BTreeMap, BTreeSet, HashMap},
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
    /// Only Home app windows can opt into desktop restart. A console
    /// reopening its own monitors is a separate operation.
    App {
        key: String,
    },
    Video {
        video: VideoWindow,
        restoring: bool,
    },
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(default)]
struct SavedWindow {
    open: bool,
    /// Empty for built-ins, an installation fingerprint for user apps.
    /// Never persist launch arguments, invitations or a session URL.
    #[serde(skip_serializing_if = "Option::is_none")]
    reopen: Option<String>,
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
    restore_started: bool,
    pending_restart: BTreeSet<String>,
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

// Home apps supply their stable key explicitly. For other windows, infer
// one from the label rather than storing a layout per session or path.
fn app_key(label: &str) -> Option<&str> {
    if let Some(video) = label.strip_prefix("video-app-") {
        // Toolbox tools have stable names, nested applets get a fresh
        // cpl-<nonce> at each launch. Never persist those nonces.
        return match video.rsplit_once("_application_") {
            Some((_, tool)) if !tool.starts_with("cpl-") => Some(label),
            _ => Some("video-app"),
        };
    }
    if label.starts_with("files-workspace-") {
        return Some("files-workspace");
    }
    match label.split_once('-')?.0 {
        kind @ ("files" | "terminal" | "toolbox" | "chat" | "room") => Some(kind),
        _ if label == "cec-console" => Some(label),
        _ => None,
    }
}

impl ConsoleWindows {
    pub(crate) fn app_key(&self, label: &str) -> Option<String> {
        let state = self.state.lock();
        let window = state.live.get(label)?;
        match &window.kind {
            ConsoleWindow::App { key } if window.opened => Some(key.clone()),
            _ => None,
        }
    }

    /// Only an opened instance can receive another launch. A closed
    /// WebView can still be in Tauri's registry after its native window
    /// has disappeared. Its eventual Destroyed event names that instance.
    pub(crate) fn live_app_label(&self, key: &str) -> Option<String> {
        self.state.lock().live.iter().find_map(|(label, window)| {
            (window.opened
                && matches!(&window.kind, ConsoleWindow::App { key: active } if active == key))
            .then(|| label.clone())
        })
    }

    pub(crate) fn app_placement(
        &self,
        app: &AppHandle,
        label: &str,
        placement: InitialPlacement,
    ) -> InitialPlacement {
        if placement.console.is_some() {
            return placement;
        }
        let Some(key) = app_key(label) else {
            return placement;
        };
        self.placement(
            app,
            key,
            placement.inner_size,
            ConsoleWindow::App { key: key.into() },
        )
    }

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

    pub(crate) fn restore_started(&self) -> bool {
        self.state.lock().restore_started
    }

    /// Called once by the unlocked Home renderer. Consume the previous
    /// session, never the windows the user opened during startup. A failed
    /// launch must not put the desktop in a restart loop.
    pub(crate) fn take_restart_apps(
        &self,
        eligible: &BTreeMap<String, String>,
    ) -> Option<Vec<String>> {
        let mut state = self.state.lock();
        if state.exiting || state.restore_started {
            return None;
        }
        state.restore_started = true;
        let mut apps = Vec::new();
        let State {
            saved,
            live,
            dirty,
            pending_restart,
            ..
        } = &mut *state;
        for (key, entry) in saved.iter_mut() {
            if entry.reopen.is_none()
                || live.values().any(|w| {
                    matches!(
                        &w.kind, ConsoleWindow::App { key: k } if k == key
                    )
                })
            {
                continue;
            }
            let token = entry.reopen.take();
            *dirty = true;
            if let Some(page) = key.strip_prefix("ams-app-") {
                if eligible.get(page) == token.as_ref() {
                    pending_restart.insert(key.clone());
                    apps.push(page.to_owned());
                }
            }
        }
        self.flush(&mut state);
        Some(apps)
    }

    /// Called under the per-app launch lock. A manual open (even if the
    /// window has since closed) takes precedence over the startup queue.
    pub(crate) fn claim_restart(&self, key: &str) -> bool {
        let mut state = self.state.lock();
        !state.exiting && state.pending_restart.remove(key)
    }

    /// Only the live app renderer can confirm which installation it loaded.
    pub(crate) fn remember_installation(&self, label: &str, id: &str, token: String) {
        if token.len() != 64 || !token.bytes().all(|c| c.is_ascii_hexdigit()) {
            return;
        }
        let mut state = self.state.lock();
        let key = format!("ams-app-userApp-{id}");
        if state.exiting
            || !state.live.get(label).is_some_and(|w| {
                w.opened && matches!(&w.kind, ConsoleWindow::App {key:k} if k == &key)
            })
        {
            return;
        }
        let entry = state.saved.entry(key).or_default();
        if entry.reopen.as_ref() != Some(&token) {
            entry.reopen = Some(token);
            state.dirty = true;
            self.flush(&mut state);
        }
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
            ConsoleWindow::App { key } => {
                let key = key.clone();
                state.pending_restart.remove(&key);
                let builtin = key.starts_with("ams-app-") && !key.starts_with("ams-app-userApp-");
                let entry = state.saved.entry(key).or_default();
                if builtin && entry.reopen.is_none() {
                    entry.reopen = Some(String::new());
                    state.dirty = true;
                    self.flush(&mut state);
                }
                return;
            }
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
        if state.exiting {
            return;
        }
        let State { live, saved, .. } = &mut *state;
        let Some(binding) = live.get(label).filter(|binding| binding.opened) else {
            return;
        };
        let key = match &binding.kind {
            ConsoleWindow::App { key } => key.as_str(),
            _ => label,
        };
        let Some(saved) = saved.get_mut(key) else {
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
        let Some(binding) = state.live.remove(label) else {
            return;
        };
        if state.exiting {
            return;
        }
        if let ConsoleWindow::App { key } = binding.kind {
            if let Some(saved) = state.saved.get_mut(&key) {
                state.dirty |= saved.reopen.take().is_some();
            }
        } else if let Some(saved) = state.saved.get_mut(label).filter(|saved| saved.open) {
            saved.open = false;
            state.dirty = true;
        }
        // Also commit an app's final move when closed within the debounce interval.
        self.flush(&mut state);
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
                Err(error) => tracing::warn!(%error, "couldn't save window layouts"),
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
    fn reopening_devices_ignores_retired_labels_and_late_close_events() {
        let windows = ConsoleWindows::load_from(None);
        let key = "ams-app-devices";
        let app = || ConsoleWindow::App { key: key.into() };
        let first = "ams-app-devices-first";
        let second = "ams-app-devices-second";
        windows.attach(first, app());
        assert_eq!(windows.live_app_label(key), None);
        windows.opened(first);
        assert_eq!(windows.live_app_label(key).as_deref(), Some(first));
        windows.record(first, Some(test_frame(250, 110)), false, false, None);

        // CloseRequested can precede native teardown by an arbitrary delay.
        windows.closed(first);
        assert_eq!(windows.live_app_label(key), None);
        assert_eq!(windows.app_key(first), None);
        windows.attach(second, app());
        assert_eq!(windows.app_key(second), None);
        windows.opened(second);
        assert_eq!(windows.app_key(second).as_deref(), Some(key));
        windows.closed(first);
        windows.record(first, Some(test_frame(999, 110)), false, false, None);
        assert_eq!(windows.live_app_label(key).as_deref(), Some(second));
        assert_eq!(windows.live_app_label("ams-app-remote"), None);
        assert_eq!(
            windows.state.lock().saved[key].frame,
            Some(test_frame(250, 110))
        );
        windows.detach(second);
        assert_eq!(windows.live_app_label(key), None);
        assert_eq!(windows.app_key(second), None);
    }

    #[test]
    fn closed_app_frames_keep_geometry_without_reopening() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("popouts.json");
        let windows = ConsoleWindows::load_from(Some(path.clone()));
        for (label, key, x) in [
            ("ams-app-rooms-a", "ams-app-rooms", -1700),
            ("ams-app-devices-b", "ams-app-devices", -880),
            ("ams-app-userApp-c", "ams-app-userApp-studio.clock", 300),
            ("ams-app-userApp-d", "ams-app-userApp-studio.notes", 900),
            ("files-workspace-first", "files-workspace", 600),
            ("files-workspace-second", "files-workspace", 750),
        ] {
            if label.starts_with("files-") {
                assert_eq!(app_key(label), Some(key));
            }
            windows.attach(label, ConsoleWindow::App { key: key.into() });
            windows.opened(label);
            assert_eq!(windows.live_app_label(key).as_deref(), Some(label));
            windows.record(label, Some(test_frame(x, 110)), false, false, None);
            windows.record(label, None, true, false, None);
            windows.closed(label);
        }
        let reopened = ConsoleWindows::load_from(Some(path));
        assert!(reopened.open_popouts("desktop").is_empty());
        let state = reopened.state.lock();
        assert_eq!(state.saved.len(), 5);
        for (key, x) in [
            ("ams-app-rooms", -1700),
            ("ams-app-devices", -880),
            ("ams-app-userApp-studio.clock", 300),
            ("ams-app-userApp-studio.notes", 900),
            ("files-workspace", 750),
        ] {
            let saved = &state.saved[key];
            assert_eq!(saved.frame, Some(test_frame(x, 110)));
            assert!(saved.maximized && !saved.open && saved.video.is_none());
            assert!(saved.reopen.is_none());
        }
        let tool = "video-app-cap_host_application_event_viewer";
        assert_eq!(app_key(tool), Some(tool));
        assert_eq!(
            app_key("video-app-cap_host_application_cpl-123"),
            Some("video-app")
        );
        assert_eq!(app_key("terminal-Peer-session"), Some("terminal"));
        assert_eq!(app_key("console-desktop"), None);
        assert_eq!(app_key("video-cap-desk_display_1"), None);
        assert_eq!(app_key("performance"), None);
    }

    #[test]
    fn restart_restores_only_open_home_apps_once_and_keeps_manual_closures() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("session.json");
        let windows = ConsoleWindows::load_from(Some(path.clone()));
        let token = "a".repeat(64);
        let eligible = BTreeMap::from([
            ("devices".into(), String::new()),
            ("settings".into(), String::new()),
            ("userApp-home.docs".into(), token.clone()),
            ("userApp-reinstalled".into(), "b".repeat(64)),
            ("userApp-other".into(), token.clone()),
        ]);
        for page in [
            "devices",
            "settings",
            "userApp-home.docs",
            "userApp-reinstalled",
            "userApp-removed",
            "userApp-other",
            "library",
        ] {
            let key = format!("ams-app-{page}");
            windows.attach(page, ConsoleWindow::App { key });
            windows.opened(page);
            if let Some(id) = page.strip_prefix("userApp-") {
                if id != "other" {
                    windows.remember_installation(page, id, token.clone());
                }
            }
        }
        windows.remember_installation("userApp-home.docs", "other", token.clone());
        windows.attach(
            "terminal-a",
            ConsoleWindow::App {
                key: "terminal".into(),
            },
        );
        windows.opened("terminal-a");
        windows.closed("settings");
        // Open markers survive a process loss even before the normal exit hook.
        assert_eq!(
            ConsoleWindows::load_from(Some(path.clone()))
                .state
                .lock()
                .saved["ams-app-devices"]
                .reopen
                .as_deref(),
            Some("")
        );
        windows.begin_exit();
        windows.closed("devices");
        windows.closed("userApp-home.docs");
        let restarted = ConsoleWindows::load_from(Some(path.clone()));
        assert_eq!(
            restarted.take_restart_apps(&eligible).unwrap(),
            ["devices", "userApp-home.docs"]
        );
        assert!(restarted.take_restart_apps(&eligible).is_none());
        assert!(restarted.claim_restart("ams-app-devices"));
        assert!(!restarted.claim_restart("ams-app-devices"));
        restarted.attach(
            "manual",
            ConsoleWindow::App {
                key: "ams-app-userApp-home.docs".into(),
            },
        );
        restarted.opened("manual");
        restarted.closed("manual");
        assert!(!restarted.claim_restart("ams-app-userApp-home.docs"));
        assert!(ConsoleWindows::load_from(Some(path))
            .take_restart_apps(&eligible)
            .unwrap()
            .is_empty());
    }

    #[test]
    fn disabled_restart_drops_pending_apps_without_closing_live_windows() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("session.json");
        let windows = ConsoleWindows::load_from(Some(path.clone()));
        let app = || ConsoleWindow::App {
            key: "ams-app-rooms".into(),
        };
        windows.attach("first", app());
        windows.opened("first");
        let restarted = ConsoleWindows::load_from(Some(path.clone()));
        restarted.attach("second", app());
        restarted.opened("second");
        let eligible = BTreeMap::from([("rooms".into(), String::new())]);
        assert!(restarted.take_restart_apps(&eligible).unwrap().is_empty());
        assert_eq!(
            restarted.live_app_label("ams-app-rooms").as_deref(),
            Some("second")
        );
        let disabled = ConsoleWindows::load_from(Some(path.clone()));
        assert!(disabled
            .take_restart_apps(&BTreeMap::new())
            .unwrap()
            .is_empty());
        assert!(ConsoleWindows::load_from(Some(path))
            .take_restart_apps(&eligible)
            .unwrap()
            .is_empty());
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

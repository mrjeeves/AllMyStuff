//! App-wide window preferences: Always On startup and tray behavior, and
//! whether fullscreen remote viewers capture the mouse on click.
//!
//! The backend owns these preferences, not the front-end: the close / minimize
//! decision is made in a native window-event handler, and the start-hidden
//! decision in `setup`, both of which run whether or not the webview has
//! finished loading — so localStorage would be both too late and unreachable.
//! They're persisted next to the rest of AllMyStuff's state (under
//! `~/.myownmesh`, `MYOWNMESH_HOME`-overridable, exactly like `networks_store`)
//! and surfaced to the Svelte "Always On" tab through the `window_behavior` /
//! `set_window_behavior` commands. ("Start with computer" itself is an OS-level
//! login item owned by the autostart plugin, not stored here; only a legacy
//! one-time initialization marker lives here.)

use std::path::PathBuf;

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};

/// The persisted preference. `#[serde(default)]` so an older file (or none)
/// still loads, and additive fields stay backward-compatible.
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct Behavior {
    /// Closing (the window's X) hides to the tray and keeps running, rather
    /// than quitting. Default off: background execution is an explicit choice.
    #[serde(default)]
    pub close_to_tray: bool,
    /// Minimizing hides to the tray (gone from the taskbar), rather than the
    /// usual minimize. Default off — offered as a toggle.
    #[serde(default)]
    pub minimize_to_tray: bool,
    /// When launched by the login item (`--minimized`), start hidden in the
    /// tray instead of showing the window. Default off — offered as a toggle.
    #[serde(default)]
    pub start_minimized: bool,
    /// Restore local app windows only after the desktop is shown and unlocked.
    #[serde(default = "reopen_by_default")]
    pub reopen_windows: bool,
    /// Applied at launch so every webview uses the same window frame.
    #[serde(default)]
    pub system_title_bars: bool,
    /// A saved choice for all fullscreen remote windows. None lets a
    /// webview carry over its earlier preference once.
    #[serde(default)]
    pub auto_hide_mouse: Option<bool>,
    /// Internal: whether the startup policy has been initialized. The stored
    /// name is retained for compatibility with releases that enabled the login
    /// item by default. New releases only mark initialization; they never
    /// create persistence without a user action.
    #[serde(default)]
    pub autostart_defaulted: bool,
}

fn reopen_by_default() -> bool {
    true
}

impl Default for Behavior {
    fn default() -> Self {
        Behavior {
            close_to_tray: false,
            minimize_to_tray: false,
            start_minimized: false,
            reopen_windows: reopen_by_default(),
            system_title_bars: false,
            auto_hide_mouse: None,
            autostart_defaulted: false,
        }
    }
}

/// The live store, cheap to share behind Tauri's managed state.
pub struct WindowBehavior {
    path: Option<PathBuf>,
    inner: Mutex<Behavior>,
}

impl WindowBehavior {
    /// Load the saved preference from disk (or start at the defaults).
    pub fn load() -> Self {
        Self::load_from(store_path())
    }

    fn load_from(path: Option<PathBuf>) -> Self {
        let inner = path
            .as_ref()
            .and_then(|p| std::fs::read_to_string(p).ok())
            .and_then(|s| serde_json::from_str::<Behavior>(&s).ok())
            .unwrap_or_default();
        WindowBehavior {
            path,
            inner: Mutex::new(inner),
        }
    }

    /// The current preference (a cheap `Copy`).
    pub fn get(&self) -> Behavior {
        *self.inner.lock()
    }

    pub fn close_to_tray(&self) -> bool {
        self.inner.lock().close_to_tray
    }

    pub fn minimize_to_tray(&self) -> bool {
        self.inner.lock().minimize_to_tray
    }

    pub fn start_minimized(&self) -> bool {
        self.inner.lock().start_minimized
    }

    /// Whether this install still needs its startup policy initialized.
    pub fn needs_autostart_policy_init(&self) -> bool {
        !self.inner.lock().autostart_defaulted
    }

    /// Record initialization without changing the OS login item. This also
    /// prevents an older build from later applying its former opt-out default.
    pub fn mark_autostart_policy_initialized(&self) {
        let mut inner = self.inner.lock();
        inner.autostart_defaulted = true;
        let _ = persist(self.path.as_deref(), &*inner);
    }

    /// Update only the Always On fields, leaving other preferences intact.
    pub fn set_startup_behavior(
        &self,
        close_to_tray: bool,
        minimize_to_tray: bool,
        start_minimized: bool,
        system_title_bars: bool,
        reopen_windows: bool,
    ) -> std::io::Result<Behavior> {
        let mut inner = self.inner.lock();
        let saved = Behavior {
            close_to_tray,
            minimize_to_tray,
            start_minimized,
            system_title_bars,
            reopen_windows,
            ..*inner
        };
        persist(self.path.as_deref(), &saved)?;
        *inner = saved;
        Ok(saved)
    }

    pub fn auto_hide_mouse(
        &self,
        enabled: Option<bool>,
        previous_browser_choice: Option<bool>,
    ) -> std::io::Result<(bool, bool)> {
        let mut inner = self.inner.lock();
        let next = enabled
            .or(inner.auto_hide_mouse)
            .or(previous_browser_choice);
        let changed = next != inner.auto_hide_mouse;
        if changed {
            let saved = Behavior {
                auto_hide_mouse: next,
                ..*inner
            };
            persist(self.path.as_deref(), &saved)?;
            *inner = saved;
        }
        Ok((next.unwrap_or(false), changed))
    }
}

pub(crate) fn persist<T: Serialize>(
    path: Option<&std::path::Path>,
    value: &T,
) -> std::io::Result<()> {
    let missing_dir =
        || std::io::Error::new(std::io::ErrorKind::NotFound, "no preferences directory");
    let path = path.ok_or_else(missing_dir)?;
    let dir = path.parent().ok_or_else(missing_dir)?;
    std::fs::create_dir_all(dir)?;
    let mut tmp = tempfile::NamedTempFile::new_in(dir)?;
    serde_json::to_writer_pretty(tmp.as_file_mut(), value)?;
    tmp.as_file().sync_all()?;
    tmp.persist(path).map_err(|error| error.error)?;
    Ok(())
}

/// `~/.myownmesh/allmystuff-window.json` (MYOWNMESH_HOME-overridable), beside
/// the rest of AllMyStuff's per-user state.
fn store_path() -> Option<PathBuf> {
    Some(allmystuff_protocol::myownmesh_state_dir()?.join("allmystuff-window.json"))
}

#[cfg(test)]
mod tests {
    use super::{Behavior, WindowBehavior};

    #[test]
    fn background_behavior_is_opt_in_by_default() {
        let behavior = Behavior::default();
        assert!(behavior.reopen_windows);
        assert!(!behavior.close_to_tray);
        assert!(!behavior.minimize_to_tray);
        assert!(!behavior.start_minimized);
        assert_eq!(behavior.auto_hide_mouse, None);
        assert!(!behavior.autostart_defaulted);
    }

    #[test]
    fn missing_background_fields_deserialize_as_disabled() {
        let behavior: Behavior = serde_json::from_str("{}").expect("valid behavior");
        assert!(behavior.reopen_windows);
        assert!(!behavior.close_to_tray);
        assert!(!behavior.minimize_to_tray);
        assert!(!behavior.start_minimized);
        assert_eq!(behavior.auto_hide_mouse, None);
    }

    #[test]
    fn auto_hide_mouse_migrates_once_and_survives_restarts_and_startup_settings() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("allmystuff-window.json");
        let prefs = WindowBehavior::load_from(Some(path.clone()));
        assert_eq!(prefs.auto_hide_mouse(None, None).unwrap(), (false, false));
        assert!(!path.exists());
        assert_eq!(
            prefs.auto_hide_mouse(None, Some(true)).unwrap(),
            (true, true)
        );
        prefs
            .set_startup_behavior(true, true, false, true, false)
            .unwrap();
        let reopened = WindowBehavior::load_from(Some(path.clone()));
        assert!(!reopened.get().reopen_windows);
        assert_eq!(
            reopened.auto_hide_mouse(None, Some(false)).unwrap(),
            (true, false)
        );
        assert_eq!(
            reopened.auto_hide_mouse(Some(false), None).unwrap(),
            (false, true)
        );
        let reopened = WindowBehavior::load_from(Some(path));
        assert_eq!(
            reopened.auto_hide_mouse(None, Some(true)).unwrap(),
            (false, false)
        );
        assert!(reopened.get().system_title_bars);
        assert!(!reopened.get().reopen_windows);
        assert!(reopened.close_to_tray());
        assert!(reopened.minimize_to_tray());
    }
}

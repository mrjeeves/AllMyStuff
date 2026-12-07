use std::path::PathBuf;
use std::time::Duration;

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::watch;

pub(crate) const MIN_INTERVAL_MS: u64 = 500;
const MAX_INTERVAL_MS: u64 = 60_000;
const SAVE_DELAY: Duration = Duration::from_millis(250);

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct TemperatureRange {
    pub(crate) cool: i16,
    pub(crate) hot: i16,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub(crate) struct Settings {
    pub(crate) foreground_ms: u64,
    pub(crate) background_ms: u64,
    pub(crate) opacity: u8,
    pub(crate) always_on_top: bool,
    pub(crate) overall_font_scale: u8,
    #[serde(alias = "fontScale")]
    pub(crate) feature_font_scale: u8,
    pub(crate) graph_font_scale: u8,
    pub(crate) popout_font_scale: u8,
    pub(crate) console_font_scale: u8,
    cpu: TemperatureRange,
    gpu: TemperatureRange,
    memory: TemperatureRange,
    storage: TemperatureRange,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            foreground_ms: 2_000,
            background_ms: 30_000,
            opacity: 70,
            always_on_top: true,
            overall_font_scale: 110,
            feature_font_scale: 100,
            graph_font_scale: 100,
            popout_font_scale: 100,
            console_font_scale: 100,
            cpu: TemperatureRange { cool: 45, hot: 95 },
            gpu: TemperatureRange { cool: 40, hot: 85 },
            memory: TemperatureRange { cool: 35, hot: 75 },
            storage: TemperatureRange { cool: 30, hot: 70 },
        }
    }
}

impl Settings {
    fn validate(self) -> Result<Self, String> {
        if [self.foreground_ms, self.background_ms]
            .into_iter()
            .any(|value| !(MIN_INTERVAL_MS..=MAX_INTERVAL_MS).contains(&value))
        {
            return Err("Choose refresh intervals from 0.5 to 60 seconds.".into());
        }
        if self.opacity > 100 {
            return Err("Choose a popout opacity from 0 to 100 percent.".into());
        }
        if [
            self.overall_font_scale,
            self.feature_font_scale,
            self.graph_font_scale,
            self.popout_font_scale,
            self.console_font_scale,
        ]
        .into_iter()
        .any(|scale| !(80..=150).contains(&scale))
        {
            return Err("Choose a font size from 80 to 150 percent.".into());
        }
        if [self.cpu, self.gpu, self.memory, self.storage]
            .into_iter()
            .any(|range| range.cool < -40 || range.hot > 150 || range.cool >= range.hot)
        {
            return Err("Set each cool point below its hot point, from −40 to 150 °C.".into());
        }
        Ok(self)
    }

    pub(crate) fn interval(self, foreground: bool) -> Duration {
        Duration::from_millis(if foreground {
            self.foreground_ms
        } else {
            self.background_ms
        })
    }
}

pub(crate) struct Store {
    path: Option<PathBuf>,
    persisted: Mutex<Settings>,
    settings: watch::Sender<Settings>,
}

impl Store {
    pub(crate) fn load() -> Self {
        let path = allmystuff_protocol::myownmesh_state_dir()
            .map(|dir| dir.join("allmystuff-performance.json"));
        Self::load_from(path)
    }

    fn load_from(path: Option<PathBuf>) -> Self {
        let settings = path
            .as_ref()
            .and_then(|path| std::fs::read(path).ok())
            .and_then(|data| serde_json::from_slice::<Settings>(&data).ok())
            .and_then(|settings| settings.validate().ok())
            .unwrap_or_default();
        Self {
            path,
            persisted: Mutex::new(settings),
            settings: watch::Sender::new(settings),
        }
    }

    pub(crate) fn subscribe(&self) -> watch::Receiver<Settings> {
        self.settings.subscribe()
    }

    pub(crate) fn get(&self) -> Settings {
        *self.settings.borrow()
    }

    pub(crate) fn set(&self, settings: Settings) -> Result<Settings, String> {
        let settings = settings.validate()?;
        self.settings.send_if_modified(|current| {
            if *current == settings {
                return false;
            }
            *current = settings;
            true
        });
        Ok(settings)
    }

    pub(crate) fn flush(&self) -> Result<(), String> {
        let mut persisted = self.persisted.lock();
        let settings = self.get();
        if *persisted == settings {
            return Ok(());
        }
        crate::window_behavior::persist(self.path.as_deref(), &settings)
            .map_err(|error| format!("Couldn't save Performance settings: {error}"))?;
        *persisted = settings;
        Ok(())
    }

    pub(crate) async fn save_changes(app: AppHandle, mut changes: watch::Receiver<Settings>) {
        while changes.changed().await.is_ok() {
            // Apply slider changes immediately and only write after a pause.
            while let Ok(change) = tokio::time::timeout(SAVE_DELAY, changes.changed()).await {
                if change.is_err() {
                    return;
                }
            }
            let handle = app.clone();
            let error = match tauri::async_runtime::spawn_blocking(move || {
                handle
                    .state::<crate::AppState>()
                    .performance_settings
                    .flush()
            })
            .await
            {
                Ok(result) => result.err(),
                Err(error) => Some(format!("Couldn't save Performance settings: {error}")),
            };
            if let Some(error) = &error {
                tracing::warn!(%error, "saving Performance settings");
            }
            let _ = app.emit_to("main", "allmystuff://performance-settings-saved", &error);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn older_settings_keep_the_saved_opacity_and_use_new_defaults() {
        let settings: Settings =
            serde_json::from_str(r#"{"opacity": 74, "fontScale": 125, "popoutFontScale": 90}"#)
                .unwrap();
        assert_eq!(settings.opacity, 74);
        assert!(settings.always_on_top);
        assert_eq!(settings.feature_font_scale, 125);
        assert_eq!(settings.popout_font_scale, 90);
        assert_eq!(settings.overall_font_scale, 110);
        assert_eq!(settings.graph_font_scale, 100);
        assert_eq!(settings.console_font_scale, 100);
    }

    #[test]
    fn intervals_are_independent_and_bounded() {
        let settings = Settings {
            foreground_ms: 500,
            background_ms: 60_000,
            ..Settings::default()
        };
        assert!(settings.validate().is_ok());
        assert_eq!(settings.interval(true), Duration::from_millis(500));
        assert_eq!(settings.interval(false), Duration::from_secs(60));
        assert!(Settings {
            background_ms: 499,
            ..settings
        }
        .validate()
        .is_err());
        assert!(Settings {
            foreground_ms: 60_001,
            ..settings
        }
        .validate()
        .is_err());
    }

    #[test]
    fn changes_apply_before_disk_and_flush_the_latest_values() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("performance.json");
        let store = Store::load_from(Some(path.clone()));
        assert_eq!(store.get().opacity, 70);
        let settings = Settings {
            opacity: 42,
            always_on_top: false,
            overall_font_scale: 105,
            feature_font_scale: 125,
            graph_font_scale: 110,
            popout_font_scale: 90,
            console_font_scale: 115,
            foreground_ms: 500,
            ..store.get()
        };
        store
            .set(Settings {
                opacity: 61,
                ..settings
            })
            .unwrap();
        store.set(settings).unwrap();
        assert_eq!(store.get(), settings);
        assert!(!path.exists());
        store.flush().unwrap();
        assert_eq!(Store::load_from(Some(path)).get(), settings);
    }
}

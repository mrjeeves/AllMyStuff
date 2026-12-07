use std::path::PathBuf;
use std::time::Duration;

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use tokio::sync::watch;

pub(crate) const MIN_INTERVAL_MS: u64 = 500;
const MAX_INTERVAL_MS: u64 = 30_000;

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
pub(crate) struct TemperatureRange {
    pub(crate) cool: i16,
    pub(crate) hot: i16,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub(crate) struct Settings {
    pub(crate) foreground_ms: u64,
    pub(crate) background_ms: u64,
    pub(crate) opacity: u8,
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
            opacity: 100,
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
            return Err("Choose refresh intervals from 0.5 to 30 seconds.".into());
        }
        if self.opacity > 100 {
            return Err("Choose a popout opacity from 0 to 100 percent.".into());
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
    // Keep the persisted file and live settings in the same order if saves overlap.
    write: Mutex<()>,
    settings: watch::Sender<Settings>,
}

impl Store {
    pub(crate) fn load() -> Self {
        let path = allmystuff_protocol::myownmesh_state_dir()
            .map(|dir| dir.join("allmystuff-performance.json"));
        let settings = path
            .as_ref()
            .and_then(|path| std::fs::read(path).ok())
            .and_then(|data| serde_json::from_slice::<Settings>(&data).ok())
            .and_then(|settings| settings.validate().ok())
            .unwrap_or_default();
        Self {
            path,
            write: Mutex::new(()),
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
        let _write = self.write.lock();
        crate::window_behavior::persist(self.path.as_deref(), &settings)
            .map_err(|error| format!("Couldn't save Performance settings: {error}"))?;
        self.settings.send_replace(settings);
        Ok(settings)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn intervals_are_independent_and_bounded() {
        let settings = Settings {
            foreground_ms: 500,
            background_ms: 30_000,
            ..Settings::default()
        };
        assert!(settings.validate().is_ok());
        assert_eq!(settings.interval(true), Duration::from_millis(500));
        assert_eq!(settings.interval(false), Duration::from_secs(30));
        assert!(Settings {
            background_ms: 499,
            ..settings
        }
        .validate()
        .is_err());
        assert!(Settings {
            foreground_ms: 30_001,
            ..settings
        }
        .validate()
        .is_err());
    }
}

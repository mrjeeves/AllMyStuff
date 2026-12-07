//! GPU usage reported by the graphics driver, sampled alongside CPU and RAM.

use std::collections::BTreeMap;

use serde::Serialize;

#[cfg(target_os = "linux")]
#[path = "gpu_performance/linux.rs"]
mod platform;
#[cfg(target_os = "macos")]
#[path = "gpu_performance/macos.rs"]
mod platform;
#[cfg(windows)]
#[path = "gpu_performance/windows.rs"]
pub(crate) mod platform;

pub(crate) use platform::Sampler;

#[derive(Clone, Default, Serialize)]
pub(crate) struct Sample {
    adapters: Vec<Adapter>,
    // A missing process has no reading. A present, empty list means that the
    // provider measured no active engines for the process in this interval.
    processes: BTreeMap<u32, Vec<Engine>>,
}

#[derive(Clone, Serialize)]
struct Adapter {
    id: String,
    name: String,
    percent: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    engine: Option<String>,
}

#[derive(Clone, Serialize)]
struct Engine {
    id: String,
    name: String,
    percent: f64,
}

#[cfg(unix)]
fn percent_from_time(after: u64, before: u64, seconds: f64, capacity: u64) -> Option<f64> {
    if seconds <= 0.0 || capacity == 0 {
        return None;
    }
    let elapsed_ns = seconds * 1e9;
    Some((100.0 * after.checked_sub(before)? as f64 / elapsed_ns / capacity as f64).min(100.0))
}

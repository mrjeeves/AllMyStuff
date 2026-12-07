use super::read_windows_json;
use serde::{Deserialize, Serialize};
use std::time::{Duration, Instant};
use tokio::sync::Mutex;

#[derive(Default)]
pub(crate) struct History {
    snapshot: Mutex<Option<(Instant, Snapshot)>>,
}

#[derive(Clone, Default, Deserialize, Serialize)]
pub(crate) struct Snapshot {
    // Null means the source could not be read. An empty list is a successful read.
    system: Option<Vec<Event>>,
    reliability: Option<Vec<Event>>,
}

#[derive(Clone, Deserialize, Serialize)]
struct Event {
    record: u64,
    log: String,
    source: String,
    id: u32,
    at: u64,
    message: String,
}

impl History {
    pub(crate) async fn snapshot(&self) -> Snapshot {
        let mut snapshot = self.snapshot.lock().await;
        if let Some((at, history)) = &*snapshot {
            if at.elapsed() < Duration::from_secs(3) {
                return history.clone();
            }
        }
        let history: Snapshot = read_windows_json(
            include_str!("events.ps1"),
            Duration::from_secs(7),
        )
        .await
        .unwrap_or_default();
        *snapshot = Some((Instant::now(), history.clone()));
        history
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    #[ignore = "reads the Windows System log and Reliability Monitor on this device"]
    async fn reads_native_event_history() {
        let history = History::default().snapshot().await;
        let system = history.system.expect("read the System log");
        let reliability = history.reliability.expect("read Reliability Monitor");
        for events in [&system, &reliability] {
            assert!(events.len() <= 20);
            assert!(events.windows(2).all(|pair| pair[0].at >= pair[1].at));
            assert!(events.iter().all(|event| event.at > 0
                && event.id > 0
                && event.record > 0
                && !event.message.is_empty()
                && event.message.encode_utf16().count() <= 321));
        }
        assert!(system.iter().all(|event| event.log == "System"));
        assert!(reliability.iter().all(|event| matches!(
            (event.source.as_str(), event.id),
            ("Application Error", 1000)
                | ("Application Hang", 1002)
                | ("Windows Error Reporting", 1001)
                | ("Microsoft-Windows-WER-SystemErrorReporting", 1001)
                | ("EventLog", 6008)
        )));
        println!(
            "{} critical System records, {} Reliability Monitor failures",
            system.len(),
            reliability.len()
        );
    }
}

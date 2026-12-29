//! Local payload counters for This Device. Only route lifecycle events
//! allocate entries. A late or unknown frame cannot create one.
use parking_lot::Mutex;
use serde_json::{json, Value};
use std::collections::HashMap;

#[derive(Default)]
pub(super) struct Traffic {
    inner: Mutex<Active>,
}

#[derive(Default)]
struct Active {
    generation: u64,
    routes: HashMap<String, Totals>,
}

#[derive(Default)]
struct Totals {
    generation: u64,
    sent: u64,
    received: u64,
}

impl Traffic {
    pub fn start(&self, id: &str) {
        let mut active = self.inner.lock();
        active.generation += 1;
        let generation = active.generation;
        active.routes.insert(
            id.into(),
            Totals {
                generation,
                ..Default::default()
            },
        );
    }

    pub fn stop(&self, id: &str) {
        self.inner.lock().routes.remove(id);
    }

    pub fn sent(&self, id: &str, bytes: usize) {
        if let Some(row) = self.inner.lock().routes.get_mut(id) {
            row.sent = row.sent.saturating_add(bytes as u64);
        }
    }

    pub fn received(&self, id: &str, bytes: usize) {
        if let Some(row) = self.inner.lock().routes.get_mut(id) {
            row.received = row.received.saturating_add(bytes as u64);
        }
    }

    pub fn snapshot(&self) -> Value {
        let active = self.inner.lock();
        Value::Array(
            active
                .routes
                .iter()
                .map(|(id, r)| {
                    json!({
                        "id":id, "generation":r.generation, "sent":r.sent, "received":r.received
                    })
                })
                .collect(),
        )
    }
}

// The media pipe carries detached binary or a base64 field, never both.
// Measure application data in either representation without copying it.
pub(super) fn payload_len(payload: &Value, binary: &[u8]) -> usize {
    if !binary.is_empty() {
        return binary.len();
    }
    for key in ["data", "bytes", "jpeg", "pcm"] {
        if let Some(text) = payload.get(key).and_then(Value::as_str) {
            return text.trim_end_matches('=').len() * 3 / 4;
        }
    }
    0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn separate_both_directions_and_reset_reused_route_ids() {
        let usage = Traffic::default();
        usage.start("one");
        usage.start("two");
        usage.sent("one", 2);
        usage.received("one", 7);
        usage.received("two", 3);
        usage.stop("two");
        usage.received("two", 8);
        assert_eq!(
            usage.snapshot(),
            json!([{"id":"one","generation":1,"sent":2,"received":7}])
        );
        usage.start("one");
        assert_eq!(
            usage.snapshot(),
            json!([{"id":"one","generation":3,"sent":0,"received":0}])
        );
    }

    #[test]
    fn count_binary_and_inline_payloads_once_without_control_messages() {
        assert_eq!(payload_len(&json!({"data":""}), &[0; 160]), 160);
        assert_eq!(payload_len(&json!({"bytes":"AQ=="}), &[]), 1);
        assert_eq!(payload_len(&json!({"data":"AQI="}), &[]), 2);
        assert_eq!(payload_len(&json!({"jpeg":"AQID"}), &[]), 3);
        assert_eq!(payload_len(&json!({"kind":"open"}), &[]), 0);
    }
}

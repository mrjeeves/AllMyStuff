use super::{pubkey_part, AppControl, Arc, ControlMessage, DrivePlane, Mesh};
use allmystuff_protocol::app::ToolboxOperation;
use parking_lot::Mutex;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};
use tokio::sync::oneshot;

#[path = "toolbox_mesh/batch.rs"]
mod batch;
use batch::FixAll;

pub(super) const FEATURE: &str = "toolbox-v1";
#[cfg(all(windows, feature = "host"))]
pub(super) const WINDOW_FIT: &str = "toolbox-window-fit-v1";
#[cfg(all(windows, feature = "host"))]
pub(super) const WINDOW_FIT_PIXELS: &str = "toolbox-window-fit-v2";
#[cfg(all(windows, feature = "host"))]
pub(super) const POSITIONED_WINDOW_INPUT: &str = "toolbox-positioned-input-v1";
const MAX_PENDING: usize = 24;
const MAX_ACTIVE: usize = 4;
const RETENTION: Duration = Duration::from_secs(30 * 60);
const ACCESS_DENIED: &str = "Remote Control access is required for this device's Toolbox.";

#[derive(Default)]
pub(super) struct Toolbox {
    calls: Mutex<HashMap<String, Call>>,
    runs: Mutex<HashMap<(String, String), Run>>,
    sequence: AtomicU64,
    health: crate::toolbox::health::Health,
    fix_all: Mutex<Option<FixAll>>,
    #[cfg(windows)]
    events: crate::toolbox::health::events::History,
}

struct Call {
    peer: String,
    tx: oneshot::Sender<Result<Value, String>>,
}

struct Run {
    tool: String,
    started: Instant,
    output: Arc<crate::toolbox::Output>,
    done: Option<(Instant, Value)>,
}

impl Mesh {
    fn toolbox_request_id(&self) -> String {
        format!(
            "tool-{}-{}-{}",
            std::process::id(),
            self.boot_id.load(Ordering::Relaxed),
            self.toolbox.sequence.fetch_add(1, Ordering::Relaxed)
        )
    }

    pub(crate) async fn call_toolbox(
        self: &Arc<Self>,
        node: &str,
        operation: ToolboxOperation,
    ) -> Result<Value, String> {
        let request = self.toolbox_request_id();
        if matches!(node, "local" | "this" | "")
            || self
                .local_node_id()
                .is_some_and(|local| super::same_node(node, &local))
        {
            return if is_snapshot(&operation) {
                self.toolbox_snapshot(operation).await
            } else {
                self.toolbox_operation("local", &request, operation)
            };
        }
        if !self.peer_supports_feature(node, FEATURE) {
            return Err("Update AllMyStuff on this device to use its Toolbox.".into());
        }
        let (tx, rx) = oneshot::channel();
        {
            let mut calls = self.toolbox.calls.lock();
            if calls.len() >= MAX_PENDING {
                return Err("Too many Toolbox requests are pending.".into());
            }
            calls.insert(
                request.clone(),
                Call {
                    peer: pubkey_part(node).into(),
                    tx,
                },
            );
        }
        let _pending = Pending {
            toolbox: &self.toolbox,
            request: &request,
        };
        // Resize is single-flight. A lost reply must not hold a whole drag
        // behind the timeout used for launching tools and collecting reports.
        let timeout = match operation {
            ToolboxOperation::ResizeWindow { .. } => Duration::from_millis(1500),
            _ => Duration::from_secs(12),
        };
        tokio::time::timeout(timeout, async {
            self.send_control(
                node,
                &ControlMessage::App(AppControl::Toolbox {
                    request: request.clone(),
                    operation,
                }),
            )
            .await?;
            rx.await
                .map_err(|_| "The Toolbox request was interrupted.".to_string())?
        })
        .await
        .map_err(|_| "This device did not answer the Toolbox request.".to_string())?
    }

    pub(super) fn handle_toolbox(self: &Arc<Self>, from: &str, message: &AppControl) -> bool {
        match message {
            AppControl::ToolboxResult {
                request,
                result,
                error,
            } => {
                let mut calls = self.toolbox.calls.lock();
                if calls
                    .get(request)
                    .is_some_and(|call| call.peer == pubkey_part(from))
                {
                    let call = calls.remove(request).expect("call held under lock");
                    let result = match (result, error) {
                        (_, Some(error)) => Err(error.clone()),
                        (Some(result), None) => Ok(result.clone()),
                        _ => Err("The device returned no Toolbox result.".into()),
                    };
                    let _ = call.tx.send(result);
                }
            }
            AppControl::Toolbox { request, operation } => {
                if request.is_empty() || request.len() > 96 {
                    return true;
                }
                let result = if !self.sender_may_drive(from, DrivePlane::Input) {
                    Some(Err(ACCESS_DENIED.into()))
                } else if is_snapshot(operation) {
                    None
                } else {
                    Some(self.toolbox_operation(from, request, operation.clone()))
                };
                let operation = operation.clone();
                let (mesh, peer, request) = (self.clone(), from.to_owned(), request.clone());
                crate::spawn(async move {
                    let result = match result {
                        Some(result) => result,
                        None => {
                            let result = mesh.toolbox_snapshot(operation).await;
                            if mesh.sender_may_drive(&peer, DrivePlane::Input) {
                                result
                            } else {
                                Err(ACCESS_DENIED.into())
                            }
                        }
                    };
                    let (result, error) = match result {
                        Ok(value) => (Some(value), None),
                        Err(error) => (None, Some(error)),
                    };
                    let _ = mesh
                        .send_control(
                            &peer,
                            &ControlMessage::App(AppControl::ToolboxResult {
                                request,
                                result,
                                error,
                            }),
                        )
                        .await;
                });
            }
            _ => return false,
        }
        true
    }

    async fn refresh_toolbox_health(&self) -> Vec<crate::toolbox::health::Check> {
        let (checks, refreshed) = self.toolbox.health.snapshot().await;
        if refreshed {
            self.sink.emit("allmystuff://toolbox-health", Value::Null);
        }
        checks
    }

    async fn toolbox_snapshot(&self, operation: ToolboxOperation) -> Result<Value, String> {
        match operation {
            ToolboxOperation::Health => Ok(json!({
                "checks": self.refresh_toolbox_health().await,
                "elevated": crate::toolbox::health::can_run_elevated(),
            })),
            ToolboxOperation::RecentEvents => {
                #[cfg(windows)]
                return Ok(json!(self.toolbox.events.snapshot().await));
                #[cfg(not(windows))]
                Err("Windows event history is unavailable on this device.".into())
            }
            _ => Err("Unrecognized Toolbox operation.".into()),
        }
    }

    fn toolbox_operation(
        self: &Arc<Self>,
        viewer: &str,
        request: &str,
        operation: ToolboxOperation,
    ) -> Result<Value, String> {
        let peer = pubkey_part(viewer);
        match operation {
            ToolboxOperation::Catalog => Ok(json!({
                "tools": crate::toolbox::catalog(peer != "local"),
                "wizard": true,
                "recent_events": cfg!(windows),
                "fix_all": true,
            })),
            ToolboxOperation::CachedHealth => Ok(json!({ "checks": self.toolbox.health.cached() })),
            ToolboxOperation::FixAll => self.start_fix_all(viewer, request),
            ToolboxOperation::FixAllStatus => Ok(self.fix_all_status(peer)),
            ToolboxOperation::ResizeWindow {
                tool,
                width,
                height,
                logical,
                viewer_scale_milli,
            } => {
                #[cfg(all(windows, feature = "host"))]
                {
                    if !self.application_window_open_to(peer, &tool) {
                        return Err("The application console is no longer connected.".into());
                    }
                    let target = crate::win_app::current(&tool)
                        .ok_or("The application is no longer open.")?;
                    let fixed_window = target.resize(width, height, logical, viewer_scale_milli)?;
                    Ok(json!({ "fixed_window": fixed_window }))
                }
                #[cfg(not(all(windows, feature = "host")))]
                {
                    let _ = (tool, width, height, logical, viewer_scale_milli);
                    Err("Application window resizing is unavailable on this device.".into())
                }
            }
            ToolboxOperation::Status { run } => {
                if run.len() > 96 {
                    return Err("Invalid Toolbox run.".into());
                }
                let runs = self.toolbox.runs.lock();
                let job = runs
                    .get(&(peer.into(), run.clone()))
                    .filter(|job| {
                        job.done
                            .as_ref()
                            .is_none_or(|(end, _)| end.elapsed() < RETENTION)
                    })
                    .ok_or("This Toolbox run is no longer available.")?;
                Ok(toolbox_status(&run, job))
            }
            ToolboxOperation::Start { tool } => {
                let remote = peer != "local";
                let spec = crate::toolbox::catalog(remote)
                    .into_iter()
                    .find(|entry| entry.id == tool)
                    .ok_or("This tool is unavailable on this device.")?;
                if remote && spec.remote_window {
                    return Err("Open this tool in its application console.".into());
                }
                let key = (peer.to_owned(), request.to_owned());
                let (started, output) = self.reserve_toolbox_run(&key, &tool)?;
                if let Some(output) = output {
                    let mesh = self.clone();
                    crate::spawn(async move {
                        let (_, changed) = mesh.execute_toolbox_run(&key, &tool, output).await;
                        if changed {
                            mesh.refresh_toolbox_health().await;
                        }
                    });
                }
                Ok(started)
            }
            ToolboxOperation::Health
            | ToolboxOperation::RecentEvents
            | ToolboxOperation::Unknown => Err("Unrecognized Toolbox operation.".into()),
        }
    }

    fn reserve_toolbox_run(
        &self,
        key: &(String, String),
        tool: &str,
    ) -> Result<(Value, Option<Arc<crate::toolbox::Output>>), String> {
        let mut runs = self.toolbox.runs.lock();
        runs.retain(|_, job| {
            job.done
                .as_ref()
                .is_none_or(|(end, _)| end.elapsed() < RETENTION)
        });
        if let Some(job) = runs.get(key) {
            return Ok((toolbox_status(&key.1, job), None));
        }
        if runs
            .values()
            .any(|job| job.done.is_none() && crate::toolbox::health::conflicts(&job.tool, tool))
        {
            return Err("A scan or repair of this kind is already running on this device.".into());
        }
        if runs.values().filter(|job| job.done.is_none()).count() >= MAX_ACTIVE {
            return Err("This device is already running several Toolbox tasks.".into());
        }
        if runs.len() >= MAX_PENDING {
            if let Some(oldest) = runs
                .iter()
                .filter_map(|(id, job)| job.done.as_ref().map(|(end, _)| (id, end)))
                .min_by_key(|(_, end)| *end)
                .map(|(id, _)| id.clone())
            {
                runs.remove(&oldest);
            }
        }
        let output = Arc::new(crate::toolbox::Output::default());
        let job = Run {
            tool: tool.to_owned(),
            started: Instant::now(),
            output: output.clone(),
            done: None,
        };
        let status = toolbox_status(&key.1, &job);
        runs.insert(key.clone(), job);
        Ok((status, Some(output)))
    }

    async fn execute_toolbox_run(
        &self,
        key: &(String, String),
        tool: &str,
        output: Arc<crate::toolbox::Output>,
    ) -> (bool, bool) {
        let started_at = crate::toolbox::health::now();
        let (success, changed, result) = match crate::toolbox::run(tool, key.0 != "local", &output)
            .await
        {
            Ok(result) => {
                let changed = self.toolbox.health.record(tool, started_at, &result).await;
                (result.success, changed, json!(result))
            }
            Err(error) => (
                false,
                false,
                json!({ "success": false, "output": format!("{error}\n{}", output.snapshot()) }),
            ),
        };
        if let Some(job) = self.toolbox.runs.lock().get_mut(key) {
            job.done = Some((Instant::now(), result));
        }
        (success, changed)
    }
}

fn is_snapshot(operation: &ToolboxOperation) -> bool {
    matches!(
        operation,
        ToolboxOperation::Health | ToolboxOperation::RecentEvents
    )
}

fn toolbox_status(run: &str, job: &Run) -> Value {
    let observed = job.done.as_ref().map_or_else(Instant::now, |(end, _)| *end);
    json!({
        "run": run,
        "tool": job.tool,
        "elapsed_ms": observed.duration_since(job.started).as_millis(),
        "output": job.done.is_none().then(|| job.output.snapshot()),
        "result": job.done.as_ref().map(|(_, result)| result)
    })
}

struct Pending<'a> {
    toolbox: &'a Toolbox,
    request: &'a str,
}

impl Drop for Pending<'_> {
    fn drop(&mut self) {
        self.toolbox.calls.lock().remove(self.request);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{control_client::ControlClient, UiSink};
    use allmystuff_cec_protocol::ApprovalScope;

    struct NoopSink;
    impl UiSink for NoopSink {
        fn emit(&self, _: &str, _: Value) {}
        fn restart(&self) -> ! {
            unreachable!("the Toolbox test never restarts")
        }
    }

    #[tokio::test]
    async fn only_full_live_support_can_use_the_toolbox_without_a_console() {
        let client = Arc::new(ControlClient::new().unwrap());
        let mut mesh = Mesh::new(client, Arc::new(NoopSink));
        Arc::get_mut(&mut mesh).unwrap().cec = crate::cec::Cec::new(None);
        let tech = "toolbox-test-technician";
        let operation = ToolboxOperation::Start {
            tool: "not_an_action".into(),
        };
        assert!(!mesh.sender_may_drive(tech, DrivePlane::Input));
        mesh.cec
            .approve(tech, "Support", ApprovalScope::ThreeHours, false)
            .unwrap();
        assert!(!mesh.sender_may_drive(tech, DrivePlane::Input));
        mesh.cec
            .approve(tech, "Support", ApprovalScope::ThreeHours, true)
            .unwrap();
        assert!(mesh.sender_may_drive(tech, DrivePlane::Input));
        assert!(mesh.toolbox_operation(tech, "request", operation).is_err());
        assert!(mesh.toolbox.runs.lock().is_empty());
        mesh.cec.revoke(tech).unwrap();
        assert!(!mesh.sender_may_drive(tech, DrivePlane::Input));
    }

    #[test]
    fn toolbox_replies_cannot_be_completed_by_a_different_peer() {
        let client = Arc::new(ControlClient::new().unwrap());
        let mesh = Mesh::new(client, Arc::new(NoopSink));
        let (tx, mut rx) = oneshot::channel();
        mesh.toolbox.calls.lock().insert(
            "request".into(),
            Call {
                peer: "expected".into(),
                tx,
            },
        );
        let reply = AppControl::ToolboxResult {
            request: "request".into(),
            result: Some(json!({ "tools": [] })),
            error: None,
        };
        assert!(mesh.handle_toolbox("other", &reply));
        assert!(matches!(
            rx.try_recv(),
            Err(oneshot::error::TryRecvError::Empty)
        ));
        assert!(mesh.handle_toolbox("expected", &reply));
        assert_eq!(rx.try_recv().unwrap().unwrap(), json!({ "tools": [] }));
    }
}

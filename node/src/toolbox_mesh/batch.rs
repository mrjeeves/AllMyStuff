use super::{pubkey_part, Arc, DrivePlane, Mesh, ACCESS_DENIED, RETENTION};
use crate::toolbox::health::{can_run_elevated, FixStep};
use serde_json::{json, Value};
use std::collections::HashSet;
use std::time::Instant;

pub(super) struct FixAll {
    owner: String,
    id: String,
    message: String,
    runs: Vec<String>,
    finished: Option<Instant>,
}

impl FixAll {
    fn status(&self) -> Value {
        json!({
            "id": self.id,
            "running": self.finished.is_none(),
            "message": self.message,
            "runs": self.runs,
        })
    }
}

#[derive(Default)]
struct Attempts {
    checks: HashSet<&'static str>,
    repairs: HashSet<&'static str>,
}

impl Attempts {
    fn tools(&mut self, repair: bool) -> &mut HashSet<&'static str> {
        if repair {
            &mut self.repairs
        } else {
            &mut self.checks
        }
    }

    fn needed(&self, step: &FixStep) -> bool {
        let attempted = if step.repair {
            &self.repairs
        } else {
            &self.checks
        };
        !attempted.contains(step.tool)
    }

    fn completed(&mut self, step: &FixStep, success: bool) {
        if step.repair && success {
            if let Some(tool) = step.recheck {
                self.checks.remove(tool);
            }
        }
    }
}

impl Mesh {
    pub(super) fn fix_all_status(&self, peer: &str) -> Value {
        self.toolbox
            .fix_all
            .lock()
            .as_ref()
            .filter(|batch| {
                batch.owner == peer && batch.finished.is_none_or(|at| at.elapsed() < RETENTION)
            })
            .map_or(Value::Null, FixAll::status)
    }

    pub(super) fn start_fix_all(
        self: &Arc<Self>,
        viewer: &str,
        request: &str,
    ) -> Result<Value, String> {
        let owner = pubkey_part(viewer);
        let status = {
            let mut active = self.toolbox.fix_all.lock();
            if let Some(batch) = active.as_ref() {
                if batch.owner == owner && (batch.finished.is_none() || batch.id == request) {
                    return Ok(batch.status());
                }
                if batch.finished.is_none() {
                    return Err("Fix All is already running on this device.".into());
                }
            }
            let batch = FixAll {
                owner: owner.to_owned(),
                id: request.to_owned(),
                message: "Rechecking Wizard…".into(),
                runs: Vec::new(),
                finished: None,
            };
            let status = batch.status();
            *active = Some(batch);
            status
        };
        let mesh = self.clone();
        let viewer = viewer.to_owned();
        // The viewer can disappear while a repair runs. Only the host owns
        // sequencing and the record of this batch.
        crate::spawn(async move {
            let message = mesh.run_fix_all(&viewer).await;
            if let Some(batch) = mesh.toolbox.fix_all.lock().as_mut() {
                batch.message = message;
                batch.finished = Some(Instant::now());
            }
        });
        Ok(status)
    }

    async fn run_fix_all(&self, viewer: &str) -> String {
        let owner = pubkey_part(viewer);
        let allowed = || owner == "local" || self.sender_may_drive(viewer, DrivePlane::Input);
        let mut attempts = Attempts::default();
        while allowed() {
            let checks = self.refresh_toolbox_health().await;
            if !allowed() {
                break;
            }
            let elevated = can_run_elevated();
            let catalog = crate::toolbox::catalog(owner != "local");
            let next = checks
                .iter()
                .flat_map(|check| check.automatic_steps())
                .find_map(|step| {
                    if !attempts.needed(&step) {
                        return None;
                    }
                    let tool = catalog.iter().find(|tool| {
                        tool.id == step.tool
                            && !tool.open
                            && !tool.remote_window
                            && (!tool.elevated || elevated)
                    })?;
                    Some((step, tool.title))
                });
            let Some((step, title)) = next else {
                let remaining = checks.iter().filter(|check| check.needs_review()).count();
                return match remaining {
                    0 => "No Wizard checks need review.".into(),
                    1 => "Automatic checks finished. 1 check still needs review.".into(),
                    _ => {
                        format!("Automatic checks finished. {remaining} checks still need review.")
                    }
                };
            };

            let key = (owner.to_owned(), self.toolbox_request_id());
            // This permission check is independent of the presence of the GUI
            // and is evaluated again before every new native command.
            if !allowed() {
                break;
            }
            let output = match self.reserve_toolbox_run(&key, step.tool) {
                Ok((_, Some(output))) => output,
                Ok((_, None)) => return format!("Couldn’t start {title}."),
                Err(error) => return format!("Couldn’t start {title}. {error}"),
            };
            attempts.tools(step.repair).insert(step.tool);
            if let Some(batch) = self.toolbox.fix_all.lock().as_mut() {
                batch.runs.insert(0, key.1.clone());
                batch.message = format!("Running {title}…");
            }
            let (success, changed) = self.execute_toolbox_run(&key, step.tool, output).await;
            attempts.completed(&step, success);
            if let Some(batch) = self.toolbox.fix_all.lock().as_mut() {
                batch.message = "Rechecking Wizard…".into();
            }
            if changed && !allowed() {
                // Publish the completed step to the local Support card even
                // when the remote grant has expired during that step.
                self.refresh_toolbox_health().await;
                break;
            }
        }
        format!("Fix All stopped. {ACCESS_DENIED}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_active_batch_can_be_reopened_by_its_owner_only() {
        struct NoopSink;
        impl crate::UiSink for NoopSink {
            fn emit(&self, _: &str, _: Value) {}
            fn restart(&self) -> ! {
                unreachable!()
            }
        }
        let client = Arc::new(crate::control_client::ControlClient::new().unwrap());
        let mesh = Mesh::new(client, Arc::new(NoopSink));
        *mesh.toolbox.fix_all.lock() = Some(FixAll {
            owner: "owner".into(),
            id: "original".into(),
            message: "Running a check…".into(),
            runs: vec!["job".into()],
            finished: None,
        });
        let reopened = mesh.fix_all_status("owner");
        assert_eq!(reopened["id"], "original");
        assert_eq!(reopened["runs"], json!(["job"]));
        assert_eq!(
            mesh.start_fix_all("owner-abcde", "retry").unwrap(),
            reopened
        );
        assert_eq!(mesh.fix_all_status("other"), Value::Null);
        assert!(mesh.start_fix_all("other", "other-request").is_err());
    }

    #[test]
    fn successful_repair_unlocks_its_check_without_repeating_the_repair() {
        let check = FixStep {
            tool: "sfc",
            repair: false,
            recheck: Some("sfc"),
        };
        let repair = FixStep {
            tool: "dism",
            repair: true,
            recheck: Some("sfc"),
        };
        let mut attempts = Attempts::default();
        assert!(attempts.needed(&check));
        attempts.tools(check.repair).insert(check.tool);
        attempts.tools(repair.repair).insert(repair.tool);
        attempts.completed(&repair, false);
        assert!(!attempts.needed(&check));
        attempts.completed(&repair, true);
        assert!(attempts.needed(&check));
        assert!(!attempts.needed(&repair));
    }
}

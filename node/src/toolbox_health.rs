//! Small, device-local health snapshots for the Toolbox wizard. Scans still
//! run through Toolbox jobs and keep their normal progress and permissions.
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tokio::sync::Mutex;

#[cfg(windows)]
#[path = "toolbox_health/events.rs"]
pub(crate) mod events;
#[path = "toolbox_health/resources.rs"]
mod resources;
#[cfg(windows)]
#[path = "toolbox_health/security.rs"]
mod security;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
enum State {
    Passed,
    Attention,
    Issue,
    Unknown,
}

#[derive(Clone, Serialize)]
pub(crate) struct Check {
    id: &'static str,
    title: &'static str,
    state: State,
    // Keep "unknown" on the wire for viewers that predate this distinction.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    unsupported: bool,
    summary: String,
    checked_at: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    last_update_at: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    action: Option<Action>,
    #[serde(skip_serializing_if = "Option::is_none")]
    fix: Option<Action>,
    #[serde(skip_serializing_if = "Option::is_none")]
    meter: Option<CheckMeter>,
    #[cfg(windows)]
    #[serde(skip_serializing_if = "Vec::is_empty")]
    graphics: Vec<crate::gpu_diagnostics::GpuObservation>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    details: Vec<CheckDetail>,
}

#[derive(Clone, Serialize)]
struct CheckDetail {
    label: &'static str,
    value: String,
    state: State,
}

#[derive(Clone, Serialize)]
struct CheckMeter {
    percent: f64,
    label: &'static str,
}

#[derive(Clone, Copy, Serialize)]
struct Action {
    tool: &'static str,
    label: &'static str,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    automatic: bool,
}

impl Check {
    fn new(
        id: &'static str,
        title: &'static str,
        state: State,
        summary: impl Into<String>,
    ) -> Self {
        Self {
            id,
            title,
            state,
            unsupported: false,
            summary: summary.into(),
            checked_at: None,
            last_update_at: None,
            action: None,
            fix: None,
            meter: None,
            #[cfg(windows)]
            graphics: Vec::new(),
            details: Vec::new(),
        }
    }

    fn action(mut self, tool: &'static str, label: &'static str) -> Self {
        self.action = Some(Action {
            tool,
            label,
            automatic: false,
        });
        self
    }

    fn meter(mut self, percent: f64, label: &'static str) -> Self {
        self.meter = Some(CheckMeter { percent, label });
        self
    }

    #[cfg(any(windows, test))]
    fn recheck(mut self, tool: &'static str, automatic: bool) -> Self {
        self.action = Some(Action {
            tool,
            label: "Recheck",
            automatic,
        });
        self
    }
}

#[derive(Default)]
pub(crate) struct Health {
    refresh: Mutex<()>,
    snapshot: parking_lot::Mutex<Option<Snapshot>>,
}

struct Snapshot {
    at: Instant,
    checks: Vec<Check>,
    dirty: bool,
}

pub(crate) struct FixStep {
    pub tool: &'static str,
    pub repair: bool,
    pub recheck: Option<&'static str>,
}

impl Check {
    pub(crate) fn automatic_steps(&self) -> impl Iterator<Item = FixStep> + '_ {
        [(self.fix, true), (self.action, false)]
            .into_iter()
            .filter_map(|(action, repair)| {
                let action = action.filter(|action| action.automatic && self.needs_review())?;
                Some(FixStep {
                    tool: action.tool,
                    repair,
                    recheck: self.action.map(|action| action.tool),
                })
            })
    }

    pub(crate) fn needs_review(&self) -> bool {
        self.state != State::Passed && !(self.state == State::Unknown && self.unsupported)
    }
}

impl Health {
    pub(crate) fn cached(&self) -> Vec<Check> {
        self.snapshot
            .lock()
            .as_ref()
            .map_or_else(Vec::new, |snapshot| snapshot.checks.clone())
    }

    pub(crate) async fn snapshot(&self) -> (Vec<Check>, bool) {
        // Coalesce health reads from more than one console on the same device.
        let _refresh = self.refresh.lock().await;
        if let Some(snapshot) = &*self.snapshot.lock() {
            if !snapshot.dirty && snapshot.at.elapsed() < Duration::from_secs(3) {
                return (snapshot.checks.clone(), false);
            }
        }
        let (mut checks, space, resources) =
            tokio::join!(platform_checks(), storage(), resources::checks());
        checks.push(space);
        checks.extend(resources);
        *self.snapshot.lock() = Some(Snapshot {
            at: Instant::now(),
            checks: checks.clone(),
            dirty: false,
        });
        (checks, true)
    }

    /// Returns whether this run invalidated the cached Wizard snapshot.
    pub(crate) async fn record(
        &self,
        tool: &str,
        started_at: u64,
        result: &super::ResultSummary,
    ) -> bool {
        let Some(outcome) = result
            .exit_code
            .and_then(|code| scan_outcome(tool, code, &result.output))
        else {
            return false;
        };
        let record = Scan {
            started_at,
            finished_at: now(),
            outcome,
        };
        let _refresh = self.refresh.lock().await;
        if let Err(error) = tokio::task::spawn_blocking({
            let tool = tool.to_owned();
            move || save_scan(&tool, record)
        })
        .await
        .unwrap_or_else(|error| Err(std::io::Error::other(error)))
        {
            tracing::warn!(%error, "could not save Toolbox check result");
        }
        if let Some(snapshot) = self.snapshot.lock().as_mut() {
            snapshot.dirty = true;
        }
        true
    }
}

async fn platform_checks() -> Vec<Check> {
    #[cfg(windows)]
    {
        let (history, native, graphics, security) = tokio::join!(
            async {
                tokio::task::spawn_blocking(read_history)
                    .await
                    .unwrap_or_default()
            },
            windows_evidence(),
            async {
                tokio::task::spawn_blocking(crate::gpu_diagnostics::snapshot)
                    .await
                    .ok()
            },
            async {
                tokio::time::timeout(
                    Duration::from_secs(4),
                    tokio::task::spawn_blocking(security::read_categories),
                )
                .await
                .ok()
                .and_then(Result::ok)
                .unwrap_or_default()
            },
        );
        let security = security::check(security, native.defender_active_threats);
        let mut checks = Vec::from(windows_checks(history, native));
        checks.extend(graphics.as_deref().and_then(graphics_check));
        checks.push(security);
        checks
    }
    #[cfg(target_os = "linux")]
    if super::catalog(false)
        .iter()
        .any(|tool| tool.id == "linux_failed_services")
    {
        return vec![linux_services().await];
    }
    #[cfg(not(windows))]
    Vec::new()
}

pub(crate) fn conflicts(active: &str, requested: &str) -> bool {
    matches!(
        (active, requested),
        ("sfc" | "dism", "sfc" | "dism") | ("chkdsk", "chkdsk")
    )
}

pub(crate) fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

pub(crate) fn can_run_elevated() -> bool {
    #[cfg(windows)]
    return crate::win_privilege::current_posture().integrity
        >= crate::win_privilege::Integrity::High;
    #[cfg(not(windows))]
    false
}

async fn storage() -> Check {
    let measured = tokio::task::spawn_blocking(|| {
        #[cfg(windows)]
        let path = super::windows::system_directory();
        #[cfg(target_os = "macos")]
        let path = if std::path::Path::new("/System/Volumes/Data").is_dir() {
            PathBuf::from("/System/Volumes/Data")
        } else {
            PathBuf::from("/")
        };
        #[cfg(not(any(windows, target_os = "macos")))]
        let path = PathBuf::from("/");
        fs2::statvfs(path).ok()
    })
    .await
    .ok()
    .flatten();
    let measured = measured.filter(|info| info.total_space() > 0);
    let mut check = if let Some(info) = &measured {
        let total = info.total_space();
        let free = info.available_space().min(total);
        let summary = format!(
            "{:.1} GiB available of {:.1} GiB.",
            free as f64 / STORAGE_GIB as f64,
            total as f64 / STORAGE_GIB as f64
        );
        Check::new(
            "storage",
            "System storage",
            storage_state(total, free),
            summary,
        )
        .meter(100.0 * (total - free) as f64 / total as f64, "used")
    } else {
        Check::new(
            "storage",
            "System storage",
            State::Unknown,
            "Free space could not be measured.",
        )
    };
    check.checked_at = measured.map(|_| now());
    #[cfg(windows)]
    {
        check.fix = Some(Action {
            tool: "disk_cleanup",
            label: "Open Disk Cleanup",
            automatic: false,
        });
    }
    #[cfg(target_os = "linux")]
    {
        check = check.action("linux_disk_space", "Inspect volumes");
    }
    check
}

const STORAGE_GIB: u64 = 1024 * 1024 * 1024;

fn storage_state(total: u64, free: u64) -> State {
    // Also check the absolute reserve so a large volume with plenty of free
    // space does not raise an alert solely because its percentage is low.
    if free < STORAGE_GIB || (free < 50 * STORAGE_GIB && free.saturating_mul(10) < total) {
        State::Attention
    } else {
        State::Passed
    }
}

#[cfg(target_os = "linux")]
async fn linux_services() -> Check {
    let output = super::Output::default();
    let read = tokio::time::timeout(
        Duration::from_secs(4),
        super::run("linux_failed_services", false, &output),
    )
    .await;
    let mut check = match read {
        Ok(Ok(result)) if result.success => {
            let count = output
                .snapshot()
                .lines()
                .filter(|line| !line.trim().is_empty())
                .count();
            let summary = match count {
                0 => "No failed systemd services.".into(),
                1 => "1 systemd service has failed.".into(),
                count => format!("{count} systemd services have failed."),
            };
            let mut check = Check::new(
                "services",
                "System services",
                if count == 0 {
                    State::Passed
                } else {
                    State::Issue
                },
                summary,
            );
            check.checked_at = Some(now());
            check
        }
        _ => Check::new(
            "services",
            "System services",
            State::Unknown,
            "Could not read systemd status.",
        ),
    };
    check = check.action("linux_failed_services", "View services");
    check
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
enum Outcome {
    Clean,
    Repaired,
    Issues,
    Inconclusive,
}

#[derive(Clone, Copy, Deserialize, Serialize)]
struct Scan {
    started_at: u64,
    finished_at: u64,
    outcome: Outcome,
}

#[derive(Default, Deserialize, Serialize)]
struct History {
    sfc: Option<Scan>,
    chkdsk: Option<Scan>,
}

fn history_path() -> Option<PathBuf> {
    Some(allmystuff_protocol::myownmesh_state_dir()?.join("allmystuff-toolbox-health.json"))
}

fn read_history() -> History {
    history_path().map_or_else(History::default, |path| crate::persist::load_json(&path))
}

fn save_scan(tool: &str, record: Scan) -> std::io::Result<()> {
    let path = history_path().ok_or_else(|| std::io::Error::other("no node state directory"))?;
    let mut history = read_history();
    match tool {
        "sfc" => history.sfc = Some(record),
        "chkdsk" => history.chkdsk = Some(record),
        _ => return Ok(()),
    }
    crate::persist::write_atomic(&path, &serde_json::to_vec(&history)?)
}

fn scan_outcome(tool: &str, code: i32, output: &str) -> Option<Outcome> {
    match tool {
        "chkdsk" => Some(match code {
            0 => Outcome::Clean,
            1 => Outcome::Repaired,
            // CHKDSK uses code 2 for several different outcomes.
            2 => Outcome::Inconclusive,
            _ => Outcome::Issues,
        }),
        "sfc" => {
            let text = output.to_ascii_lowercase();
            Some(
                if text.contains("unable to fix some") || text.contains("unable to repair some") {
                    Outcome::Issues
                } else if code != 0 {
                    Outcome::Inconclusive
                } else if text.contains("did not find any integrity violations") {
                    Outcome::Clean
                } else if text.contains("successfully repaired them") {
                    Outcome::Repaired
                } else {
                    Outcome::Inconclusive
                },
            )
        }
        _ => None,
    }
}

pub(super) fn run_succeeded(tool: &str, code: Option<i32>, output: &str, fallback: bool) -> bool {
    match code.and_then(|code| scan_outcome(tool, code, output)) {
        Some(Outcome::Clean | Outcome::Repaired) => true,
        Some(Outcome::Issues) => false,
        _ => fallback,
    }
}

#[cfg(any(windows, test))]
#[derive(Default, Deserialize)]
struct WindowsEvidence {
    update_history_read: bool,
    last_update_at: Option<u64>,
    reboot_required: Option<bool>,
    sfc: Option<Scan>,
    #[cfg(windows)]
    defender_active_threats: Option<u32>,
}

#[cfg(windows)]
async fn windows_evidence() -> WindowsEvidence {
    read_windows_json(
        include_str!("toolbox_health_windows.ps1"),
        Duration::from_secs(7),
    )
    .await
    .unwrap_or_default()
}

#[cfg(windows)]
async fn read_windows_json<T: serde::de::DeserializeOwned>(
    script: &str,
    timeout: Duration,
) -> Option<T> {
    use windows_sys::Win32::System::Threading::CREATE_NO_WINDOW;

    let mut command = tokio::process::Command::new(
        super::windows::system_directory().join("WindowsPowerShell/v1.0/powershell.exe"),
    );
    command
        .args([
            "-NoLogo",
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            script,
        ])
        .creation_flags(CREATE_NO_WINDOW)
        .kill_on_drop(true);
    match tokio::time::timeout(timeout, command.output()).await {
        Ok(Ok(output)) if output.status.success() => serde_json::from_slice(&output.stdout).ok(),
        _ => None,
    }
}

#[cfg(any(windows, test))]
fn windows_checks(history: History, native: WindowsEvidence) -> [Check; 3] {
    let sfc = match (history.sfc, native.sfc) {
        (Some(known), Some(external))
            if external.finished_at >= known.started_at
                && (known.outcome == Outcome::Inconclusive
                    || external.finished_at > known.finished_at) =>
        {
            Some(external)
        }
        (known, external) => known.or(external),
    };
    let update = native.last_update_at;
    let (state, message) = match sfc {
        Some(scan) if update.is_some_and(|updated| scan.started_at <= updated) => (
            State::Attention,
            "Run a scan after the latest Windows update.",
        ),
        Some(Scan {
            outcome: Outcome::Issues,
            ..
        }) => (State::Issue, "Some system files could not be repaired."),
        Some(Scan {
            outcome: Outcome::Inconclusive,
            ..
        }) => (
            State::Attention,
            "The last scan did not confirm that system files are healthy.",
        ),
        Some(_) if native.reboot_required == Some(true) => (
            State::Attention,
            "Windows Update is waiting for a restart. Recheck system files afterward.",
        ),
        Some(_) if !native.update_history_read => (
            State::Attention,
            "A scan finished, but Windows Update history is unavailable.",
        ),
        Some(Scan {
            outcome: Outcome::Repaired,
            ..
        }) => (
            State::Passed,
            "System File Checker repaired the files it found.",
        ),
        Some(_) => (State::Passed, "No integrity violations found."),
        None => (
            State::Attention,
            "No completed scan was found. Check the protected Windows system files.",
        ),
    };
    let servicing_ready = native.reboot_required != Some(true);
    let automatic_sfc = servicing_ready
        && (state == State::Issue
            || sfc.is_none_or(|scan| {
                scan.outcome == Outcome::Inconclusive
                    || update.is_some_and(|updated| scan.started_at <= updated)
            }));
    let mut files = Check::new("system_files", "System File Checker", state, message)
        .recheck("sfc", automatic_sfc);
    files.checked_at = sfc.map(|scan| scan.finished_at);
    files.last_update_at = update;
    if state == State::Issue {
        files.fix = Some(Action {
            tool: "dism",
            label: "Repair Windows image",
            automatic: servicing_ready,
        });
    }

    let (state, summary) = match history.chkdsk.map(|scan| scan.outcome) {
        Some(Outcome::Clean) => (
            State::Passed,
            "The online system drive scan found no errors.",
        ),
        Some(Outcome::Repaired) => (State::Passed, "The last online scan repaired drive errors."),
        Some(Outcome::Issues) => (
            State::Issue,
            "The online scan could not check or repair the drive.",
        ),
        Some(Outcome::Inconclusive) => (
            State::Attention,
            "Review the last scan output or run it again.",
        ),
        None => (
            State::Attention,
            "No online system drive scan recorded in AllMyStuff.",
        ),
    };
    let mut disk = Check::new("system_drive", "System drive scan", state, summary)
        .recheck("chkdsk", state != State::Passed);
    disk.checked_at = history.chkdsk.map(|scan| scan.finished_at);

    let (state, summary) = match native.reboot_required {
        Some(false) => (
            State::Passed,
            "Windows Update is not waiting for a restart.",
        ),
        Some(true) => (
            State::Attention,
            "Restart Windows to finish installing updates.",
        ),
        None => (
            State::Unknown,
            "Could not read the Windows Update restart status.",
        ),
    };
    let mut restart = Check::new("update_restart", "Windows Update restart", state, summary)
        .action("windows_settings", "Open Settings");
    restart.checked_at = native.reboot_required.map(|_| now());
    [files, disk, restart]
}

#[cfg(windows)]
fn graphics_check(adapters: &[crate::gpu_diagnostics::GpuObservation]) -> Option<Check> {
    let primary = adapters.iter().find(|gpu| gpu.owns_primary_monitor);
    let links = || {
        adapters
            .iter()
            .filter(|gpu| gpu.integrated != Some(true))
            .filter_map(|gpu| {
                let (current, maximum) = gpu.link()?;
                Some((gpu, current, maximum))
            })
    };
    let reduced = links().find(|(_, current, maximum)| current < maximum);
    let link = reduced
        .or_else(|| links().find(|(gpu, _, _)| gpu.owns_primary_monitor))
        .or_else(|| links().next());
    if primary.is_none() && link.is_none() {
        return None;
    }
    let mut facts = Vec::new();
    if let Some(gpu) = primary {
        facts.push(format!("Primary monitor on {}.", gpu.name));
    }
    if let Some((gpu, current, maximum)) = link {
        facts.push(if current < maximum {
            format!(
                "{} negotiates PCIe x{current} of its x{maximum} maximum.",
                gpu.name
            )
        } else if gpu.owns_primary_monitor {
            format!("PCIe x{current}.")
        } else {
            format!("{} negotiates PCIe x{current}.", gpu.name)
        });
    }
    let state = if reduced.is_some() {
        State::Attention
    } else {
        State::Passed
    };
    let mut check = Check::new("graphics", "GPU and display", state, facts.join(" "))
        .action("device_manager", "Inspect hardware");
    check.checked_at = Some(now());
    check.graphics = adapters.to_vec();
    Some(check)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn system_storage_uses_both_free_bytes_and_remaining_percentage() {
        let gib = STORAGE_GIB;
        assert_eq!(storage_state(931 * gib, 23 * gib), State::Attention);
        assert_eq!(storage_state(256 * gib, 20 * gib), State::Attention);
        assert_eq!(storage_state(128 * gib, 20 * gib), State::Passed);
        assert_eq!(storage_state(4_000 * gib, 75 * gib), State::Passed);
        assert_eq!(storage_state(2 * gib, gib / 2), State::Attention);
    }

    #[tokio::test]
    async fn cached_snapshot_is_readable_during_refresh_after_invalidation() {
        let health = Health::default();
        assert!(health.cached().is_empty());
        *health.snapshot.lock() = Some(Snapshot {
            at: Instant::now() - Duration::from_secs(60),
            checks: vec![Check::new("memory", "Memory usage", State::Passed, "OK")],
            dirty: true,
        });
        let _refresh = health.refresh.lock().await;
        assert_eq!(health.cached()[0].id, "memory");
    }

    #[cfg(windows)]
    #[tokio::test]
    #[ignore = "reads the host's live resource and Windows Security counters"]
    async fn reads_native_wizard_health() {
        let (checks, _) = Health::default().snapshot().await;
        for id in ["temperatures", "memory", "disk_io", "windows_security"] {
            let check = checks.iter().find(|check| check.id == id).unwrap();
            println!("{id} {:?}: {}", check.state, check.summary);
            for detail in &check.details {
                println!("  {}: {}", detail.label, detail.value);
            }
            if id == "windows_security" {
                assert_eq!(check.action.unwrap().tool, "windows_security");
                assert!(check.details.iter().all(|detail| {
                    matches!(
                        detail.label,
                        "Antivirus" | "Firewall" | "Defender active threats"
                    )
                }));
            }
        }
        assert!(checks
            .iter()
            .any(|check| check.id == "memory" && check.checked_at.is_some()));
        let storage = checks.iter().find(|check| check.id == "storage").unwrap();
        let cleanup = storage.fix.unwrap();
        assert_eq!(cleanup.tool, "disk_cleanup");
        assert!(!cleanup.automatic);
        if storage.state != State::Unknown {
            let meter = storage.meter.as_ref().unwrap();
            assert_eq!(meter.label, "used");
            assert!((0.0..=100.0).contains(&meter.percent));
        }
    }

    #[cfg(windows)]
    #[test]
    fn graphics_check_reports_reduced_lanes_without_flagging_a_hybrid_display() {
        use crate::gpu_diagnostics::GpuObservation;
        let mut adapters = [
            GpuObservation {
                name: "Integrated graphics".into(),
                integrated: Some(true),
                current_link_width: None,
                maximum_link_width: None,
                owns_primary_monitor: true,
            },
            GpuObservation {
                name: "Discrete graphics".into(),
                integrated: Some(false),
                current_link_width: Some(16),
                maximum_link_width: Some(16),
                owns_primary_monitor: false,
            },
        ];
        let hybrid = graphics_check(&adapters).unwrap();
        assert_eq!(hybrid.state, State::Passed);
        assert!(hybrid
            .summary
            .contains("Primary monitor on Integrated graphics"));
        let details = serde_json::to_value(&hybrid).unwrap();
        assert_eq!(details["graphics"][0]["owns_primary_monitor"], true);
        assert_eq!(details["graphics"][1]["current_link_width"], 16);
        adapters[1].current_link_width = Some(8);
        let reduced = graphics_check(&adapters).unwrap();
        assert_eq!(reduced.state, State::Attention);
        assert!(reduced.summary.contains("PCIe x8 of its x16 maximum"));
        adapters[0].owns_primary_monitor = false;
        adapters[1].current_link_width = None;
        assert!(graphics_check(&adapters).is_none());
    }

    #[test]
    fn a_completed_sfc_scan_must_start_after_the_last_update() {
        let history = || History {
            sfc: Some(Scan {
                started_at: 110,
                finished_at: 130,
                outcome: Outcome::Clean,
            }),
            chkdsk: None,
        };
        let evidence = |at| WindowsEvidence {
            update_history_read: true,
            last_update_at: Some(at),
            ..WindowsEvidence::default()
        };
        assert_eq!(
            windows_checks(history(), evidence(109))[0].state,
            State::Passed
        );
        assert_eq!(
            windows_checks(history(), evidence(120))[0].state,
            State::Attention
        );
        assert_eq!(
            windows_checks(history(), WindowsEvidence::default())[0].state,
            State::Attention
        );
    }

    #[test]
    fn fix_all_offers_servicing_only_when_its_evidence_can_improve() {
        let history = |outcome| History {
            sfc: Some(Scan {
                started_at: 120,
                finished_at: 130,
                outcome,
            }),
            chkdsk: None,
        };
        let evidence = |reboot_required| WindowsEvidence {
            update_history_read: true,
            last_update_at: Some(110),
            reboot_required: Some(reboot_required),
            ..WindowsEvidence::default()
        };

        let [files, disk, restart] = windows_checks(history(Outcome::Issues), evidence(false));
        assert!(files.action.unwrap().automatic);
        assert!(files.fix.unwrap().automatic);
        assert!(disk.action.unwrap().automatic);
        assert!(!restart.action.unwrap().automatic);

        let [files, disk, restart] = windows_checks(history(Outcome::Issues), evidence(true));
        assert!(!files.action.unwrap().automatic);
        assert!(!files.fix.unwrap().automatic);
        assert!(disk.action.unwrap().automatic);
        assert!(!restart.action.unwrap().automatic);

        let [files, ..] = windows_checks(history(Outcome::Clean), WindowsEvidence::default());
        assert_eq!(files.state, State::Attention);
        assert!(!files.action.unwrap().automatic);
    }

    #[test]
    fn sfc_does_not_treat_a_zero_exit_status_as_a_clean_scan() {
        assert_eq!(
            scan_outcome("sfc", 0, "Verification 100% complete."),
            Some(Outcome::Inconclusive)
        );
        assert_eq!(
            scan_outcome(
                "sfc",
                0,
                "Windows Resource Protection did not find any integrity violations."
            ),
            Some(Outcome::Clean)
        );
        assert_eq!(scan_outcome("sfc", 0, "Windows Resource Protection found corrupt files but was unable to fix some of them."), Some(Outcome::Issues));
    }
}

//! Cumulative local counters for the on-demand Performance view.

use std::sync::atomic::{AtomicU64, Ordering};

static MEDIA_SENT: AtomicU64 = AtomicU64::new(0);
static MEDIA_RECEIVED: AtomicU64 = AtomicU64::new(0);

pub(crate) fn media_sent(bytes: usize) {
    MEDIA_SENT.fetch_add(bytes as u64, Ordering::Relaxed);
}

pub(crate) fn media_received(bytes: usize) {
    MEDIA_RECEIVED.fetch_add(bytes as u64, Ordering::Relaxed);
}

#[cfg(any(windows, target_os = "linux", target_os = "macos"))]
mod desktop {
    use std::collections::HashMap;
    use std::sync::OnceLock;
    use std::time::{Duration, Instant};

    use parking_lot::Mutex;
    use serde::Serialize;
    use sysinfo::{MemoryRefreshKind, Pid, ProcessRefreshKind, ProcessesToUpdate, System};

    use super::{Ordering, MEDIA_RECEIVED, MEDIA_SENT};

    const MIN_SAMPLE_INTERVAL: Duration = Duration::from_millis(1500);
    const DISCOVERY_INTERVAL: Duration = Duration::from_secs(10);
    static SAMPLER: OnceLock<Mutex<Sampler>> = OnceLock::new();
    static HOST_PREVIEW: OnceLock<Mutex<HostSampler>> = OnceLock::new();
    static CLOCK: OnceLock<Instant> = OnceLock::new();

    #[derive(Default)]
    struct Sampler {
        system: System,
        targets: HashMap<Pid, (Role, u64)>,
        discovered_at: Option<Instant>,
        sample: Option<(Instant, Sample)>,
    }

    #[derive(Default)]
    struct HostSampler {
        system: System,
        cached: Option<(Instant, HostPreview)>,
    }

    #[derive(Clone, Copy, Serialize)]
    pub(crate) struct HostPreview {
        cpu_percent: f32,
        memory_used: u64,
        memory_total: u64,
        node_pid: u32,
        elapsed_ms: u64,
        media_sent_bytes: u64,
        media_received_bytes: u64,
    }

    fn elapsed_ms() -> u64 {
        CLOCK.get_or_init(Instant::now).elapsed().as_millis() as u64
    }

    pub(crate) fn host_preview() -> HostPreview {
        let mut cache = HOST_PREVIEW
            .get_or_init(|| Mutex::new(HostSampler::default()))
            .lock();
        let HostSampler { system, cached } = &mut *cache;
        let now = Instant::now();
        if let Some((at, result)) = cached {
            if now.duration_since(*at) < Duration::from_secs(25) {
                return *result;
            }
        } else {
            // Global CPU percent needs two counter reads. Seed the first
            // thumbnail on the blocking worker without a second UI request.
            system.refresh_cpu_usage();
            std::thread::sleep(sysinfo::MINIMUM_CPU_UPDATE_INTERVAL);
        }
        system.refresh_cpu_usage();
        system.refresh_memory_specifics(MemoryRefreshKind::nothing().with_ram());
        let result = HostPreview {
            cpu_percent: system.global_cpu_usage(),
            memory_used: system
                .total_memory()
                .saturating_sub(system.available_memory()),
            memory_total: system.total_memory(),
            node_pid: std::process::id(),
            elapsed_ms: elapsed_ms(),
            media_sent_bytes: MEDIA_SENT.load(Ordering::Relaxed),
            media_received_bytes: MEDIA_RECEIVED.load(Ordering::Relaxed),
        };
        *cached = Some((now, result));
        result
    }

    #[derive(Clone, Copy, PartialEq, Eq, Serialize)]
    #[serde(rename_all = "snake_case")]
    enum Role {
        AmsDesktop,
        AmsNode,
        AmsTools,
        MeshDesktop,
        MeshDaemon,
    }

    #[derive(Clone, Serialize)]
    struct ProcessCounters {
        pid: u32,
        started_at: u64,
        role: Role,
        cpu_ms: u64,
        memory_bytes: u64,
        read_bytes: u64,
        written_bytes: u64,
    }

    #[derive(Clone, Serialize)]
    pub(crate) struct Sample {
        elapsed_ms: u64,
        node_pid: u32,
        logical_cpus: usize,
        total_memory_bytes: u64,
        available_memory_bytes: u64,
        process_io_includes_network: bool,
        processes: Vec<ProcessCounters>,
        media_sent_bytes: u64,
        media_received_bytes: u64,
    }

    fn role_for(name: &str) -> Option<Role> {
        match name {
            "allmystuff-gui" => Some(Role::AmsDesktop),
            // On Linux /proc may expose just the 15-character comm name.
            "allmystuff-serve" | "allmystuff-serv" => Some(Role::AmsNode),
            "allmystuff" | "amst" => Some(Role::AmsTools),
            "myownmesh-gui" => Some(Role::MeshDesktop),
            "myownmesh" | "myownmesh-diag" => Some(Role::MeshDaemon),
            _ => None,
        }
    }

    fn desktop_helper(name: &str) -> bool {
        matches!(
            name,
            "msedgewebview2"
                | "webkitwebprocess"
                | "webkitnetworkprocess"
                | "webkitnetworkpr"
                | "webkitgpuprocess"
        )
    }

    fn discover(system: &System, node: Pid) -> HashMap<Pid, Role> {
        let mut roles = HashMap::new();
        let mut helpers = HashMap::new();
        for (pid, process) in system.processes() {
            let name = process.name().to_string_lossy().to_ascii_lowercase();
            let name = name.strip_suffix(".exe").unwrap_or(&name);
            if *pid == node {
                roles.insert(*pid, Role::AmsNode);
            } else if let Some(role) = role_for(name) {
                roles.insert(*pid, role);
            } else if let Some(parent) = process.parent().filter(|_| desktop_helper(name)) {
                helpers.insert(*pid, parent);
            }
        }

        for pid in helpers.keys() {
            let mut current = *pid;
            // Follow only identifiable webview helpers and a known app root.
            // The bound also covers stale or reused parent IDs.
            for _ in 0..helpers.len() {
                let Some(parent) = helpers.get(&current) else {
                    break;
                };
                if let Some(role @ (Role::AmsDesktop | Role::MeshDesktop)) = roles.get(parent) {
                    roles.insert(*pid, *role);
                    break;
                }
                current = *parent;
            }
        }
        roles
    }

    pub(crate) fn sample() -> Sample {
        let mut sampler = SAMPLER
            .get_or_init(|| Mutex::new(Sampler::default()))
            .lock();
        let now = Instant::now();
        if let Some((sampled_at, sample)) = &sampler.sample {
            if now.duration_since(*sampled_at) < MIN_SAMPLE_INTERVAL {
                return sample.clone();
            }
        }

        let node_pid = std::process::id();
        let discovery = ProcessRefreshKind::nothing().without_tasks();
        if sampler
            .discovered_at
            .is_none_or(|at| now.duration_since(at) >= DISCOVERY_INTERVAL)
        {
            // Keep the broad OS process snapshot short-lived. Between these
            // passes, refresh only the applications reported by Performance.
            let mut listing = System::new();
            listing.refresh_processes_specifics(ProcessesToUpdate::All, true, discovery);
            sampler.targets = discover(&listing, Pid::from_u32(node_pid))
                .into_iter()
                .filter_map(|(pid, role)| Some((pid, (role, listing.process(pid)?.start_time()))))
                .collect();
            sampler.system = System::new();
            sampler.discovered_at = Some(now);
        }
        let pids: Vec<_> = sampler.targets.keys().copied().collect();
        sampler.system.refresh_processes_specifics(
            ProcessesToUpdate::Some(&pids),
            true,
            discovery.with_cpu().with_memory().with_disk_usage(),
        );
        sampler
            .system
            .refresh_memory_specifics(MemoryRefreshKind::nothing().with_ram());
        let mut processes: Vec<_> = sampler
            .targets
            .iter()
            .filter_map(|(&pid, &(role, started_at))| {
                let process = sampler.system.process(pid)?;
                if process.start_time() != started_at {
                    return None;
                }
                let disk = process.disk_usage();
                Some(ProcessCounters {
                    pid: pid.as_u32(),
                    started_at,
                    role,
                    cpu_ms: process.accumulated_cpu_time(),
                    memory_bytes: process.memory(),
                    read_bytes: disk.total_read_bytes,
                    written_bytes: disk.total_written_bytes,
                })
            })
            .collect();
        processes.sort_unstable_by_key(|process| process.pid);
        let sample = Sample {
            elapsed_ms: elapsed_ms(),
            node_pid,
            logical_cpus: std::thread::available_parallelism().map_or(1, usize::from),
            total_memory_bytes: sampler.system.total_memory(),
            available_memory_bytes: sampler.system.available_memory(),
            process_io_includes_network: cfg!(windows),
            processes,
            media_sent_bytes: MEDIA_SENT.load(Ordering::Relaxed),
            media_received_bytes: MEDIA_RECEIVED.load(Ordering::Relaxed),
        };
        sampler.sample = Some((now, sample.clone()));
        sample
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn samples_the_local_process_and_reuses_the_recent_reading() {
            let first = sample();
            let second = sample();
            let own = first
                .processes
                .iter()
                .find(|process| process.pid == std::process::id())
                .expect("current node process is discoverable");
            assert!(own.role == Role::AmsNode);
            assert!(own.memory_bytes > 0);
            assert!(first.logical_cpus > 0);
            assert_eq!(second.elapsed_ms, first.elapsed_ms);
        }
    }
}

#[cfg(any(windows, target_os = "linux", target_os = "macos"))]
pub(crate) use desktop::{host_preview, sample};

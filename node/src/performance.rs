//! Cumulative local counters for the Performance views.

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
    use std::ffi::OsString;
    use std::sync::OnceLock;
    use std::time::{Duration, Instant};

    use parking_lot::Mutex;
    use serde::Serialize;
    use sysinfo::{
        Disk, DiskRefreshKind, Disks, MemoryRefreshKind, Networks, Pid, ProcessRefreshKind,
        ProcessesToUpdate, System,
    };

    use super::{Ordering, MEDIA_RECEIVED, MEDIA_SENT};

    const MIN_SAMPLE_INTERVAL: Duration = Duration::from_millis(400);
    const DISCOVERY_INTERVAL: Duration = Duration::from_secs(10);
    const STORAGE_INTERVAL: Duration = Duration::from_secs(60);
    static SAMPLER: OnceLock<Mutex<Sampler>> = OnceLock::new();
    static FLEETFILES_USAGE: OnceLock<Mutex<Option<FleetfilesUsage>>> = OnceLock::new();
    static STORAGE_SCAN: Mutex<()> = parking_lot::const_mutex(());
    static CLOCK: OnceLock<Instant> = OnceLock::new();

    #[derive(Default)]
    struct Sampler {
        system: System,
        host: HostSampler,
        gpu: crate::gpu_performance::Sampler,
        targets: HashMap<Pid, (Role, u64)>,
        discovered_at: Option<Instant>,
        sample: Option<(Instant, Sample)>,
        io: Option<IoReading>,
    }

    #[derive(Default)]
    struct HostSampler {
        system: System,
        networks: Networks,
        sampled_at: Option<Instant>,
    }

    #[derive(Clone, Serialize)]
    struct HostUsage {
        cpu_percent: Option<f32>,
        memory_used_bytes: Option<u64>,
        memory_total_bytes: u64,
        network_bytes_per_second: Option<f64>,
    }

    impl HostSampler {
        fn sample(&mut self) -> HostUsage {
            let now = Instant::now();
            let previous = self.sampled_at.replace(now);
            // Keep these counters separate from the per-process system, which
            // is rebuilt during process discovery.
            self.system.refresh_cpu_usage();
            self.system
                .refresh_memory_specifics(MemoryRefreshKind::nothing().with_ram());
            self.networks.refresh(true);
            let total = self.system.total_memory();
            let traffic = previous.map(|at| {
                let seconds = now.duration_since(at).as_secs_f64();
                self.networks
                    .iter()
                    .filter(|(name, _)| name.as_str() != "lo" && name.as_str() != "lo0")
                    .map(|(_, data)| (data.received() as f64 + data.transmitted() as f64) / seconds)
                    .sum()
            });
            HostUsage {
                cpu_percent: previous.map(|_| self.system.global_cpu_usage()),
                memory_used_bytes: (total > 0)
                    .then(|| total.saturating_sub(self.system.available_memory())),
                memory_total_bytes: total,
                network_bytes_per_second: traffic,
            }
        }
    }

    #[derive(Clone, Copy)]
    struct FleetfilesUsage {
        at: Instant,
        usage: FleetfilesStorage,
    }

    #[derive(Clone, Copy, Default, Serialize)]
    pub(crate) struct FleetfilesStorage {
        total_bytes: Option<u64>,
        pub(crate) allocated_bytes: Option<u64>,
        used_bytes: Option<u64>,
        system_used_bytes: Option<u64>,
        recorded_only: bool,
    }

    fn elapsed_ms() -> u64 {
        CLOCK.get_or_init(Instant::now).elapsed().as_millis() as u64
    }

    pub(crate) fn fleetfiles_usage(
        read: impl FnOnce() -> (Option<u64>, bool),
    ) -> FleetfilesStorage {
        let scan = STORAGE_SCAN.try_lock();
        let cache = FLEETFILES_USAGE.get_or_init(|| Mutex::new(None));
        let cached = *cache.lock();
        if scan.is_none() || cached.is_some_and(|sample| sample.at.elapsed() < STORAGE_INTERVAL) {
            return cached.map(|sample| sample.usage).unwrap_or_default();
        }
        let at = Instant::now();
        let (used_bytes, recorded_only) = read();
        let (total_bytes, system_used_bytes) = local_storage_usage();
        let usage = FleetfilesStorage {
            total_bytes,
            allocated_bytes: None,
            used_bytes,
            system_used_bytes,
            recorded_only,
        };
        *cache.lock() = Some(FleetfilesUsage { at, usage });
        usage
    }

    fn local_storage_usage() -> (Option<u64>, Option<u64>) {
        let mut disks = Disks::new_with_refreshed_list_specifics(DiskRefreshKind::nothing());
        let mut capacities: HashMap<OsString, (u64, u64)> = HashMap::new();
        for disk in disks.list_mut() {
            if disk.is_read_only()
                || !crate::fleetfiles_storage::local_filesystem(
                    &disk.file_system().to_string_lossy(),
                )
            {
                continue;
            }
            if disk.refresh_specifics(DiskRefreshKind::nothing().with_storage()) {
                let capacity = capacities.entry(storage_capacity_key(disk)).or_default();
                *capacity = (*capacity).max((disk.total_space(), disk.available_space()));
            }
        }
        let (total, used) =
            capacities
                .into_values()
                .fold((0_u64, 0_u64), |(total, used), (size, available)| {
                    (
                        total.saturating_add(size),
                        used.saturating_add(size.saturating_sub(available)),
                    )
                });
        ((total > 0).then_some(total), (total > 0).then_some(used))
    }

    #[cfg(windows)]
    fn storage_capacity_key(disk: &Disk) -> OsString {
        use std::os::windows::ffi::{OsStrExt, OsStringExt};
        use windows_sys::Win32::Storage::FileSystem::GetVolumeNameForVolumeMountPointW;

        // A volume can be exposed under a drive letter and one or more mount directories.
        let mut mount: Vec<_> = disk.mount_point().as_os_str().encode_wide().collect();
        if mount.last() != Some(&(b'\\' as u16)) {
            mount.push(b'\\' as u16);
        }
        mount.push(0);
        let mut guid = [0; 64];
        // Both buffers remain valid for the duration of the call. The input is NUL-terminated.
        let ok = unsafe {
            GetVolumeNameForVolumeMountPointW(mount.as_ptr(), guid.as_mut_ptr(), guid.len() as u32)
        };
        if ok != 0 {
            let len = guid
                .iter()
                .position(|&unit| unit == 0)
                .unwrap_or(guid.len());
            return OsString::from_wide(&guid[..len]);
        }
        disk.mount_point().as_os_str().to_owned()
    }

    #[cfg(target_os = "linux")]
    fn storage_capacity_key(disk: &Disk) -> OsString {
        // sysinfo reports the source device, shared by bind mounts and subvolumes.
        disk.name().to_owned()
    }

    #[cfg(target_os = "macos")]
    fn storage_capacity_key(disk: &Disk) -> OsString {
        use std::ffi::CStr;
        use std::os::unix::ffi::{OsStrExt, OsStringExt};

        if disk.file_system() == "apfs" {
            let path = std::ffi::CString::new(disk.mount_point().as_os_str().as_bytes());
            if let Ok(path) = path {
                let mut stat = std::mem::MaybeUninit::<libc::statfs>::uninit();
                // On success statfs initializes the output including the NUL-terminated mount source.
                if unsafe { libc::statfs(path.as_ptr(), stat.as_mut_ptr()) } == 0 {
                    let stat = unsafe { stat.assume_init() };
                    let source = unsafe { CStr::from_ptr(stat.f_mntfromname.as_ptr()) }.to_bytes();
                    // APFS volumes diskNsM share container diskN's space.
                    if let Some(device) = source.strip_prefix(b"/dev/disk") {
                        if let Some(slice) = device.iter().position(|&byte| byte == b's') {
                            return OsString::from_vec(
                                source[..b"/dev/disk".len() + slice].to_vec(),
                            );
                        }
                    }
                }
            }
        }
        disk.mount_point().as_os_str().to_owned()
    }

    #[derive(Clone, Copy, PartialEq, Eq, Serialize)]
    #[serde(rename_all = "snake_case")]
    enum Role {
        AmsDesktop,
        AmsSupport,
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
        #[serde(skip_serializing_if = "Option::is_none")]
        private_resident_bytes: Option<u64>,
    }

    #[cfg(windows)]
    fn process_memory(process: &sysinfo::Process) -> (u64, Option<u64>) {
        use std::mem::size_of;
        use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
        use windows_sys::Win32::System::ProcessStatus::{
            K32GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS, PROCESS_MEMORY_COUNTERS_EX2,
        };
        use windows_sys::Win32::System::Threading::{
            OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION,
        };

        let handle =
            unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, process.pid().as_u32()) };
        if handle.is_null() {
            return (0, None);
        }
        let handle = unsafe { OwnedHandle::from_raw_handle(handle) };
        let size = size_of::<PROCESS_MEMORY_COUNTERS_EX2>() as u32;
        let mut counters = PROCESS_MEMORY_COUNTERS_EX2 {
            cb: size,
            PrivateWorkingSetSize: usize::MAX,
            ..Default::default()
        };
        if unsafe {
            K32GetProcessMemoryInfo(
                handle.as_raw_handle(),
                (&mut counters as *mut PROCESS_MEMORY_COUNTERS_EX2).cast(),
                size,
            )
        } != 0
        {
            // An older implementation may return a shorter counters record.
            let private_resident = (counters.cb >= size
                && counters.PrivateWorkingSetSize != usize::MAX)
                .then_some(counters.PrivateWorkingSetSize as u64);
            return (counters.WorkingSetSize as u64, private_resident);
        }

        // EX2 is available on recent Windows builds. Older releases still
        // report the full working set through the original counter structure.
        let mut counters = PROCESS_MEMORY_COUNTERS {
            cb: size_of::<PROCESS_MEMORY_COUNTERS>() as u32,
            ..Default::default()
        };
        if unsafe { K32GetProcessMemoryInfo(handle.as_raw_handle(), &mut counters, counters.cb) }
            != 0
        {
            (counters.WorkingSetSize as u64, None)
        } else {
            (0, None)
        }
    }

    #[cfg(not(windows))]
    fn process_memory(process: &sysinfo::Process) -> (u64, Option<u64>) {
        (process.memory(), None)
    }

    #[derive(Clone, Copy, Default, Serialize)]
    struct ProcessIo {
        read_bytes_per_second: Option<f64>,
        write_bytes_per_second: Option<f64>,
    }

    struct IoReading {
        at: Instant,
        counters: HashMap<(u32, u64), sysinfo::DiskUsage>,
        rates: ProcessIo,
    }

    impl IoReading {
        fn new(
            at: Instant,
            counters: HashMap<(u32, u64), sysinfo::DiskUsage>,
            previous: Option<&Self>,
        ) -> Self {
            let mut rates = ProcessIo::default();
            if let Some(previous) = previous {
                let seconds = at.duration_since(previous.at).as_secs_f64();
                for (key, after) in &counters {
                    let Some(before) = previous.counters.get(key) else {
                        continue;
                    };
                    if (after.total_read_bytes == 0 && after.total_written_bytes == 0)
                        || (before.total_read_bytes == 0 && before.total_written_bytes == 0)
                    {
                        continue;
                    }
                    if let Some(bytes) = after.total_read_bytes.checked_sub(before.total_read_bytes)
                    {
                        *rates.read_bytes_per_second.get_or_insert(0.0) += bytes as f64 / seconds;
                    }
                    if let Some(bytes) = after
                        .total_written_bytes
                        .checked_sub(before.total_written_bytes)
                    {
                        *rates.write_bytes_per_second.get_or_insert(0.0) += bytes as f64 / seconds;
                    }
                }
            }
            Self {
                at,
                counters,
                rates,
            }
        }
    }

    #[derive(Clone, Serialize)]
    pub(crate) struct Sample {
        elapsed_ms: u64,
        node_pid: u32,
        logical_cpus: usize,
        host: HostUsage,
        gpu: crate::gpu_performance::Sample,
        process_io_includes_network: bool,
        process_io: ProcessIo,
        processes: Vec<ProcessCounters>,
        media_sent_bytes: u64,
        media_received_bytes: u64,
    }

    fn role_for(name: &str) -> Option<Role> {
        match name {
            "allmystuff-gui" => Some(Role::AmsDesktop),
            "cec-support" => Some(Role::AmsSupport),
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
                | "webkitwebproces"
                | "webkitnetworkprocess"
                | "webkitnetworkpr"
                | "webkitgpuprocess"
                | "webkitgpuproces"
                | "com.apple.webkit.webcontent"
                | "com.apple.webkit.networking"
                | "com.apple.webkit.gpu"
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
                if let Some(role @ (Role::AmsDesktop | Role::AmsSupport | Role::MeshDesktop)) =
                    roles.get(parent)
                {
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
        let refresh_io = sampler
            .io
            .as_ref()
            .is_none_or(|io| now.duration_since(io.at) >= STORAGE_INTERVAL);
        let mut refresh = discovery.with_cpu();
        #[cfg(not(windows))]
        {
            refresh = refresh.with_memory();
        }
        if refresh_io {
            refresh = refresh.with_disk_usage();
        }
        sampler
            .system
            .refresh_processes_specifics(ProcessesToUpdate::Some(&pids), true, refresh);
        let mut io_counters = HashMap::new();
        let mut processes: Vec<_> = sampler
            .targets
            .iter()
            .filter_map(|(&pid, &(role, started_at))| {
                let process = sampler.system.process(pid)?;
                if process.start_time() != started_at {
                    return None;
                }
                if refresh_io {
                    io_counters.insert((pid.as_u32(), started_at), process.disk_usage());
                }
                let (memory_bytes, private_resident_bytes) = process_memory(process);
                Some(ProcessCounters {
                    pid: pid.as_u32(),
                    started_at,
                    role,
                    cpu_ms: process.accumulated_cpu_time(),
                    memory_bytes,
                    private_resident_bytes,
                })
            })
            .collect();
        processes.sort_unstable_by_key(|process| process.pid);
        if refresh_io {
            sampler.io = Some(IoReading::new(now, io_counters, sampler.io.as_ref()));
        }
        let host = sampler.host.sample();
        let gpu = sampler.gpu.sample(
            now,
            &processes
                .iter()
                .map(|p| (p.pid, p.started_at))
                .collect::<Vec<_>>(),
        );
        let sample = Sample {
            elapsed_ms: elapsed_ms(),
            node_pid,
            logical_cpus: std::thread::available_parallelism().map_or(1, usize::from),
            host,
            gpu,
            process_io_includes_network: cfg!(windows),
            process_io: sampler.io.as_ref().map(|io| io.rates).unwrap_or_default(),
            processes,
            media_sent_bytes: MEDIA_SENT.load(Ordering::Relaxed),
            media_received_bytes: MEDIA_RECEIVED.load(Ordering::Relaxed),
        };
        // A cold GPU probe may take longer than the cache interval.
        sampler.sample = Some((Instant::now(), sample.clone()));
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
            assert!(first.host.memory_total_bytes > 0);
            assert!(first.host.memory_used_bytes.is_some());
            assert_eq!(second.elapsed_ms, first.elapsed_ms);
        }

        #[test]
        fn io_rates_compare_matching_processes_over_the_storage_interval() {
            let counts = |read, written| sysinfo::DiskUsage {
                total_read_bytes: read,
                total_written_bytes: written,
                ..Default::default()
            };
            let start = Instant::now();
            let first = IoReading::new(
                start,
                HashMap::from([((10, 1), counts(500, 1000)), ((11, 1), counts(100, 400))]),
                None,
            );
            let next = IoReading::new(
                start + STORAGE_INTERVAL,
                HashMap::from([((10, 1), counts(1100, 4000)), ((11, 2), counts(6000, 9000))]),
                Some(&first),
            );
            assert_eq!(first.rates.read_bytes_per_second, None);
            assert_eq!(next.rates.read_bytes_per_second, Some(10.0));
            assert_eq!(next.rates.write_bytes_per_second, Some(50.0));
        }
    }
}

#[cfg(any(windows, target_os = "linux", target_os = "macos"))]
pub(crate) use desktop::{fleetfiles_usage, sample};

use std::collections::{BTreeMap, HashMap};
use std::ffi::{c_char, c_int, c_uint, c_void, CStr};
use std::fs;
use std::path::PathBuf;
use std::time::{Duration, Instant};

use super::{percent_from_time, Adapter, Engine, Sample};

#[derive(Default)]
pub(crate) struct Sampler {
    drm: BTreeMap<(String, u64), Client>,
    sampled_at: Option<Instant>,
    devices: Vec<(String, PathBuf)>,
    discovered_at: Option<Instant>,
    nvml: Option<Nvml>,
}

struct Client {
    owner: (u32, u64),
    engines: HashMap<String, (u64, u64)>,
}

impl Sampler {
    pub(crate) fn sample(&mut self, now: Instant, targets: &[(u32, u64)]) -> Sample {
        if self
            .discovered_at
            .is_none_or(|at| now.duration_since(at) >= Duration::from_secs(60))
        {
            self.devices = amd_devices();
            if self.nvml.is_none() {
                self.nvml = Nvml::open();
            }
            self.discovered_at = Some(now);
        }
        let clients = drm_clients(targets);
        let mut sample = Sample::default();
        for (id, busy) in &self.devices {
            if let Some(percent) = fs::read_to_string(busy)
                .ok()
                .and_then(|text| text.trim().parse::<u8>().ok().filter(|&value| value <= 100))
            {
                sample.adapters.push(Adapter {
                    id: id.clone(),
                    name: format!("AMD GPU · {id}"),
                    percent: f64::from(percent),
                    engine: None,
                });
            }
        }
        if let Some(nvidia) = &mut self.nvml {
            nvidia.sample(&mut sample, targets);
        }
        if let Some(previous_at) = self.sampled_at.replace(now) {
            let seconds = now.duration_since(previous_at).as_secs_f64();
            for ((adapter, id), client) in &clients {
                let Some(previous) = self.drm.get(&(adapter.clone(), *id)) else {
                    continue;
                };
                if previous.owner != client.owner {
                    continue;
                }
                for (engine, &(busy_ns, capacity)) in &client.engines {
                    let Some(&(before, _)) = previous.engines.get(engine) else {
                        continue;
                    };
                    if let Some(percent) = percent_from_time(busy_ns, before, seconds, capacity) {
                        sample
                            .processes
                            .entry(client.owner.0)
                            .or_default()
                            .push(Engine {
                                id: format!("{adapter}/{engine}"),
                                name: engine.clone(),
                                percent,
                            });
                    }
                }
            }
        }
        self.drm = clients;
        sample
    }
}

fn amd_devices() -> Vec<(String, PathBuf)> {
    let Ok(entries) = fs::read_dir("/sys/class/drm") else {
        return Vec::new();
    };
    let mut devices: Vec<_> = entries
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name().into_string().ok()?;
            let index = name.strip_prefix("card")?.parse::<u32>().ok()?;
            let device = entry.path().join("device");
            let busy = device.join("gpu_busy_percent");
            busy.exists().then_some((index, name, busy))
        })
        .collect();
    devices.sort_unstable_by_key(|(index, _, _)| *index);
    devices
        .into_iter()
        .map(|(_, name, busy)| (name, busy))
        .collect()
}

fn drm_clients(targets: &[(u32, u64)]) -> BTreeMap<(String, u64), Client> {
    let mut clients = BTreeMap::new();
    for &owner in targets {
        let root = PathBuf::from(format!("/proc/{}", owner.0));
        let Ok(fds) = fs::read_dir(root.join("fd")) else {
            continue;
        };
        for fd in fds.flatten() {
            if !fs::read_link(fd.path()).is_ok_and(|path| path.starts_with("/dev/dri")) {
                continue;
            }
            let Ok(info) = fs::read_to_string(root.join("fdinfo").join(fd.file_name())) else {
                continue;
            };
            if let Some((device, id, engines)) = parse_fdinfo(&info) {
                // Duplicate and inherited descriptors account for one DRM
                // client. The caller supplies the tracked PIDs in stable order.
                clients
                    .entry((device, id))
                    .or_insert(Client { owner, engines });
            }
        }
    }
    clients
}

fn parse_fdinfo(info: &str) -> Option<(String, u64, HashMap<String, (u64, u64)>)> {
    let fields: HashMap<_, _> = info
        .lines()
        .filter_map(|line| line.split_once(':'))
        .map(|(key, value)| (key, value.trim()))
        .collect();
    let driver = *fields.get("drm-driver")?;
    // NVIDIA's NVML samples cover its own GPU/process counters.
    if driver == "nvidia-drm" || driver == "nvidia" {
        return None;
    }
    let device = fields.get("drm-pdev").copied().unwrap_or(driver);
    let id = fields.get("drm-client-id")?.parse().ok()?;
    let engines = fields
        .iter()
        .filter_map(|(key, value)| {
            let name = key.strip_prefix("drm-engine-")?;
            if name.starts_with("capacity-") {
                return None;
            }
            let time = value.strip_suffix(" ns")?.trim().parse().ok()?;
            let capacity = fields
                .get(format!("drm-engine-capacity-{name}").as_str())
                .and_then(|n| n.parse().ok())
                .unwrap_or(1);
            Some((name.to_owned(), (time, capacity)))
        })
        .collect();
    Some((device.to_owned(), id, engines))
}

type Device = *mut c_void;
type Count = unsafe extern "C" fn(*mut c_uint) -> c_int;
type Handle = unsafe extern "C" fn(c_uint, *mut Device) -> c_int;
type Name = unsafe extern "C" fn(Device, *mut c_char, c_uint) -> c_int;
type Utilization = unsafe extern "C" fn(Device, *mut UtilizationRates) -> c_int;
type ProcessUtilization = unsafe extern "C" fn(Device, *mut ProcessRate, *mut c_uint, u64) -> c_int;

#[repr(C)]
#[derive(Default)]
struct UtilizationRates {
    gpu: c_uint,
    memory: c_uint,
}

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct ProcessRate {
    pid: c_uint,
    timestamp: u64,
    compute: c_uint,
    memory: c_uint,
    encode: c_uint,
    decode: c_uint,
}

struct Nvml {
    _library: libloading::Library,
    count: Count,
    handle: Handle,
    name: Name,
    utilization: Utilization,
    process_utilization: Option<ProcessUtilization>,
    process_cursors: HashMap<u32, u64>,
    shutdown: unsafe extern "C" fn() -> c_int,
}

impl Nvml {
    fn open() -> Option<Self> {
        // SAFETY: These are the documented NVML ABI signatures. Store the
        // library beside the function pointers to keep it loaded.
        unsafe {
            let library = libloading::Library::new("libnvidia-ml.so.1").ok()?;
            let init = *library
                .get::<unsafe extern "C" fn() -> c_int>(b"nvmlInit_v2\0")
                .ok()?;
            let shutdown = *library.get(b"nvmlShutdown\0").ok()?;
            let count = *library.get(b"nvmlDeviceGetCount_v2\0").ok()?;
            let handle = *library.get(b"nvmlDeviceGetHandleByIndex_v2\0").ok()?;
            let name = *library.get(b"nvmlDeviceGetName\0").ok()?;
            let utilization = *library.get(b"nvmlDeviceGetUtilizationRates\0").ok()?;
            let process_utilization = library
                .get::<ProcessUtilization>(b"nvmlDeviceGetProcessUtilization\0")
                .ok()
                .map(|symbol| *symbol);
            (init() == 0).then(|| Self {
                _library: library,
                count,
                handle,
                name,
                utilization,
                process_utilization,
                process_cursors: HashMap::new(),
                shutdown,
            })
        }
    }

    fn sample(&mut self, sample: &mut Sample, targets: &[(u32, u64)]) {
        // SAFETY: Each output is a writable C scalar, struct, or buffer of
        // the given size. Handles are supplied by the initialized library.
        unsafe {
            let mut count = 0;
            if (self.count)(&mut count) != 0 {
                return;
            }
            for index in 0..count.min(32) {
                let mut handle = std::ptr::null_mut();
                let mut usage = UtilizationRates::default();
                if (self.handle)(index, &mut handle) != 0
                    || handle.is_null()
                    || (self.utilization)(handle, &mut usage) != 0
                    || usage.gpu > 100
                {
                    continue;
                }
                let mut name = [0 as c_char; 96];
                let name = if (self.name)(handle, name.as_mut_ptr(), name.len() as u32) == 0 {
                    name[95] = 0;
                    CStr::from_ptr(name.as_ptr()).to_string_lossy().into_owned()
                } else {
                    format!("NVIDIA GPU {index}")
                };
                let id = format!("nvidia/{index}");
                self.sample_processes(sample, handle, index, &id, targets);
                sample.adapters.push(Adapter {
                    id,
                    name,
                    percent: usage.gpu.into(),
                    engine: None,
                });
            }
        }
    }

    fn sample_processes(
        &mut self,
        sample: &mut Sample,
        device: Device,
        index: u32,
        id: &str,
        targets: &[(u32, u64)],
    ) {
        let Some(read) = self.process_utilization else {
            return;
        };
        // Use the driver's clock so a sample is read only once, independently
        // of the OS wall clock and its adjustments.
        let since = self.process_cursors.get(&index).copied().unwrap_or(0);
        let mut count = 0;
        // SAFETY: Null is the documented size probe, then the buffer is
        // allocated to the requested size. The Device is live for both calls.
        let status = unsafe { read(device, std::ptr::null_mut(), &mut count, since) };
        const INSUFFICIENT_SIZE: c_int = 7;
        if !matches!(status, 0 | INSUFFICIENT_SIZE) || !(1..=8192).contains(&count) {
            return;
        }
        let mut rates = vec![ProcessRate::default(); count as usize];
        if unsafe { read(device, rates.as_mut_ptr(), &mut count, since) } != 0 {
            return;
        }
        rates.truncate(count as usize);
        let Some(latest) = rates.iter().map(|rate| rate.timestamp).max() else {
            return;
        };
        self.process_cursors.insert(index, latest);
        if since == 0 {
            return;
        }
        for &(pid, _) in targets {
            let rate = rates
                .iter()
                .filter(|rate| rate.pid == pid && rate.timestamp > since)
                .max_by_key(|rate| rate.timestamp);
            if let Some(rate) = rate {
                sample.processes.entry(pid).or_default().extend(
                    [
                        ("3D / compute", rate.compute),
                        ("Video encode", rate.encode),
                        ("Video decode", rate.decode),
                    ]
                    .into_iter()
                    .filter(|(_, value)| *value <= 100)
                    .map(|(name, value)| Engine {
                        id: format!("{id}/{name}"),
                        name: name.to_owned(),
                        percent: value.into(),
                    }),
                );
            }
        }
    }
}

impl Drop for Nvml {
    fn drop(&mut self) {
        // SAFETY: Each successful initialization owns one shutdown call.
        unsafe { (self.shutdown)() };
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_drm_time_and_capacity_without_treating_capacity_as_an_engine() {
        let (_, id, engines) = parse_fdinfo(
            "drm-driver:\ti915\ndrm-pdev:\t0000:00:02.0\ndrm-client-id:\t6\n\
             drm-engine-video:\t1500000000 ns\ndrm-engine-capacity-video:\t2\n",
        )
        .unwrap();
        assert_eq!(id, 6);
        assert_eq!(engines.len(), 1);
        assert_eq!(engines["video"], (1_500_000_000, 2));
        assert_eq!(
            percent_from_time(1_500_000_000, 500_000_000, 2.0, 2),
            Some(25.0)
        );
        assert_eq!(percent_from_time(0, 500_000_000, 2.0, 2), None);
    }
}

use std::sync::LazyLock;
use std::time::{Duration, Instant};

use parking_lot::Mutex;
use serde::Serialize;

#[cfg(windows)]
mod windows_storage;

const FAST_CACHE: Duration = Duration::from_millis(400);
const DISCOVERY_CACHE: Duration = Duration::from_secs(30);

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Kind {
    CpuPackage,
    Cpu,
    Gpu,
    Storage,
    Memory,
    Other,
}

#[derive(Clone, Serialize)]
pub(crate) struct Temperature {
    label: String,
    pub(crate) celsius: f32,
    pub(crate) kind: Kind,
    source: &'static str,
}

type Snapshot = (Instant, Vec<Temperature>);

#[derive(Default)]
struct Sampler {
    fast: Option<Snapshot>,
    slow: Option<Snapshot>,
    #[cfg(not(windows))]
    components: sysinfo::Components,
}

static SENSORS: LazyLock<Mutex<Sampler>> = LazyLock::new(|| Mutex::new(Sampler::default()));

fn due(sample: &Option<Snapshot>, interval: Duration) -> bool {
    sample
        .as_ref()
        .is_none_or(|(when, _)| when.elapsed() >= interval)
}

fn readings(sample: &Option<Snapshot>) -> &[Temperature] {
    sample.as_ref().map_or(&[], |(_, readings)| readings)
}

#[cfg(not(windows))]
fn is_fast(kind: Kind) -> bool {
    matches!(kind, Kind::Cpu | Kind::CpuPackage | Kind::Gpu)
}

pub(crate) fn sample(refresh_cpu: bool) -> Vec<Temperature> {
    // Both Performance windows use this cache. Slower discovery and storage
    // queries stay off the CPU/GPU refresh path.
    let mut sampler = SENSORS.lock();
    #[cfg(windows)]
    if refresh_cpu || due(&sampler.fast, FAST_CACHE) {
        sampler.fast = Some((Instant::now(), windows_fast_temperatures()));
    }
    if due(&sampler.slow, DISCOVERY_CACHE) {
        let slow = sampler.discover();
        sampler.slow = Some((Instant::now(), slow));
    }
    #[cfg(not(windows))]
    if refresh_cpu || due(&sampler.fast, FAST_CACHE) {
        let fast = sampler.refresh_components();
        sampler.fast = Some((Instant::now(), fast));
    }
    let fast = readings(&sampler.fast);
    let has_package = fast.iter().any(|r| r.kind == Kind::CpuPackage);
    let mut all = fast.to_vec();
    all.extend(
        readings(&sampler.slow)
            .iter()
            .filter(|sensor| !(has_package && matches!(sensor.kind, Kind::Cpu | Kind::CpuPackage)))
            .cloned(),
    );
    all.sort_by(|a, b| a.label.cmp(&b.label));
    all
}

#[cfg(not(windows))]
const SYSTEM_SOURCE: &str = if cfg!(target_os = "macos") {
    "macOS SMC"
} else {
    "Linux hwmon"
};

fn reading(label: String, celsius: f32, source: &'static str) -> Option<Temperature> {
    (celsius != 0.0 && (-40.0..=150.0).contains(&celsius)).then(|| Temperature {
        kind: kind(&label),
        label,
        celsius,
        source,
    })
}

#[cfg(not(windows))]
impl Sampler {
    fn discover(&mut self) -> Vec<Temperature> {
        self.components.refresh(true);
        self.components
            .iter()
            .filter_map(|sensor| {
                (!is_fast(kind(sensor.label())))
                    .then(|| {
                        reading(
                            sensor.label().to_owned(),
                            sensor.temperature()?,
                            SYSTEM_SOURCE,
                        )
                    })
                    .flatten()
            })
            .collect()
    }

    fn refresh_components(&mut self) -> Vec<Temperature> {
        let sensors: Vec<_> = self
            .components
            .iter_mut()
            .filter_map(|sensor| {
                if !is_fast(kind(sensor.label())) {
                    return None;
                }
                sensor.refresh();
                reading(
                    sensor.label().to_owned(),
                    sensor.temperature()?,
                    SYSTEM_SOURCE,
                )
            })
            .collect();
        #[cfg(target_os = "linux")]
        if !sensors.iter().any(|r| r.kind == Kind::CpuPackage) {
            let has_cpu = sensors.iter().any(|r| r.kind == Kind::Cpu);
            return sensors
                .into_iter()
                .chain(
                    linux_cpu_zones()
                        .into_iter()
                        .filter(|zone| !has_cpu || zone.kind == Kind::CpuPackage),
                )
                .collect();
        }
        sensors
    }
}

#[cfg(target_os = "linux")]
fn linux_cpu_zones() -> Vec<Temperature> {
    use std::fs;
    fs::read_dir("/sys/class/thermal")
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| {
            if !entry
                .file_name()
                .to_string_lossy()
                .starts_with("thermal_zone")
            {
                return None;
            }
            let path = entry.path();
            let sensor_type = fs::read_to_string(path.join("type")).ok()?;
            let label = match sensor_type.trim() {
                "x86_pkg_temp" => "CPU package",
                "cpu_thermal" | "cpu-thermal" => "CPU thermal zone",
                _ => return None,
            };
            let millicelsius = fs::read_to_string(path.join("temp"))
                .ok()?
                .trim()
                .parse::<i32>()
                .ok()?;
            reading(
                label.into(),
                millicelsius as f32 / 1000.0,
                "Linux thermal zone",
            )
        })
        .collect()
}

#[cfg(windows)]
impl Sampler {
    fn discover(&mut self) -> Vec<Temperature> {
        let mut result = windows_storage::sample();
        let fast = readings(&self.fast);
        let has_kind = |kind| fast.iter().chain(&result).any(|sensor| sensor.kind == kind);
        let fallback: Vec<_> = allmystuff_inventory::windows_hardware_temperatures()
            .into_iter()
            .filter_map(|(id, model, sensor)| {
                let kind = hardware_monitor_kind(&id, &sensor.label)?;
                match kind {
                    Kind::Cpu | Kind::CpuPackage if has_kind(Kind::CpuPackage) => return None,
                    Kind::Gpu | Kind::Storage if has_kind(kind) => {
                        // A driver may cover one device and miss another.
                        let model = model.as_deref()?;
                        if fast.iter().chain(&result).any(|r| {
                            r.kind == kind && r.label.trim().eq_ignore_ascii_case(model.trim())
                        }) {
                            return None;
                        }
                    }
                    _ => {}
                }
                let label = match model {
                    Some(model) => format!("{model} · {}", sensor.label),
                    None => sensor.label,
                };
                let mut row = reading(label, sensor.celsius, "LibreHardwareMonitor")?;
                row.kind = kind;
                Some(row)
            })
            .collect();
        result.extend(fallback);
        // Keep firmware and board zones available under their real names.
        result.extend(
            allmystuff_inventory::temps()
                .into_iter()
                .filter_map(|sensor| {
                    reading(sensor.label, sensor.celsius, "Windows system sensor")
                }),
        );
        result
    }
}

#[cfg(windows)]
fn hardware_monitor_kind(identifier: &str, label: &str) -> Option<Kind> {
    let device = identifier.split('/').nth(1)?;
    Some(match device {
        "intelcpu" | "amdcpu" => {
            if kind(label) == Kind::CpuPackage {
                Kind::CpuPackage
            } else {
                Kind::Cpu
            }
        }
        "gpu-nvidia" | "gpu-amd" | "gpu-intel" => Kind::Gpu,
        "hdd" | "nvme" | "sata" => Kind::Storage,
        "ram" | "memory" => Kind::Memory,
        _ => return None,
    })
}

#[cfg(windows)]
fn windows_fast_temperatures() -> Vec<Temperature> {
    let mut readings = windows_gpu_temperatures();
    if let Some(celsius) = crate::pawnio::package_temperature() {
        readings.push(Temperature {
            label: "CPU package".into(),
            celsius,
            kind: Kind::CpuPackage,
            source: "PawnIO",
        });
    }
    readings
}

fn kind(label: &str) -> Kind {
    let label = label.to_ascii_lowercase();
    if label.contains("package id")
        || label.starts_with("cpu package")
        || label.starts_with("x86_pkg_temp")
    {
        Kind::CpuPackage
    } else if [
        "coretemp",
        "k10temp",
        "zenpower",
        "cpu",
        "peci cpu",
        "x86_pkg_temp",
    ]
    .iter()
    .any(|prefix| label.starts_with(prefix))
    {
        Kind::Cpu
    } else if ["gpu", "amdgpu", "nvidia", "nouveau", "i915 ", "xe "]
        .iter()
        .any(|prefix| label.starts_with(prefix))
    {
        Kind::Gpu
    } else if ["nvme", "drivetemp", "ssd", "nand"]
        .iter()
        .any(|prefix| label.starts_with(prefix))
    {
        Kind::Storage
    } else if [
        "spd5118",
        "jc42",
        "dimm",
        "memory module",
        "memory proximity",
    ]
    .iter()
    .any(|prefix| label.starts_with(prefix))
    {
        Kind::Memory
    } else {
        Kind::Other
    }
}

#[cfg(windows)]
fn windows_gpu_temperatures() -> Vec<Temperature> {
    use std::{mem::size_of, ptr};
    use windows::Wdk::Graphics::Direct3D::{
        D3DKMTCloseAdapter, D3DKMTOpenAdapterFromLuid, D3DKMTQueryAdapterInfo,
        D3DKMT_ADAPTER_PERFDATA, D3DKMT_CLOSEADAPTER, D3DKMT_OPENADAPTERFROMLUID,
        D3DKMT_QUERYADAPTERINFO, KMTQAITYPE_ADAPTERPERFDATA,
    };
    use windows::Win32::Graphics::Dxgi::{
        CreateDXGIFactory1, IDXGIFactory1, DXGI_ADAPTER_FLAG_SOFTWARE,
    };

    // SAFETY: DXGI returns owned references. Each GDI adapter handle is closed
    // immediately after the read, and the output buffer lives until it returns.
    unsafe {
        let Ok(factory) = CreateDXGIFactory1::<IDXGIFactory1>() else {
            return Vec::new();
        };
        (0..32)
            .map_while(|idx| factory.EnumAdapters1(idx).ok())
            .filter_map(|adapter| {
                let desc = adapter.GetDesc1().ok()?;
                if desc.Flags & DXGI_ADAPTER_FLAG_SOFTWARE.0 as u32 != 0 {
                    return None;
                }
                let mut open = D3DKMT_OPENADAPTERFROMLUID {
                    AdapterLuid: desc.AdapterLuid,
                    hAdapter: 0,
                };
                if !D3DKMTOpenAdapterFromLuid(&mut open).is_ok() {
                    return None;
                }
                let mut data = D3DKMT_ADAPTER_PERFDATA::default();
                let status = D3DKMTQueryAdapterInfo(&mut D3DKMT_QUERYADAPTERINFO {
                    hAdapter: open.hAdapter,
                    Type: KMTQAITYPE_ADAPTERPERFDATA,
                    pPrivateDriverData: ptr::from_mut(&mut data).cast(),
                    PrivateDriverDataSize: size_of::<D3DKMT_ADAPTER_PERFDATA>() as u32,
                });
                let _ = D3DKMTCloseAdapter(&D3DKMT_CLOSEADAPTER {
                    hAdapter: open.hAdapter,
                });
                if !status.is_ok() || !(1..=1500).contains(&data.Temperature) {
                    return None;
                }
                Some(Temperature {
                    label: String::from_utf16_lossy(&desc.Description)
                        .trim_end_matches('\0')
                        .to_owned(),
                    celsius: data.Temperature as f32 / 10.0,
                    kind: Kind::Gpu,
                    source: "Windows graphics driver",
                })
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_zone_or_proximity_sensor_is_not_a_cpu_package() {
        assert!(kind(r"ACPI\ThermalZone\TZ00_0") == Kind::Other);
        assert!(kind("CPU Proximity") == Kind::Cpu);
        assert!(kind("coretemp Package id 0") == Kind::CpuPackage);
        assert!(kind("nvme Composite") == Kind::Storage);
        assert!(kind("spd5118 temp1") == Kind::Memory);
    }
}

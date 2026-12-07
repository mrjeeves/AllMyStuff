use std::sync::LazyLock;
use std::time::{Duration, Instant};

use parking_lot::Mutex;
use serde::Serialize;

const INTERVAL: Duration = Duration::from_secs(60);

#[derive(Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
enum Kind {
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
    celsius: f32,
    kind: Kind,
}

type Snapshot = (Instant, Vec<Temperature>);
static LAST_SAMPLE: LazyLock<Mutex<Option<Snapshot>>> = LazyLock::new(|| Mutex::new(None));

pub(crate) fn sample(_refresh_cpu: bool) -> Vec<Temperature> {
    // This runs on a blocking worker dedicated to this request. Sharing the
    // cache avoids duplicate probes when both dashboard windows are visible.
    let mut cached = LAST_SAMPLE.lock();
    if let Some((at, readings)) = cached.as_mut() {
        if at.elapsed() < INTERVAL {
            #[cfg(windows)]
            if _refresh_cpu {
                add_windows_cpu_package(readings);
            }
            return readings.clone();
        }
    }
    let mut readings = allmystuff_inventory::temps()
        .into_iter()
        .map(|sensor| Temperature {
            kind: kind(&sensor.label),
            label: sensor.label,
            celsius: sensor.celsius,
        })
        .collect::<Vec<_>>();
    #[cfg(windows)]
    {
        readings.extend(windows_gpu_temperatures());
        add_windows_cpu_package(&mut readings);
    }
    readings.sort_by(|a, b| a.label.cmp(&b.label));
    *cached = Some((Instant::now(), readings.clone()));
    readings
}

#[cfg(windows)]
fn add_windows_cpu_package(readings: &mut Vec<Temperature>) {
    readings.retain(|sensor| sensor.kind != Kind::CpuPackage);
    if let Some(celsius) = crate::pawnio::package_temperature() {
        readings.push(Temperature {
            label: "CPU package".into(),
            celsius,
            kind: Kind::CpuPackage,
        });
        readings.sort_by(|a, b| a.label.cmp(&b.label));
    }
}

fn kind(label: &str) -> Kind {
    let label = label.to_ascii_lowercase();
    if label.contains("package id") || label.starts_with("cpu package") {
        Kind::CpuPackage
    } else if ["coretemp", "k10temp", "cpu", "peci cpu"]
        .iter()
        .any(|prefix| label.starts_with(prefix))
    {
        Kind::Cpu
    } else if ["gpu", "amdgpu", "nvidia", "nouveau"]
        .iter()
        .any(|prefix| label.starts_with(prefix))
    {
        Kind::Gpu
    } else if ["nvme", "drivetemp", "ssd", "nand"]
        .iter()
        .any(|prefix| label.starts_with(prefix))
    {
        Kind::Storage
    } else if ["spd5118", "jc42", "dimm", "memory module"]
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

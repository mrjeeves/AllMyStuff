//! On-demand Windows GPU wiring diagnostics, based on the CECSupport probe.
//! Keep hardware facts separate from the inventory scan and from GPU utilization.
use parking_lot::Mutex;
use serde_json::{json, Value};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};

#[derive(Debug)]
pub(crate) struct GpuObservation {
    pub(crate) name: String,
    pub(crate) integrated: Option<bool>,
    pub(crate) current_link_width: Option<u32>,
    pub(crate) maximum_link_width: Option<u32>,
    pub(crate) owns_primary_monitor: bool,
}

impl GpuObservation {
    pub(crate) fn link(&self) -> Option<(u32, u32)> {
        self.current_link_width.zip(self.maximum_link_width)
    }
}

// The Support card and Wizard often ask at the same time. One short cache
// keeps them in agreement without doing graphics work on the sampling loop.
pub(crate) fn snapshot() -> Arc<[GpuObservation]> {
    static LATEST: Mutex<Option<(Instant, Arc<[GpuObservation]>)>> = Mutex::new(None);
    let mut latest = LATEST.lock();
    if let Some((at, values)) = &*latest {
        if at.elapsed() < Duration::from_secs(2) {
            return values.clone();
        }
    }
    let values: Arc<[GpuObservation]> = collect().unwrap_or_default().into();
    *latest = Some((Instant::now(), values.clone()));
    values
}

pub(crate) fn augment_specs(gpus: &mut [Value], observations: &[GpuObservation]) {
    let primary = observations.iter().find(|gpu| gpu.owns_primary_monitor);
    let names: Vec<_> = gpus
        .iter()
        .map(|gpu| normalized_name(gpu["name"].as_str().unwrap_or_default()))
        .collect();
    for (gpu, name) in gpus.iter_mut().zip(&names) {
        let mut matching = observations
            .iter()
            .filter(|adapter| normalized_name(&adapter.name) == *name);
        let Some(adapter) = matching.next() else {
            continue;
        };
        if name.is_empty()
            || matching.next().is_some()
            || names.iter().filter(|candidate| *candidate == name).count() != 1
        {
            continue;
        }
        gpu["kind"] = json!(match adapter.integrated {
            Some(true) => "integrated",
            Some(false) => "discrete",
            None => "unknown",
        });
        gpu["link_width"] = json!(adapter.current_link_width);
        gpu["max_link_width"] = json!(adapter.maximum_link_width);
        gpu["primary_monitor"] = json!(primary.map(|_| adapter.owns_primary_monitor));
        gpu["primary_monitor_adapter"] = json!(primary.map(|adapter| &adapter.name));
    }
}

fn normalized_name(name: &str) -> String {
    name.chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .map(|c| c.to_ascii_lowercase())
        .collect()
}

use std::ffi::c_void;
use std::mem::size_of;
use windows::core::{s, w, Interface, GUID, HRESULT, PCWSTR};
use windows::Win32::Devices::DeviceAndDriverInstallation::{
    SetupDiDestroyDeviceInfoList, SetupDiEnumDeviceInfo, SetupDiGetClassDevsW,
    SetupDiGetDevicePropertyW, DIGCF_PRESENT, GUID_DEVCLASS_DISPLAY, HDEVINFO, SP_DEVINFO_DATA,
};
use windows::Win32::Devices::Properties::{
    DEVPKEY_Device_HardwareIds, DEVPROPTYPE, DEVPROP_TYPE_STRING_LIST, DEVPROP_TYPE_UINT32,
};
use windows::Win32::Foundation::{FreeLibrary, DEVPROPKEY};
use windows::Win32::Graphics::DXCore::{IDXCoreAdapter, IDXCoreAdapterFactory, IsIntegrated};
use windows::Win32::Graphics::Dxgi::{
    CreateDXGIFactory1, IDXGIFactory1, DXGI_ADAPTER_FLAG_SOFTWARE,
};
use windows::Win32::Graphics::Gdi::{GetMonitorInfoW, MONITORINFO};
use windows::Win32::System::LibraryLoader::{
    GetProcAddress, LoadLibraryExW, LOAD_LIBRARY_SEARCH_SYSTEM32,
};
use windows::Win32::UI::WindowsAndMessaging::MONITORINFOF_PRIMARY;

// PCI device properties from pciprop.h. They are intentionally declared
// here because the generated windows-rs constants currently live behind
// an unrelated Wi-Fi feature gate. The GUID/PIDs are Microsoft's stable
// device-property contract.
const PCI_DEVICE_PROPERTY_GUID: GUID = GUID::from_u128(0x3ab22e31_8264_4b4e_9af5_a8d2d8e33e62);
const DEVPKEY_PCI_CURRENT_LINK_WIDTH: DEVPROPKEY = DEVPROPKEY {
    fmtid: PCI_DEVICE_PROPERTY_GUID,
    pid: 10,
};
const DEVPKEY_PCI_MAX_LINK_WIDTH: DEVPROPKEY = DEVPROPKEY {
    fmtid: PCI_DEVICE_PROPERTY_GUID,
    pid: 12,
};

#[derive(Clone, Debug)]
struct PciDisplayDevice {
    vendor_id: u32,
    device_id: u32,
    subsystem_id: Option<u32>,
    current_link_width: Option<u32>,
    maximum_link_width: Option<u32>,
}

fn collect() -> Result<Vec<GpuObservation>, String> {
    // DXCore is available on supported Windows 10/11 versions. Failure is
    // not fatal: DXGI can still enumerate adapters, but their type remains
    // unknown and the UI therefore stays neutral.
    let dxcore = dxcore_factory();
    let pci_devices = enumerate_pci_display_devices().unwrap_or_default();
    let factory = unsafe { CreateDXGIFactory1::<IDXGIFactory1>() }
        .map_err(|error| format!("DXGI factory: {error}"))?;
    let mut result = Vec::new();

    for adapter_index in 0..32 {
        let Ok(adapter) = (unsafe { factory.EnumAdapters1(adapter_index) }) else {
            break;
        };
        let Ok(description) = (unsafe { adapter.GetDesc1() }) else {
            continue;
        };
        if description.Flags & DXGI_ADAPTER_FLAG_SOFTWARE.0 as u32 != 0 {
            continue;
        }

        let integrated = dxcore.as_ref().and_then(|factory| unsafe {
            factory
                .GetAdapterByLuid::<IDXCoreAdapter>(&description.AdapterLuid)
                .ok()
                .and_then(|adapter| dxcore_bool(&adapter, IsIntegrated))
        });
        let owns_primary_monitor = adapter_owns_primary_monitor(&adapter);
        let pci = matching_pci_device(
            description.VendorId,
            description.DeviceId,
            description.SubSysId,
            &pci_devices,
        );

        result.push(GpuObservation {
            name: utf16_string(&description.Description),
            integrated,
            current_link_width: pci.and_then(|device| device.current_link_width),
            maximum_link_width: pci.and_then(|device| device.maximum_link_width),
            owns_primary_monitor,
        });
    }

    Ok(result)
}

fn dxcore_factory() -> Option<IDXCoreAdapterFactory> {
    type CreateFactory = unsafe extern "system" fn(*const GUID, *mut *mut c_void) -> HRESULT;
    static CREATE: OnceLock<Option<CreateFactory>> = OnceLock::new();
    let create = CREATE
        .get_or_init(|| unsafe {
            // Keep the optional system DLL loaded for the lifetime of its COM objects.
            let library =
                LoadLibraryExW(w!("dxcore.dll"), None, LOAD_LIBRARY_SEARCH_SYSTEM32).ok()?;
            let Some(symbol) = GetProcAddress(library, s!("DXCoreCreateAdapterFactory")) else {
                let _ = FreeLibrary(library);
                return None;
            };
            Some(std::mem::transmute::<_, CreateFactory>(symbol))
        })
        .as_ref()?;
    let mut factory = std::ptr::null_mut();
    unsafe {
        create(&IDXCoreAdapterFactory::IID, &mut factory)
            .ok()
            .ok()?;
        (!factory.is_null()).then(|| IDXCoreAdapterFactory::from_raw(factory))
    }
}

unsafe fn dxcore_bool(
    adapter: &IDXCoreAdapter,
    property: windows::Win32::Graphics::DXCore::DXCoreAdapterProperty,
) -> Option<bool> {
    if !unsafe { adapter.IsPropertySupported(property) } {
        return None;
    }
    let mut value = 0_u8;
    unsafe {
        adapter
            .GetProperty(
                property,
                size_of::<u8>(),
                (&mut value as *mut u8).cast::<c_void>(),
            )
            .ok()?;
    }
    Some(value != 0)
}

fn adapter_owns_primary_monitor(adapter: &windows::Win32::Graphics::Dxgi::IDXGIAdapter1) -> bool {
    for output_index in 0..32 {
        let Ok(output) = (unsafe { adapter.EnumOutputs(output_index) }) else {
            break;
        };
        let Ok(description) = (unsafe { output.GetDesc() }) else {
            continue;
        };
        if !description.AttachedToDesktop.as_bool() {
            continue;
        }
        let mut monitor = MONITORINFO {
            cbSize: size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        if unsafe { GetMonitorInfoW(description.Monitor, &mut monitor) }.as_bool()
            && monitor.dwFlags & MONITORINFOF_PRIMARY != 0
        {
            return true;
        }
    }
    false
}

fn enumerate_pci_display_devices() -> Result<Vec<PciDisplayDevice>, String> {
    let set = unsafe {
        SetupDiGetClassDevsW(
            Some(&GUID_DEVCLASS_DISPLAY),
            PCWSTR::null(),
            None,
            DIGCF_PRESENT,
        )
    }
    .map_err(|error| format!("SetupAPI display set: {error}"))?;
    let _guard = DeviceInfoSet(set);
    let mut devices = Vec::new();

    for index in 0..64 {
        let mut info = SP_DEVINFO_DATA {
            cbSize: size_of::<SP_DEVINFO_DATA>() as u32,
            ..Default::default()
        };
        if unsafe { SetupDiEnumDeviceInfo(set, index, &mut info) }.is_err() {
            break;
        }
        let Some(hardware_ids) =
            device_property(set, &info, &DEVPKEY_Device_HardwareIds).and_then(|(kind, bytes)| {
                (kind == DEVPROP_TYPE_STRING_LIST).then(|| utf16_strings(&bytes))
            })
        else {
            continue;
        };
        let Some((vendor_id, device_id, subsystem_id)) = hardware_ids
            .iter()
            .find_map(|hardware_id| parse_pci_hardware_id(hardware_id))
        else {
            continue;
        };

        devices.push(PciDisplayDevice {
            vendor_id,
            device_id,
            subsystem_id,
            current_link_width: device_u32(set, &info, &DEVPKEY_PCI_CURRENT_LINK_WIDTH),
            maximum_link_width: device_u32(set, &info, &DEVPKEY_PCI_MAX_LINK_WIDTH),
        });
    }

    Ok(devices)
}

struct DeviceInfoSet(HDEVINFO);

impl Drop for DeviceInfoSet {
    fn drop(&mut self) {
        let _ = unsafe { SetupDiDestroyDeviceInfoList(self.0) };
    }
}

fn device_u32(set: HDEVINFO, info: &SP_DEVINFO_DATA, key: &DEVPROPKEY) -> Option<u32> {
    let (kind, bytes) = device_property(set, info, key)?;
    if kind != DEVPROP_TYPE_UINT32 || bytes.len() < size_of::<u32>() {
        return None;
    }
    let width = u32::from_le_bytes(bytes[..4].try_into().ok()?);
    (1..=32).contains(&width).then_some(width)
}

fn device_property(
    set: HDEVINFO,
    info: &SP_DEVINFO_DATA,
    key: &DEVPROPKEY,
) -> Option<(DEVPROPTYPE, Vec<u8>)> {
    let mut kind = DEVPROPTYPE::default();
    let mut required = 0u32;
    let _ = unsafe {
        SetupDiGetDevicePropertyW(set, info, key, &mut kind, None, Some(&mut required), 0)
    };
    if !(1..=4096).contains(&required) {
        return None;
    }

    let mut bytes = vec![0u8; required as usize];
    unsafe {
        SetupDiGetDevicePropertyW(
            set,
            info,
            key,
            &mut kind,
            Some(&mut bytes),
            Some(&mut required),
            0,
        )
        .ok()?;
    }
    bytes.truncate(required as usize);
    Some((kind, bytes))
}

fn matching_pci_device(
    vendor_id: u32,
    device_id: u32,
    subsystem_id: u32,
    devices: &[PciDisplayDevice],
) -> Option<&PciDisplayDevice> {
    let mut matching = devices
        .iter()
        .filter(|device| device.vendor_id == vendor_id && device.device_id == device_id);
    let first = matching.next()?;
    let mut exact = std::iter::once(first)
        .chain(matching.clone())
        .filter(|device| device.subsystem_id == Some(subsystem_id));
    if let Some(first) = exact.next() {
        return exact.next().is_none().then_some(first);
    }
    matching.next().is_none().then_some(first)
}

fn parse_pci_hardware_id(value: &str) -> Option<(u32, u32, Option<u32>)> {
    let uppercase = value.to_ascii_uppercase();
    if !uppercase.starts_with("PCI\\") {
        return None;
    }
    let vendor = hardware_id_hex(&uppercase, "VEN_", 4)?;
    let device = hardware_id_hex(&uppercase, "DEV_", 4)?;
    let subsystem = hardware_id_hex(&uppercase, "SUBSYS_", 8);
    Some((vendor, device, subsystem))
}

fn hardware_id_hex(value: &str, marker: &str, digits: usize) -> Option<u32> {
    let start = value.find(marker)? + marker.len();
    let end = start.checked_add(digits)?;
    u32::from_str_radix(value.get(start..end)?, 16).ok()
}

fn utf16_string(value: &[u16]) -> String {
    String::from_utf16_lossy(&value[..value.iter().position(|c| *c == 0).unwrap_or(value.len())])
        .trim()
        .to_owned()
}

fn utf16_strings(bytes: &[u8]) -> Vec<String> {
    let words: Vec<u16> = bytes
        .chunks_exact(2)
        .map(|pair| u16::from_le_bytes([pair[0], pair[1]]))
        .collect();
    words
        .split(|word| *word == 0)
        .filter(|part| !part.is_empty())
        .map(String::from_utf16_lossy)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore = "requires a signed-in Windows desktop with a graphics adapter"]
    fn reads_the_native_display_setup() {
        let adapters = snapshot();
        assert!(
            adapters
                .iter()
                .any(|gpu| gpu.owns_primary_monitor || gpu.link().is_some()),
            "Windows did not report a primary desktop display or PCIe link"
        );
        for gpu in adapters.iter() {
            println!("{gpu:?}");
        }
    }

    #[test]
    fn specs_keep_pcie_and_primary_display_on_the_matching_adapter() {
        let adapters = [
            GpuObservation {
                name: "Intel Graphics".into(),
                integrated: Some(true),
                current_link_width: None,
                maximum_link_width: None,
                owns_primary_monitor: true,
            },
            GpuObservation {
                name: "NVIDIA GeForce RTX 3090".into(),
                integrated: Some(false),
                current_link_width: Some(8),
                maximum_link_width: Some(16),
                owns_primary_monitor: false,
            },
        ];
        let mut gpus = [
            json!({"name":"NVIDIA GeForce RTX 3090"}),
            json!({"name":"Intel Graphics"}),
        ];
        augment_specs(&mut gpus, &adapters);
        assert_eq!(gpus[0]["link_width"], 8);
        assert_eq!(gpus[0]["max_link_width"], 16);
        assert_eq!(gpus[0]["primary_monitor"], false);
        assert_eq!(gpus[0]["primary_monitor_adapter"], "Intel Graphics");
        assert_eq!(gpus[1]["primary_monitor"], true);

        let mut duplicates = [
            json!({"name":"Intel Graphics"}),
            json!({"name":"Intel Graphics"}),
        ];
        augment_specs(&mut duplicates, &adapters);
        assert!(duplicates
            .iter()
            .all(|gpu| gpu.get("primary_monitor").is_none()));
    }
}

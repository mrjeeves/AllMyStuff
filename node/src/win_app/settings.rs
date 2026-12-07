//! Windows may present Settings in a desktop shell frame. Bind to the
//! Settings app identity, never the Explorer launcher or a localized title.

use std::path::PathBuf;
use windows::Win32::Foundation::{HWND as ShellHwnd, PROPERTYKEY, RPC_E_CHANGED_MODE};
use windows::Win32::System::Com::StructuredStorage::PropVariantToString;
use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_MULTITHREADED};
use windows::Win32::UI::Shell::PropertiesSystem::{IPropertyStore, SHGetPropertyStoreForWindow};
use windows_sys::Win32::Foundation::HWND;
use windows_sys::Win32::UI::WindowsAndMessaging::GetClassNameW;

const SETTINGS_APP_ID: &str =
    "windows.immersivecontrolpanel_cw5n1h2txyewy!microsoft.windows.immersivecontrolpanel";
const APP_USER_MODEL_ID: PROPERTYKEY = PROPERTYKEY {
    fmtid: windows::core::GUID::from_u128(0x9f4c2855_9f79_4b39_a8d0_e1d42de1d5f3),
    pid: 5,
};

enum WindowClass {
    Core,
    ShellFrame,
}

fn class(hwnd: HWND) -> Option<WindowClass> {
    let mut name = [0_u16; 64];
    let len = unsafe { GetClassNameW(hwnd, name.as_mut_ptr(), name.len() as i32) };
    if len <= 0 {
        return None;
    }
    let name = &name[..len as usize];
    if name
        .iter()
        .copied()
        .eq("Windows.UI.Core.CoreWindow".encode_utf16())
    {
        Some(WindowClass::Core)
    } else if name
        .iter()
        .copied()
        .eq("ApplicationFrameWindow".encode_utf16())
    {
        Some(WindowClass::ShellFrame)
    } else {
        None
    }
}

fn is_settings_frame(hwnd: HWND) -> bool {
    // The property store is a COM API. Respect an existing apartment and
    // release our initialization only when this call acquired a reference.
    let init = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
    if init.is_err() && init != RPC_E_CHANGED_MODE {
        return false;
    }
    let matched = (|| -> windows::core::Result<bool> {
        let store: IPropertyStore = unsafe { SHGetPropertyStoreForWindow(ShellHwnd(hwnd))? };
        let value = unsafe { store.GetValue(&APP_USER_MODEL_ID)? };
        let mut id = [0_u16; 256];
        unsafe { PropVariantToString(&value, &mut id)? };
        let length = id.iter().position(|&unit| unit == 0).unwrap_or(id.len());
        Ok(String::from_utf16_lossy(&id[..length]).eq_ignore_ascii_case(SETTINGS_APP_ID))
    })();
    if init.is_ok() {
        unsafe { CoUninitialize() };
    }
    matched.unwrap_or(false)
}

pub(super) fn matches(pid: u32, hwnd: HWND) -> bool {
    let system = crate::toolbox::system_directory();
    if !system.is_absolute() {
        return false;
    }
    let expected: PathBuf = match class(hwnd) {
        Some(WindowClass::Core) => system.join("../ImmersiveControlPanel/SystemSettings.exe"),
        Some(WindowClass::ShellFrame) if is_settings_frame(hwnd) => {
            system.join("ApplicationFrameHost.exe")
        }
        _ => return false,
    };
    super::process_matches(pid, &expected)
}

pub(super) fn still_matches(hwnd: HWND) -> bool {
    match class(hwnd) {
        // The caller already verified that the bound SystemSettings process
        // still owns the handle. Shared shell frames also need their app ID.
        Some(WindowClass::Core) => true,
        Some(WindowClass::ShellFrame) => is_settings_frame(hwnd),
        None => false,
    }
}

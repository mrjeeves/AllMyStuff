//! Windows CPU package temperatures via the installed PawnIO driver.

pub const LICENSE_NOTICES: &str = concat!(
    include_str!("../vendor/pawnio/NOTICE.txt"),
    "\n",
    include_str!("../vendor/pawnio/COPYING"),
);

#[cfg(not(target_arch = "x86_64"))]
pub fn processor_supported() -> bool {
    false
}

#[cfg(target_arch = "x86_64")]
pub fn processor_supported() -> bool {
    use std::arch::x86_64::__cpuid;

    let vendor = __cpuid(0);
    vendor.eax >= 6
        && [vendor.ebx, vendor.edx, vendor.ecx] == [0x756e6547, 0x49656e69, 0x6c65746e]
        && __cpuid(6).eax & (1 << 6) != 0
}

#[cfg(not(target_arch = "x86_64"))]
pub(crate) fn package_temperature() -> Option<f32> {
    None
}

#[cfg(target_arch = "x86_64")]
pub(crate) fn package_temperature() -> Option<f32> {
    use std::{
        ffi::OsString,
        os::windows::ffi::{OsStrExt, OsStringExt},
        path::PathBuf,
        ptr,
    };
    use windows::core::{s, PCSTR, PCWSTR};
    use windows::Win32::Foundation::{CloseHandle, FreeLibrary, HANDLE, HMODULE};
    use windows::Win32::System::Com::CoTaskMemFree;
    use windows::Win32::System::LibraryLoader::{
        GetProcAddress, LoadLibraryExW, LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR,
        LOAD_LIBRARY_SEARCH_SYSTEM32,
    };
    use windows::Win32::UI::Shell::{
        FOLDERID_ProgramFiles, SHGetKnownFolderPath, KNOWN_FOLDER_FLAG,
    };

    type Open = unsafe extern "system" fn(*mut HANDLE) -> i32;
    type Load = unsafe extern "system" fn(HANDLE, *const u8, usize) -> i32;
    type Execute = unsafe extern "system" fn(
        HANDLE,
        PCSTR,
        *const u64,
        usize,
        *mut u64,
        usize,
        *mut usize,
    ) -> i32;

    struct Library(HMODULE);
    impl Drop for Library {
        fn drop(&mut self) {
            let _ = unsafe { FreeLibrary(self.0) };
        }
    }

    struct Device(HANDLE);
    impl Drop for Device {
        fn drop(&mut self) {
            let _ = unsafe { CloseHandle(self.0) };
        }
    }

    if !processor_supported() {
        return None;
    }

    // The official installer uses a fixed directory. Ask Windows for it
    // directly because the sampler can also run in the Always On service.
    // SAFETY: The DLL exports match the PawnIOLib header. Its handle and the
    // driver's handle outlive all synchronous calls and are released in order.
    unsafe {
        let folder =
            SHGetKnownFolderPath(&FOLDERID_ProgramFiles, KNOWN_FOLDER_FLAG(0), None).ok()?;
        let path = OsString::from_wide(folder.as_wide());
        CoTaskMemFree(Some(folder.0.cast()));
        let path = PathBuf::from(path).join("PawnIO").join("PawnIOLib.dll");
        let path: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
        let library = Library(
            LoadLibraryExW(
                PCWSTR(path.as_ptr()),
                None,
                LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32,
            )
            .ok()?,
        );
        let open: Open = std::mem::transmute(GetProcAddress(library.0, s!("pawnio_open"))?);
        let load: Load = std::mem::transmute(GetProcAddress(library.0, s!("pawnio_load"))?);
        let execute: Execute =
            std::mem::transmute(GetProcAddress(library.0, s!("pawnio_execute"))?);

        let mut handle = HANDLE::default();
        if open(&mut handle) < 0 || handle.is_invalid() {
            return None;
        }
        let device = Device(handle);
        let module = include_bytes!("../vendor/pawnio/IntelMSR.bin");
        if load(device.0, module.as_ptr(), module.len()) < 0 {
            return None;
        }
        let read_msr = |register: u64| {
            let mut value = 0;
            let mut written = 0;
            let result = execute(
                device.0,
                s!("ioctl_read_msr"),
                ptr::from_ref(&register),
                1,
                &mut value,
                1,
                &mut written,
            );
            (result >= 0 && written == 1).then_some(value)
        };
        decode_temperature(read_msr(0x1a2)?, read_msr(0x1b1)?)
    }
}

#[cfg(target_arch = "x86_64")]
fn decode_temperature(target: u64, status: u64) -> Option<f32> {
    let limit = ((target >> 16) & 0xff) as i32;
    let delta = ((status >> 16) & 0x7f) as i32;
    (status & (1 << 31) != 0 && (50..=125).contains(&limit)).then_some((limit - delta) as f32)
}

#[cfg(all(test, target_arch = "x86_64"))]
mod tests {
    use super::*;

    #[test]
    fn decodes_valid_package_sensor_only() {
        assert_eq!(
            decode_temperature(100 << 16, (1 << 31) | (65 << 16)),
            Some(35.0)
        );
        assert_eq!(decode_temperature(100 << 16, 65 << 16), None);
        assert_eq!(decode_temperature(0, 1 << 31), None);
    }
}

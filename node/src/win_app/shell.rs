//! Identify the namespace in a Windows shell window. Explorer.exe owns
//! Control Panel and Reliability Monitor as well as unrelated file windows.
use windows::core::Interface;
use windows::Win32::Foundation::RPC_E_CHANGED_MODE;
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_ENABLE_CLOAKING, CLSCTX_LOCAL_SERVER,
    COINIT_MULTITHREADED,
};
use windows::Win32::System::Variant::VARIANT;
use windows::Win32::UI::Shell::{
    Folder2, IShellFolderViewDual, IShellWindows, IWebBrowser2, ShellWindows,
};

const CONTROL_PANEL: &str = "::{26ee0668-a00a-44d7-9371-beb064c98683}";
const CLASSIC_CONTROL_PANEL: &str = "::{21ec2020-3aea-1069-a2dd-08002b30309d}";
const RELIABILITY_VIEW: &str = r"\::{bb64f8a7-bee7-4e1a-ab8d-7d8273f7fdb6}\pagereliabilityview";

#[derive(Clone, Copy)]
pub(super) enum View {
    ControlPanel,
    Reliability,
}

impl View {
    fn allows(self, path: &str, opening: bool) -> bool {
        let path = path.to_ascii_lowercase();
        let Some(tail) = [CONTROL_PANEL, CLASSIC_CONTROL_PANEL]
            .into_iter()
            .find_map(|root| {
                path.strip_prefix(root)
                    .filter(|tail| tail.is_empty() || tail.starts_with('\\'))
            })
        else {
            return false;
        };
        match self {
            Self::ControlPanel if opening => {
                tail.is_empty()
                    || tail.strip_prefix('\\').is_some_and(|item| {
                        !item.is_empty() && item.bytes().all(|byte| byte.is_ascii_digit())
                    })
            }
            Self::ControlPanel => true,
            Self::Reliability => tail.ends_with(RELIABILITY_VIEW),
        }
    }

    pub(super) fn matches(self, window: usize, opening: bool) -> bool {
        // The capture worker is already signed in as the Explorer user.
        // The service also checks from its own threads before sending input.
        match self.read(window, opening) {
            Ok(Some(matches)) => matches,
            _ if crate::win_privilege::current_posture().integrity
                == crate::win_privilege::Integrity::System =>
            {
                crate::win_privilege::interactive_user_call("ams-shell-view", move || {
                    self.read(window, opening)
                        .map(|matches| matches.unwrap_or(false))
                        .map_err(|error| error.to_string())
                })
                .unwrap_or(false)
            }
            _ => false,
        }
    }

    fn read(self, window: usize, opening: bool) -> windows::core::Result<Option<bool>> {
        let init = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
        if init != RPC_E_CHANGED_MODE {
            init.ok()?;
        }
        let _apartment = Apartment(init.is_ok());
        let windows: IShellWindows = unsafe {
            CoCreateInstance(
                &ShellWindows,
                None,
                CLSCTX_LOCAL_SERVER | CLSCTX_ENABLE_CLOAKING,
            )?
        };
        let count = unsafe { windows.Count()? };
        let mut found = false;
        for index in 0..count {
            let Ok(browser) = (unsafe { windows.Item(&VARIANT::from(index)) })
                .and_then(|dispatch| dispatch.cast::<IWebBrowser2>())
            else {
                continue;
            };
            if unsafe { browser.HWND() }.ok().map(|hwnd| hwnd.0 as usize) != Some(window) {
                continue;
            }
            // Windows can register several tabs with the same HWND. A file
            // tab makes the whole window unsuitable for this app stream.
            let path = (|| unsafe {
                let view = browser.Document()?.cast::<IShellFolderViewDual>()?;
                view.Folder()?.cast::<Folder2>()?.Self_()?.Path()
            })();
            if !path.is_ok_and(|path| self.allows(&path.to_string(), opening)) {
                return Ok(Some(false));
            }
            found = true;
        }
        Ok(found.then_some(true))
    }
}

struct Apartment(bool);

impl Drop for Apartment {
    fn drop(&mut self) {
        if self.0 {
            unsafe { CoUninitialize() };
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn distinguishes_control_panel_and_reliability_from_file_explorer() {
        let panel = format!("{CONTROL_PANEL}\\0");
        let monitor = format!("{panel}{RELIABILITY_VIEW}");
        assert!(View::ControlPanel.allows(&panel, true));
        assert!(View::ControlPanel.allows(CLASSIC_CONTROL_PANEL, true));
        assert!(View::ControlPanel.allows(&monitor, false));
        assert!(!View::ControlPanel.allows(&monitor, true));
        assert!(View::Reliability.allows(&monitor.to_ascii_uppercase(), true));
        assert!(!View::Reliability.allows(&panel, true));
        for unrelated in [
            "",
            r"C:\Users\Example",
            "::{20D04FE0-3AEA-1069-A2D8-08002B30309D}",
        ] {
            assert!(!View::ControlPanel.allows(unrelated, false));
            assert!(!View::Reliability.allows(unrelated, false));
        }
    }
}

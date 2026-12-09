//! Match native child windows to recent input in the shared window.
//! Control Panel can also start a verified built-in applet in another process.
use super::{dialogs, window_has_class, Identity, Target};
use parking_lot::Mutex;
use std::ffi::OsString;
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::path::Path;
use std::sync::Arc;
use std::time::{Duration, Instant};
use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};
use windows_sys::Win32::Foundation::FILETIME;
use windows_sys::Win32::System::SystemInformation::GetSystemTimeAsFileTime;
use windows_sys::Win32::System::Threading::{
    GetProcessTimes, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SYNCHRONIZE,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    GetForegroundWindow, GetWindowLongW, GetWindowTextLengthW, GetWindowThreadProcessId,
    GWL_EXSTYLE, WS_EX_NOACTIVATE,
};

const ACTIVATION_WINDOW: Duration = Duration::from_secs(3);

#[derive(Debug)]
struct Activation {
    viewer: String,
    at: u64,
    expires: Instant,
    seen: usize,
}

#[derive(Debug)]
pub(super) struct Handoff {
    root: Arc<Target>,
    activation: Mutex<Option<Activation>>,
}

impl Handoff {
    pub(super) fn new(root: Arc<Target>) -> Self {
        Self {
            root,
            activation: Mutex::new(None),
        }
    }

    pub(super) fn arm(&self, target: &Target, viewer: &str) {
        if !std::ptr::eq(target, self.root.as_ref()) {
            return;
        }
        let mut now = FILETIME::default();
        unsafe { GetSystemTimeAsFileTime(&mut now) };
        *self.activation.lock() = Some(Activation {
            viewer: viewer.to_owned(),
            at: ticks(now),
            expires: Instant::now() + ACTIVATION_WINDOW,
            seen: 0,
        });
    }

    pub(super) fn take_window(&self, viewer: &str) -> Option<Target> {
        let mut activation = self.activation.lock();
        let armed = activation.as_mut()?;
        if Instant::now() >= armed.expires {
            *activation = None;
            return None;
        }
        if armed.viewer != viewer {
            return None;
        }
        let hwnd = unsafe { GetForegroundWindow() };
        if hwnd.is_null() || hwnd == self.root.hwnd() {
            return None;
        }
        let mut pid = 0;
        if unsafe { GetWindowThreadProcessId(hwnd, &mut pid) } == 0 {
            return None;
        }
        if armed.seen == hwnd as usize {
            return None;
        }
        if pid != self.root.pid {
            armed.seen = hwnd as usize;
        }
        let at = armed.at;
        drop(activation);

        if !self.root.alive() || !self.root.shares_view() {
            return None;
        }
        let target = if pid == self.root.pid {
            // The exact owner and process distinguish a new app window from
            // another console, a native menu, or a background tool.
            if !dialogs::belongs_to(hwnd, self.root.hwnd())
                || unsafe { GetWindowTextLengthW(hwnd) } == 0
                || unsafe { GetWindowLongW(hwnd, GWL_EXSTYLE) } as u32 & WS_EX_NOACTIVATE != 0
            {
                return None;
            }
            self.root
                .rebind(hwnd, Identity::OwnedWindow(self.root.hwnd))
        } else {
            if !matches!(self.root.identity, Identity::ControlPanel)
                || !window_has_class(hwnd, "#32770")
                || !dialogs::is_ready(hwnd, pid)
            {
                return None;
            }
            let process = applet_process(pid, self.root.pid, at)?;
            Target::with_process(pid, hwnd as usize, Identity::Process, process).ok()?
        };
        let mut activation = self.activation.lock();
        if !activation
            .as_ref()
            .is_some_and(|armed| armed.at == at && armed.viewer == viewer)
        {
            return None;
        }
        *activation = None;
        Some(target)
    }
}

fn ticks(time: FILETIME) -> u64 {
    (u64::from(time.dwHighDateTime) << 32) | u64::from(time.dwLowDateTime)
}

fn applet_process(pid: u32, parent: u32, earliest: u64) -> Option<OwnedHandle> {
    let raw = unsafe {
        OpenProcess(
            PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SYNCHRONIZE,
            0,
            pid,
        )
    };
    if raw.is_null() {
        return None;
    }
    // Hold the exact process through command-line verification and capture.
    let handle = unsafe { OwnedHandle::from_raw_handle(raw) };
    let (mut created, mut exited, mut kernel, mut user) = (
        FILETIME::default(),
        FILETIME::default(),
        FILETIME::default(),
        FILETIME::default(),
    );
    if unsafe {
        GetProcessTimes(
            handle.as_raw_handle(),
            &mut created,
            &mut exited,
            &mut kernel,
            &mut user,
        )
    } == 0
        || ticks(created) < earliest
    {
        return None;
    }

    let mut processes = System::new();
    let id = Pid::from_u32(pid);
    processes.refresh_processes_specifics(
        ProcessesToUpdate::Some(&[id]),
        true,
        ProcessRefreshKind::nothing()
            .with_exe(UpdateKind::Always)
            .with_cmd(UpdateKind::Always),
    );
    let process = processes.process(id)?;
    let system = crate::toolbox::system_directory();
    (process.parent() == Some(Pid::from_u32(parent))
        && process
            .exe()
            .is_some_and(|path| same_path(path, &system.join("rundll32.exe")))
        && builtin_applet_command(process.cmd(), &system))
    .then_some(handle)
}

fn same_path(actual: &Path, expected: &Path) -> bool {
    actual
        .to_string_lossy()
        .eq_ignore_ascii_case(&expected.to_string_lossy())
}

fn builtin_applet_command(args: &[OsString], system: &Path) -> bool {
    let [_, entry, module] = args else {
        return false;
    };
    let Some((dll, export)) = entry.to_str().and_then(|entry| entry.split_once(',')) else {
        return false;
    };
    if !same_path(Path::new(dll), &system.join("shell32.dll")) || export != "Control_RunDLL" {
        return false;
    }
    let Some(path) = module.to_str().and_then(|module| module.split(',').next()) else {
        return false;
    };
    let path = Path::new(path);
    let Some(name) = path.file_name().and_then(|name| name.to_str()) else {
        return false;
    };
    same_path(path, &system.join(name))
        && matches!(
            name.to_ascii_lowercase().as_str(),
            "appwiz.cpl"
                | "desk.cpl"
                | "inetcpl.cpl"
                | "intl.cpl"
                | "joy.cpl"
                | "main.cpl"
                | "mmsys.cpl"
                | "ncpa.cpl"
                | "powercfg.cpl"
                | "sysdm.cpl"
                | "timedate.cpl"
        )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_accepts_native_control_panel_applet_commands() {
        let system = Path::new(r"C:\Windows\System32");
        let args = |entry: &str, cpl: &str| {
            [
                system.join("rundll32.exe").into_os_string(),
                entry.into(),
                cpl.into(),
            ]
        };
        let entry = r"C:\Windows\System32\shell32.dll,Control_RunDLL";
        assert!(builtin_applet_command(
            &args(entry, r"C:\WINDOWS\system32\MAIN.CPL"),
            system,
        ));
        assert!(!builtin_applet_command(
            &args(entry, r"C:\Users\Chris\main.cpl"),
            system
        ));
        assert!(!builtin_applet_command(
            &args(entry, r"C:\Windows\System32\thirdparty.cpl"),
            system
        ));
        assert!(!builtin_applet_command(
            &args(
                r"C:\Windows\System32\shell32.dll,Options_RunDLL",
                r"C:\Windows\System32\main.cpl"
            ),
            system,
        ));
    }
}

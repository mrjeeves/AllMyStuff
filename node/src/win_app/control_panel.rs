//! Scope a Control Panel applet to a recent action in its verified shell view.
use super::{dialogs, window_has_class, ApplicationWindow, Identity, Target};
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
use windows_sys::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId};

const ACTIVATION_WINDOW: Duration = Duration::from_secs(3);

#[derive(Debug)]
struct Activation {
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

    pub(super) fn arm(&self, target: &Target) {
        if !std::ptr::eq(target, self.root.as_ref()) {
            return;
        }
        let mut now = FILETIME::default();
        unsafe { GetSystemTimeAsFileTime(&mut now) };
        *self.activation.lock() = Some(Activation {
            at: ticks(now),
            expires: Instant::now() + ACTIVATION_WINDOW,
            seen: 0,
        });
    }

    pub(super) fn resolve(&self, target: &mut Arc<Target>, closing: bool) -> ApplicationWindow {
        if !Arc::ptr_eq(target, &self.root) {
            if target.process_alive() {
                if let Some(window) = dialogs::current(target.hwnd(), target.pid) {
                    if window != target.hwnd() {
                        *target = Arc::new(target.rebind(window));
                    }
                    return ApplicationWindow::Showing(target.clone());
                }
                if unsafe { GetForegroundWindow() } != self.root.hwnd() && !closing {
                    return ApplicationWindow::BetweenDialogs;
                }
            }
            *target = self.root.clone();
        }

        if !self.root.alive() {
            return ApplicationWindow::Closed;
        }
        if !closing {
            if let Some(applet) = self.take_applet() {
                *target = Arc::new(applet);
            }
        }
        // The capture and input paths independently verify the shell namespace.
        ApplicationWindow::Showing(target.clone())
    }

    pub(super) fn is_applet(&self, target: &Target) -> bool {
        target.pid != self.root.pid
    }

    fn take_applet(&self) -> Option<Target> {
        let hwnd = unsafe { GetForegroundWindow() };
        if !window_has_class(hwnd, "#32770") {
            return None;
        }
        let mut pid = 0;
        if unsafe { GetWindowThreadProcessId(hwnd, &mut pid) } == 0 || pid == self.root.pid {
            return None;
        }
        let mut activation = self.activation.lock();
        let armed = activation.as_mut()?;
        if Instant::now() >= armed.expires {
            *activation = None;
            return None;
        }
        if armed.seen == hwnd as usize {
            return None;
        }
        armed.seen = hwnd as usize;
        let process = applet_process(pid, self.root.pid, armed.at)?;
        if !self.root.shares_view() || !dialogs::is_ready(hwnd, pid) {
            return None;
        }
        *activation = None;
        Target::with_process(pid, hwnd as usize, Identity::Process, process).ok()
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

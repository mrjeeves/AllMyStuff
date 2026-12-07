//! An Event Viewer window hosted on the signed-in Windows desktop.
//! Input is scoped to the exact captured window.

use parking_lot::Mutex;
use std::ffi::c_void;
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use windows_sys::Win32::Foundation::{HWND, POINT, RECT, WAIT_TIMEOUT};
use windows_sys::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_EXTENDED_FRAME_BOUNDS};
use windows_sys::Win32::System::Threading::{
    OpenProcess, WaitForSingleObject, PROCESS_SYNCHRONIZE,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    GetAncestor, GetForegroundWindow, GetPhysicalCursorPos, GetWindowThreadProcessId, IsIconic,
    SetForegroundWindow, ShowWindow, WindowFromPhysicalPoint, GA_ROOT, SW_RESTORE,
};
mod capture;
pub(crate) use capture::run_if_requested;

static WINDOW: Mutex<Option<Arc<Target>>> = Mutex::new(None);
static LAUNCH: Mutex<()> = Mutex::new(());

pub(crate) struct Target {
    hwnd: usize,
    pid: u32,
    process: OwnedHandle,
}

impl Target {
    fn hwnd(&self) -> HWND {
        self.hwnd as HWND
    }

    pub(crate) fn alive(&self) -> bool {
        let mut pid = 0;
        // SAFETY: The owned process handle stays live, and Win32 validates
        // the window handle before writing its process ID.
        unsafe {
            WaitForSingleObject(self.process.as_raw_handle(), 0) == WAIT_TIMEOUT
                && GetWindowThreadProcessId(self.hwnd(), &mut pid) != 0
                && self.pid == pid
        }
    }

    pub(crate) fn focus(&self) {
        if self.alive() {
            // SAFETY: The window has been checked against the launched process.
            unsafe {
                if IsIconic(self.hwnd()) != 0 {
                    ShowWindow(self.hwnd(), SW_RESTORE);
                }
                SetForegroundWindow(self.hwnd());
            }
        }
    }

    pub(crate) fn focused(&self) -> bool {
        self.alive() && unsafe { GetForegroundWindow() == self.hwnd() }
    }

    pub(crate) fn minimized(&self) -> bool {
        unsafe { IsIconic(self.hwnd()) != 0 }
    }

    fn hit(&self, point: POINT) -> bool {
        // SAFETY: Both functions accept ordinary screen coordinates or HWNDs.
        unsafe { GetAncestor(WindowFromPhysicalPoint(point), GA_ROOT) == self.hwnd() }
    }

    pub(crate) fn cursor_is_inside(&self) -> bool {
        let mut point = POINT::default();
        (unsafe { GetPhysicalCursorPos(&mut point) != 0 }) && self.hit(point)
    }

    pub(crate) fn position(&self, x: f64, y: f64) -> Option<(i32, i32)> {
        if !x.is_finite() || !y.is_finite() || !self.focused() {
            return None;
        }
        let rect = self.visible_bounds()?;
        let point = POINT {
            x: rect.left
                + (x.clamp(0.0, 1.0) * f64::from(rect.right - rect.left - 1)).round() as i32,
            y: rect.top
                + (y.clamp(0.0, 1.0) * f64::from(rect.bottom - rect.top - 1)).round() as i32,
        };
        self.hit(point).then_some((point.x, point.y))
    }

    fn visible_bounds(&self) -> Option<RECT> {
        let mut rect = RECT::default();
        // SAFETY: DWM writes exactly one RECT for the requested attribute.
        let result = unsafe {
            DwmGetWindowAttribute(
                self.hwnd(),
                DWMWA_EXTENDED_FRAME_BOUNDS as u32,
                (&mut rect as *mut RECT).cast::<c_void>(),
                std::mem::size_of::<RECT>() as u32,
            )
        };
        (result >= 0 && rect.right > rect.left && rect.bottom > rect.top).then_some(rect)
    }

    pub(crate) fn capture(
        &self,
    ) -> Result<impl FnMut() -> Result<Option<xcap::image::RgbaImage>, String>, String> {
        let mut capture = capture::Capture::open(self)?;
        Ok(move || capture.next())
    }

    fn from_window(pid: u32, hwnd: usize) -> Result<Self, String> {
        // Keep the process handle so a recycled PID or HWND cannot continue
        // an already authorized stream after the original application exits.
        let raw = unsafe { OpenProcess(PROCESS_SYNCHRONIZE, 0, pid) };
        if raw.is_null() {
            return Err("The Event Viewer process did not stay open.".into());
        }
        let process = unsafe { OwnedHandle::from_raw_handle(raw) };
        let target = Self { hwnd, pid, process };
        if !target.alive() {
            return Err("The Event Viewer window closed.".into());
        }
        Ok(target)
    }
}

pub(crate) fn current() -> Option<Arc<Target>> {
    WINDOW
        .lock()
        .as_ref()
        .filter(|window| window.alive())
        .cloned()
}

pub(crate) fn open(stop: &AtomicBool) -> Result<Arc<Target>, String> {
    let _launch = LAUNCH.lock();
    if let Some(target) = current() {
        target.focus();
        return Ok(target);
    }
    let pid = crate::toolbox::open_event_viewer()?;
    let started = Instant::now();
    while !stop.load(Ordering::Acquire) && started.elapsed() < Duration::from_secs(15) {
        if let Some(window) = find_window(pid)? {
            let hwnd = window.id().map_err(|error| error.to_string())? as usize;
            let target = Arc::new(Target::from_window(pid, hwnd)?);
            *WINDOW.lock() = Some(target.clone());
            target.focus();
            return Ok(target);
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    Err("Event Viewer did not open a capturable window in the Windows desktop.".into())
}

fn find_window(pid: u32) -> Result<Option<xcap::Window>, String> {
    Ok(xcap::Window::all()
        .map_err(|error| error.to_string())?
        .into_iter()
        .find(|window| {
            window.pid().ok() == Some(pid)
                && window.title().is_ok_and(|title| !title.trim().is_empty())
        }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows_sys::Win32::Foundation::WAIT_OBJECT_0;
    use windows_sys::Win32::System::Threading::GetExitCodeProcess;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        PostMessageW, SetWindowPos, SWP_ASYNCWINDOWPOS, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOZORDER,
        WM_CLOSE,
    };

    #[test]
    #[ignore = "opens and captures Event Viewer in a signed-in Windows desktop"]
    fn event_viewer_has_a_capturable_window() {
        let mut desktop = crate::win_privilege::DesktopFollower::new();
        desktop.follow();
        assert!(!desktop.on_secure_desktop(), "the desktop must be unlocked");
        let target = open(&AtomicBool::new(false)).expect("open Event Viewer");
        let verify = (|| {
            let mut capture = target.capture()?;
            let mut wait_for_frame = |different_from| {
                let deadline = Instant::now() + Duration::from_secs(5);
                while Instant::now() < deadline {
                    if let Some(frame) = capture()? {
                        let first = frame.get_pixel(0, 0);
                        if frame.width() >= 320
                            && frame.height() >= 240
                            && Some(frame.dimensions()) != different_from
                            && frame.pixels().any(|pixel| pixel != first)
                        {
                            return Ok(frame.dimensions());
                        }
                    }
                    std::thread::sleep(Duration::from_millis(30));
                }
                Err("Timed out waiting for a nonblank Event Viewer compositor frame.".to_string())
            };
            let original = wait_for_frame(None)?;
            let width = if original.0 > 1000 { 900 } else { 1100 };
            let resized = unsafe {
                SetWindowPos(
                    target.hwnd(),
                    std::ptr::null_mut(),
                    0,
                    0,
                    width,
                    640,
                    SWP_ASYNCWINDOWPOS | SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOZORDER,
                )
            };
            if resized == 0 {
                return Err("Could not resize the test window.".into());
            }
            wait_for_frame(Some(original))
        })();
        if target.alive() {
            // Close only the Event Viewer process started by this test.
            unsafe {
                PostMessageW(target.hwnd(), WM_CLOSE, 0, 0);
            }
        }
        verify.expect("capture Event Viewer before and after resizing the window");
    }

    #[test]
    #[ignore = "run as LocalSystem with an unlocked Windows desktop"]
    fn always_on_can_capture_event_viewer() {
        use crate::win_privilege::{current_posture, launch_in_console_session, Integrity};

        assert_eq!(current_posture().integrity, Integrity::System);
        let executable = std::env::current_exe().unwrap();
        let raw = launch_in_console_session(
            &executable,
            &[
                "win_app::tests::event_viewer_has_a_capturable_window",
                "--exact",
                "--ignored",
            ],
        )
        .expect("start the smoke test as LocalSystem in the interactive session");
        // SAFETY: The launcher returns one owned, live process handle.
        let child = unsafe { OwnedHandle::from_raw_handle(raw) };
        let wait = unsafe { WaitForSingleObject(child.as_raw_handle(), 30_000) };
        assert_eq!(wait, WAIT_OBJECT_0, "interactive capture did not finish");
        let mut exit_code = 1;
        assert_ne!(
            unsafe { GetExitCodeProcess(child.as_raw_handle(), &mut exit_code) },
            0
        );
        assert_eq!(exit_code, 0, "Event Viewer capture failed under Always On");
    }
}

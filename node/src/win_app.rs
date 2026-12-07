//! An Event Viewer window hosted on the signed-in Windows desktop.
//! Capture uses the window's WGC item. Pointer and keyboard routing is
//! allowed only while the target window still belongs to the launched process.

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
    GetAncestor, GetCursorPos, GetForegroundWindow, GetWindowThreadProcessId, IsIconic,
    SetForegroundWindow, ShowWindow, WindowFromPoint, GA_ROOT, SW_RESTORE,
};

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

    fn hit(&self, point: POINT) -> bool {
        // SAFETY: Both functions accept ordinary screen coordinates or HWNDs.
        unsafe { GetAncestor(WindowFromPoint(point), GA_ROOT) == self.hwnd() }
    }

    pub(crate) fn cursor_is_inside(&self) -> bool {
        let mut point = POINT::default();
        (unsafe { GetCursorPos(&mut point) != 0 }) && self.hit(point)
    }

    pub(crate) fn position(&self, x: f64, y: f64) -> Option<(i32, i32)> {
        if !x.is_finite() || !y.is_finite() || !self.focused() {
            return None;
        }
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
        if result < 0 || rect.right <= rect.left || rect.bottom <= rect.top {
            return None;
        }
        let point = POINT {
            x: rect.left
                + (x.clamp(0.0, 1.0) * f64::from(rect.right - rect.left - 1)).round() as i32,
            y: rect.top
                + (y.clamp(0.0, 1.0) * f64::from(rect.bottom - rect.top - 1)).round() as i32,
        };
        self.hit(point).then_some((point.x, point.y))
    }
}

pub(crate) fn current() -> Option<Arc<Target>> {
    WINDOW
        .lock()
        .as_ref()
        .filter(|window| window.alive())
        .cloned()
}

pub(crate) fn open(stop: &AtomicBool) -> Result<(Arc<Target>, xcap::Window), String> {
    let _launch = LAUNCH.lock();
    if let Some(target) = current() {
        let window = find_window(target.pid, Some(target.hwnd as u32))?
            .ok_or("The Event Viewer window is not currently available.")?;
        return Ok((target, window));
    }
    let pid = crate::toolbox::open_event_viewer()?;
    // SAFETY: The handle is checked for null and moved into a single owner.
    let raw = unsafe { OpenProcess(PROCESS_SYNCHRONIZE, 0, pid) };
    if raw.is_null() {
        return Err("The Event Viewer process did not stay open.".into());
    }
    let process = unsafe { OwnedHandle::from_raw_handle(raw) };
    let started = Instant::now();
    while !stop.load(Ordering::Acquire) && started.elapsed() < Duration::from_secs(15) {
        if unsafe { WaitForSingleObject(process.as_raw_handle(), 0) } != WAIT_TIMEOUT {
            break;
        }
        if let Some(window) = find_window(pid, None)? {
            let hwnd = window.id().map_err(|error| error.to_string())? as usize;
            let target = Arc::new(Target { hwnd, pid, process });
            *WINDOW.lock() = Some(target.clone());
            target.focus();
            return Ok((target, window));
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    Err("Event Viewer did not open a capturable window in the Windows desktop.".into())
}

fn find_window(pid: u32, hwnd: Option<u32>) -> Result<Option<xcap::Window>, String> {
    Ok(xcap::Window::all()
        .map_err(|error| error.to_string())?
        .into_iter()
        .find(|window| {
            window.pid().ok() == Some(pid)
                && hwnd.is_none_or(|id| window.id().ok() == Some(id))
                && window.title().is_ok_and(|title| !title.trim().is_empty())
        }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows_sys::Win32::UI::WindowsAndMessaging::{PostMessageW, WM_CLOSE};

    #[test]
    #[ignore = "opens and captures Event Viewer in a signed-in Windows desktop"]
    fn event_viewer_has_a_capturable_window() {
        let (target, window) = open(&AtomicBool::new(false)).expect("open Event Viewer");
        let frame = window.capture_image();
        if target.alive() {
            // Close only the Event Viewer process started by this test.
            unsafe {
                PostMessageW(target.hwnd(), WM_CLOSE, 0, 0);
            }
        }
        let frame = frame.expect("capture the Event Viewer window");
        assert!(frame.width() >= 320 && frame.height() >= 240);
        let first = frame.get_pixel(0, 0);
        assert!(
            frame.pixels().any(|pixel| pixel != first),
            "Event Viewer returned a blank frame"
        );
    }
}

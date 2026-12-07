//! An Event Viewer window hosted on the signed-in Windows desktop.
//! Capture asks the target window to render itself. Input is scoped to that window.

use parking_lot::Mutex;
use std::ffi::c_void;
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::ptr::{null_mut, NonNull};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use windows_sys::Win32::Foundation::{HWND, POINT, RECT, WAIT_TIMEOUT};
use windows_sys::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_EXTENDED_FRAME_BOUNDS};
use windows_sys::Win32::Graphics::Gdi::{
    CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, GdiFlush, SelectObject,
    BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HBITMAP, HDC, HGDIOBJ,
};
use windows_sys::Win32::Storage::Xps::PrintWindow;
use windows_sys::Win32::System::Threading::{
    OpenProcess, WaitForSingleObject, PROCESS_SYNCHRONIZE,
};
use windows_sys::Win32::UI::HiDpi::{
    SetThreadDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    GetAncestor, GetForegroundWindow, GetPhysicalCursorPos, GetWindowRect,
    GetWindowThreadProcessId, IsHungAppWindow, IsIconic, SetForegroundWindow, ShowWindow,
    WindowFromPhysicalPoint, GA_ROOT, SW_RESTORE,
};
use xcap::image::RgbaImage;

static WINDOW: Mutex<Option<Arc<Target>>> = Mutex::new(None);
static LAUNCH: Mutex<()> = Mutex::new(());

pub(crate) struct Target {
    hwnd: usize,
    pid: u32,
    process: OwnedHandle,
    rendering: Mutex<()>,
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

    pub(crate) fn capture(&self) -> Result<RgbaImage, String> {
        let _rendering = self
            .rendering
            .try_lock()
            .ok_or("Event Viewer is still drawing.")?;
        if !self.alive() || unsafe { IsHungAppWindow(self.hwnd()) != 0 } {
            return Err("Event Viewer is closed or unresponsive.".into());
        }
        // GetWindowRect is DPI-virtualized, while the DWM bounds used by both
        // capture and input are physical. Use physical pixels for both.
        let previous =
            unsafe { SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) };
        if previous.is_null() {
            return Err("Windows could not select physical window coordinates.".into());
        }
        let frame = self.capture_physical();
        unsafe { SetThreadDpiAwarenessContext(previous) };
        frame
    }

    fn capture_physical(&self) -> Result<RgbaImage, String> {
        let visible = self
            .visible_bounds()
            .ok_or("Event Viewer has no visible frame.")?;
        let mut full = RECT::default();
        if unsafe { GetWindowRect(self.hwnd(), &mut full) } == 0
            || visible.left < full.left
            || visible.top < full.top
            || visible.right > full.right
            || visible.bottom > full.bottom
        {
            return Err("Windows could not resolve Event Viewer's window bounds.".into());
        }
        let width = full
            .right
            .checked_sub(full.left)
            .ok_or("Invalid window width.")?;
        let height = full
            .bottom
            .checked_sub(full.top)
            .ok_or("Invalid window height.")?;
        let stride = (width as usize)
            .checked_mul(4)
            .ok_or("Invalid window stride.")?;
        let bytes = stride
            .checked_mul(height as usize)
            .filter(|size| *size <= 256 * 1024 * 1024)
            .ok_or("Event Viewer exceeds the supported capture size.")?;
        let bitmap = WindowBitmap::new(width, height)?;

        // Windows Graphics Capture depends on a per-user service that the
        // LocalSystem session agent cannot open. PrintWindow asks the MMC
        // window to render into our memory DC, with no desktop readback.
        const PW_RENDER_FULL_CONTENT: u32 = 2;
        // SAFETY: The DIB owns these bytes. Initialize even the pixels that
        // the target might leave uncovered.
        unsafe { std::ptr::write_bytes(bitmap.pixels.as_ptr(), 0, bytes) };
        if unsafe { PrintWindow(self.hwnd(), bitmap.dc, PW_RENDER_FULL_CONTENT) } == 0
            && unsafe { PrintWindow(self.hwnd(), bitmap.dc, 0) } == 0
        {
            return Err("Windows could not render the Event Viewer window.".into());
        }
        // SAFETY: PrintWindow is synchronous, and the selected 32-bit DIB
        // owns the stride × height bytes until bitmap is dropped.
        unsafe { GdiFlush() };
        let pixels = unsafe { std::slice::from_raw_parts(bitmap.pixels.as_ptr(), bytes) };
        let offset =
            (visible.top - full.top) as usize * stride + (visible.left - full.left) as usize * 4;
        let width = (visible.right - visible.left) as u32;
        let height = (visible.bottom - visible.top) as u32;
        let mut rgba = Vec::new();
        allmystuff_pixels::bgra_to_rgba_into(
            &pixels[offset..],
            stride,
            width as usize,
            height as usize,
            &mut rgba,
        );
        RgbaImage::from_raw(width, height, rgba).ok_or("Invalid Event Viewer pixels.".into())
    }
}

struct WindowBitmap {
    dc: HDC,
    bitmap: HBITMAP,
    previous: HGDIOBJ,
    pixels: NonNull<u8>,
}

impl WindowBitmap {
    fn new(width: i32, height: i32) -> Result<Self, String> {
        let info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: width,
                biHeight: -height,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB,
                ..Default::default()
            },
            ..Default::default()
        };
        // SAFETY: The initialized header describes a top-down 32-bit DIB.
        // Store the returned handles with their matching cleanup operations.
        unsafe {
            let dc = CreateCompatibleDC(null_mut());
            if dc.is_null() {
                return Err("Windows could not allocate a window capture context.".into());
            }
            let mut pixels = null_mut();
            let bitmap = CreateDIBSection(dc, &info, DIB_RGB_COLORS, &mut pixels, null_mut(), 0);
            let previous = if bitmap.is_null() || pixels.is_null() {
                null_mut()
            } else {
                SelectObject(dc, bitmap)
            };
            let Some(pixels) = NonNull::new(pixels.cast::<u8>()).filter(|_| !previous.is_null())
            else {
                if !bitmap.is_null() {
                    DeleteObject(bitmap);
                }
                DeleteDC(dc);
                return Err("Windows could not allocate the window capture pixels.".into());
            };
            Ok(Self {
                dc,
                bitmap,
                previous,
                pixels,
            })
        }
    }
}

impl Drop for WindowBitmap {
    fn drop(&mut self) {
        // SAFETY: Both handles are owned by this bitmap and the original
        // GDI object is still valid for its memory DC.
        unsafe {
            SelectObject(self.dc, self.previous);
            DeleteObject(self.bitmap);
            DeleteDC(self.dc);
        }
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
        if let Some(window) = find_window(pid)? {
            let hwnd = window.id().map_err(|error| error.to_string())? as usize;
            let target = Arc::new(Target {
                hwnd,
                pid,
                process,
                rendering: Mutex::new(()),
            });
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
    use windows_sys::Win32::UI::WindowsAndMessaging::{PostMessageW, WM_CLOSE};

    #[test]
    #[ignore = "opens and captures Event Viewer in a signed-in Windows desktop"]
    fn event_viewer_has_a_capturable_window() {
        let mut desktop = crate::win_privilege::DesktopFollower::new();
        desktop.follow();
        assert!(!desktop.on_secure_desktop(), "the desktop must be unlocked");
        let target = open(&AtomicBool::new(false)).expect("open Event Viewer");
        let frame = target.capture();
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

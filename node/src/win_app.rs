//! A Toolbox window hosted on the signed-in Windows desktop.
//! Input is scoped to the exact captured window.

use parking_lot::Mutex;
use std::collections::HashMap;
use std::ffi::c_void;
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use windows_sys::Win32::Foundation::{HWND, POINT, RECT, WAIT_TIMEOUT};
use windows_sys::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_EXTENDED_FRAME_BOUNDS};
use windows_sys::Win32::Graphics::Gdi::{
    GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
};
use windows_sys::Win32::System::Threading::{
    OpenProcess, QueryFullProcessImageNameW, WaitForSingleObject,
    PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SYNCHRONIZE,
};
use windows_sys::Win32::UI::HiDpi::{
    SetThreadDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2,
};
use windows_sys::Win32::UI::Shell::GetScaleFactorForMonitor;
use windows_sys::Win32::UI::WindowsAndMessaging::{
    GetAncestor, GetForegroundWindow, GetPhysicalCursorPos, GetWindowLongW, GetWindowRect,
    GetWindowThreadProcessId, IsHungAppWindow, IsIconic, IsZoomed, PostMessageW,
    SetForegroundWindow, SetWindowPos, ShowWindow, WindowFromPhysicalPoint, GA_ROOT, GA_ROOTOWNER,
    GWL_STYLE, SWP_ASYNCWINDOWPOS, SWP_NOACTIVATE, SWP_NOZORDER, SW_RESTORE, WM_CLOSE,
    WS_THICKFRAME,
};
mod capture;
mod menus;
mod settings;
pub(crate) use capture::run_if_requested;

static WINDOWS: std::sync::LazyLock<Mutex<HashMap<String, Arc<Target>>>> =
    std::sync::LazyLock::new(|| Mutex::new(HashMap::new()));
static LAUNCH: Mutex<()> = Mutex::new(());

#[derive(Debug)]
pub(crate) struct Target {
    hwnd: usize,
    pid: u32,
    process: OwnedHandle,
    settings: bool,
    closing: AtomicBool,
}

/// Close intent and the exact native window attached to one video route.
/// A viewer may close while Windows is still starting the application.
#[derive(Debug, Default)]
pub(crate) struct ApplicationClose {
    state: Mutex<(bool, Option<Arc<Target>>)>,
}

impl ApplicationClose {
    pub(crate) fn request(&self) {
        let mut state = self.state.lock();
        state.0 = true;
        let target = state.1.take();
        drop(state);
        if let Some(target) = target {
            target.request_close();
        }
    }

    pub(crate) fn attach(&self, target: &Arc<Target>) -> bool {
        let mut state = self.state.lock();
        if state.0 {
            drop(state);
            target.request_close();
            return false;
        }
        state.1 = Some(target.clone());
        true
    }

    fn requested(&self) -> bool {
        self.state.lock().0
    }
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
                && (!self.settings || settings::still_matches(self.hwnd()))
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

    fn request_close(&self) {
        if self.alive() && !self.closing.swap(true, Ordering::AcqRel) {
            // Close the same window as the title bar would. Windows and the
            // app still handle any save prompt and decide when to exit.
            if unsafe { PostMessageW(self.hwnd(), WM_CLOSE, 0, 0) } == 0 {
                self.closing.store(false, Ordering::Release);
                tracing::warn!(
                    "Windows could not send the application’s close message: {}",
                    std::io::Error::last_os_error()
                );
            }
        }
    }

    pub(crate) fn resize(&self, width: u32, height: u32, logical: bool) -> Result<(), String> {
        if !(100..=8192).contains(&width) || !(100..=8192).contains(&height) {
            return Err("Invalid application viewport size.".into());
        }
        if !self.alive() || self.minimized() || unsafe { IsHungAppWindow(self.hwnd()) != 0 } {
            return Err("The application window is not ready to resize.".into());
        }
        if unsafe { GetWindowLongW(self.hwnd(), GWL_STYLE) } as u32 & WS_THICKFRAME == 0 {
            return Ok(());
        }
        // DWM bounds are always physical. Keep the monitor, frame and
        // SetWindowPos geometry in that same space, even on mixed-DPI hosts.
        let previous =
            unsafe { SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) };
        if previous.is_null() {
            return Err("Windows could not select physical window coordinates.".into());
        }
        let result = self.resize_physical(width, height, logical);
        unsafe { SetThreadDpiAwarenessContext(previous) };
        result
    }

    fn resize_physical(&self, width: u32, height: u32, logical: bool) -> Result<(), String> {
        let hwnd = self.hwnd();
        let monitor = unsafe { MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST) };
        let mut info = MONITORINFO {
            cbSize: std::mem::size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        if unsafe { GetMonitorInfoW(monitor, &mut info) } == 0 {
            return Err("Windows could not find the application monitor.".into());
        }
        if unsafe { IsZoomed(hwnd) } != 0 {
            unsafe { ShowWindow(hwnd, SW_RESTORE) };
        }
        let visible = self
            .visible_bounds()
            .ok_or("The application has no visible frame.")?;
        let mut outer = RECT::default();
        if unsafe { GetWindowRect(hwnd, &mut outer) } == 0 {
            return Err("Windows could not read the application frame.".into());
        }
        let work = info.rcWork;
        // Ask the monitor for its scale even when the application itself
        // is DPI-unaware and Windows scales its composed window for it.
        let mut scale_percent = 100;
        if logical
            && (unsafe { GetScaleFactorForMonitor(monitor, &mut scale_percent) } < 0
                || scale_percent < 100)
        {
            scale_percent = 100;
        }
        let (width, height) = fitted_viewport(width, height, work, scale_percent);
        if width == visible.right - visible.left && height == visible.bottom - visible.top {
            return Ok(());
        }
        let x = visible
            .left
            .clamp(work.left, (work.right - width).max(work.left));
        let y = visible
            .top
            .clamp(work.top, (work.bottom - height).max(work.top));
        if unsafe {
            SetWindowPos(
                hwnd,
                std::ptr::null_mut(),
                x + outer.left - visible.left,
                y + outer.top - visible.top,
                width + (outer.right - outer.left) - (visible.right - visible.left),
                height + (outer.bottom - outer.top) - (visible.bottom - visible.top),
                SWP_ASYNCWINDOWPOS | SWP_NOACTIVATE | SWP_NOZORDER,
            )
        } == 0
        {
            return Err("Windows did not accept the application window size.".into());
        }
        Ok(())
    }

    fn hit(&self, point: POINT) -> bool {
        // SAFETY: Both functions accept ordinary screen coordinates or HWNDs.
        let window = unsafe { GetAncestor(WindowFromPhysicalPoint(point), GA_ROOT) };
        window == self.hwnd()
            || self.visible_bounds().is_some_and(|bounds| {
                menus::contains(bounds, point) && menus::is_attached(self.hwnd(), window)
            })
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
            x: rect.left + frame_pixel(x, rect.right - rect.left),
            y: rect.top + frame_pixel(y, rect.bottom - rect.top),
        };
        self.hit(point).then_some((point.x, point.y))
    }

    fn visible_bounds(&self) -> Option<RECT> {
        visible_bounds(self.hwnd())
    }

    pub(crate) fn capture(
        &self,
    ) -> Result<impl FnMut() -> Result<Option<xcap::image::RgbaImage>, String>, String> {
        let mut capture = capture::Capture::open(self)?;
        Ok(move || capture.next())
    }

    fn from_window(pid: u32, hwnd: usize, settings: bool) -> Result<Self, String> {
        // Keep the process handle so a recycled PID or HWND cannot continue
        // an already authorized stream after the original application exits.
        let raw = unsafe { OpenProcess(PROCESS_SYNCHRONIZE, 0, pid) };
        if raw.is_null() {
            return Err("The application process did not stay open.".into());
        }
        let process = unsafe { OwnedHandle::from_raw_handle(raw) };
        let target = Self {
            hwnd,
            pid,
            process,
            settings,
            closing: AtomicBool::new(false),
        };
        if !target.alive() || (settings && !settings::matches(pid, target.hwnd())) {
            return Err("The application window closed.".into());
        }
        Ok(target)
    }
}

fn visible_bounds(window: HWND) -> Option<RECT> {
    let mut rect = RECT::default();
    // SAFETY: DWM writes exactly one RECT for the requested attribute.
    let result = unsafe {
        DwmGetWindowAttribute(
            window,
            DWMWA_EXTENDED_FRAME_BOUNDS as u32,
            (&mut rect as *mut RECT).cast::<c_void>(),
            std::mem::size_of::<RECT>() as u32,
        )
    };
    (result >= 0 && rect.right > rect.left && rect.bottom > rect.top).then_some(rect)
}

fn fitted_viewport(width: u32, height: u32, work: RECT, scale_percent: i32) -> (i32, i32) {
    let scale = (f64::from(scale_percent) / 100.0)
        .min(f64::from(work.right - work.left) / f64::from(width))
        .min(f64::from(work.bottom - work.top) / f64::from(height));
    // Size the visible DWM frame to an even number of physical pixels so
    // the 4:2:0 encoder can preserve the whole frame, including its edges.
    let even_edge = |edge| ((f64::from(edge) * scale) as i32 & !1).max(2);
    (even_edge(width), even_edge(height))
}

fn frame_pixel(normalized: f64, extent: i32) -> i32 {
    ((normalized.clamp(0.0, 1.0) * f64::from(extent)) as i32).min(extent - 1)
}

pub(crate) fn current(tool: &str) -> Option<Arc<Target>> {
    WINDOWS
        .lock()
        .get(tool)
        .filter(|window| !window.closing.load(Ordering::Acquire) && window.alive())
        .cloned()
}

pub(crate) fn open(
    tool: &str,
    stop: &AtomicBool,
    close: &ApplicationClose,
) -> Result<Arc<Target>, String> {
    let _launch = LAUNCH.lock();
    if stop.load(Ordering::Acquire) || close.requested() {
        return Err("The application console closed before opening.".into());
    }
    if let Some(target) = current(tool) {
        target.focus();
        return Ok(target);
    }
    let (pid, spec, singleton) = crate::toolbox::open_window(tool)?;
    let settings = tool == "windows_settings";
    let started = Instant::now();
    while (!stop.load(Ordering::Acquire) || close.requested())
        && started.elapsed() < Duration::from_secs(15)
    {
        if let Some((pid, hwnd)) = find_window(pid, singleton.as_deref(), settings)? {
            let target = Arc::new(Target::from_window(pid, hwnd, settings)?);
            WINDOWS.lock().insert(tool.to_owned(), target.clone());
            target.focus();
            return Ok(target);
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    Err(format!(
        "{} did not open a capturable window on the Windows desktop.",
        spec.title
    ))
}

fn find_window(
    launched: u32,
    singleton: Option<&Path>,
    settings: bool,
) -> Result<Option<(u32, usize)>, String> {
    let windows = xcap::Window::all().map_err(|error| error.to_string())?;
    Ok(windows.into_iter().find_map(|window| {
        let pid = window.pid().ok()?;
        let hwnd = window.id().ok()? as usize;
        // Restrict reuse to the few single-instance tools with their own
        // system binary. Shared hosts such as MMC always use the launched PID.
        let matching = if settings {
            settings::matches(pid, hwnd as HWND)
        } else {
            pid == launched || singleton.is_some_and(|path| process_matches(pid, path))
        };
        if !matching
            || unsafe { GetAncestor(hwnd as HWND, GA_ROOTOWNER) } != hwnd as HWND
            || window.title().ok()?.trim().is_empty()
        {
            return None;
        }
        Some((pid, hwnd))
    }))
}

fn process_matches(pid: u32, expected: &Path) -> bool {
    let raw = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
    if raw.is_null() {
        return false;
    }
    let process = unsafe { OwnedHandle::from_raw_handle(raw) };
    let mut path = [0_u16; 1024];
    let mut size = path.len() as u32;
    if unsafe {
        QueryFullProcessImageNameW(process.as_raw_handle(), 0, path.as_mut_ptr(), &mut size)
    } == 0
    {
        return false;
    }
    let path = String::from_utf16_lossy(&path[..size as usize]);
    let actual = std::fs::canonicalize(path);
    let expected = std::fs::canonicalize(expected);
    matches!((actual, expected), (Ok(actual), Ok(expected)) if actual == expected)
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows_sys::Win32::Foundation::WAIT_OBJECT_0;
    use windows_sys::Win32::System::Threading::GetExitCodeProcess;

    #[test]
    fn application_viewport_uses_host_scale_and_fits_the_work_area() {
        let work = RECT {
            left: 0,
            top: 0,
            right: 1440,
            bottom: 900,
        };
        assert_eq!(fitted_viewport(880, 560, work, 100), (880, 560));
        assert_eq!(fitted_viewport(880, 560, work, 150), (1320, 840));
        assert_eq!(fitted_viewport(1200, 720, work, 200), (1440, 864));
        assert_eq!(fitted_viewport(881, 561, work, 100), (880, 560));
        assert_eq!(fitted_viewport(884, 564, work, 125), (1104, 704));
        assert_eq!(fitted_viewport(1200, 723, work, 200), (1440, 866));
    }

    #[test]
    fn application_pointer_maps_to_the_visible_pixel_cell() {
        assert_eq!(frame_pixel(0.0, 880), 0);
        assert_eq!(frame_pixel(439.8 / 880.0, 880), 439);
        assert_eq!(frame_pixel(830.1 / 880.0, 880), 830);
        assert_eq!(frame_pixel(1.0, 880), 879);
    }

    #[test]
    #[ignore = "opens and captures Event Viewer in a signed-in Windows desktop"]
    fn event_viewer_has_a_capturable_window() {
        let mut desktop = crate::win_privilege::DesktopFollower::new();
        desktop.follow();
        assert!(!desktop.on_secure_desktop(), "the desktop must be unlocked");
        let close = ApplicationClose::default();
        let target =
            open("event_viewer", &AtomicBool::new(false), &close).expect("open Event Viewer");
        assert!(close.attach(&target));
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
            target.resize(width + 1, 641, false)?;
            let actual = wait_for_frame(Some(original))?;
            if actual != (width, 640) {
                return Err(format!(
                    "The resized window was {actual:?}, expected {width} × 640."
                ));
            }
            target.resize(width + 2, 642, false)?;
            let actual = wait_for_frame(Some(actual))?;
            if actual != (width + 2, 642) {
                return Err(format!(
                    "The compositor ignored a two-pixel resize: actual {actual:?}."
                ));
            }
            Ok(actual)
        })();
        close.request();
        verify.expect("capture Event Viewer before and after resizing the window");
        let deadline = Instant::now() + Duration::from_secs(3);
        while target.alive() && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(25));
        }
        assert!(
            !target.alive(),
            "close the window attached to the capture route"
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

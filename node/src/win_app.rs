//! A Toolbox window hosted on the signed-in Windows desktop.
//! Input is scoped to the exact captured window.

use allmystuff_protocol::app::FixedApplicationSize;
use parking_lot::Mutex;
use std::collections::HashMap;
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use windows_sys::Win32::Foundation::{HWND, POINT, RECT, WAIT_TIMEOUT};
use windows_sys::Win32::Graphics::Gdi::{
    GetMonitorInfoW, MonitorFromWindow, HMONITOR, MONITORINFO, MONITOR_DEFAULTTONEAREST,
};
use windows_sys::Win32::System::Threading::{
    OpenProcess, QueryFullProcessImageNameW, WaitForSingleObject,
    PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SYNCHRONIZE,
};
use windows_sys::Win32::UI::Shell::GetScaleFactorForMonitor;
use windows_sys::Win32::UI::WindowsAndMessaging::{
    GetAncestor, GetClassNameW, GetPhysicalCursorPos, GetWindowLongW, GetWindowTextW,
    GetWindowThreadProcessId, IsHungAppWindow, IsIconic, IsZoomed, PostMessageW,
    SendMessageTimeoutW, SetForegroundWindow, SetWindowPos, ShowWindow, WindowFromPhysicalPoint,
    GA_ROOT, GA_ROOTOWNER, GWL_STYLE, SMTO_ABORTIFHUNG, SMTO_BLOCK, SWP_ASYNCWINDOWPOS,
    SWP_NOACTIVATE, SWP_NOZORDER, SW_RESTORE, WM_CLOSE, WM_NULL, WS_THICKFRAME,
};
mod capture;
mod control_panel;
mod dialogs;
mod frame;
mod popups;
mod settings;
mod shell;
pub(crate) use capture::run_if_requested;
use frame::{PhysicalCoordinates, WindowFrame};

static WINDOWS: std::sync::LazyLock<Mutex<HashMap<String, Arc<Application>>>> =
    std::sync::LazyLock::new(|| Mutex::new(HashMap::new()));
static LAUNCH: Mutex<()> = Mutex::new(());

#[derive(Debug)]
pub(crate) struct Target {
    hwnd: usize,
    pid: u32,
    process: Arc<OwnedHandle>,
    identity: Identity,
    closing: AtomicBool,
}

#[derive(Clone, Copy, Debug)]
enum Identity {
    Process,
    OwnedWindow(usize),
    Settings,
    ControlPanel,
    Reliability,
}

impl Identity {
    fn for_tool(tool: &str) -> Self {
        match tool {
            "windows_settings" => Self::Settings,
            "control_panel" => Self::ControlPanel,
            "reliability_monitor" => Self::Reliability,
            _ => Self::Process,
        }
    }

    fn argument(self) -> String {
        match self {
            Self::OwnedWindow(root) => format!("dialog:{root}"),
            Self::Process => "process".into(),
            Self::Settings => "settings".into(),
            Self::ControlPanel => "control_panel".into(),
            Self::Reliability => "reliability_monitor".into(),
        }
    }

    fn shell_view(self) -> Option<shell::View> {
        match self {
            Self::ControlPanel => Some(shell::View::ControlPanel),
            Self::Reliability => Some(shell::View::Reliability),
            _ => None,
        }
    }

    fn still_matches(self, window: HWND) -> bool {
        match self {
            Self::Settings => settings::still_matches(window),
            Self::OwnedWindow(root) => dialogs::belongs_to(window, root as HWND),
            _ => self
                .shell_view()
                .is_none_or(|view| view.matches(window as usize, false)),
        }
    }

    fn matches_shell(self, pid: u32, window: HWND, opening: bool) -> bool {
        if let Some(view) = self.shell_view() {
            let explorer = crate::toolbox::system_directory().join("../explorer.exe");
            window_has_class(window, "CabinetWClass")
                && view.matches(window as usize, opening)
                && process_matches(pid, &explorer)
        } else {
            matches!(self, Self::Settings) && settings::matches(pid, window)
        }
    }
}

#[derive(Debug)]
pub(crate) struct Application {
    target: Mutex<Arc<Target>>,
    follows_dialogs: bool,
    handoff: Option<control_panel::Handoff>,
    applet_viewer: Option<String>,
    closing: AtomicBool,
}

pub(crate) enum ApplicationWindow {
    Showing(Arc<Target>),
    BetweenDialogs,
    Closed,
}

impl Application {
    fn new(target: Target, follows_dialogs: bool) -> Self {
        let target = Arc::new(target);
        let handoff = (!follows_dialogs).then(|| control_panel::Handoff::new(target.clone()));
        Self {
            target: Mutex::new(target),
            follows_dialogs,
            handoff,
            applet_viewer: None,
            closing: AtomicBool::new(false),
        }
    }

    fn running(&self) -> bool {
        if self.closing.load(Ordering::Acquire) {
            return false;
        }
        let target = self.target.lock();
        if self.follows_dialogs {
            target.process_alive()
        } else {
            target.alive() && target.shares_view()
        }
    }

    /// Resolve a handoff within the exact process we launched. Capture and
    /// input continue to use a separate, immutable HWND for each dialog.
    fn resolve(&self) -> ApplicationWindow {
        let mut target = self.target.lock();
        if !self.follows_dialogs {
            return if target.alive() {
                ApplicationWindow::Showing(target.clone())
            } else {
                ApplicationWindow::Closed
            };
        }
        if !target.process_alive() {
            return ApplicationWindow::Closed;
        }
        let Some(hwnd) = dialogs::current(target.hwnd(), target.pid) else {
            return ApplicationWindow::BetweenDialogs;
        };
        if hwnd != target.hwnd() {
            *target = Arc::new(target.rebind(hwnd, target.identity));
        }
        ApplicationWindow::Showing(target.clone())
    }

    pub(crate) fn take_child_window(&self, viewer: &str) -> Option<(String, String)> {
        let target = self.handoff.as_ref()?.take_window(viewer)?;
        let mut name = [0; 161];
        let len = unsafe { GetWindowTextW(target.hwnd(), name.as_mut_ptr(), name.len() as i32) };
        let title = String::from_utf16_lossy(&name[..len.max(0) as usize]);
        let title = match title.trim() {
            "" => "Application dialog",
            title => title,
        };
        let mut id = [0u8; 16];
        getrandom::getrandom(&mut id).ok()?;
        let tool = format!("cpl-{:032x}", u128::from_ne_bytes(id));
        let mut windows = WINDOWS.lock();
        windows.retain(|_, app| app.applet_viewer.is_none() || app.running());
        if windows
            .values()
            .any(|app| app.target.lock().hwnd() == target.hwnd())
        {
            return None;
        }
        let mut application = Self::new(target, false);
        application.applet_viewer = Some(viewer.to_owned());
        windows.insert(tool.clone(), Arc::new(application));
        Some((tool, title.to_owned()))
    }

    pub(crate) fn window(&self) -> ApplicationWindow {
        if self.closing.load(Ordering::Acquire) {
            return ApplicationWindow::Closed;
        }
        self.resolve()
    }

    fn displayed_target(&self) -> Option<Arc<Target>> {
        let target = self.target.lock().clone();
        (!self.closing.load(Ordering::Acquire)
            && target.alive()
            && (!self.follows_dialogs || dialogs::is_ready(target.hwnd(), target.pid)))
        .then_some(target)
    }

    fn focus(&self) {
        if let ApplicationWindow::Showing(target) = self.window() {
            target.focus();
        }
    }

    fn request_close(self: &Arc<Self>) {
        if self.closing.swap(true, Ordering::AcqRel) {
            return;
        }
        if !self.follows_dialogs {
            self.target.lock().request_close();
            return;
        }

        // Closing a confirmation first can reveal its owner again. Use
        // normal window closes, including if we caught a gap between dialogs.
        let application = self.clone();
        std::thread::spawn(move || {
            let deadline = Instant::now() + Duration::from_secs(5);
            while Instant::now() < deadline {
                match application.resolve() {
                    ApplicationWindow::Showing(target) => target.request_close(),
                    ApplicationWindow::BetweenDialogs => {}
                    ApplicationWindow::Closed => break,
                }
                std::thread::sleep(Duration::from_millis(100));
            }
        });
    }
}

/// Close intent and the application attached to one video route.
/// A viewer may close while Windows is still starting the application.
#[derive(Debug, Default)]
pub(crate) struct ApplicationClose {
    state: Mutex<(bool, Option<Arc<Application>>)>,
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

    pub(crate) fn attach(&self, target: &Arc<Application>) -> bool {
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
    fn rebind(&self, window: HWND, identity: Identity) -> Self {
        Self {
            hwnd: window as usize,
            pid: self.pid,
            process: self.process.clone(),
            identity,
            closing: AtomicBool::new(false),
        }
    }

    pub(crate) fn note_application_activation(&self, tool: &str, viewer: &str) {
        let application = WINDOWS.lock().get(tool).cloned();
        if let Some(handoff) = application.as_ref().and_then(|app| app.handoff.as_ref()) {
            handoff.arm(self, viewer);
        }
    }

    fn hwnd(&self) -> HWND {
        self.hwnd as HWND
    }

    fn process_alive(&self) -> bool {
        unsafe { WaitForSingleObject(self.process.as_raw_handle(), 0) == WAIT_TIMEOUT }
    }

    fn same_process(&self) -> bool {
        let mut pid = 0;
        // The process handle pins the launch identity across dialog changes.
        self.process_alive()
            && unsafe { GetWindowThreadProcessId(self.hwnd(), &mut pid) != 0 }
            && self.pid == pid
    }

    pub(crate) fn alive(&self) -> bool {
        self.same_process()
            && (!matches!(self.identity, Identity::Settings | Identity::OwnedWindow(_))
                || self.shares_view())
    }

    fn shares_view(&self) -> bool {
        self.identity.still_matches(self.hwnd())
    }

    pub(crate) fn focus(&self) -> bool {
        if self.alive() && self.shares_view() {
            // SAFETY: The window has been checked against the launched process.
            unsafe {
                if IsIconic(self.hwnd()) != 0 {
                    ShowWindow(self.hwnd(), SW_RESTORE);
                }
                SetForegroundWindow(self.hwnd()) != 0
            }
        } else {
            false
        }
    }

    pub(crate) fn focus_for_click(&self) -> Option<FocusedTarget<'_>> {
        if !popups::has_input_focus(self.hwnd()) {
            if !self.focus() {
                return None;
            }
            // The activation may be queued on another thread. Give Windows
            // one bounded opportunity to process it before checking focus.
            unsafe {
                SendMessageTimeoutW(
                    self.hwnd(),
                    WM_NULL,
                    0,
                    0,
                    SMTO_ABORTIFHUNG | SMTO_BLOCK,
                    50,
                    std::ptr::null_mut(),
                );
            }
        }
        self.focused()
    }

    pub(crate) fn focused(&self) -> Option<FocusedTarget<'_>> {
        let still_focused = || popups::has_input_focus(self.hwnd());
        // Revalidate the HWND and focus after the potentially blocking shell
        // lookup. One current identity verdict covers this input event only.
        (still_focused()
            && self.same_process()
            && self.shares_view()
            && self.same_process()
            && still_focused())
        .then_some(FocusedTarget(self))
    }

    pub(crate) fn minimized(&self) -> bool {
        unsafe { IsIconic(self.hwnd()) != 0 }
    }

    fn request_close(&self) {
        if self.alive() && self.shares_view() && !self.closing.swap(true, Ordering::AcqRel) {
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

    pub(crate) fn resize(
        &self,
        width: u32,
        height: u32,
        logical: bool,
        viewer_scale_milli: Option<u32>,
    ) -> Result<Option<FixedApplicationSize>, String> {
        if !(100..=8192).contains(&width)
            || !(100..=8192).contains(&height)
            || viewer_scale_milli.is_some_and(|scale| !(100..=8000).contains(&scale))
        {
            return Err("Invalid application viewport size.".into());
        }
        if !self.alive()
            || !self.shares_view()
            || self.minimized()
            || unsafe { IsHungAppWindow(self.hwnd()) != 0 }
        {
            return Err("The application window is not ready to resize.".into());
        }
        // Use the same physical bounds for the captured content and its size
        // on the viewer, including for DPI-unaware apps on a scaled monitor.
        let _physical =
            PhysicalCoordinates::enter().ok_or("Windows could not select physical coordinates.")?;
        let hwnd = self.hwnd();
        let monitor = unsafe { MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST) };
        if unsafe { GetWindowLongW(hwnd, GWL_STYLE) } as u32 & WS_THICKFRAME == 0 {
            let frame = WindowFrame::read(hwnd).ok_or("The application has no visible content.")?;
            let (width, height) = frame::size(frame.captured());
            return Ok(Some(FixedApplicationSize {
                width: width as u32,
                height: height as u32,
                scale_milli: monitor_scale_milli(monitor),
            }));
        }
        self.resize_physical(width, height, logical, viewer_scale_milli)?;
        Ok(None)
    }

    fn resize_physical(
        &self,
        width: u32,
        height: u32,
        logical: bool,
        viewer_scale_milli: Option<u32>,
    ) -> Result<(), String> {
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
        let frame = WindowFrame::read(hwnd).ok_or("The application has no visible content.")?;
        let WindowFrame {
            outer,
            visible,
            content,
        } = frame;
        let (visible_width, visible_height) = frame::size(visible);
        let (content_width, content_height) = frame::size(content);
        let border_width = visible_width - content_width;
        let border_height = visible_height - content_height;
        let work = info.rcWork;
        let viewer_scale = viewer_scale_milli.unwrap_or(1000);
        let host_scale = if logical || viewer_scale_milli.is_some() {
            monitor_scale_milli(monitor)
        } else {
            1000
        };
        let mut work_for_content = RECT {
            right: work.right - border_width,
            bottom: work.bottom - border_height,
            ..work
        };
        if viewer_scale_milli.is_some() {
            let edge = crate::video::application_video_edge() as i32;
            work_for_content.right = work_for_content.right.min(work.left + edge);
            work_for_content.bottom = work_for_content.bottom.min(work.top + edge);
        }
        let (width, height) =
            fitted_viewport(width, height, work_for_content, host_scale, viewer_scale);
        if (width, height) == (content_width, content_height) {
            return Ok(());
        }
        let x = visible.left.clamp(
            work.left,
            (work.right - width - border_width).max(work.left),
        );
        let y = visible.top.clamp(
            work.top,
            (work.bottom - height - border_height).max(work.top),
        );
        if unsafe {
            SetWindowPos(
                hwnd,
                std::ptr::null_mut(),
                x + outer.left - visible.left,
                y + outer.top - visible.top,
                width + (outer.right - outer.left) - content_width,
                height + (outer.bottom - outer.top) - content_height,
                SWP_ASYNCWINDOWPOS | SWP_NOACTIVATE | SWP_NOZORDER,
            )
        } == 0
        {
            return Err("Windows did not accept the application window size.".into());
        }
        Ok(())
    }

    fn hit(&self, bounds: RECT, point: POINT) -> bool {
        let window = unsafe { GetAncestor(WindowFromPhysicalPoint(point), GA_ROOT) };
        if window == self.hwnd() {
            popups::contains(bounds, point)
        } else {
            popups::is_attached(self.hwnd(), window)
        }
    }

    pub(crate) fn capture(
        &self,
    ) -> Result<impl FnMut() -> Result<Option<xcap::image::RgbaImage>, String>, String> {
        let mut capture = capture::Capture::open(self)?;
        Ok(move || capture.next())
    }

    fn from_window(pid: u32, hwnd: usize, identity: Identity) -> Result<Self, String> {
        // Keep the process handle so a recycled PID or HWND cannot continue
        // an already authorized stream after the original application exits.
        let raw = unsafe { OpenProcess(PROCESS_SYNCHRONIZE, 0, pid) };
        if raw.is_null() {
            return Err("The application process did not stay open.".into());
        }
        let process = unsafe { OwnedHandle::from_raw_handle(raw) };
        Self::with_process(pid, hwnd, identity, process)
    }

    fn with_process(
        pid: u32,
        hwnd: usize,
        identity: Identity,
        process: OwnedHandle,
    ) -> Result<Self, String> {
        let target = Self {
            hwnd,
            pid,
            process: Arc::new(process),
            identity,
            closing: AtomicBool::new(false),
        };
        if !target.alive()
            || (!matches!(identity, Identity::Process | Identity::OwnedWindow(_))
                && !identity.matches_shell(pid, target.hwnd(), false))
        {
            return Err("The application window closed.".into());
        }
        Ok(target)
    }
}

pub(crate) struct FocusedTarget<'a>(&'a Target);

impl FocusedTarget<'_> {
    pub(crate) fn cursor_is_inside(&self) -> bool {
        let mut point = POINT::default();
        (unsafe { GetPhysicalCursorPos(&mut point) != 0 })
            && WindowFrame::read(self.0.hwnd())
                .is_some_and(|frame| self.0.hit(frame.captured(), point))
    }

    pub(crate) fn position(&self, x: f64, y: f64) -> Option<(i32, i32)> {
        if !x.is_finite() || !y.is_finite() {
            return None;
        }
        let rect = WindowFrame::read(self.0.hwnd())?.captured();
        let point = POINT {
            x: rect.left + frame_pixel(x, rect.right - rect.left),
            y: rect.top + frame_pixel(y, rect.bottom - rect.top),
        };
        let root = self.0.hwnd();
        let (window, point) = popups::Popups::find(root)
            .and_then(|popups| popups.map_point(rect, point))
            .unwrap_or((root, point));
        // Reject points obscured by anything other than the intended window,
        // including the original position of a relocated menu.
        (unsafe { GetAncestor(WindowFromPhysicalPoint(point), GA_ROOT) } == window)
            .then_some((point.x, point.y))
    }
}

fn monitor_scale_milli(monitor: HMONITOR) -> u32 {
    let mut scale_percent = 100;
    if unsafe { GetScaleFactorForMonitor(monitor, &mut scale_percent) } < 0 || scale_percent < 100 {
        return 1000;
    }
    scale_percent as u32 * 10
}

fn fitted_viewport(
    width: u32,
    height: u32,
    work: RECT,
    host_scale: u32,
    viewer_scale: u32,
) -> (i32, i32) {
    // Both displays must show the same logical viewport. Project the viewer's
    // backing pixels through one ratio, then reduce it uniformly to fit the host.
    let (room_width, room_height) = frame::size(work);
    let (mut num, mut den) = (u64::from(host_scale), u64::from(viewer_scale));
    for (room, edge) in [(room_width, width), (room_height, height)] {
        let (room, edge) = (room.max(2) as u64, u64::from(edge));
        if room * den < num * edge {
            (num, den) = (room, edge);
        }
    }
    // Round down once, in host capture pixels, for the 4:2:0 encoder.
    let even_edge = |edge| ((u64::from(edge) * num / den) as i32 & !1).max(2);
    (even_edge(width), even_edge(height))
}

fn frame_pixel(normalized: f64, extent: i32) -> i32 {
    ((normalized.clamp(0.0, 1.0) * f64::from(extent)) as i32).min(extent - 1)
}

pub(crate) fn applet_allowed(tool: &str, viewer: &str) -> bool {
    let app = WINDOWS.lock().get(tool).cloned();
    app.is_some_and(|app| app.applet_viewer.as_deref() == Some(viewer) && app.running())
}

pub(crate) fn current(tool: &str) -> Option<Arc<Target>> {
    let application = WINDOWS.lock().get(tool).cloned()?;
    application.displayed_target()
}

fn running_application(tool: &str) -> Option<Arc<Application>> {
    let application = WINDOWS.lock().get(tool).cloned()?;
    application.running().then_some(application)
}

pub(crate) fn open(
    tool: &str,
    stop: &AtomicBool,
    close: &ApplicationClose,
) -> Result<Arc<Application>, String> {
    if stop.load(Ordering::Acquire) || close.requested() {
        return Err("The application console closed before opening.".into());
    }
    if let Some(target) = running_application(tool) {
        target.focus();
        return Ok(target);
    }
    if tool.starts_with("cpl-") {
        return Err("This application window is no longer open.".into());
    }
    let prepared = crate::toolbox::prepare_window(tool)?;
    let _launch = LAUNCH.lock();
    if stop.load(Ordering::Acquire) || close.requested() {
        return Err("The application console closed before opening.".into());
    }
    if let Some(target) = running_application(tool) {
        target.focus();
        return Ok(target);
    }
    let (pid, spec, singleton) = crate::toolbox::open_window(tool, prepared)?;
    let identity = Identity::for_tool(tool);
    let started = Instant::now();
    while (!stop.load(Ordering::Acquire) || close.requested())
        && started.elapsed() < Duration::from_secs(15)
    {
        if let Some((pid, hwnd)) = find_window(
            pid,
            singleton.as_deref(),
            identity,
            tool == "crucible_tests",
        )? {
            let target = Target::from_window(pid, hwnd, identity)?;
            let target = Arc::new(Application::new(target, tool == "disk_cleanup"));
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
    identity: Identity,
    console: bool,
) -> Result<Option<(u32, usize)>, String> {
    let windows = xcap::Window::all().map_err(|error| error.to_string())?;
    Ok(windows.into_iter().find_map(|window| {
        let pid = window.pid().ok()?;
        let hwnd = window.id().ok()? as usize;
        // Restrict reuse to the few single-instance tools with their own
        // system binary. Shared hosts such as MMC always use the launched PID.
        let matching = match identity {
            Identity::Process if console => {
                window_has_class(hwnd as HWND, "ConsoleWindowClass")
                    && (pid == launched
                        || singleton.is_some_and(|path| {
                            process_matches(pid, path) && child_of(pid, launched)
                        }))
            }
            Identity::Process => {
                pid == launched || singleton.is_some_and(|path| process_matches(pid, path))
            }
            _ => identity.matches_shell(pid, hwnd as HWND, true),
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

fn window_has_class(window: HWND, class: &str) -> bool {
    let mut name = [0; 64];
    let len = unsafe { GetClassNameW(window, name.as_mut_ptr(), name.len() as i32) };
    len > 0
        && name[..len as usize]
            .iter()
            .copied()
            .eq(class.encode_utf16())
}

fn child_of(pid: u32, parent: u32) -> bool {
    use windows_sys::Win32::Foundation::INVALID_HANDLE_VALUE;
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
        TH32CS_SNAPPROCESS,
    };
    let snapshot = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) };
    if snapshot == INVALID_HANDLE_VALUE {
        return false;
    }
    let snapshot = unsafe { OwnedHandle::from_raw_handle(snapshot) };
    let mut entry = PROCESSENTRY32W {
        dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
        ..Default::default()
    };
    let mut found = unsafe { Process32FirstW(snapshot.as_raw_handle(), &mut entry) };
    while found != 0 {
        if entry.th32ProcessID == pid {
            return entry.th32ParentProcessID == parent;
        }
        found = unsafe { Process32NextW(snapshot.as_raw_handle(), &mut entry) };
    }
    false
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
        assert_eq!(fitted_viewport(880, 560, work, 1000, 1000), (880, 560));
        assert_eq!(fitted_viewport(880, 560, work, 1500, 1000), (1320, 840));
        assert_eq!(fitted_viewport(1200, 720, work, 2000, 1000), (1440, 864));
        assert_eq!(fitted_viewport(881, 561, work, 1000, 1000), (880, 560));
        assert_eq!(fitted_viewport(2142, 1264, work, 1000, 2000), (1070, 632));
        assert_eq!(fitted_viewport(1001, 749, work, 1250, 1500), (834, 624));
        assert_eq!(fitted_viewport(2560, 1600, work, 1500, 2000), (1440, 900));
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
        let application =
            open("event_viewer", &AtomicBool::new(false), &close).expect("open Event Viewer");
        assert!(close.attach(&application));
        let target = application.displayed_target().expect("Event Viewer window");
        let verify = (|| {
            let geometry = WindowFrame::read(target.hwnd()).ok_or("read Event Viewer frame")?;
            let bounds = geometry.captured();
            if bounds.top <= geometry.visible.top + 8 {
                return Err("The native title bar was not excluded from the capture.".to_string());
            }
            let caption = POINT {
                x: (geometry.visible.left + geometry.visible.right) / 2,
                y: geometry.visible.top + 8,
            };
            if target.hit(bounds, caption) {
                return Err("The native title bar still accepted remote input.".to_string());
            }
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
            target.resize(width + 1, 641, false, None)?;
            let actual = wait_for_frame(Some(original))?;
            if actual != (width, 640) {
                return Err(format!(
                    "The resized window was {actual:?}, expected {width} × 640."
                ));
            }
            target.resize(width + 2, 642, false, None)?;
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
        run_capture_smoke_as_system("win_app::tests::event_viewer_has_a_capturable_window");
    }

    #[test]
    #[ignore = "opens Control Panel and Reliability Monitor on a signed-in Windows desktop"]
    fn shell_tools_have_capturable_windows() {
        let mut desktop = crate::win_privilege::DesktopFollower::new();
        desktop.follow();
        assert!(!desktop.on_secure_desktop(), "the desktop must be unlocked");
        for tool in ["control_panel", "reliability_monitor"] {
            let close = ApplicationClose::default();
            let application = open(tool, &AtomicBool::new(false), &close)
                .unwrap_or_else(|error| panic!("{tool}: {error}"));
            assert!(close.attach(&application));
            let target = application.displayed_target().expect("shell tool window");
            let verify = verify_nonblank_frame(&target);
            close.request();
            verify.unwrap_or_else(|error| panic!("{tool}: {error}"));
        }
    }

    #[cfg(target_arch = "x86_64")]
    #[test]
    #[ignore = "opens Crucible through the protected Always On installation"]
    fn crucible_console_has_a_capturable_window() {
        if let Some(log) = std::env::var_os("AMS_CAPTURE_SMOKE_ERROR") {
            // A console-session child has no inherited stderr.
            std::panic::set_hook(Box::new(move |panic| {
                let _ = std::fs::write(&log, panic.to_string());
            }));
        }
        let mut desktop = crate::win_privilege::DesktopFollower::new();
        desktop.follow();
        assert!(!desktop.on_secure_desktop(), "the desktop must be unlocked");
        let runtime = tokio::runtime::Builder::new_multi_thread()
            .enable_all()
            .build()
            .unwrap();
        crate::set_runtime(runtime.handle().clone());
        let close = ApplicationClose::default();
        let application =
            open("crucible_tests", &AtomicBool::new(false), &close).expect("open Crucible");
        assert!(close.attach(&application));
        let target = application.displayed_target().expect("Crucible window");
        let verify = verify_nonblank_frame(&target);
        close.request();
        verify.expect("capture Crucible's interactive console");
    }

    #[cfg(target_arch = "x86_64")]
    #[test]
    #[ignore = "run as LocalSystem with an unlocked Windows desktop"]
    fn always_on_can_capture_crucible() {
        run_capture_smoke_as_system("win_app::tests::crucible_console_has_a_capturable_window");
    }

    fn verify_nonblank_frame(target: &Target) -> Result<(), String> {
        let mut capture = target.capture()?;
        let deadline = Instant::now() + Duration::from_secs(5);
        while Instant::now() < deadline {
            if let Some(frame) = capture()? {
                let first = frame.get_pixel(0, 0);
                if frame.width() >= 320
                    && frame.height() >= 240
                    && frame.pixels().any(|pixel| pixel != first)
                {
                    return Ok(());
                }
            }
            std::thread::sleep(Duration::from_millis(30));
        }
        Err("No visible application frame.".to_string())
    }

    #[test]
    #[ignore = "run as LocalSystem with an unlocked Windows desktop"]
    fn always_on_can_capture_shell_tools() {
        run_capture_smoke_as_system("win_app::tests::shell_tools_have_capturable_windows");
    }

    fn run_capture_smoke_as_system(test: &str) {
        use crate::win_privilege::{current_posture, launch_in_console_session, Integrity};

        assert_eq!(current_posture().integrity, Integrity::System);
        let executable = std::env::current_exe().unwrap();
        let raw = launch_in_console_session(&executable, &[test, "--exact", "--ignored"])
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
        assert_eq!(
            exit_code, 0,
            "{test}: application capture failed under Always On"
        );
    }
}

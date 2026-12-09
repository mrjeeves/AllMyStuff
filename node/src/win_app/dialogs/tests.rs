use super::*;
use crate::win_app::{Application, ApplicationClose, ApplicationWindow, Identity, Target};
use std::sync::Arc;
use std::time::{Duration, Instant};
use windows::Win32::UI::Input::KeyboardAndMouse::EnableWindow;
use windows_sys::Win32::Foundation::WPARAM;
use windows_sys::Win32::UI::WindowsAndMessaging::{
    CreateDialogIndirectParamW, DestroyWindow, DispatchMessageW, IsWindow, PeekMessageW,
    ShowWindow, DLGTEMPLATE, MSG, PM_REMOVE, SW_HIDE, SW_SHOWNOACTIVATE, WM_CLOSE, WS_CAPTION,
    WS_POPUP, WS_SYSMENU,
};

#[repr(C, align(4))]
struct DialogTemplate {
    header: DLGTEMPLATE,
    menu: u16,
    class: u16,
    title: u16,
}

struct Dialog(HWND);

impl Dialog {
    fn open(owner: HWND) -> Self {
        let template = DialogTemplate {
            header: DLGTEMPLATE {
                style: WS_POPUP | WS_CAPTION | WS_SYSMENU,
                dwExtendedStyle: 0,
                cdit: 0,
                x: 8,
                y: 8,
                cx: 160,
                cy: 75,
            },
            menu: 0,
            class: 0,
            title: 0,
        };
        let hwnd = unsafe {
            CreateDialogIndirectParamW(null_mut(), &template.header, owner, Some(close_dialog), 0)
        };
        assert!(!hwnd.is_null());
        unsafe { ShowWindow(hwnd, SW_SHOWNOACTIVATE) };
        Self(hwnd)
    }
}

unsafe extern "system" fn close_dialog(hwnd: HWND, msg: u32, _: WPARAM, _: LPARAM) -> isize {
    if msg == WM_CLOSE {
        unsafe { DestroyWindow(hwnd) };
        return 1;
    }
    0
}

impl Drop for Dialog {
    fn drop(&mut self) {
        unsafe { DestroyWindow(self.0) };
    }
}

#[test]
#[ignore = "creates harmless native dialogs in a signed-in Windows desktop"]
fn follows_dialogs_and_closes_a_successor() {
    let pid = std::process::id();
    let first_dialog = Dialog::open(null_mut());
    let first_target =
        Target::from_window(pid, first_dialog.0 as usize, Identity::Process).unwrap();
    let app = Arc::new(Application::new(first_target, true));
    let close = ApplicationClose::default();
    assert!(close.attach(&app));
    assert!(matches!(app.window(), ApplicationWindow::Showing(w) if w.hwnd() == first_dialog.0));

    let _ = unsafe { EnableWindow(windows::Win32::Foundation::HWND(first_dialog.0), false) };
    let modal = Dialog::open(first_dialog.0);
    assert!(matches!(app.window(), ApplicationWindow::Showing(w) if w.hwnd() == modal.0));
    assert!(!is_ready(modal.0, pid + 1), "reject a different process");

    drop(modal);
    unsafe { ShowWindow(first_dialog.0, SW_HIDE) };
    assert!(matches!(app.window(), ApplicationWindow::BetweenDialogs));
    assert!(
        app.displayed_target().is_none(),
        "suppress input during handoff"
    );
    assert!(
        app.running(),
        "keep the session while the process remains alive"
    );

    let second_dialog = Dialog::open(null_mut());
    assert!(matches!(app.window(), ApplicationWindow::Showing(w) if w.hwnd() == second_dialog.0));
    assert_eq!(app.displayed_target().unwrap().hwnd(), second_dialog.0);

    close.request();
    let deadline = Instant::now() + Duration::from_secs(2);
    while unsafe { IsWindow(second_dialog.0) } != 0 && Instant::now() < deadline {
        let mut msg = MSG::default();
        unsafe {
            while PeekMessageW(&mut msg, null_mut(), 0, 0, PM_REMOVE) != 0 {
                DispatchMessageW(&msg);
            }
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    assert_eq!(
        unsafe { IsWindow(second_dialog.0) },
        0,
        "close the active successor"
    );
    assert!(matches!(app.window(), ApplicationWindow::Closed));
}

#[test]
#[ignore = "creates owned and unrelated native windows in a signed-in Windows desktop"]
fn announces_an_owned_properties_window_only_to_the_parent_viewer() {
    use windows::core::w;
    use windows_sys::Win32::System::Threading::{AttachThreadInput, GetCurrentThreadId};
    use windows_sys::Win32::UI::WindowsAndMessaging::{SetForegroundWindow, SetWindowTextW};

    let pid = std::process::id();
    let parent = Dialog::open(null_mut());
    let app = Application::new(
        Target::from_window(pid, parent.0 as usize, Identity::Process).unwrap(),
        false,
    );
    let foreground = |window: HWND| unsafe {
        let thread = GetWindowThreadProcessId(GetForegroundWindow(), null_mut());
        let current = GetCurrentThreadId();
        let attached =
            thread != 0 && thread != current && AttachThreadInput(current, thread, 1) != 0;
        SetForegroundWindow(window);
        if attached {
            AttachThreadInput(current, thread, 0);
        }
        assert_eq!(GetForegroundWindow(), window);
    };
    let handoff = app.handoff.as_ref().unwrap();
    let root = app.displayed_target().unwrap();
    let unrelated = Dialog::open(null_mut());
    unsafe { SetWindowTextW(unrelated.0, w!("Unrelated dialog").0) };
    foreground(unrelated.0);
    handoff.arm(&root, "viewer");
    assert!(app.take_child_window("viewer").is_none());

    let properties = Dialog::open(parent.0);
    unsafe { SetWindowTextW(properties.0, w!("Device Properties").0) };
    foreground(properties.0);
    assert!(app.take_child_window("other-viewer").is_none());
    let (tool, title) = app.take_child_window("viewer").unwrap();
    assert_eq!(title, "Device Properties");
    assert!(crate::win_app::applet_allowed(&tool, "viewer"));
    assert!(!crate::win_app::applet_allowed(&tool, "other-viewer"));
    let child = crate::win_app::current(&tool).unwrap();
    assert_eq!(child.hwnd(), properties.0);
    assert_eq!(app.displayed_target().unwrap().hwnd(), parent.0);
    handoff.arm(&root, "viewer");
    assert!(
        app.take_child_window("viewer").is_none(),
        "announce each live window once"
    );
    child.request_close();
    let mut msg = MSG::default();
    unsafe {
        while PeekMessageW(&mut msg, null_mut(), 0, 0, PM_REMOVE) != 0 {
            DispatchMessageW(&msg);
        }
    }
    assert_eq!(unsafe { IsWindow(properties.0) }, 0);
    assert_ne!(unsafe { IsWindow(parent.0) }, 0);
    assert!(!crate::win_app::applet_allowed(&tool, "viewer"));
    assert!(app.running());
    crate::win_app::WINDOWS.lock().remove(&tool);
}

#[test]
#[ignore = "creates a native property sheet with an MMC-style hidden owner"]
fn recognizes_a_property_sheet_owned_by_the_mmc_thread() {
    use windows::core::{w, PCWSTR};
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DefWindowProcW, RegisterClassW, WNDCLASSW, WS_OVERLAPPEDWINDOW,
    };

    let create = |class: PCWSTR| unsafe {
        let instance = GetModuleHandleW(PCWSTR::null()).unwrap().0;
        let registration = WNDCLASSW {
            hInstance: instance,
            lpfnWndProc: Some(DefWindowProcW),
            lpszClassName: class.0,
            ..Default::default()
        };
        assert_ne!(RegisterClassW(&registration), 0);
        let window = CreateWindowExW(
            0,
            class.0,
            w!("").0,
            WS_OVERLAPPEDWINDOW,
            100,
            100,
            360,
            240,
            null_mut(),
            null_mut(),
            instance,
            null_mut(),
        );
        assert!(!window.is_null());
        Dialog(window)
    };

    let mmc = create(w!("MMCMainFrame"));
    let hidden_owner = create(w!("MMCDataWindow"));
    let property_sheet = Dialog::open(hidden_owner.0);
    let unrelated = Dialog::open(null_mut());
    assert_eq!(
        unsafe { GetWindow(property_sheet.0, GW_OWNER) },
        hidden_owner.0
    );
    assert!(belongs_to(property_sheet.0, mmc.0));
    assert!(!belongs_to(property_sheet.0, unrelated.0));
    unsafe { ShowWindow(hidden_owner.0, SW_SHOWNOACTIVATE) };
    assert!(!belongs_to(property_sheet.0, mmc.0));
}

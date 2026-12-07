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

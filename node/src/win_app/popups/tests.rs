use super::*;
use windows::core::w;
use windows::Win32::UI::Input::KeyboardAndMouse::SetFocus;
use windows_sys::Win32::Graphics::Gdi::UpdateWindow;
use windows_sys::Win32::System::Threading::{AttachThreadInput, GetCurrentThreadId};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DestroyWindow, SendMessageW, SetForegroundWindow, ShowWindow,
    CBS_DROPDOWNLIST, CB_ADDSTRING, CB_SETCURSEL, CB_SHOWDROPDOWN, SW_SHOWNORMAL, WS_CHILD,
    WS_OVERLAPPEDWINDOW, WS_VISIBLE,
};

struct TestWindow(HWND);

impl Drop for TestWindow {
    fn drop(&mut self) {
        // This also destroys the test combo box and its detached popup.
        unsafe { DestroyWindow(self.0) };
    }
}

#[test]
#[ignore = "opens a native combo box in a signed-in Windows desktop"]
fn captures_and_hit_tests_a_native_combo_dropdown() {
    let _physical = PhysicalCoordinates::enter().unwrap();
    let parent = unsafe {
        CreateWindowExW(
            0,
            w!("STATIC").0,
            w!("AMS native dropdown test").0,
            WS_OVERLAPPEDWINDOW,
            100,
            100,
            360,
            240,
            null_mut(),
            null_mut(),
            null_mut(),
            null_mut(),
        )
    };
    assert!(!parent.is_null());
    let parent = TestWindow(parent);
    let combo = unsafe {
        CreateWindowExW(
            0,
            w!("ComboBox").0,
            w!("").0,
            WS_CHILD | WS_VISIBLE | CBS_DROPDOWNLIST as u32,
            20,
            24,
            220,
            128,
            parent.0,
            null_mut(),
            null_mut(),
            null_mut(),
        )
    };
    assert!(!combo.is_null());
    unsafe {
        for name in [w!("System drive"), w!("Media drive"), w!("Backup drive")] {
            SendMessageW(combo, CB_ADDSTRING, 0, name.0 as LPARAM);
        }
        SendMessageW(combo, CB_SETCURSEL, 0, 0);
        ShowWindow(parent.0, SW_SHOWNORMAL);
        SetForegroundWindow(parent.0);
        let _ = SetFocus(Some(windows::Win32::Foundation::HWND(combo)));
        UpdateWindow(parent.0);
    }
    // A headless test launcher might not own foreground rights. Join the
    // active input queue just long enough to activate the fixture.
    unsafe {
        if GetForegroundWindow() != parent.0 {
            let foreground = GetWindowThreadProcessId(GetForegroundWindow(), null_mut());
            let current = GetCurrentThreadId();
            if foreground != 0 && AttachThreadInput(current, foreground, 1) != 0 {
                SetForegroundWindow(parent.0);
                let _ = SetFocus(Some(windows::Win32::Foundation::HWND(combo)));
                AttachThreadInput(current, foreground, 0);
            }
        }
    }
    assert_eq!(unsafe { GetForegroundWindow() }, parent.0);

    assert!(Popups::find(parent.0).is_none());

    unsafe {
        // Some native dialogs open the list while another control has focus.
        let _ = SetFocus(Some(windows::Win32::Foundation::HWND(parent.0)));
        SendMessageW(combo, CB_SHOWDROPDOWN, 1, 0);
    }
    assert_ne!(
        ForegroundWindow::read(parent.0).unwrap().gui.hwndFocus,
        combo
    );
    let popups = Popups::find(parent.0).expect("visible combo list");
    assert_eq!(popups.windows.len(), 1);
    let list = popups.windows[0];
    assert!(is_attached(parent.0, list));

    let bounds = super::super::WindowFrame::read(parent.0)
        .unwrap()
        .captured();
    let mut rect = RECT::default();
    assert_ne!(unsafe { GetWindowRect(list, &mut rect) }, 0);
    let point = POINT {
        x: rect.left + 8,
        y: rect.top + 8,
    };
    assert!(contains(bounds, point));
    assert_eq!(
        unsafe { GetAncestor(WindowFromPhysicalPoint(point), GA_ROOT) },
        list
    );

    let mut pixels = RgbaImage::new(
        (bounds.right - bounds.left) as u32,
        (bounds.bottom - bounds.top) as u32,
    );
    assert!(popups.paint(bounds, &mut pixels, |_, _| None));
    let first = *pixels.get_pixel(
        (point.x - bounds.left) as u32,
        (point.y - bounds.top) as u32,
    );
    assert_eq!(first.0[3], 255);
    assert!(pixels
        .pixels()
        .any(|pixel| pixel.0[3] == 255 && *pixel != first));

    unsafe { SendMessageW(combo, CB_SHOWDROPDOWN, 0, 0) };
    assert!(!is_attached(parent.0, list));
    assert!(Popups::find(parent.0).is_none());
}

#[test]
#[ignore = "opens a native context menu in a signed-in Windows desktop"]
fn captures_and_maps_a_context_menu_beyond_the_shared_window() {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        AppendMenuW, CreatePopupMenu, DestroyMenu, PostMessageW, TrackPopupMenu, MF_STRING,
        TPM_NONOTIFY, TPM_RETURNCMD, TPM_RIGHTBUTTON, WM_CANCELMODE,
    };

    let _physical = PhysicalCoordinates::enter().unwrap();
    let parent = TestWindow(unsafe {
        CreateWindowExW(
            0,
            w!("STATIC").0,
            w!("AMS context menu test").0,
            WS_OVERLAPPEDWINDOW,
            100,
            100,
            360,
            240,
            null_mut(),
            null_mut(),
            null_mut(),
            null_mut(),
        )
    });
    assert!(!parent.0.is_null());
    unsafe {
        ShowWindow(parent.0, SW_SHOWNORMAL);
        if GetForegroundWindow() != parent.0 {
            let foreground = GetWindowThreadProcessId(GetForegroundWindow(), null_mut());
            let current = GetCurrentThreadId();
            if foreground != 0 && AttachThreadInput(current, foreground, 1) != 0 {
                SetForegroundWindow(parent.0);
                AttachThreadInput(current, foreground, 0);
            }
        }
    }
    assert_eq!(unsafe { GetForegroundWindow() }, parent.0);
    let bounds = super::super::WindowFrame::read(parent.0)
        .unwrap()
        .captured();
    // MMC tracks the menu through a hidden top-level helper on the active
    // application's thread. That helper is outside its Win32 owner chain.
    let owner = TestWindow(unsafe {
        CreateWindowExW(
            0,
            w!("STATIC").0,
            w!("").0,
            WS_OVERLAPPEDWINDOW,
            0,
            0,
            100,
            100,
            null_mut(),
            null_mut(),
            null_mut(),
            null_mut(),
        )
    });
    assert!(!owner.0.is_null());
    assert_eq!(unsafe { GetAncestor(owner.0, GA_ROOT) }, owner.0);
    let menu = unsafe { CreatePopupMenu() };
    assert!(!menu.is_null());
    assert_ne!(
        unsafe { AppendMenuW(menu, MF_STRING, 1, w!("Properties").0) },
        0
    );
    let parent_id = parent.0 as usize;
    let owner_id = owner.0 as usize;
    let inspect = std::thread::spawn(move || {
        let parent = parent_id as HWND;
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(3);
        let result = std::panic::catch_unwind(|| {
            let popups = loop {
                if let Some(popups) = Popups::find(parent) {
                    break popups;
                }
                assert!(
                    std::time::Instant::now() < deadline,
                    "context menu discovery"
                );
                std::thread::sleep(std::time::Duration::from_millis(20));
            };
            let _physical = PhysicalCoordinates::enter().unwrap();
            let layout = popups.layout(bounds).unwrap();
            assert!(layout.offset.x < 0 && layout.offset.y < 0);
            let (popup, rect) = layout.windows[0];
            let visible = POINT {
                x: rect.left + layout.offset.x + 8,
                y: rect.top + layout.offset.y + 8,
            };
            let (hit, point) = popups.map_point(bounds, visible).unwrap();
            assert_eq!(hit, popup);
            assert_eq!(
                unsafe { GetAncestor(WindowFromPhysicalPoint(point), GA_ROOT) },
                popup
            );
            let mut image = Some(super::super::capture::capture_native_popup(
                windows::Win32::Foundation::HWND(popup),
                rect,
            ));
            let mut pixels = RgbaImage::new(
                (bounds.right - bounds.left) as u32,
                (bounds.bottom - bounds.top) as u32,
            );
            assert!(
                popups.paint(bounds, &mut pixels, |window, _| {
                    assert_eq!(window, popup);
                    image.take()
                }),
                "context menu compositor pixels rendered"
            );
            assert!(image.is_none());
            assert!(pixels
                .pixels()
                .any(|pixel| pixel.0[3] == 255 && pixel.0[..3] != [0, 0, 0]));
        });
        unsafe { PostMessageW(owner_id as HWND, WM_CANCELMODE, 0, 0) };
        result.is_ok()
    });
    unsafe {
        TrackPopupMenu(
            menu,
            TPM_NONOTIFY | TPM_RETURNCMD | TPM_RIGHTBUTTON,
            bounds.right - 3,
            bounds.bottom - 3,
            0,
            owner.0,
            null_mut(),
        );
        DestroyMenu(menu);
    }
    assert!(inspect.join().unwrap());
    assert!(Popups::find(parent.0).is_none());
}

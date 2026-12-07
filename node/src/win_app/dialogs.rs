//! Identify a Disk Cleanup dialog within its existing process.
use std::ptr::null_mut;
use windows::Win32::UI::Input::KeyboardAndMouse::IsWindowEnabled;
use windows_sys::core::BOOL;
use windows_sys::Win32::Foundation::{HWND, LPARAM};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GetAncestor, GetForegroundWindow, GetLastActivePopup, GetWindowThreadProcessId,
    IsWindowVisible, GA_ROOTOWNER,
};

pub(super) fn is_ready(window: HWND, pid: u32) -> bool {
    let mut owner = 0;
    (unsafe {
        GetWindowThreadProcessId(window, &mut owner) != 0
            && owner == pid
            && IsWindowVisible(window) != 0
            && IsWindowEnabled(windows::Win32::Foundation::HWND(window)).as_bool()
    }) && super::window_has_class(window, "#32770")
}

pub(super) fn current(previous: HWND, pid: u32) -> Option<HWND> {
    let foreground = unsafe { GetForegroundWindow() };
    if is_ready(foreground, pid) {
        return Some(foreground);
    }

    // A modal prompt can leave its previous dialog visible but disabled.
    let owner = unsafe { GetAncestor(previous, GA_ROOTOWNER) };
    let popup = unsafe { GetLastActivePopup(owner) };
    if popup != previous && is_ready(popup, pid) {
        return Some(popup);
    }
    if is_ready(previous, pid) {
        return Some(previous);
    }

    // Enumerate on a handoff, not on every frame of an unchanged dialog.
    let mut search = Search {
        pid,
        window: null_mut(),
    };
    // SAFETY: EnumWindows calls the callback synchronously while search is live.
    unsafe { EnumWindows(Some(find_dialog), &mut search as *mut Search as LPARAM) };
    (!search.window.is_null()).then_some(search.window)
}

struct Search {
    pid: u32,
    window: HWND,
}

unsafe extern "system" fn find_dialog(window: HWND, data: LPARAM) -> BOOL {
    // SAFETY: The enumeration owns exclusive access to this Search.
    let search = unsafe { &mut *(data as *mut Search) };
    if is_ready(window, search.pid) {
        search.window = window;
        return 0;
    }
    1
}

#[cfg(test)]
mod tests;

//! Decide before creating the first window. A settings change applies to the
//! next process, including windows restored before the main view is visible.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Frame {
    System,
    Borderless,
    // Keep AppKit's native window and buttons over a full-size webview.
    Overlay,
}

#[cfg(target_os = "linux")]
mod linux;

const HEIGHT: f64 = 32.0;

impl Frame {
    pub(crate) fn new(system: bool) -> Self {
        if system {
            Self::System
        } else if cfg!(target_os = "macos") {
            Self::Overlay
        } else if cfg!(any(windows, target_os = "linux")) {
            Self::Borderless
        } else {
            Self::System
        }
    }

    pub(crate) fn custom(&self) -> bool {
        *self != Self::System
    }

    pub(crate) fn decorations(&self) -> bool {
        *self != Self::Borderless
    }

    #[cfg(target_os = "linux")]
    pub(crate) fn install_resize(&self, window: &tauri::WebviewWindow) {
        use gtk::prelude::Cast;
        if *self == Self::Borderless {
            if let Err(error) =
                window.with_webview(|view| linux::install(view.inner().upcast_ref()))
            {
                tracing::warn!(%error, "couldn't install Linux resize handles");
            }
        }
    }

    pub(crate) fn configure_main(&self, window: &mut tauri::utils::config::WindowConfig) {
        window.decorations = self.decorations();
        if *self == Self::Overlay {
            window.title_bar_style = tauri::TitleBarStyle::Overlay;
            window.hidden_title = true;
            window.traffic_light_position =
                Some(tauri::utils::config::LogicalPosition { x: 14.0, y: 25.0 });
        }
    }

    pub(crate) fn height(&self, scale: f64) -> u32 {
        if self.custom() {
            (HEIGHT * scale).round() as u32
        } else {
            0
        }
    }

    pub(crate) fn init_script(&self) -> String {
        if !Self::new(false).custom() {
            return String::new();
        }
        format!(
            ";window.__AMS_FRAME__ = {{custom:{}, height:{HEIGHT}, windows:{}, macos:{}}};",
            self.custom(),
            cfg!(windows),
            *self == Self::Overlay
        )
    }
}

#[cfg(windows)]
#[derive(serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum TitlebarEvent {
    Menu,
    Hover([i32; 4]),
    Leave,
}

/// Only the invoking window can report its own maximize button. Tauri handles
/// move, resize, double-click, minimize, keyboard activation and close.
#[cfg(windows)]
#[tauri::command]
pub(crate) fn titlebar_event(
    window: tauri::Window,
    frame: tauri::State<'_, Frame>,
    event: TitlebarEvent,
) {
    if !frame.custom() {
        return;
    }
    if let Ok(hwnd) = window.hwnd() {
        win::handle(hwnd.0, event);
    }
}

#[cfg(windows)]
mod win {
    use super::TitlebarEvent;
    use std::ptr::null_mut;
    use windows_sys::Win32::{
        Foundation::{HWND, LPARAM, LRESULT, POINT, RECT, WPARAM},
        Graphics::Gdi::{ScreenToClient, ValidateRect},
        UI::{
            Input::KeyboardAndMouse::{
                GetCapture, ReleaseCapture, SetCapture, TrackMouseEvent, TME_LEAVE, TME_NONCLIENT,
                TRACKMOUSEEVENT,
            },
            Shell::{DefSubclassProc, GetWindowSubclass, RemoveWindowSubclass, SetWindowSubclass},
            WindowsAndMessaging::*,
        },
    };

    const ID: usize = 0x414d53;

    // WebView2 is a child HWND. A hit test on the parent alone never makes
    // the window under the pointer a real caption button. Put a native target
    // above just that button for the duration of a mouse hover. Windows owns
    // the Snap Layouts flyout, its timing and the user's multitasking policy.
    unsafe extern "system" fn snap(
        hwnd: HWND,
        msg: u32,
        wp: WPARAM,
        lp: LPARAM,
        _: usize,
        _: usize,
    ) -> LRESULT {
        // SAFETY: the subclass only operates on its own window and parent.
        // No webview pointers or cross-thread state are retained.
        unsafe {
            match msg {
                // The webview paints the glyph and hover tint underneath.
                WM_ERASEBKGND => return 1,
                WM_PAINT => {
                    ValidateRect(hwnd, null_mut());
                    return 0;
                }
                WM_NCHITTEST => return HTMAXBUTTON as LRESULT,
                WM_NCLBUTTONDOWN | WM_NCLBUTTONDBLCLK => {
                    SetCapture(hwnd);
                    return 0;
                }
                WM_LBUTTONUP if GetCapture() == hwnd => {
                    let parent = GetParent(hwnd);
                    let inside = contains(hwnd, lp as i16 as i32, (lp >> 16) as i16 as i32);
                    ReleaseCapture(); // WM_CAPTURECHANGED removes the target
                    if inside {
                        let command = if IsZoomed(parent) != 0 {
                            SC_RESTORE
                        } else {
                            SC_MAXIMIZE
                        };
                        PostMessageW(parent, WM_SYSCOMMAND, command as WPARAM, 0);
                    }
                    return 0;
                }
                WM_NCMOUSELEAVE if GetCapture() == hwnd => return 0,
                WM_NCMOUSELEAVE | WM_CAPTURECHANGED => {
                    DestroyWindow(hwnd);
                    return 0;
                }
                WM_NCDESTROY => {
                    RemoveWindowSubclass(hwnd, Some(snap), ID);
                }
                _ => {}
            }
            DefSubclassProc(hwnd, msg, wp, lp)
        }
    }

    unsafe fn contains(hwnd: HWND, x: i32, y: i32) -> bool {
        let mut rect = RECT::default();
        unsafe {
            GetClientRect(hwnd, &mut rect) != 0
                && (0..rect.right).contains(&x)
                && (0..rect.bottom).contains(&y)
        }
    }

    unsafe fn detach(parent: HWND) {
        unsafe {
            let child = GetDlgItem(parent, ID as i32);
            let mut data = 0;
            if !child.is_null() && GetWindowSubclass(child, Some(snap), ID, &mut data) != 0 {
                DestroyWindow(child);
            }
        }
    }

    unsafe fn attach(parent: HWND, [l, t, r, b]: [i32; 4]) -> HWND {
        unsafe {
            if l >= r || t >= b || !contains(parent, l, t) || !contains(parent, r - 1, b - 1) {
                return null_mut();
            }
            // A non-painting child works even without the compatibility
            // manifest required for WS_EX_LAYERED on child windows.
            let child = CreateWindowExW(
                WS_EX_TRANSPARENT | WS_EX_NOACTIVATE,
                windows_sys::w!("STATIC"),
                null_mut(),
                WS_CHILD,
                l,
                t,
                r - l,
                b - t,
                parent,
                ID as HMENU,
                null_mut(),
                null_mut(),
            );
            if child.is_null() {
                return child;
            }
            if SetWindowSubclass(child, Some(snap), ID, 0) == 0
                || SetWindowPos(
                    child,
                    HWND_TOP,
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW,
                ) == 0
            {
                DestroyWindow(child);
                return null_mut();
            }
            child
        }
    }

    pub(super) fn handle(hwnd: HWND, event: TitlebarEvent) {
        // SAFETY: synchronous Tauri commands execute on the window thread.
        // Only the calling window can supply a rect, in its own client area.
        unsafe {
            detach(hwnd);
            if matches!(event, TitlebarEvent::Leave) {
                return;
            }
            let mut p = POINT::default();
            if GetCursorPos(&mut p) == 0 {
                return;
            }
            if let TitlebarEvent::Hover(rect @ [l, t, r, b]) = event {
                if ScreenToClient(hwnd, &mut p) == 0
                    || !(l..r).contains(&p.x)
                    || !(t..b).contains(&p.y)
                    || GetWindowLongW(hwnd, GWL_STYLE) as u32 & WS_MAXIMIZEBOX == 0
                {
                    return;
                }
                let child = attach(hwnd, rect);
                if child.is_null() {
                    return;
                }
                let mut track = TRACKMOUSEEVENT {
                    cbSize: std::mem::size_of::<TRACKMOUSEEVENT>() as u32,
                    dwFlags: TME_LEAVE | TME_NONCLIENT,
                    hwndTrack: child,
                    dwHoverTime: 0,
                };
                if TrackMouseEvent(&mut track) == 0 {
                    DestroyWindow(child);
                }
            } else {
                let position = ((p.x & 0xffff) | (p.y << 16)) as LPARAM;
                PostMessageW(hwnd, WM_NCRBUTTONUP, HTCAPTION as WPARAM, position);
            }
        }
    }

    #[test]
    fn snap_hit_target_overlays_only_the_button_and_is_removed_on_leave() {
        // SAFETY: hidden thread-local windows. No active desktop, pointer
        // movement or running AMS instance is needed.
        unsafe {
            let parent = CreateWindowExW(
                0,
                windows_sys::w!("STATIC"),
                null_mut(),
                WS_POPUP,
                0,
                0,
                320,
                240,
                null_mut(),
                null_mut(),
                null_mut(),
                null_mut(),
            );
            assert!(!parent.is_null());
            let webview = CreateWindowExW(
                0,
                windows_sys::w!("STATIC"),
                null_mut(),
                WS_CHILD | WS_VISIBLE,
                0,
                0,
                320,
                240,
                parent,
                null_mut(),
                null_mut(),
                null_mut(),
            );
            assert!(!webview.is_null());
            let at = |x, y| ChildWindowFromPoint(parent, POINT { x, y });
            assert_eq!(at(226, 18), webview);
            assert!(attach(parent, [-1, 0, 20, 30]).is_null());
            let target = attach(parent, [220, 0, 270, 40]);
            assert!(!target.is_null());
            assert_eq!(at(220, 0), target);
            assert_eq!(at(269, 39), target);
            assert_eq!(at(270, 39), webview);
            assert_eq!(at(220, 40), webview);
            assert_eq!(
                SendMessageW(target, WM_NCHITTEST, 0, 0),
                HTMAXBUTTON as LRESULT
            );
            SendMessageW(target, WM_NCMOUSELEAVE, 0, 0);
            assert_eq!(at(226, 18), webview);
            assert!(!attach(parent, [220, 0, 270, 40]).is_null());
            handle(parent, TitlebarEvent::Leave);
            assert_eq!(at(226, 18), webview);
            assert_ne!(DestroyWindow(parent), 0);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn native_override_always_wins() {
        assert!(!Frame::new(true).custom());
        assert_eq!(
            Frame::new(false).custom(),
            cfg!(any(windows, target_os = "linux", target_os = "macos"))
        );
    }

    #[test]
    fn overlay_keeps_the_native_buttons_but_replaces_the_caption() {
        let mut window = tauri::utils::config::WindowConfig::default();
        Frame::Overlay.configure_main(&mut window);
        assert!(window.decorations && window.hidden_title);
        assert!(matches!(
            window.title_bar_style,
            tauri::TitleBarStyle::Overlay
        ));
        assert!(window.traffic_light_position.is_some());
        assert!(Frame::Overlay.init_script().contains("macos:true"));
        assert!(Frame::new(true).decorations());
        assert!(!Frame::Borderless.decorations());
    }

    #[cfg(any(windows, target_os = "linux", target_os = "macos"))]
    #[test]
    fn fixed_viewer_frame_matches_the_webview_at_fractional_dpi() {
        assert_eq!(Frame::new(false).height(1.25), 40);
        assert_eq!(Frame::new(true).height(1.25), 0);
        assert!(Frame::new(false).init_script().contains("height:32"));
    }
}

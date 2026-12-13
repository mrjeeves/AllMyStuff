//! Decide before creating the first window. A settings change applies to the
//! next process, including windows restored before the main view is visible.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Frame {
    System,
    Borderless,
    // Keep AppKit's native window and buttons over a full-size webview.
    Overlay,
}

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
/// move, resize, double-click, minimize, toggle-maximize and close directly.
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
    use windows_sys::Win32::{
        Foundation::{HWND, LPARAM, LRESULT, POINT, WPARAM},
        Graphics::Gdi::ScreenToClient,
        UI::{
            Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass},
            WindowsAndMessaging::*,
        },
    };

    const ID: usize = 0x414d53;

    // A single mouse pointer can hover only one caption button at a time.
    // Keep the bounds on the UI thread, without an allocation or a raw
    // pointer in the window's subclass data.
    thread_local! {
        static HOVER: std::cell::Cell<Option<(HWND, [i32; 4])>> = const { std::cell::Cell::new(None) };
    }

    // WebView2 receives the real pointer events. Let Windows identify the
    // button on the top-level HWND for Snap Layouts, without covering the
    // accessible web button or stealing clicks from it.
    unsafe extern "system" fn hit_test(
        hwnd: HWND,
        msg: u32,
        wp: WPARAM,
        lp: LPARAM,
        _: usize,
        _: usize,
    ) -> LRESULT {
        // SAFETY: the subclass is installed on the owning UI thread and
        // only uses the HWND Windows passes to this invocation.
        unsafe {
            if msg == WM_NCHITTEST {
                if let Some((owner, [left, top, right, bottom])) = HOVER.get() {
                    let mut point = POINT {
                        x: lp as i16 as i32,
                        y: (lp >> 16) as i16 as i32,
                    };
                    if owner == hwnd
                        && ScreenToClient(hwnd, &mut point) != 0
                        && (left..right).contains(&point.x)
                        && (top..bottom).contains(&point.y)
                    {
                        return HTMAXBUTTON as LRESULT;
                    }
                }
            } else if msg == WM_NCDESTROY {
                detach(hwnd);
            }
            DefSubclassProc(hwnd, msg, wp, lp)
        }
    }

    unsafe fn detach(hwnd: HWND) {
        if HOVER.get().is_some_and(|(owner, _)| owner == hwnd) {
            HOVER.set(None);
        }
        unsafe {
            RemoveWindowSubclass(hwnd, Some(hit_test), ID);
        }
    }

    unsafe fn attach(hwnd: HWND, rect: [i32; 4]) -> bool {
        if unsafe { SetWindowSubclass(hwnd, Some(hit_test), ID, 0) } == 0 {
            return false;
        }
        HOVER.set(Some((hwnd, rect)));
        true
    }

    pub(super) fn handle(hwnd: HWND, event: TitlebarEvent) {
        // SAFETY: synchronous Tauri commands execute on the window thread.
        // No HWND or pointer is supplied by the webview.
        unsafe {
            if matches!(event, TitlebarEvent::Leave) {
                detach(hwnd);
                PostMessageW(hwnd, WM_NCMOUSELEAVE, 0, 0);
                return;
            }
            let mut point = POINT::default();
            if GetCursorPos(&mut point) == 0 {
                return;
            }
            let position = ((point.x & 0xffff) | (point.y << 16)) as LPARAM;
            if let TitlebarEvent::Hover(rect) = event {
                if !attach(hwnd, rect) {
                    return;
                }
                PostMessageW(hwnd, WM_NCMOUSEMOVE, HTMAXBUTTON as WPARAM, position);
            } else {
                PostMessageW(hwnd, WM_NCRBUTTONUP, HTCAPTION as WPARAM, position);
            }
        }
    }

    #[test]
    fn maximize_hit_test_is_scoped_to_the_hovered_button() {
        use std::ptr::null_mut;
        use windows_sys::Win32::Graphics::Gdi::ClientToScreen;
        // SAFETY: hidden, thread-local Win32 test window. No AMS instance,
        // activation, mouse movement, or desktop session is required.
        unsafe {
            let hwnd = CreateWindowExW(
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
            assert!(!hwnd.is_null());
            let hit = |x, y| {
                let mut pt = POINT { x, y };
                assert_ne!(ClientToScreen(hwnd, &mut pt), 0);
                SendMessageW(
                    hwnd,
                    WM_NCHITTEST,
                    0,
                    ((pt.x & 0xffff) | (pt.y << 16)) as LPARAM,
                )
            };
            assert!(attach(hwnd, [220, 0, 270, 40]));
            assert_eq!(hit(220, 0), HTMAXBUTTON as LRESULT);
            assert_eq!(hit(269, 39), HTMAXBUTTON as LRESULT);
            assert_ne!(hit(270, 39), HTMAXBUTTON as LRESULT);
            assert_ne!(hit(220, 40), HTMAXBUTTON as LRESULT);
            detach(hwnd);
            assert_ne!(hit(220, 0), HTMAXBUTTON as LRESULT);
            assert!(attach(hwnd, [220, 0, 270, 40]));
            assert_ne!(DestroyWindow(hwnd), 0);
            assert!(HOVER.get().is_none());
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

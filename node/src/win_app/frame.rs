use std::mem::size_of;
use windows_sys::Win32::Foundation::{HWND, RECT};
use windows_sys::Win32::Graphics::Dwm::{
    DwmGetWindowAttribute, DWMWA_CAPTION_BUTTON_BOUNDS, DWMWA_EXTENDED_FRAME_BOUNDS,
};
use windows_sys::Win32::UI::HiDpi::{
    SetThreadDpiAwarenessContext, DPI_AWARENESS_CONTEXT, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    GetMenuBarInfo, GetWindowInfo, MENUBARINFO, OBJID_MENU, WINDOWINFO,
};

pub(super) struct PhysicalCoordinates(DPI_AWARENESS_CONTEXT);

impl PhysicalCoordinates {
    pub(super) fn enter() -> Option<Self> {
        let previous =
            unsafe { SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) };
        (!previous.is_null()).then_some(Self(previous))
    }
}

impl Drop for PhysicalCoordinates {
    fn drop(&mut self) {
        unsafe { SetThreadDpiAwarenessContext(self.0) };
    }
}

pub(super) struct WindowFrame {
    pub(super) outer: RECT,
    pub(super) visible: RECT,
    pub(super) content: RECT,
}

impl WindowFrame {
    pub(super) fn read(window: HWND) -> Option<Self> {
        let _physical = PhysicalCoordinates::enter()?;
        let visible = visible_bounds(window)?;
        let mut info = WINDOWINFO {
            cbSize: size_of::<WINDOWINFO>() as u32,
            ..Default::default()
        };
        if unsafe { GetWindowInfo(window, &mut info) } == 0 {
            return None;
        }
        let mut menu = MENUBARINFO {
            cbSize: size_of::<MENUBARINFO>() as u32,
            ..Default::default()
        };
        // Keep the native menu if it lives above the client area. Frameworks
        // that draw their menu inside the client need no special treatment.
        let menu_top = (unsafe { GetMenuBarInfo(window, OBJID_MENU, 0, &mut menu) } != 0
            && menu.rcBar.bottom > menu.rcBar.top
            && (visible.top..info.rcClient.top).contains(&menu.rcBar.top))
        .then_some(menu.rcBar.top);
        // Some custom frames extend the client under the DWM caption buttons.
        let caption_bottom = dwm_rect(window, DWMWA_CAPTION_BUTTON_BOUNDS)
            .map(|buttons| info.rcWindow.top + buttons.bottom)
            .filter(|&bottom| (visible.top..visible.bottom).contains(&bottom));
        let top = info.rcClient.top.max(caption_bottom.unwrap_or(visible.top));
        let content = RECT {
            left: visible.left.max(info.rcClient.left),
            top: visible.top.max(menu_top.unwrap_or(top)),
            right: visible.right.min(info.rcClient.right),
            bottom: visible.bottom.min(info.rcClient.bottom),
        };
        let (width, height) = size(content);
        (width >= 2 && height >= 2).then_some(Self {
            outer: info.rcWindow,
            visible,
            content,
        })
    }

    pub(super) fn captured(&self) -> RECT {
        // If the window is still resizing or enforces its own size, trim any
        // odd final row or column in the same place for video and input.
        let (width, height) = size(self.content);
        RECT {
            right: self.content.left + (width & !1),
            bottom: self.content.top + (height & !1),
            ..self.content
        }
    }
}

pub(super) fn visible_bounds(window: HWND) -> Option<RECT> {
    dwm_rect(window, DWMWA_EXTENDED_FRAME_BOUNDS)
}

fn dwm_rect(window: HWND, attribute: i32) -> Option<RECT> {
    let mut rect = RECT::default();
    let result = unsafe {
        DwmGetWindowAttribute(
            window,
            attribute as u32,
            (&mut rect as *mut RECT).cast(),
            size_of::<RECT>() as u32,
        )
    };
    (result >= 0 && rect.right > rect.left && rect.bottom > rect.top).then_some(rect)
}

pub(super) fn size(rect: RECT) -> (i32, i32) {
    (rect.right - rect.left, rect.bottom - rect.top)
}

use std::ffi::c_void;
use std::mem::size_of;
use std::ptr::{null_mut, NonNull};
use windows_sys::core::BOOL;
use windows_sys::Win32::Foundation::{HWND, LPARAM, POINT, RECT};
use windows_sys::Win32::Graphics::Gdi::{
    CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, GdiFlush, SelectObject,
    BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HBITMAP, HDC,
};
use windows_sys::Win32::Storage::Xps::PrintWindow;
use windows_sys::Win32::UI::Controls::{GetComboBoxInfo, COMBOBOXINFO};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    DrawIconEx, EnumChildWindows, EnumThreadWindows, GetAncestor, GetClassNameW, GetCursorInfo,
    GetForegroundWindow, GetGUIThreadInfo, GetIconInfo, GetWindowRect, GetWindowThreadProcessId,
    IsHungAppWindow, IsWindowVisible, WindowFromPhysicalPoint, CURSORINFO, CURSOR_SHOWING,
    DI_NORMAL, GA_PARENT, GA_ROOT, GUITHREADINFO, GUI_INMENUMODE, ICONINFO,
};
use xcap::image::RgbaImage;

use super::PhysicalCoordinates;

const MAX_POPUPS: usize = 8;
const MAX_POPUP_PIXELS: usize = 2 * 1024 * 1024;

struct ForegroundWindow {
    root: HWND,
    thread: u32,
    gui: GUITHREADINFO,
}

impl ForegroundWindow {
    fn read(root: HWND) -> Option<Self> {
        let mut gui = GUITHREADINFO {
            cbSize: size_of::<GUITHREADINFO>() as u32,
            ..Default::default()
        };
        unsafe {
            if GetForegroundWindow() != root || IsHungAppWindow(root) != 0 {
                return None;
            }
            let thread = GetWindowThreadProcessId(root, null_mut());
            (thread != 0 && GetGUIThreadInfo(thread, &mut gui) != 0).then_some(Self {
                root,
                thread,
                gui,
            })
        }
    }

    fn owns_menu(&self) -> bool {
        // Native menus have no Win32 owner. Their GUI thread tracks the owner.
        self.gui.flags & GUI_INMENUMODE != 0
            && unsafe { GetAncestor(self.gui.hwndMenuOwner, GA_ROOT) == self.root }
    }

    fn combo_list(&self) -> Option<HWND> {
        // An editable combo gives focus to its child edit control.
        let mut control = self.gui.hwndFocus;
        unsafe {
            if GetAncestor(control, GA_ROOT) == self.root {
                while control != self.root && !control.is_null() {
                    if let Some(list) = combo_box_list(control, self.thread) {
                        return Some(list);
                    }
                    control = GetAncestor(control, GA_PARENT);
                }
            }
        }

        // A combo can open without taking keyboard focus. Look through this
        // window's controls only if its thread has captured a detached list.
        let list = self.gui.hwndCapture;
        if !is_combo_list(list, self.thread) {
            return None;
        }
        let mut search = ComboSearch {
            list,
            thread: self.thread,
            found: false,
        };
        // SAFETY: EnumChildWindows runs the callback synchronously.
        unsafe { EnumChildWindows(self.root, Some(find_combo), &mut search as *mut _ as LPARAM) };
        search.found.then_some(list)
    }
}

fn combo_box_list(control: HWND, thread: u32) -> Option<HWND> {
    if !has_class(control, b"ComboBox") {
        return None;
    }
    let mut info = COMBOBOXINFO {
        cbSize: size_of::<COMBOBOXINFO>() as u32,
        ..Default::default()
    };
    // Use the control's own list handle because the native popup can have
    // no Win32 owner.
    (unsafe {
        GetWindowThreadProcessId(control, null_mut()) == thread
            && GetComboBoxInfo(control, &mut info) != 0
    } && is_combo_list(info.hwndList, thread))
    .then_some(info.hwndList)
}

fn is_combo_list(list: HWND, thread: u32) -> bool {
    !list.is_null()
        && unsafe {
            GetWindowThreadProcessId(list, null_mut()) == thread
                && GetAncestor(list, GA_ROOT) == list
                && IsWindowVisible(list) != 0
        }
        && has_class(list, b"ComboLBox")
}

struct ComboSearch {
    list: HWND,
    thread: u32,
    found: bool,
}

unsafe extern "system" fn find_combo(control: HWND, data: LPARAM) -> BOOL {
    // SAFETY: The caller provides a unique search for this enumeration.
    let search = unsafe { &mut *(data as *mut ComboSearch) };
    search.found = combo_box_list(control, search.thread) == Some(search.list);
    (!search.found).into()
}

fn has_class(window: HWND, expected: &[u8]) -> bool {
    let mut class = [0; 16];
    let len = unsafe { GetClassNameW(window, class.as_mut_ptr(), class.len() as i32) };
    len as usize == expected.len()
        && class[..expected.len()]
            .iter()
            .copied()
            .eq(expected.iter().copied().map(u16::from))
}

fn is_menu(window: HWND) -> bool {
    has_class(window, b"#32768") && unsafe { IsWindowVisible(window) != 0 }
}

pub(super) fn is_attached(parent: HWND, popup: HWND) -> bool {
    let Some(foreground) = ForegroundWindow::read(parent) else {
        return false;
    };
    if unsafe { GetWindowThreadProcessId(popup, null_mut()) } != foreground.thread {
        return false;
    }
    if is_menu(popup) {
        foreground.owns_menu()
    } else {
        has_class(popup, b"ComboLBox") && foreground.combo_list() == Some(popup)
    }
}

pub(super) fn contains(rect: RECT, point: POINT) -> bool {
    (rect.left..rect.right).contains(&point.x) && (rect.top..rect.bottom).contains(&point.y)
}

pub(super) struct Popups {
    parent: HWND,
    windows: Vec<HWND>,
}

impl Popups {
    pub(super) fn find(parent: HWND) -> Option<Self> {
        let foreground = ForegroundWindow::read(parent)?;
        let mut windows = Vec::new();
        if foreground.owns_menu() {
            // SAFETY: The callback is synchronous and has exclusive use of the list.
            unsafe {
                EnumThreadWindows(
                    foreground.thread,
                    Some(collect_menu),
                    &mut windows as *mut _ as LPARAM,
                )
            };
        } else if let Some(list) = foreground.combo_list() {
            windows.push(list);
        }
        (!windows.is_empty()).then_some(Self { parent, windows })
    }

    pub(super) fn paint(&self, bounds: RECT, frame: &mut RgbaImage) -> bool {
        // GetWindowRect and the cursor must use the same physical coordinates
        // as the DWM frame, including on monitors with different DPI.
        let Some(_physical) = PhysicalCoordinates::enter() else {
            return false;
        };
        let mut painted = false;
        // The topmost popup is enumerated first. Paint it after its parent menu.
        for &popup in self.windows.iter().rev() {
            painted |= self.paint_popup(popup, bounds, frame);
        }
        painted
    }

    fn paint_popup(&self, popup: HWND, bounds: RECT, frame: &mut RgbaImage) -> bool {
        let mut rect = RECT::default();
        if !is_attached(self.parent, popup) || unsafe { GetWindowRect(popup, &mut rect) } == 0 {
            return false;
        }
        let left = rect.left.max(bounds.left);
        let top = rect.top.max(bounds.top);
        let right = rect.right.min(bounds.right);
        let bottom = rect.bottom.min(bounds.bottom);
        if left >= right || top >= bottom {
            return false;
        }
        let Some(bitmap) = PopupBitmap::new(rect.right - rect.left, rect.bottom - rect.top) else {
            return false;
        };
        // Ask the verified native popup to draw into our private bitmap. No
        // desktop pixels or other windows enter the application stream.
        if unsafe { PrintWindow(popup, bitmap.dc, 0) } == 0 || !is_attached(self.parent, popup) {
            return false;
        }
        bitmap.draw_cursor(popup, rect);
        let bgra = bitmap.pixels();
        for y in top..bottom {
            let src = ((y - rect.top) * (rect.right - rect.left) + left - rect.left) as usize * 4;
            let dst = ((y - bounds.top) * frame.width() as i32 + left - bounds.left) as usize * 4;
            let len = (right - left) as usize * 4;
            for (out, pixel) in frame.as_mut()[dst..dst + len]
                .chunks_exact_mut(4)
                .zip(bgra[src..src + len].chunks_exact(4))
            {
                out.copy_from_slice(&[pixel[2], pixel[1], pixel[0], 255]);
            }
        }
        true
    }
}

unsafe extern "system" fn collect_menu(window: HWND, data: LPARAM) -> BOOL {
    // SAFETY: EnumThreadWindows calls us synchronously with a live, unique Vec.
    let windows = unsafe { &mut *(data as *mut Vec<HWND>) };
    if is_menu(window) {
        windows.push(window);
    }
    (windows.len() < MAX_POPUPS).into()
}

struct PopupBitmap {
    dc: HDC,
    bitmap: HBITMAP,
    bits: NonNull<u8>,
    length: usize,
}

impl PopupBitmap {
    fn new(width: i32, height: i32) -> Option<Self> {
        let pixels = usize::try_from(width)
            .ok()?
            .checked_mul(usize::try_from(height).ok()?)?;
        if !(1..=MAX_POPUP_PIXELS).contains(&pixels) {
            return None;
        }
        let info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: width,
                biHeight: -height,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut bits = null_mut::<c_void>();
        // SAFETY: The DIB supplies a top-down, tightly packed 32-bit buffer.
        unsafe {
            let dc = CreateCompatibleDC(null_mut());
            if dc.is_null() {
                return None;
            }
            let bitmap = CreateDIBSection(dc, &info, DIB_RGB_COLORS, &mut bits, null_mut(), 0);
            if let Some(bits) = NonNull::new(bits.cast::<u8>()).filter(|_| !bitmap.is_null()) {
                if !SelectObject(dc, bitmap).is_null() {
                    // A native theme can leave pixels at the corners untouched.
                    bits.as_ptr().write_bytes(0, pixels * 4);
                    return Some(Self {
                        dc,
                        bitmap,
                        bits,
                        length: pixels * 4,
                    });
                }
            }
            DeleteDC(dc);
            if !bitmap.is_null() {
                DeleteObject(bitmap);
            }
            None
        }
    }

    fn draw_cursor(&self, popup: HWND, rect: RECT) {
        let mut cursor = CURSORINFO {
            cbSize: size_of::<CURSORINFO>() as u32,
            ..Default::default()
        };
        // The main compositor draws its own cursor. Draw the same native icon
        // above the dropdown or menu when the pointer is over this popup.
        unsafe {
            if GetCursorInfo(&mut cursor) == 0
                || cursor.flags & CURSOR_SHOWING == 0
                || !contains(rect, cursor.ptScreenPos)
                || GetAncestor(WindowFromPhysicalPoint(cursor.ptScreenPos), GA_ROOT) != popup
            {
                return;
            }
            let mut icon = ICONINFO::default();
            if GetIconInfo(cursor.hCursor, &mut icon) == 0 {
                return;
            }
            DrawIconEx(
                self.dc,
                cursor.ptScreenPos.x - rect.left - icon.xHotspot as i32,
                cursor.ptScreenPos.y - rect.top - icon.yHotspot as i32,
                cursor.hCursor,
                0,
                0,
                0,
                null_mut(),
                DI_NORMAL,
            );
            if !icon.hbmMask.is_null() {
                DeleteObject(icon.hbmMask);
            }
            if !icon.hbmColor.is_null() {
                DeleteObject(icon.hbmColor);
            }
        }
    }

    fn pixels(&self) -> &[u8] {
        // SAFETY: GDI has finished drawing before we read the live DIB.
        unsafe {
            GdiFlush();
            std::slice::from_raw_parts(self.bits.as_ptr(), self.length)
        }
    }
}

impl Drop for PopupBitmap {
    fn drop(&mut self) {
        unsafe {
            DeleteDC(self.dc);
            DeleteObject(self.bitmap);
        }
    }
}

#[cfg(test)]
mod tests;

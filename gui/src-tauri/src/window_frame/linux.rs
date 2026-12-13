//! Use the original GTK press and its device/time for the compositor grab.
//! A Wayland surface has no reliable global position. Hit-test only in the
//! full-window webview's logical coordinates, including at HiDPI scales.
use gtk::{
    gdk::{Cursor, EventType, ModifierType, WindowEdge, WindowState},
    glib::Propagation,
    prelude::*,
};
use std::cell::Cell;

fn hit_test(x: f64, y: f64, w: i32, h: i32) -> Option<(WindowEdge, &'static str)> {
    use WindowEdge::*;
    const GRIP: f64 = 6.0;
    const CORNER: f64 = 12.0;
    let right = w as f64 - x;
    let bottom = h as f64 - y;
    if x < 0.0 || y < 0.0 || right <= 0.0 || bottom <= 0.0 {
        return None;
    }
    // Extend corners along each edge without taking a larger bite out of
    // the close button, scrollbar or console.
    if x >= GRIP && right > GRIP && y >= GRIP && bottom > GRIP {
        return None;
    }
    Some(
        match (x < CORNER, right <= CORNER, y < CORNER, bottom <= CORNER) {
            (true, _, true, _) => (NorthWest, "nw-resize"),
            (_, true, true, _) => (NorthEast, "ne-resize"),
            (true, _, _, true) => (SouthWest, "sw-resize"),
            (_, true, _, true) => (SouthEast, "se-resize"),
            (true, _, _, _) => (West, "w-resize"),
            (_, true, _, _) => (East, "e-resize"),
            (_, _, true, _) => (North, "n-resize"),
            _ => (South, "s-resize"),
        },
    )
}

pub(super) fn install(view: &gtk::Widget) {
    // GtkWidget::event runs before WebKit and the generic Tauri
    // button-press-event handler. Claim a resize exactly once.
    let active = Cell::new(None);
    view.connect_event(move |view, event| {
        let button = match event.event_type() {
            EventType::ButtonPress if event.button() == Some(1) => Some(1),
            EventType::TouchBegin => Some(0),
            EventType::MotionNotify | EventType::LeaveNotify => None,
            _ => return Propagation::Proceed,
        };
        let Some(surface) = view.window() else {
            return Propagation::Proceed;
        };
        let target = || {
            if event.event_type() == EventType::LeaveNotify
                || event.state()?.intersects(
                    ModifierType::BUTTON1_MASK
                        | ModifierType::BUTTON2_MASK
                        | ModifierType::BUTTON3_MASK,
                )
            {
                return None;
            }
            let (x, y) = event.coords()?;
            let hit = hit_test(x, y, view.allocated_width(), view.allocated_height())?;
            let window = view.toplevel()?.downcast::<gtk::Window>().ok()?;
            let top = window.window()?;
            if window.is_decorated()
                || !window.is_resizable()
                || top
                    .state()
                    .intersects(WindowState::MAXIMIZED | WindowState::FULLSCREEN)
            {
                return None;
            }
            Some((hit, top))
        };
        let Some(((edge, name), top)) = target() else {
            if active.take().is_some() {
                surface.set_cursor(None);
            }
            return Propagation::Proceed;
        };
        if let Some(button) = button {
            let (Some(device), Some((x, y))) = (event.device(), event.root_coords()) else {
                return Propagation::Proceed;
            };
            top.begin_resize_drag_for_device(
                edge,
                &device,
                button,
                x as i32,
                y as i32,
                event.time(),
            );
        } else if active.replace(Some(edge)) != Some(edge) {
            surface.set_cursor(Cursor::from_name(&surface.display(), name).as_ref());
        }
        Propagation::Stop
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use WindowEdge::*;

    #[test]
    fn all_edges_and_corners_use_logical_coordinates() {
        for (w, h) in [(300, 148), (1657, 1381)] {
            let (r, b) = (w as f64 - 0.5, h as f64 - 0.5);
            for (x, y, edge) in [
                (0., 0., NorthWest),
                (r, 10., NorthEast),
                (9., b, SouthWest),
                (r, b, SouthEast),
                (80., 1., North),
                (80., b, South),
                (3., 70., West),
                (r, 70., East),
            ] {
                assert_eq!(hit_test(x, y, w, h).unwrap().0, edge);
            }
            for (x, y) in [
                (6., 6.),
                (r - 10., 16.),
                (100., 100.),
                (-1., 0.),
                (r + 0.5, b),
            ] {
                assert!(hit_test(x, y, w, h).is_none());
            }
        }
    }
}

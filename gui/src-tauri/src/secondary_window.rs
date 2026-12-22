use std::{
    collections::HashMap,
    future::Future,
    sync::{Arc, Mutex, OnceLock, Weak},
    time::Duration,
};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, PhysicalPosition, PhysicalSize, Window};

type LaunchLock = tokio::sync::Mutex<()>;

pub(crate) struct InitialPlacement {
    pub(crate) inner_size: (f64, f64),
    pub(crate) bounds: Option<(tauri::PhysicalPosition<i32>, tauri::PhysicalSize<u32>)>,
    pub(crate) maximized: bool,
    pub(crate) fullscreen: bool,
    pub(crate) focus: bool,
    pub(crate) console: Option<crate::console_window::ConsoleWindow>,
}

impl From<(f64, f64)> for InitialPlacement {
    fn from(inner_size: (f64, f64)) -> Self {
        Self {
            inner_size,
            bounds: None,
            maximized: false,
            fullscreen: false,
            focus: true,
            console: None,
        }
    }
}

/// WKWebView queues scripts while a new page is loading, but Wry drops their
/// evaluation callbacks in that path. A dropped sender means the renderer is
/// not ready yet; the launcher's existing deadline still bounds every retry.
pub async fn renderer_ready_reply(reply: tokio::sync::oneshot::Receiver<bool>) -> bool {
    reply.await.unwrap_or(false)
}

/// Coalesce concurrent opens for the same window without holding up launches
/// for other machines. Weak entries disappear when no launch is using them.
pub fn launch_lock(label: &str) -> Arc<LaunchLock> {
    static LOCKS: OnceLock<Mutex<HashMap<String, Weak<LaunchLock>>>> = OnceLock::new();
    let mut locks = LOCKS.get_or_init(Mutex::default).lock().unwrap();
    locks.retain(|_, lock| lock.strong_count() > 0);
    if let Some(lock) = locks.get(label).and_then(Weak::upgrade) {
        return lock;
    }
    let lock = Arc::new(LaunchLock::new(()));
    locks.insert(label.to_string(), Arc::downgrade(&lock));
    lock
}

/// Wait for both a responsive renderer and a mounted app. A renderer that
/// accepts an eval but never calls back must be bounded by the same deadline.
pub async fn wait_until_ready<F, P>(mut probe: F, timeout: Duration) -> Result<(), String>
where
    F: FnMut() -> P,
    P: Future<Output = Result<bool, String>>,
{
    tokio::time::timeout(timeout, async {
        loop {
            if probe().await? {
                return Ok(());
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    })
    .await
    .map_err(|_| "The window did not finish starting. Please try again.".to_string())?
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub(crate) struct Position {
    x: i32,
    y: i32,
}

impl Position {
    pub(crate) fn active_display(window: &Window) -> Option<Self> {
        let monitor = window.current_monitor().ok()??;
        let origin = monitor.work_area().position;
        Some(Self {
            x: origin.x,
            y: origin.y,
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub(crate) struct Frame {
    position: Option<Position>,
    width: u32,
    height: u32,
    frame_width: u32,
    frame_height: u32,
    scale: f64,
}

#[derive(Clone, Copy)]
struct WorkArea {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    scale: f64,
}

impl From<&tauri::window::Monitor> for WorkArea {
    fn from(monitor: &tauri::window::Monitor) -> Self {
        let area = monitor.work_area();
        Self {
            x: area.position.x,
            y: area.position.y,
            width: area.size.width,
            height: area.size.height,
            scale: monitor.scale_factor(),
        }
    }
}

impl Frame {
    /// The first geometry event can already be maximized or fullscreen.
    /// Seed a normal-size frame on that display for the next launch.
    pub(crate) fn on_display(origin: Position, size: (f64, f64)) -> Self {
        Self {
            position: Some(origin),
            width: size.0.round() as u32,
            height: size.1.round() as u32,
            frame_width: 0,
            frame_height: 0,
            scale: 1.0,
        }
    }

    pub(crate) fn apply(self, app: &AppHandle, placement: &mut InitialPlacement) {
        self.apply_on_display(app, placement, None);
    }

    pub(crate) fn apply_on_display(
        self,
        app: &AppHandle,
        placement: &mut InitialPlacement,
        display: Option<Position>,
    ) {
        if let Some(saved) = self.placement(app, display) {
            placement.inner_size = saved.inner_size;
            placement.bounds = saved.bounds;
        }
    }

    pub(crate) fn placement(
        self,
        app: &AppHandle,
        display: Option<Position>,
    ) -> Option<InitialPlacement> {
        if !self.valid() {
            return None;
        }
        let mut placement = InitialPlacement::from(self.logical_size());
        let monitors = app.available_monitors().unwrap_or_default();
        let areas: Vec<_> = monitors.iter().map(WorkArea::from).collect();
        let primary = app
            .primary_monitor()
            .ok()
            .flatten()
            .as_ref()
            .map(WorkArea::from);
        placement.bounds = self.restore_position(&areas, primary, display);
        Some(placement)
    }

    pub(crate) fn logical_size(&self) -> (f64, f64) {
        (
            self.width as f64 / self.scale,
            self.height as f64 / self.scale,
        )
    }

    fn valid(&self) -> bool {
        self.width > 0 && self.height > 0 && self.scale.is_finite() && self.scale > 0.0
    }

    pub(crate) fn capture(window: &Window) -> Option<Self> {
        let inner = window.inner_size().ok()?;
        let outer = window.outer_size().unwrap_or(inner);
        let frame = Self {
            position: window.outer_position().ok().map(|position| Position {
                x: position.x,
                y: position.y,
            }),
            width: inner.width,
            height: inner.height,
            frame_width: outer.width.saturating_sub(inner.width),
            frame_height: outer.height.saturating_sub(inner.height),
            scale: window.scale_factor().ok()?,
        };
        frame.valid().then_some(frame)
    }

    fn restore_position(
        self,
        areas: &[WorkArea],
        primary: Option<WorkArea>,
        display: Option<Position>,
    ) -> Option<(PhysicalPosition<i32>, PhysicalSize<u32>)> {
        let position = self.position.or(display)?;
        let outer_width = self.width.saturating_add(self.frame_width);
        let outer_height = self.height.saturating_add(self.frame_height);
        let overlap = |area: &WorkArea| {
            let overlap_width = intersection(position.x, outer_width, area.x, area.width);
            let overlap_height = intersection(position.y, outer_height, area.y, area.height);
            overlap_width * overlap_height
        };
        let old_display = areas
            .iter()
            .filter(|area| overlap(area) > 0)
            .max_by_key(|area| overlap(area))
            .copied();
        let preferred_display = display.and_then(|position| {
            areas
                .iter()
                .copied()
                .find(|area| (area.x, area.y) == (position.x, position.y))
        });
        let area = preferred_display
            .or(old_display)
            .or(primary)
            .or_else(|| areas.first().copied())?;
        let scale = area.scale / self.scale;
        // Keep exact coordinates when the title bar is reachable, including
        // snapped windows and windows spanning two displays.
        let title_width = self.width.min(120);
        let title_height = outer_height.min(24);
        let title_y = position.y.saturating_add((self.frame_width / 2) as i32);
        if scale == 1.0
            && preferred_display.is_none_or(|preferred| {
                old_display.is_some_and(|old| (preferred.x, preferred.y) == (old.x, old.y))
            })
            && areas.iter().any(|area| {
                intersection(position.x, outer_width, area.x, area.width) >= u64::from(title_width)
                    && intersection(title_y, title_height, area.y, area.height)
                        == u64::from(title_height)
            })
        {
            return Some((
                PhysicalPosition::new(position.x, position.y),
                PhysicalSize::new(self.width, self.height),
            ));
        }
        let size = |size: u32| (size as f64 * scale).round() as u32;
        let frame_width = size(self.frame_width);
        let frame_height = size(self.frame_height);
        let width = size(self.width).clamp(1, area.width.saturating_sub(frame_width).max(1));
        let height = size(self.height).clamp(1, area.height.saturating_sub(frame_height).max(1));
        let remaining_x = i64::from(area.width.saturating_sub(width.saturating_add(frame_width)));
        let remaining_y = i64::from(
            area.height
                .saturating_sub(height.saturating_add(frame_height)),
        );
        let offset = |saved: i32, start: Option<i32>, remaining: i64| {
            if let Some(start) = start {
                (i64::from(saved) - i64::from(start)).clamp(0, remaining)
            } else {
                remaining / 2
            }
        };
        let x = i64::from(area.x) + offset(position.x, old_display.map(|a| a.x), remaining_x);
        let y = i64::from(area.y) + offset(position.y, old_display.map(|a| a.y), remaining_y);
        Some((
            PhysicalPosition::new(
                x.clamp(i64::from(i32::MIN), i64::from(i32::MAX)) as i32,
                y.clamp(i64::from(i32::MIN), i64::from(i32::MAX)) as i32,
            ),
            PhysicalSize::new(width, height),
        ))
    }
}

type FixedApplicationSize = allmystuff_protocol::app::FixedApplicationSize;

pub(crate) async fn fit_fixed_application_window(
    window: &Window,
    fixed: FixedApplicationSize,
) -> Result<(), String> {
    let work_area = window
        .current_monitor()
        .map_err(|error| error.to_string())?
        .map(|monitor| monitor.work_area().size);

    #[cfg(target_os = "macos")]
    {
        let (reply, result) = tokio::sync::oneshot::channel();
        let native_window = window.clone();
        window
            .run_on_main_thread(move || {
                let _ = reply.send(fit_macos_application_window(
                    &native_window,
                    fixed,
                    work_area,
                ));
            })
            .map_err(|error| error.to_string())?;
        result.await.map_err(|error| error.to_string())?
    }
    #[cfg(not(target_os = "macos"))]
    {
        let inner = window.inner_size().map_err(|error| error.to_string())?;
        let outer = window.outer_size().unwrap_or(inner);
        let chrome = PhysicalSize::new(
            outer.width.saturating_sub(inner.width),
            outer.height.saturating_sub(inner.height),
        );
        let scale = window.scale_factor().map_err(|error| error.to_string())?;
        use tauri::Manager;
        // Native borders are outside inner_size. Our title bar is inside it.
        let title = window.state::<crate::window_frame::Frame>().height(scale);
        let size = fixed_application_frame_size(
            fixed,
            scale,
            drawable_work_area(work_area, chrome),
            PhysicalSize::new(0, title),
        );
        if size != inner {
            window.set_size(size).map_err(|error| error.to_string())?;
        }
        Ok(())
    }
}

#[cfg(target_os = "macos")]
fn fit_macos_application_window(
    window: &Window,
    fixed: FixedApplicationSize,
    work_area: Option<PhysicalSize<u32>>,
) -> Result<(), String> {
    let native = window.ns_window().map_err(|error| error.to_string())?;
    // SAFETY: This is the live window's NSWindow, used on the main thread.
    let native = unsafe { native.cast::<objc2_app_kit::NSWindow>().as_ref() }
        .ok_or("missing native application window")?;
    let mut frame = native.frame();
    use tauri::Manager;
    let scale = native.backingScaleFactor();
    let mode = window.state::<crate::window_frame::Frame>();
    // Overlay mode draws the AMS header in the full-size content view. The
    // traffic lights occupy that same strip, so never add both title heights.
    let chrome = if mode.custom() {
        PhysicalSize::new(0, mode.height(scale))
    } else {
        let drawable = native.contentLayoutRect();
        tauri::LogicalSize::new(
            (frame.size.width - drawable.size.width).max(0.0),
            (frame.size.height - drawable.size.height).max(0.0),
        )
        .to_physical::<u32>(scale)
    };
    let size =
        fixed_application_frame_size(fixed, scale, work_area, chrome).to_logical::<f64>(scale);
    if frame.size.width != size.width || frame.size.height != size.height {
        // AppKit's frame origin is the lower-left corner. Keep the title bar in place.
        frame.origin.y += frame.size.height - size.height;
        frame.size.width = size.width;
        frame.size.height = size.height;
        native.setFrame_display(frame, true);
    }
    Ok(())
}

fn drawable_work_area(
    work_area: Option<PhysicalSize<u32>>,
    chrome: PhysicalSize<u32>,
) -> Option<PhysicalSize<u32>> {
    work_area.map(|area| {
        PhysicalSize::new(
            area.width.saturating_sub(chrome.width),
            area.height.saturating_sub(chrome.height),
        )
    })
}

fn fixed_application_frame_size(
    fixed: FixedApplicationSize,
    scale: f64,
    work_area: Option<PhysicalSize<u32>>,
    chrome: PhysicalSize<u32>,
) -> PhysicalSize<u32> {
    let drawable = fixed_application_size(fixed, scale, drawable_work_area(work_area, chrome));
    PhysicalSize::new(
        drawable.width + chrome.width,
        drawable.height + chrome.height,
    )
}

/// Translate the host's drawable pixels through both displays' scale factors.
/// Shrink proportionally if the dialog exceeds the viewer's work area.
fn fixed_application_size(
    fixed: FixedApplicationSize,
    viewer_scale: f64,
    available: Option<PhysicalSize<u32>>,
) -> PhysicalSize<u32> {
    let ratio = viewer_scale * 1000.0 / f64::from(fixed.scale_milli);
    let width = f64::from(fixed.width) * ratio;
    let height = f64::from(fixed.height) * ratio;
    let fit = available.map_or(1.0, |area| {
        (f64::from(area.width.max(1)) / width)
            .min(f64::from(area.height.max(1)) / height)
            .min(1.0)
    });
    PhysicalSize::new(
        (width * fit).round().max(1.0) as u32,
        (height * fit).round().max(1.0) as u32,
    )
}

fn intersection(first: i32, first_size: u32, second: i32, second_size: u32) -> u64 {
    let first = i64::from(first);
    let second = i64::from(second);
    let end = (first + i64::from(first_size)).min(second + i64::from(second_size));
    (end - first.max(second)).max(0) as u64
}

#[cfg(test)]
pub(crate) fn test_frame(x: i32, y: i32) -> Frame {
    Frame {
        position: Some(Position { x, y }),
        width: 517,
        height: 291,
        frame_width: 16,
        frame_height: 40,
        scale: 1.0,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    use super::test_frame as frame;

    #[test]
    fn fixed_application_frame_leaves_room_for_the_retina_title_bar() {
        let fixed = FixedApplicationSize {
            width: 306,
            height: 132,
            scale_milli: 1000,
        };
        let chrome = PhysicalSize::new(0, crate::window_frame::Frame::Overlay.height(2.0));
        assert_eq!(
            fixed_application_frame_size(fixed, 2.0, None, chrome),
            PhysicalSize::new(612, 328),
        );
        assert_eq!(
            fixed_application_frame_size(fixed, 2.0, Some(PhysicalSize::new(550, 264)), chrome,),
            PhysicalSize::new(464, 264),
        );
    }

    #[test]
    fn fixed_application_size_respects_host_scale_and_viewer_work_area() {
        use allmystuff_protocol::app::FixedApplicationSize;

        let fixed = FixedApplicationSize {
            width: 450,
            height: 210,
            scale_milli: 1500,
        };
        assert_eq!(
            fixed_application_size(fixed, 2.0, None),
            PhysicalSize::new(600, 280)
        );
        assert_eq!(
            fixed_application_size(fixed, 2.0, Some(PhysicalSize::new(480, 220))),
            PhysicalSize::new(471, 220)
        );
    }

    #[test]
    fn preserves_a_manual_size_and_position_on_a_secondary_display() {
        let secondary = WorkArea {
            x: -1600,
            y: 0,
            width: 1600,
            height: 960,
            scale: 1.0,
        };
        let saved = frame(-873, 125);
        let (position, size) = saved.restore_position(&[secondary], None, None).unwrap();
        assert_eq!(position, PhysicalPosition::new(-873, 125));
        assert_eq!(size, PhysicalSize::new(517, 291));
    }

    #[test]
    fn keeps_the_exact_size_and_position_of_a_window_spanning_displays() {
        let left = WorkArea {
            x: -800,
            y: 0,
            width: 800,
            height: 600,
            scale: 1.0,
        };
        let right = WorkArea { x: 0, ..left };
        let saved = Frame {
            width: 945,
            ..frame(-440, 125)
        };
        let (position, size) = saved
            .restore_position(&[left, right], Some(right), None)
            .unwrap();
        assert_eq!(position, PhysicalPosition::new(-440, 125));
        assert_eq!(size, PhysicalSize::new(945, 291));
    }

    #[test]
    fn a_disconnected_monitor_falls_back_to_a_visible_window_on_the_primary_display() {
        let primary = WorkArea {
            x: 0,
            y: 0,
            width: 800,
            height: 550,
            scale: 1.25,
        };
        let saved = Frame {
            width: 900,
            ..frame(-2048, 125)
        };
        let (position, size) = saved
            .restore_position(&[primary], Some(primary), None)
            .unwrap();
        assert_eq!(position, PhysicalPosition::new(0, 68));
        assert_eq!(size, PhysicalSize::new(780, 364));
    }

    #[test]
    fn maximized_window_can_reopen_on_a_different_display_than_its_windowed_frame() {
        let primary = WorkArea {
            x: 0,
            y: 0,
            width: 1600,
            height: 960,
            scale: 1.0,
        };
        let secondary = WorkArea {
            x: -1600,
            ..primary
        };
        let display = Position {
            x: secondary.x,
            y: secondary.y,
        };
        let (position, size) = frame(80, 100)
            .restore_position(&[primary, secondary], Some(primary), Some(display))
            .unwrap();
        assert_eq!(position, PhysicalPosition::new(-1520, 100));
        assert_eq!(size, PhysicalSize::new(517, 291));
    }

    #[test]
    fn first_popout_already_fullscreen_targets_the_remembered_monitor() {
        let primary = WorkArea {
            x: 0,
            y: 0,
            width: 1600,
            height: 960,
            scale: 1.0,
        };
        let wing = WorkArea {
            x: -1600,
            ..primary
        };
        let origin = Position {
            x: wing.x,
            y: wing.y,
        };
        let saved = Frame::on_display(origin, (880.0, 560.0));
        let (position, size) = saved
            .restore_position(&[primary, wing], Some(primary), Some(origin))
            .unwrap();
        assert_eq!(position, PhysicalPosition::new(-1600, 0));
        assert_eq!(size, PhysicalSize::new(880, 560));
        let (fallback, _) = saved
            .restore_position(&[primary], Some(primary), Some(origin))
            .unwrap();
        assert!(fallback.x >= 0);
    }

    #[tokio::test]
    async fn dropped_loading_callback_retries_until_the_renderer_is_mounted() {
        let mut calls = 0;
        wait_until_ready(
            || {
                calls += 1;
                let (tx, rx) = tokio::sync::oneshot::channel();
                // Wry drops the initial callback while WKWebView is loading.
                // The next evaluation works before Svelte has mounted, then
                // the mounted app finally answers true.
                if calls > 1 {
                    tx.send(calls == 3).unwrap();
                }
                async move { Ok(renderer_ready_reply(rx).await) }
            },
            Duration::from_secs(2),
        )
        .await
        .unwrap();
        assert_eq!(calls, 3);
    }

    #[tokio::test]
    async fn duplicate_clicks_wait_but_other_machines_can_open() {
        let first = launch_lock("console-test-first");
        let first_guard = first.lock().await;
        let duplicate = launch_lock("console-test-first");
        assert!(duplicate.try_lock().is_err());
        let other = launch_lock("console-test-other");
        assert!(other.try_lock().is_ok());
        drop(first_guard);
        assert!(duplicate.try_lock().is_ok());
    }

    #[tokio::test]
    async fn waits_for_app_mount_before_succeeding() {
        let mut calls = 0;
        wait_until_ready(
            || {
                calls += 1;
                std::future::ready(Ok(calls == 3))
            },
            Duration::from_secs(2),
        )
        .await
        .unwrap();
        assert_eq!(calls, 3);
    }

    #[tokio::test]
    async fn missing_renderer_callback_cannot_hold_launch_forever() {
        let error = wait_until_ready(
            std::future::pending::<Result<bool, String>>,
            Duration::from_millis(20),
        )
        .await
        .unwrap_err();
        assert!(error.contains("try again"));
        // A failed launch does not leave a pending probe blocking the retry.
        wait_until_ready(|| std::future::ready(Ok(true)), Duration::from_secs(1))
            .await
            .unwrap();
    }

    #[tokio::test]
    async fn failed_mount_is_bounded_even_when_renderer_answers() {
        assert!(
            wait_until_ready(|| std::future::ready(Ok(false)), Duration::from_millis(20))
                .await
                .is_err()
        );
    }

    #[tokio::test]
    async fn native_errors_reach_the_caller_without_waiting_for_deadline() {
        let result = wait_until_ready(
            || std::future::ready(Err("window was destroyed".into())),
            Duration::from_secs(1),
        )
        .await;
        assert_eq!(result, Err("window was destroyed".into()));
    }
}

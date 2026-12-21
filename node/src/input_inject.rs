//! The input media plane's *sink* side: apply a remote console's keyboard
//! and mouse events to this machine, via `enigo` (SendInput on Windows,
//! CoreGraphics on macOS, X11 on Linux).
//!
//! Mouse coordinates arrive normalized 0..1 over the sender's *view of one
//! of our screens* (the paired display stream) plus which screen that is —
//! the `screen` field of [`InputAction::MouseMove`], absent for the
//! primary. Injection resolves that monitor's rectangle in the global
//! desktop space and lands the cursor inside it, so control follows the
//! screen the console is showing. The two ends still never negotiate
//! resolutions — exactly the piKVM model, one monitor at a time.
//!
//! On Windows the absolute move is raised by hand (`SendInput` with
//! `MOUSEEVENTF_VIRTUALDESK`): enigo's absolute coordinates normalize
//! against the primary monitor only, which physically can't express a
//! point on a second screen. macOS and X11 take global coordinates
//! through enigo directly.
//!
//! Keys arrive as the DOM `KeyboardEvent.key` value (the layout-resolved
//! character or a name like "Enter"), plus — from senders that know it —
//! the physical `KeyboardEvent.code` ("KeyC"). Injection assumes key
//! *combinations* are the norm, not the exception:
//!
//! - Plain typing with no modifier held injects the resolved character
//!   as itself, so the *typist's* layout wins.
//! - With Shift held the resolved character is the *shifted* one ("A",
//!   "!", "?"), which must not be injected as itself: that would shift a
//!   key whose unshifted face is already the symbol, and the held Shift
//!   either doubles up or (on X11's Unicode keycode remap) lands on an
//!   empty shift level and types nothing. Instead the unshifted keycap of
//!   the physical key is injected and the forwarded Shift composes it —
//!   the base letter for "A", the digit "1" for "!", just like hardware.
//! - A chord (Ctrl/Alt/Meta held) resolves through the *physical* key:
//!   Ctrl+C must land on the remote's C key, never on whatever character
//!   the sender's layout composed under the held modifiers.
//! - Each route's pressed keys are remembered, so a keyup releases
//!   exactly the key its keydown pressed (Shift+1 goes down as "!" but
//!   comes up as "1" — without the memory the remote keeps a stuck key),
//!   and a route tearing down mid-chord lifts everything it still held.
//!
//! `Enigo` isn't `Send`, so one dedicated thread owns it and drains a
//! channel of commands; the mesh just calls [`Injector::apply`] after its
//! route/ownership gates pass. The thread starts lazily on the first
//! event and dies with the app.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc};
use std::time::{Duration, Instant};

#[cfg(not(windows))]
use enigo::Coordinate;
use enigo::{Axis, Button, Direction, Enigo, Key, Keyboard, Mouse, Settings};
use parking_lot::Mutex;

use allmystuff_session::InputAction;

enum Cmd {
    Event {
        route: String,
        peer: String,
        action: InputAction,
        application: Option<String>,
        lease: Arc<RouteLease>,
        on_error: Arc<dyn Fn(String, u64) + Send + Sync>,
    },
    ReleaseRoute {
        route: String,
        generation: u64,
    },
}

struct RouteLease {
    generation: u64,
    active: AtomicBool,
}

impl RouteLease {
    fn is_active(&self) -> bool {
        self.active.load(Ordering::Acquire)
    }
}

struct WorkerSenders {
    events: mpsc::SyncSender<Cmd>,
    // Only one teardown per route incarnation enters this channel. It cannot
    // be starved or dropped when the bounded event queue is full.
    releases: mpsc::Sender<Cmd>,
}

/// AMS-06: the most input events queued for injection before excess is dropped.
/// Legitimate remote control is consumed far faster than it's produced, so the
/// queue normally holds a handful; this only ever bites a flood from an
/// abusive controller, capping memory instead of growing it unbounded.
const INPUT_QUEUE_CAP: usize = 4096;

/// How often the injector re-asks which desktop is taking input. Long enough
/// that a fast drag doesn't pay for it on every delta, short enough that a
/// technician typing at a UAC prompt never notices the gap.
const DESKTOP_CHECK_EVERY: Duration = Duration::from_millis(200);

#[derive(Default)]
pub struct Injector {
    tx: Mutex<Option<WorkerSenders>>,
    leases: Mutex<HashMap<String, Arc<RouteLease>>>,
    next_generation: AtomicU64,
}

impl Injector {
    pub fn new() -> Self {
        Self::default()
    }

    /// Queue one event for injection. Starts the injector thread on first
    /// use; if the platform refuses (no display server, missing
    /// permissions) the failure is logged once and events are dropped.
    pub fn apply(
        &self,
        route: &str,
        peer: &str,
        action: InputAction,
        application: Option<String>,
        on_error: Arc<dyn Fn(String, u64) + Send + Sync>,
    ) {
        let Some(lease) = self
            .leases
            .lock()
            .get(route)
            .filter(|lease| lease.is_active())
            .cloned()
        else {
            return;
        };
        self.send(
            Cmd::Event {
                route: route.into(),
                peer: peer.into(),
                action,
                application,
                lease,
                on_error,
            },
            true,
        );
    }

    /// A control route ended (teardown, peer drop): lift any keys its
    /// stream still holds down, so a console that vanished mid-chord
    /// doesn't leave this machine with a stuck Ctrl. No-op for routes
    /// that never pressed anything.
    pub fn release_route(&self, route: &str) {
        let lease = {
            let mut leases = self.leases.lock();
            let Some(lease) = leases.remove(route) else {
                return;
            };
            lease.active.store(false, Ordering::Release);
            lease
        };
        // Cancellation precedes queueing cleanup: even an event already held
        // in the ten-second capture-start queue loses its right to inject.
        // Never spawns the thread: if it isn't running, nothing is held.
        self.send(
            Cmd::ReleaseRoute {
                route: route.into(),
                generation: lease.generation,
            },
            false,
        );
    }

    pub fn is_current(&self, route: &str, generation: u64) -> bool {
        self.leases
            .lock()
            .get(route)
            .is_some_and(|lease| lease.generation == generation && lease.is_active())
    }

    /// Start exactly one admitted input incarnation. Events never create their
    /// own lease: an event racing teardown cannot resurrect a retired route.
    pub fn begin_route(&self, route: &str) {
        let lease = Arc::new(RouteLease {
            generation: self
                .next_generation
                .fetch_add(1, Ordering::Relaxed)
                .wrapping_add(1),
            active: AtomicBool::new(true),
        });
        let previous = {
            let mut leases = self.leases.lock();
            let previous = leases.insert(route.into(), lease);
            if let Some(previous) = &previous {
                previous.active.store(false, Ordering::Release);
            }
            previous
        };
        if let Some(previous) = previous {
            self.send(
                Cmd::ReleaseRoute {
                    route: route.into(),
                    generation: previous.generation,
                },
                false,
            );
        }
    }

    fn send(&self, cmd: Cmd, spawn: bool) {
        let mut tx = self.tx.lock();
        if tx.is_none() {
            if !spawn {
                return;
            }
            // A *bounded* queue: a flood from an abusive controller drops excess
            // (below) rather than growing memory without limit (AMS-06).
            let (sender, rx) = mpsc::sync_channel::<Cmd>(INPUT_QUEUE_CAP);
            let (release_tx, releases) = mpsc::channel();
            std::thread::spawn(move || run_injector(rx, releases));
            *tx = Some(WorkerSenders {
                events: sender,
                releases: release_tx,
            });
        }
        if let Some(t) = tx.as_ref() {
            if matches!(cmd, Cmd::ReleaseRoute { .. }) {
                if t.releases.send(cmd).is_err() {
                    *tx = None;
                }
                return;
            }
            match t.events.try_send(cmd) {
                Ok(()) => {}
                // Queue full — the injector can't keep up with the inbound rate.
                // Drop the event; legitimate control never fills a queue this
                // deep, and a teardown's `release_route` lifts any held keys.
                Err(mpsc::TrySendError::Full(_)) => {}
                // The thread ended (platform refused); allow a retry on the next
                // event rather than wedging forever.
                Err(mpsc::TrySendError::Disconnected(_)) => *tx = None,
            }
        }
    }
}

fn run_injector(rx: mpsc::Receiver<Cmd>, releases: mpsc::Receiver<Cmd>) {
    // Inbound control is what the user *feels* — keep the injector
    // responsive under exactly the load that made them reach for it.
    crate::os_perf::boost_media_thread();
    #[cfg(target_os = "linux")]
    if crate::video::wayland_session() {
        run_wayland_injector(rx, releases);
        return;
    }
    let mut enigo = match Enigo::new(&injector_settings()) {
        Ok(e) => e,
        Err(e) => {
            tracing::warn!("input injection unavailable on this machine: {e}");
            let mut reported = std::collections::HashSet::new();
            loop {
                for release in releases.try_iter() {
                    if let Cmd::ReleaseRoute { route, generation } = release {
                        reported.remove(&(route, generation));
                    }
                }
                match rx.recv_timeout(Duration::from_millis(25)) {
                    Ok(Cmd::Event {
                        route,
                        on_error,
                        lease,
                        ..
                    }) if lease.is_active()
                        && reported.insert((route.clone(), lease.generation)) =>
                    {
                        on_error(
                            format!("Keyboard/mouse backend unavailable: {e}"),
                            lease.generation,
                        );
                    }
                    Err(mpsc::RecvTimeoutError::Disconnected) => break,
                    _ => {}
                }
            }
            return;
        }
    };
    let mut screens = ScreenMap::load();
    // Each control route's keyboard state — held modifiers steer how the
    // next key resolves, and whatever is still down gets lifted when the
    // route goes away.
    let mut keys: HashMap<(String, u64), KeyTracker> = HashMap::new();
    let mut buttons: HashMap<(String, u64), Vec<Button>> = HashMap::new();
    // Windows only: keeps this thread attached to whichever desktop is taking
    // input. Without it every synthesized event goes to the desktop the thread
    // started on, so when Windows switches to sign-in or UAC the input goes
    // to the desktop that was active before the switch.
    // Inert off Windows.
    let mut desktop = crate::win_privilege::DesktopFollower::new();
    // A desktop switch is a human opening a UAC prompt, not something that can
    // happen between two mouse deltas — and asking costs three Win32 calls
    // (`OpenInputDesktop`/`GetUserObjectInformationW`/`CloseDesktop`). Checking
    // per event burned them on every pixel of a drag; this bounds it to one
    // check per interval, which is imperceptible against a dialog appearing.
    let mut checked_desktop_at: Option<Instant> = None;
    loop {
        for release in releases.try_iter() {
            if let Cmd::ReleaseRoute { route, generation } = release {
                release_native_route(&mut enigo, &mut keys, &mut buttons, &route, generation);
            }
        }
        let cmd = match rx.recv_timeout(Duration::from_millis(25)) {
            Ok(cmd) => cmd,
            Err(mpsc::RecvTimeoutError::Timeout) => continue,
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
        };
        let (route, _peer, action, application, lease, on_error) = match cmd {
            Cmd::Event {
                route,
                peer,
                action,
                application,
                lease,
                on_error,
                ..
            } => {
                if !lease.is_active() {
                    continue;
                }
                let due = checked_desktop_at.is_none_or(|t| t.elapsed() >= DESKTOP_CHECK_EVERY);
                if due {
                    checked_desktop_at = Some(Instant::now());
                    if desktop.follow() {
                        tracing::info!(
                            "input: following desktop switch to {:?}{}",
                            desktop.desktop_name(),
                            if desktop.on_secure_desktop() {
                                " (secure desktop)"
                            } else {
                                ""
                            }
                        );
                    }
                }
                (route, peer, action, application, lease, on_error)
            }
            Cmd::ReleaseRoute { route, generation } => {
                release_native_route(&mut enigo, &mut keys, &mut buttons, &route, generation);
                continue;
            }
        };
        // A viewer clicking or typing at a *dark* console is the "remote
        // login wakes the machine" moment — relight the panel so the
        // stream they're driving blind comes back. No-op while frames
        // flow (rate-limited and gated inside).
        if matches!(
            action,
            InputAction::MouseButton { .. } | InputAction::Key { .. }
        ) {
            crate::wake::force_display_on_if_dark();
        }
        if !lease.is_active() {
            continue;
        }
        #[allow(unused_mut)]
        let mut window_position = None;
        #[cfg(not(windows))]
        if application.is_some() {
            continue;
        }
        #[cfg(windows)]
        if let Some(tool) = application {
            let accepted = crate::win_app::current(&tool).is_some_and(|target| {
                if desktop.on_secure_desktop() {
                    return false;
                }
                let focused = match action {
                    InputAction::MouseButton {
                        down: true,
                        position: Some(_),
                        ..
                    } => target.focus_for_click(),
                    InputAction::MouseButton { down: true, .. } => target.focused().or_else(|| {
                        // Older viewers send the position separately.
                        target.focus();
                        None
                    }),
                    _ => target.focused(),
                };
                let Some(focused) = focused else {
                    return false;
                };
                let accepted = match action {
                    InputAction::MouseMove { x, y, .. }
                    | InputAction::MouseButton {
                        position: Some([x, y]),
                        ..
                    } => {
                        window_position = focused.position(x, y);
                        window_position.is_some()
                    }
                    InputAction::MouseButton { .. } | InputAction::Wheel { .. } => {
                        focused.cursor_is_inside()
                    }
                    InputAction::Key { .. } => true,
                    _ => false,
                };
                if accepted
                    && matches!(
                        action,
                        InputAction::MouseButton { down: true, .. }
                            | InputAction::Key { down: true, .. }
                    )
                {
                    target.note_application_activation(&tool, &_peer);
                }
                accepted
            });
            if !accepted {
                release_native_route(
                    &mut enigo,
                    &mut keys,
                    &mut buttons,
                    &route,
                    lease.generation,
                );
                continue;
            }
        }
        if !lease.is_active() {
            continue;
        }
        let state_key = (route, lease.generation);
        let result = match action {
            InputAction::MouseMove { x, y, screen } => {
                let rect = screens.resolve(screen);
                // Keep both halves of the Windows absolute-coordinate
                // conversion in the same (physical-pixel) coordinate space.
                // xcap reports physical monitor rectangles; Win32's
                // GetSystemMetrics is DPI-virtualized for an unaware process
                // and made a 250%-scaled desktop look only 40% as large here.
                let desktop = screens.virtual_bounds();
                let (gx, gy) = window_position.unwrap_or_else(|| rect.denorm(x, y));
                move_mouse_global(&mut enigo, gx, gy, desktop)
            }
            // Pointer-lock deltas: native relative motion, straight through —
            // games read this as camera movement, so no screen resolve, no
            // clamping, no coalescing beyond what the sender already did.
            // `injector_settings` is critical on Windows: Enigo otherwise
            // implements Coordinate::Rel as GetCursorPos + an ABSOLUTE move.
            // A captured game continually recentres that cursor, so the two
            // absolute writers fight and aiming only wiggles near centre.
            InputAction::MouseMoveRel { dx, dy } => enigo
                .move_mouse(dx.round() as i32, dy.round() as i32, enigo::Coordinate::Rel)
                .map_err(|e| e.to_string()),
            InputAction::MouseButton { button, down, .. } => match dom_button(button) {
                Some(b) => {
                    let click = |enigo: &mut Enigo| {
                        enigo.button(b, direction(down)).map_err(|e| e.to_string())
                    };
                    #[cfg(windows)]
                    let result = match window_position {
                        Some((x, y)) => button_at(x, y, screens.virtual_bounds(), b, down),
                        None => click(&mut enigo),
                    };
                    #[cfg(not(windows))]
                    let result = click(&mut enigo);
                    result.map(|()| {
                        let held = buttons.entry(state_key.clone()).or_default();
                        held.retain(|button| *button != b);
                        if down {
                            held.push(b);
                        }
                    })
                }
                None => Ok(()),
            },
            InputAction::Wheel { dx, dy } => {
                let mut r = Ok(());
                if dy.abs() >= 0.5 {
                    r = enigo
                        .scroll(dy.round() as i32, Axis::Vertical)
                        .map_err(|e| e.to_string());
                }
                if r.is_ok() && dx.abs() >= 0.5 {
                    r = enigo
                        .scroll(dx.round() as i32, Axis::Horizontal)
                        .map_err(|e| e.to_string());
                }
                r
            }
            InputAction::Key {
                ref key,
                ref code,
                down,
            } => {
                let tracker = keys.entry(state_key).or_default();
                match tracker.native_event(key, code.as_deref(), down) {
                    Some(NativeKey::Text) => enigo.text(key).map_err(|e| e.to_string()),
                    Some(NativeKey::Physical(k)) => {
                        enigo.key(k, direction(down)).map_err(|e| e.to_string())
                    }
                    None => Ok(()),
                }
            }
            // An input kind a newer viewer introduced that this build can't
            // inject — nothing to do (it decoded as `Unknown` rather than
            // failing the whole frame).
            InputAction::Unknown => Ok(()),
        };
        if let Err(e) = result {
            tracing::warn!("input injection event failed: {e}");
            if lease.is_active() {
                on_error(
                    format!("Keyboard/mouse input failed: {e}"),
                    lease.generation,
                );
            }
        }
    }
}

fn release_native_route(
    enigo: &mut Enigo,
    keys: &mut HashMap<(String, u64), KeyTracker>,
    buttons: &mut HashMap<(String, u64), Vec<Button>>,
    route: &str,
    generation: u64,
) {
    let state_key = (route.to_string(), generation);
    if let Some(mut tracker) = keys.remove(&state_key) {
        for key in tracker.release_all() {
            if let Err(error) = enigo.key(key, Direction::Release) {
                tracing::warn!("releasing {key:?} after route end failed: {error}");
            }
        }
    }
    if let Some(buttons) = buttons.remove(&state_key) {
        for button in buttons.into_iter().rev() {
            if let Err(error) = enigo.button(button, Direction::Release) {
                tracing::warn!("releasing {button:?} after route end failed: {error}");
            }
        }
    }
}

#[cfg(target_os = "linux")]
fn run_wayland_injector(rx: mpsc::Receiver<Cmd>, releases: mpsc::Receiver<Cmd>) {
    struct Waiting {
        started: Instant,
        events: std::collections::VecDeque<Cmd>,
    }
    let mut injector = crate::wayland_input::Injector::new();
    let mut failed = std::collections::HashSet::new();
    let mut pending: HashMap<(String, u64), Waiting> = HashMap::new();
    let mut current: HashMap<String, u64> = HashMap::new();
    loop {
        // Teardowns have a separate reliable channel and run even when the
        // event queue is idle/full. A delayed old teardown cannot clear the
        // state belonging to a same-id replacement generation.
        for release in releases.try_iter() {
            if let Cmd::ReleaseRoute { route, generation } = release {
                if current.get(&route) == Some(&generation) {
                    injector.release_route(&route);
                    current.remove(&route);
                }
                failed.remove(&(route.clone(), generation));
                pending.remove(&(route, generation));
            }
        }
        match rx.recv_timeout(Duration::from_millis(25)) {
            Ok(event @ Cmd::Event { .. }) => {
                let Cmd::Event {
                    ref route,
                    ref on_error,
                    ref lease,
                    ..
                } = event
                else {
                    unreachable!()
                };
                let incarnation = (route.clone(), lease.generation);
                if !lease.is_active() || failed.contains(&incarnation) {
                    continue;
                }
                // Capture startup runs on another thread. Hold a bounded set
                // of early events in order, including keyups and teardown,
                // while its matching compositor session becomes ready.
                let queued: usize = pending.values().map(|waiting| waiting.events.len()).sum();
                if queued >= INPUT_QUEUE_CAP {
                    let error =
                        "Wayland input startup queue is full; reconnect control".to_string();
                    if current.get(route) == Some(&lease.generation) {
                        injector.release_route(route);
                        current.remove(route);
                    }
                    pending.remove(&incarnation);
                    failed.insert(incarnation);
                    if lease.is_active() {
                        on_error(error, lease.generation);
                    }
                    continue;
                }
                pending
                    .entry(incarnation)
                    .or_insert_with(|| Waiting {
                        started: Instant::now(),
                        events: Default::default(),
                    })
                    .events
                    .push_back(event);
            }
            Ok(Cmd::ReleaseRoute { route, generation }) => {
                if current.get(&route) == Some(&generation) {
                    injector.release_route(&route);
                    current.remove(&route);
                }
                failed.remove(&(route.clone(), generation));
                pending.remove(&(route, generation));
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {}
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
        }
        for (incarnation, mut waiting) in std::mem::take(&mut pending) {
            let (route, generation) = &incarnation;
            while let Some(event) = waiting.events.pop_front() {
                let Cmd::Event {
                    ref peer,
                    ref action,
                    ref on_error,
                    ref lease,
                    ..
                } = event
                else {
                    unreachable!()
                };
                // Revocation is synchronous; do not replay even the first
                // event after a compositor-start wait once its lease ended.
                if !lease.is_active() {
                    if current.get(route) == Some(generation) {
                        injector.release_route(route);
                        current.remove(route);
                    }
                    break;
                }
                if current.get(route).is_some_and(|old| old != generation) {
                    injector.release_route(route);
                    current.remove(route);
                }
                current.insert(route.clone(), *generation);
                match injector.apply_if_active(route, peer, action.clone(), || lease.is_active()) {
                    Ok(()) => {}
                    Err(error)
                        if crate::wayland_input::is_pending(&error)
                            && waiting.started.elapsed() < Duration::from_secs(10) =>
                    {
                        waiting.events.push_front(event);
                        pending.insert(incarnation.clone(), waiting);
                        break;
                    }
                    Err(error) => {
                        tracing::warn!("Wayland input unavailable for {route}: {error}");
                        injector.release_route(route);
                        current.remove(route);
                        failed.insert(incarnation.clone());
                        if lease.is_active() {
                            on_error(error, *generation);
                        }
                        break;
                    }
                }
            }
        }
    }
}

/// Configure the OS input backend for both desktop and captured-game motion.
///
/// Enigo's Windows default deliberately turns a relative request into an
/// absolute cursor position so ordinary automation ignores Control Panel mouse
/// acceleration. That is the opposite of a physical mouse and breaks games
/// that capture/recentre the cursor. Opt into its real `MOUSEEVENTF_MOVE`
/// SendInput path; our ordinary console motion remains absolute through
/// `move_mouse_global`, so this changes only `MouseMoveRel`.
fn injector_settings() -> Settings {
    #[cfg(windows)]
    {
        Settings {
            windows_subject_to_mouse_speed_and_acceleration_level: true,
            ..Settings::default()
        }
    }
    #[cfg(not(windows))]
    {
        Settings::default()
    }
}

/// Land the cursor on a global desktop coordinate (any monitor).
#[cfg(not(windows))]
fn move_mouse_global(
    enigo: &mut Enigo,
    gx: i32,
    gy: i32,
    _desktop: DesktopRect,
) -> Result<(), String> {
    // CoreGraphics and X11 take global coordinates as-is.
    enigo
        .move_mouse(gx, gy, Coordinate::Abs)
        .map_err(|e| e.to_string())
}

/// Land the cursor on a global desktop coordinate (any monitor).
///
/// Raised by hand because enigo's `Coordinate::Abs` normalizes against the
/// primary monitor without `MOUSEEVENTF_VIRTUALDESK` — a point on a second
/// screen is simply unreachable through it. With the flag, 0..65535 spans
/// the whole virtual desktop. The bounds come from xcap's physical monitor
/// rectangles rather than `GetSystemMetrics`, whose values Windows scales for
/// DPI-unaware processes. Mixing those logical bounds with physical capture
/// coordinates compressed the cursor into the upper-left portion of a scaled
/// display.
#[cfg(windows)]
fn move_mouse_global(
    _enigo: &mut Enigo,
    gx: i32,
    gy: i32,
    desktop: DesktopRect,
) -> Result<(), String> {
    send_absolute_mouse(gx, gy, desktop, Default::default())
}

#[cfg(windows)]
fn button_at(
    gx: i32,
    gy: i32,
    desktop: DesktopRect,
    button: Button,
    down: bool,
) -> Result<(), String> {
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP, MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP,
        MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP,
    };
    let flags = match (button, down) {
        (Button::Left, true) => MOUSEEVENTF_LEFTDOWN,
        (Button::Left, false) => MOUSEEVENTF_LEFTUP,
        (Button::Middle, true) => MOUSEEVENTF_MIDDLEDOWN,
        (Button::Middle, false) => MOUSEEVENTF_MIDDLEUP,
        (Button::Right, true) => MOUSEEVENTF_RIGHTDOWN,
        (Button::Right, false) => MOUSEEVENTF_RIGHTUP,
        _ => return Ok(()),
    };
    send_absolute_mouse(gx, gy, desktop, flags)
}

#[cfg(windows)]
fn send_absolute_mouse(
    gx: i32,
    gy: i32,
    desktop: DesktopRect,
    flags: windows::Win32::UI::Input::KeyboardAndMouse::MOUSE_EVENT_FLAGS,
) -> Result<(), String> {
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_MOUSE, MOUSEEVENTF_ABSOLUTE, MOUSEEVENTF_MOVE,
        MOUSEEVENTF_VIRTUALDESK, MOUSEINPUT,
    };
    unsafe {
        let (nx, ny) = desktop.normalize_absolute(gx, gy);
        let input = INPUT {
            r#type: INPUT_MOUSE,
            Anonymous: INPUT_0 {
                mi: MOUSEINPUT {
                    dx: nx,
                    dy: ny,
                    mouseData: 0,
                    dwFlags: MOUSEEVENTF_MOVE
                        | MOUSEEVENTF_ABSOLUTE
                        | MOUSEEVENTF_VIRTUALDESK
                        | flags,
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        };
        if SendInput(&[input], std::mem::size_of::<INPUT>() as i32) == 1 {
            Ok(())
        } else {
            Err("SendInput refused the pointer event".into())
        }
    }
}

fn direction(down: bool) -> Direction {
    if down {
        Direction::Press
    } else {
        Direction::Release
    }
}

/// One monitor's rectangle in the global desktop space.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct ScreenRect {
    id: u32,
    x: i32,
    y: i32,
    w: u32,
    h: u32,
    primary: bool,
}

/// The physical-pixel bounding rectangle of the complete virtual desktop.
///
/// This is deliberately derived from the same xcap monitor rectangles used by
/// [`ScreenRect::denorm`]. On Windows, using a second monitor API here can put
/// one half of the conversion in DPI-logical pixels and the other in physical
/// pixels when display scaling is enabled.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct DesktopRect {
    x: i32,
    y: i32,
    w: u32,
    h: u32,
}

impl DesktopRect {
    /// A physical desktop pixel → Win32 SendInput's 0..65535 absolute span.
    #[cfg(any(windows, test))]
    fn normalize_absolute(&self, gx: i32, gy: i32) -> (i32, i32) {
        let w = i64::from(self.w).max(2);
        let h = i64::from(self.h).max(2);
        let nx =
            ((i64::from(gx) - i64::from(self.x)).clamp(0, w - 1) * 65535 + (w - 1) / 2) / (w - 1);
        let ny =
            ((i64::from(gy) - i64::from(self.y)).clamp(0, h - 1) * 65535 + (h - 1) / 2) / (h - 1);
        (nx as i32, ny as i32)
    }
}

impl ScreenRect {
    /// Normalized 0..1 over this screen → a global pixel inside it.
    fn denorm(&self, nx: f64, ny: f64) -> (i32, i32) {
        let px = (nx.clamp(0.0, 1.0) * (self.w.max(1) - 1) as f64).round() as i32;
        let py = (ny.clamp(0.0, 1.0) * (self.h.max(1) - 1) as f64).round() as i32;
        (self.x + px, self.y + py)
    }
}

/// The monitor layout, refreshed when an event names a screen we don't
/// know (hotplug since the last look).
/// How stale the cached monitor layout may grow before `resolve` re-reads
/// it. A resolution/DPI/layout change mid-session must reach the mapping
/// within a beat — the old code refreshed only when a *named* screen id
/// went missing, so the primary-screen path (the common case) denormalized
/// against stale dimensions forever after a mode change, landing the
/// cursor in the wrong place. Two seconds keeps the enumeration cost
/// invisible at 60 events/s.
const SCREENS_TTL: Duration = Duration::from_secs(2);

struct ScreenMap {
    rects: Vec<ScreenRect>,
    refreshed: Instant,
}

impl ScreenMap {
    fn load() -> Self {
        ScreenMap {
            rects: query_screens(),
            refreshed: Instant::now(),
        }
    }

    /// The rectangle for `screen` — the primary when unnamed, a re-query
    /// then the primary when the named one is gone. The cache re-reads on
    /// [`SCREENS_TTL`] regardless, so a mode change reaches the mapping.
    /// The fallback rect (no monitors readable at all) keeps the old
    /// primary-screen behaviour.
    fn resolve(&mut self, screen: Option<u32>) -> ScreenRect {
        if self.refreshed.elapsed() >= SCREENS_TTL {
            self.rects = query_screens();
            self.refreshed = Instant::now();
        }
        if let Some(id) = screen {
            if let Some(r) = self.rects.iter().find(|r| r.id == id) {
                return *r;
            }
            self.rects = query_screens();
            self.refreshed = Instant::now();
            if let Some(r) = self.rects.iter().find(|r| r.id == id) {
                return *r;
            }
            tracing::debug!("input names screen {id} but it isn't attached — using the primary");
        }
        self.primary()
    }

    fn primary(&self) -> ScreenRect {
        self.rects
            .iter()
            .find(|r| r.primary)
            .or_else(|| self.rects.first())
            .copied()
            .unwrap_or(ScreenRect {
                id: 0,
                x: 0,
                y: 0,
                w: 1920,
                h: 1080,
                primary: true,
            })
    }

    /// Physical-pixel bounds of every attached monitor, including screens
    /// placed above or to the left of the primary. This is the rectangle
    /// `MOUSEEVENTF_VIRTUALDESK` expects the 0..65535 input span to cover.
    fn virtual_bounds(&self) -> DesktopRect {
        let fallback = self.primary();
        if self.rects.is_empty() {
            return DesktopRect {
                x: fallback.x,
                y: fallback.y,
                w: fallback.w.max(1),
                h: fallback.h.max(1),
            };
        }

        let left = self
            .rects
            .iter()
            .map(|r| i64::from(r.x))
            .min()
            .unwrap_or(i64::from(fallback.x));
        let top = self
            .rects
            .iter()
            .map(|r| i64::from(r.y))
            .min()
            .unwrap_or(i64::from(fallback.y));
        let right = self
            .rects
            .iter()
            .map(|r| i64::from(r.x) + i64::from(r.w.max(1)))
            .max()
            .unwrap_or(left + i64::from(fallback.w.max(1)));
        let bottom = self
            .rects
            .iter()
            .map(|r| i64::from(r.y) + i64::from(r.h.max(1)))
            .max()
            .unwrap_or(top + i64::from(fallback.h.max(1)));

        DesktopRect {
            x: left.clamp(i64::from(i32::MIN), i64::from(i32::MAX)) as i32,
            y: top.clamp(i64::from(i32::MIN), i64::from(i32::MAX)) as i32,
            w: (right - left).clamp(1, i64::from(u32::MAX)) as u32,
            h: (bottom - top).clamp(1, i64::from(u32::MAX)) as u32,
        }
    }
}

/// Every attached monitor's global rect, via the same enumeration the
/// capture side uses — so the ids in `screen:<id>` capabilities resolve
/// back to the same physical screens here.
fn query_screens() -> Vec<ScreenRect> {
    let Ok(monitors) = xcap::Monitor::all() else {
        return Vec::new();
    };
    monitors
        .iter()
        .filter_map(|m| {
            Some(ScreenRect {
                id: m.id().ok()?,
                x: m.x().unwrap_or(0),
                y: m.y().unwrap_or(0),
                w: m.width().unwrap_or(0).max(1),
                h: m.height().unwrap_or(0).max(1),
                primary: m.is_primary().unwrap_or(false),
            })
        })
        .collect()
}

/// DOM `MouseEvent.button` → enigo button. 3/4 (browser back/forward)
/// don't inject — they'd navigate the *remote*'s browser focus oddly.
fn dom_button(button: u8) -> Option<Button> {
    match button {
        0 => Some(Button::Left),
        1 => Some(Button::Middle),
        2 => Some(Button::Right),
        _ => None,
    }
}

#[derive(Debug, PartialEq)]
enum NativeKey {
    Text,
    Physical(Key),
}

/// One control route's keyboard state: which keys its stream holds down
/// (each remembered as the enigo key actually injected), in press order.
///
/// The memory carries combinations across the places a stateless mapping
/// breaks: held Ctrl/Alt/Meta switch resolution to the physical key, a
/// keyup releases exactly what its keydown pressed even when the
/// modifiers (and so the DOM `key` value) changed in between, and a dying
/// route can lift everything it still holds.
#[derive(Clone, Default)]
pub(crate) struct KeyTracker {
    /// (identity, injected key) per held key — identity is the physical
    /// `code` when the sender knew it, else the `key` value itself.
    /// None marks an already committed text tap. Consume its keyup even
    /// if a modifier changed the key value in the meantime.
    pressed: Vec<(String, Option<Key>)>,
}

impl KeyTracker {
    fn held(&self, k: Key) -> bool {
        self.pressed.iter().any(|(_, p)| *p == Some(k))
    }

    fn identity(key: &str, code: Option<&str>) -> String {
        match code {
            Some(c) if !c.is_empty() => c.into(),
            _ => key.into(),
        }
    }

    /// A phone keyboard commits text, without a physical key or the Shift
    /// press needed to type e.g. @. Native key mapping can lose that shift
    /// or emit an unmappable glyph on *both* edges. Inject each committed
    /// character once. Keep real key holds, shortcuts and named keys intact.
    fn native_event(&mut self, key: &str, code: Option<&str>, down: bool) -> Option<NativeKey> {
        if !down {
            return self.release(key, code).map(NativeKey::Physical);
        }
        let mut chars = key.chars();
        if let (Some(c), None) = (chars.next(), chars.next()) {
            // Physical keyboards can also commit a character that has no
            // corresponding unshifted key on the host (e.g. é on Digit2).
            let literal = code.is_none_or(str::is_empty)
                || !c.is_ascii()
                || (c.is_ascii_punctuation() && code.and_then(base_char) != Some(c));
            if literal
                && !c.is_control()
                && ![Key::Control, Key::Alt, Key::Meta, Key::Shift]
                    .into_iter()
                    .any(|modifier| self.held(modifier))
            {
                // An auto-repeat can cross a modifier release. A real key
                // already held by this route must still get its keyup.
                let id = code.filter(|value| !value.is_empty()).unwrap_or(key);
                if let Some((_, Some(held))) = self.pressed.iter().find(|(name, _)| name == id) {
                    return Some(NativeKey::Physical(*held));
                }
                self.remember(key, code, None);
                return Some(NativeKey::Text);
            }
        }
        self.press(key, code).map(NativeKey::Physical)
    }

    /// A keydown: resolve what to inject and remember it as held.
    pub(crate) fn press(&mut self, key: &str, code: Option<&str>) -> Option<Key> {
        let k = self.resolve(key, code)?;
        self.remember(key, code, Some(k));
        Some(k)
    }

    fn remember(&mut self, key: &str, code: Option<&str>, k: Option<Key>) {
        let id = Self::identity(key, code);
        // Auto-repeat arrives as a burst of re-presses (the remote OS won't
        // repeat an injected key on its own); collapse them to a single held
        // entry so the eventual keyup still lifts exactly once.
        self.pressed.retain(|(i, _)| *i != id);
        self.pressed.push((id, k));
    }

    /// A keyup: release exactly the key the matching keydown pressed. For
    /// a down we never saw (an older sender, a mid-stream subscribe),
    /// fall back to resolving fresh.
    pub(crate) fn release(&mut self, key: &str, code: Option<&str>) -> Option<Key> {
        let id = Self::identity(key, code);
        if let Some(i) = self.pressed.iter().position(|(i, _)| *i == id) {
            return self.pressed.remove(i).1;
        }
        self.resolve(key, code)
    }

    /// Everything still held, in reverse press order (chords unwind the
    /// way they wound up: the letter lifts before its modifier).
    pub(crate) fn release_all(&mut self) -> Vec<Key> {
        self.pressed
            .drain(..)
            .rev()
            .filter_map(|(_, k)| k)
            .collect()
    }

    /// DOM `KeyboardEvent.key` (+ physical `code`) → enigo key, steered by
    /// the modifiers this route currently holds. `None` = a key we
    /// deliberately don't carry (media keys, IME composition, lock keys we
    /// can't faithfully mirror).
    fn resolve(&self, key: &str, code: Option<&str>) -> Option<Key> {
        let mut chars = key.chars();
        let c = match (chars.next(), chars.next()) {
            (Some(c), None) => c,
            _ => return map_named(key),
        };
        let combo = self.held(Key::Control) || self.held(Key::Alt) || self.held(Key::Meta);
        if combo {
            // A chord wants the *physical* key: Ctrl+C is the C key, not
            // whatever character the sender's layout composed under the
            // held modifiers (macOS Option turns letters into "ç", "å"…).
            if let Some(base) = code.and_then(base_char) {
                return Some(Key::Unicode(base));
            }
        }
        if combo || self.held(Key::Shift) {
            // A modifier is already held on this end, so the character the
            // sender's layout composed under it ("A", but also "!", "?",
            // "@"…) must not be injected as itself: that asks the platform
            // to *shift a key whose unshifted face is already the symbol*.
            // On X11 the Unicode path remaps a spare keycode's unshifted
            // level to that symbol, so with Shift held the server reads the
            // shifted level — NoSymbol — and types nothing. That's why
            // capitals worked (handled below) while "!" and "?" vanished.
            // Inject the key's unshifted keycap and let the held Shift
            // compose it, exactly as a real keyboard does.
            if let Some(base) = code.and_then(base_char) {
                return Some(Key::Unicode(base));
            }
            // No physical code (an older sender): a letter can still be
            // de-shifted by lower-casing it; a symbol has to stand as
            // itself and hope the modifier doesn't swallow it.
            if c.is_uppercase() {
                let mut lower = c.to_lowercase();
                if let (Some(l), None) = (lower.next(), lower.next()) {
                    return Some(Key::Unicode(l));
                }
            }
        }
        Some(Key::Unicode(c))
    }
}

/// The physical key a DOM `KeyboardEvent.code` names, as the character on
/// its keycap (US-reference, the convention `code` itself is defined by) —
/// what a chord resolves through. `None` for keys without a stable cap
/// (named keys travel by `key` instead).
fn base_char(code: &str) -> Option<char> {
    if let Some(letter) = code.strip_prefix("Key") {
        let mut chars = letter.chars();
        if let (Some(c), None) = (chars.next(), chars.next()) {
            if c.is_ascii_uppercase() {
                return Some(c.to_ascii_lowercase());
            }
        }
        return None;
    }
    if let Some(digit) = code.strip_prefix("Digit") {
        let mut chars = digit.chars();
        if let (Some(c), None) = (chars.next(), chars.next()) {
            if c.is_ascii_digit() {
                return Some(c);
            }
        }
        return None;
    }
    if let Some(pad) = code.strip_prefix("Numpad") {
        return match pad {
            "Add" => Some('+'),
            "Subtract" => Some('-'),
            "Multiply" => Some('*'),
            "Divide" => Some('/'),
            "Decimal" => Some('.'),
            _ => {
                let mut chars = pad.chars();
                match (chars.next(), chars.next()) {
                    (Some(c), None) if c.is_ascii_digit() => Some(c),
                    _ => None,
                }
            }
        };
    }
    match code {
        "Space" => Some(' '),
        "Minus" => Some('-'),
        "Equal" => Some('='),
        "BracketLeft" => Some('['),
        "BracketRight" => Some(']'),
        "Backslash" => Some('\\'),
        "Semicolon" => Some(';'),
        "Quote" => Some('\''),
        "Backquote" => Some('`'),
        "Comma" => Some(','),
        "Period" => Some('.'),
        "Slash" => Some('/'),
        _ => None,
    }
}

/// Named DOM `KeyboardEvent.key` values → enigo keys.
fn map_named(key: &str) -> Option<Key> {
    Some(match key {
        "Enter" => Key::Return,
        "Escape" => Key::Escape,
        "Backspace" => Key::Backspace,
        "Tab" => Key::Tab,
        "Delete" => Key::Delete,
        // Insert is half a chord on its own (Shift+Insert pastes,
        // Ctrl+Insert copies) — macOS has no such key to press.
        #[cfg(not(target_os = "macos"))]
        "Insert" => Key::Insert,
        "Home" => Key::Home,
        "End" => Key::End,
        "PageUp" => Key::PageUp,
        "PageDown" => Key::PageDown,
        "ArrowUp" => Key::UpArrow,
        "ArrowDown" => Key::DownArrow,
        "ArrowLeft" => Key::LeftArrow,
        "ArrowRight" => Key::RightArrow,
        "Shift" => Key::Shift,
        "Control" => Key::Control,
        "Alt" => Key::Alt,
        "Meta" => Key::Meta,
        "CapsLock" => Key::CapsLock,
        "F1" => Key::F1,
        "F2" => Key::F2,
        "F3" => Key::F3,
        "F4" => Key::F4,
        "F5" => Key::F5,
        "F6" => Key::F6,
        "F7" => Key::F7,
        "F8" => Key::F8,
        "F9" => Key::F9,
        "F10" => Key::F10,
        "F11" => Key::F11,
        "F12" => Key::F12,
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn queued_injector(capacity: usize) -> (Injector, mpsc::Receiver<Cmd>, mpsc::Receiver<Cmd>) {
        let injector = Injector::new();
        let (events, event_rx) = mpsc::sync_channel(capacity);
        let (releases, release_rx) = mpsc::channel();
        *injector.tx.lock() = Some(WorkerSenders { events, releases });
        (injector, event_rx, release_rx)
    }

    fn queue_event(injector: &Injector, route: &str) {
        injector.apply(
            route,
            "peer",
            InputAction::Unknown,
            None,
            Arc::new(|_, _| {}),
        );
    }

    #[test]
    fn revocation_cancels_events_and_delivers_cleanup_even_when_queue_is_full() {
        let (injector, events, releases) = queued_injector(INPUT_QUEUE_CAP);
        injector.begin_route("r");
        for _ in 0..=INPUT_QUEUE_CAP {
            queue_event(&injector, "r");
        }
        let lease = injector.leases.lock().get("r").unwrap().clone();
        assert!(lease.is_active());
        injector.release_route("r");
        assert!(
            !lease.is_active(),
            "cancellation does not wait for the worker"
        );
        assert!(!injector.is_current("r", lease.generation));
        assert!(
            matches!(releases.try_recv(), Ok(Cmd::ReleaseRoute { route, generation })
            if route == "r" && generation == lease.generation)
        );
        let queued: Vec<_> = events.try_iter().collect();
        assert_eq!(queued.len(), INPUT_QUEUE_CAP);
        for event in queued {
            let Cmd::Event { lease, .. } = event else {
                panic!("release used bounded queue")
            };
            assert!(!lease.is_active(), "no queued event may outlive its grant");
        }
    }

    #[test]
    fn same_id_reconnect_has_a_new_generation_and_old_callbacks_are_stale() {
        let (injector, events, releases) = queued_injector(4);
        injector.begin_route("r");
        queue_event(&injector, "r");
        let Cmd::Event { lease: old, .. } = events.recv().unwrap() else {
            panic!()
        };
        injector.release_route("r");
        injector.begin_route("r");
        queue_event(&injector, "r");
        let Cmd::Event { lease: new, .. } = events.recv().unwrap() else {
            panic!()
        };
        assert_ne!(old.generation, new.generation);
        assert!(!old.is_active());
        assert!(!injector.is_current("r", old.generation));
        assert!(injector.is_current("r", new.generation));
        let Cmd::ReleaseRoute { generation, .. } = releases.recv().unwrap() else {
            panic!()
        };
        assert_eq!(
            generation, old.generation,
            "delayed cleanup identifies its old incarnation"
        );
        assert!(injector.is_current("r", new.generation));
    }

    #[test]
    fn releasing_an_unstarted_route_never_spawns_or_enqueues_work() {
        let injector = Injector::new();
        injector.release_route("missing");
        assert!(injector.tx.lock().is_none());
        assert!(injector.leases.lock().is_empty());
    }

    #[test]
    fn an_event_after_retirement_cannot_recreate_its_route_lease() {
        let (injector, events, _) = queued_injector(4);
        injector.begin_route("r");
        queue_event(&injector, "r");
        injector.release_route("r");
        queue_event(&injector, "r");
        assert!(injector.leases.lock().is_empty());
        assert_eq!(
            events.try_iter().count(),
            1,
            "late input was never admitted"
        );
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn revoked_startup_events_are_never_replayed_when_capture_later_registers() {
        struct Control(mpsc::Sender<(u32, bool)>);
        impl crate::wayland_input::DesktopControl for Control {
            fn absolute(&self, _: f64, _: f64) -> Result<(), String> {
                Ok(())
            }
            fn relative(&self, _: f64, _: f64) -> Result<(), String> {
                Ok(())
            }
            fn button(&self, _: i32, _: bool) -> Result<(), String> {
                Ok(())
            }
            fn key(&self, key: u32, down: bool) -> Result<(), String> {
                self.0.send((key, down)).map_err(|error| error.to_string())
            }
            fn wheel(&self, _: f64, _: f64) -> Result<(), String> {
                Ok(())
            }
            fn is_active(&self) -> bool {
                true
            }
        }
        let (injector, events, releases) = queued_injector(8);
        let worker = std::thread::spawn(move || run_wayland_injector(events, releases));
        let (barrier_tx, barrier_rx) = mpsc::channel();
        let barrier: Arc<dyn crate::wayland_input::DesktopControl> = Arc::new(Control(barrier_tx));
        let _barrier_guard =
            crate::wayland_input::register("startup-barrier", None, barrier.clone());
        let (target_tx, target_rx) = mpsc::channel();
        let target: Arc<dyn crate::wayland_input::DesktopControl> = Arc::new(Control(target_tx));
        let event = |key: &str, down| InputAction::Key {
            key: key.into(),
            code: None,
            down,
        };
        let (error_tx, errors) = mpsc::channel();
        let on_error: Arc<dyn Fn(String, u64) + Send + Sync> =
            Arc::new(move |error, generation| {
                let _ = error_tx.send((error, generation));
            });
        injector.begin_route("waiting");
        injector.apply(
            "waiting",
            "startup-target",
            event("a", true),
            None,
            on_error.clone(),
        );
        injector.begin_route("barrier");
        injector.apply(
            "barrier",
            "startup-barrier",
            event("b", true),
            None,
            on_error.clone(),
        );
        assert_eq!(
            barrier_rx.recv_timeout(Duration::from_secs(5)).unwrap(),
            (u32::from('b'), true)
        );
        // FIFO admission of the barrier proves the earlier target event has
        // reached the worker's capture-start queue, rather than just its input
        // channel. Revoke it before making the missing capture available.
        injector.release_route("waiting");
        let _target_guard = crate::wayland_input::register("startup-target", None, target.clone());
        injector.apply(
            "barrier",
            "startup-barrier",
            event("b", false),
            None,
            on_error.clone(),
        );
        assert_eq!(
            barrier_rx.recv_timeout(Duration::from_secs(5)).unwrap(),
            (u32::from('b'), false)
        );
        assert!(
            target_rx.try_recv().is_err(),
            "revoked 'a' was never injected"
        );
        injector.begin_route("waiting");
        injector.apply(
            "waiting",
            "startup-target",
            event("c", true),
            None,
            on_error,
        );
        assert_eq!(
            target_rx.recv_timeout(Duration::from_secs(5)).unwrap(),
            (u32::from('c'), true)
        );
        assert!(errors.try_recv().is_err());
        injector.release_route("waiting");
        injector.release_route("barrier");
        drop(injector);
        worker.join().unwrap();
    }

    #[test]
    fn captured_mouse_uses_native_windows_relative_motion() {
        assert_eq!(
            injector_settings().windows_subject_to_mouse_speed_and_acceleration_level,
            cfg!(windows),
            "Windows relative input must stay on MOUSEEVENTF_MOVE, never cursor-position emulation",
        );
    }

    #[test]
    fn soft_keyboard_commits_symbols_and_unicode_once_without_held_keys() {
        let mut t = KeyTracker::default();
        for key in ["@", "!", "#", "?", "+", "_", "{", "A", "é", "界", "🦀"] {
            assert_eq!(t.native_event(key, None, true), Some(NativeKey::Text));
            assert_eq!(t.native_event(key, None, false), None);
        }
        assert!(t.release_all().is_empty());
        assert_eq!(t.native_event("!", Some(""), true), Some(NativeKey::Text));
        t.press("Shift", Some("ShiftLeft"));
        assert_eq!(t.native_event("!", None, false), None);
        assert_eq!(t.release_all(), vec![Key::Shift]);
    }

    #[test]
    fn layout_specific_input_is_committed_once_and_never_replayed_on_cleanup() {
        let mut t = KeyTracker::default();
        assert_eq!(
            t.native_event("é", Some("Digit2"), true),
            Some(NativeKey::Text)
        );
        t.press("Shift", Some("ShiftLeft"));
        assert_eq!(t.native_event("2", Some("Digit2"), false), None);
        t.release("Shift", Some("ShiftLeft"));
        assert_eq!(
            t.native_event("@", Some("KeyQ"), true),
            Some(NativeKey::Text)
        );
        assert!(t.release_all().is_empty());
    }

    #[test]
    fn unmodified_repeat_never_loses_a_physical_release() {
        let mut t = KeyTracker::default();
        t.press("Control", Some("ControlLeft"));
        let c = Some(NativeKey::Physical(Key::Unicode('c')));
        assert_eq!(t.native_event("ç", Some("KeyC"), true), c);
        t.release("Control", Some("ControlLeft"));
        assert_eq!(t.native_event("ç", Some("KeyC"), true), c);
        assert_eq!(t.native_event("ç", Some("KeyC"), false), c);
        assert!(t.release_all().is_empty());
    }

    #[test]
    fn soft_chords_named_keys_and_physical_shift_still_have_matching_releases() {
        let mut t = KeyTracker::default();
        for down in [true, false] {
            assert_eq!(
                t.native_event("Enter", None, down),
                Some(NativeKey::Physical(Key::Return))
            );
        }
        t.press("Control", Some("ControlLeft"));
        let c = Some(NativeKey::Physical(Key::Unicode('c')));
        assert_eq!(t.native_event("c", None, true), c);
        t.release("Control", Some("ControlLeft"));
        assert_eq!(t.native_event("c", None, false), c);
        t.press("Shift", Some("ShiftLeft"));
        let two = Some(NativeKey::Physical(Key::Unicode('2')));
        assert_eq!(t.native_event("@", Some("Digit2"), true), two);
        t.release("Shift", Some("ShiftLeft"));
        assert_eq!(t.native_event("2", Some("Digit2"), false), two);
        assert!(t.release_all().is_empty());
    }

    #[test]
    fn printable_keys_inject_as_unicode() {
        let t = KeyTracker::default();
        assert_eq!(t.resolve("a", Some("KeyA")), Some(Key::Unicode('a')));
        assert_eq!(t.resolve("?", Some("Slash")), Some(Key::Unicode('?')));
        // Layout-resolved characters carry through untranslated.
        assert_eq!(t.resolve("ü", None), Some(Key::Unicode('ü')));
    }

    #[test]
    fn named_keys_map_and_unknown_ones_drop() {
        let t = KeyTracker::default();
        assert_eq!(t.resolve("Enter", None), Some(Key::Return));
        assert_eq!(t.resolve("ArrowLeft", None), Some(Key::LeftArrow));
        assert_eq!(t.resolve("MediaPlayPause", None), None);
    }

    #[test]
    fn chords_resolve_through_the_physical_key() {
        let mut t = KeyTracker::default();
        assert_eq!(t.press("Control", Some("ControlLeft")), Some(Key::Control));
        // Ctrl+C lands on the C key even when the sender's layout
        // composed something else under the held modifiers…
        assert_eq!(t.press("ç", Some("KeyC")), Some(Key::Unicode('c')));
        // …and the shifted variant of a chord stays on the same key.
        assert_eq!(t.press("C", Some("KeyC")), Some(Key::Unicode('c')));
        assert_eq!(t.press("!", Some("Digit1")), Some(Key::Unicode('1')));
        // Named keys chord by name, as always.
        assert_eq!(t.resolve("Tab", Some("Tab")), Some(Key::Tab));
        // An older sender carries no code — the character itself stands,
        // lower-cased so the held modifier isn't asked for twice.
        assert_eq!(t.resolve("T", None), Some(Key::Unicode('t')));
        assert_eq!(t.resolve("t", None), Some(Key::Unicode('t')));
    }

    #[test]
    fn shifted_typing_injects_the_unshifted_keycap() {
        let mut t = KeyTracker::default();
        assert_eq!(t.press("Shift", Some("ShiftLeft")), Some(Key::Shift));
        // The held Shift restores the case on this end.
        assert_eq!(t.resolve("A", Some("KeyA")), Some(Key::Unicode('a')));
        // A shifted symbol injects its key's unshifted keycap too, so the
        // held Shift composes the symbol — injecting "!" itself while Shift
        // is down lands on an empty shift level on X11 and types nothing.
        assert_eq!(t.resolve("!", Some("Digit1")), Some(Key::Unicode('1')));
        assert_eq!(t.resolve("?", Some("Slash")), Some(Key::Unicode('/')));
        // No physical code (older sender): a symbol can only stand as
        // itself, but a letter is still de-shifted by lower-casing.
        assert_eq!(t.resolve("@", None), Some(Key::Unicode('@')));
        assert_eq!(t.resolve("Z", None), Some(Key::Unicode('z')));
    }

    #[test]
    fn keyup_releases_what_its_keydown_pressed() {
        let mut t = KeyTracker::default();
        t.press("Shift", Some("ShiftLeft"));
        // Shift+1 goes down as the unshifted keycap '1' (the held Shift
        // composes the '!' on the remote)…
        assert_eq!(t.press("!", Some("Digit1")), Some(Key::Unicode('1')));
        assert_eq!(t.release("Shift", Some("ShiftLeft")), Some(Key::Shift));
        // …and comes up as "1": the release lifts exactly the key that
        // went down, matched by its physical code regardless of the char.
        assert_eq!(t.release("1", Some("Digit1")), Some(Key::Unicode('1')));
        assert!(t.pressed.is_empty());
        // A keyup nothing matches (older sender) still resolves fresh.
        assert_eq!(t.release("a", Some("KeyA")), Some(Key::Unicode('a')));
    }

    #[test]
    fn release_all_unwinds_in_reverse_press_order() {
        let mut t = KeyTracker::default();
        t.press("Control", Some("ControlLeft"));
        t.press("Shift", Some("ShiftLeft"));
        t.press("T", Some("KeyT"));
        assert_eq!(
            t.release_all(),
            vec![Key::Unicode('t'), Key::Shift, Key::Control]
        );
        assert!(t.pressed.is_empty());
    }

    #[test]
    fn repeated_downs_keep_one_held_entry() {
        let mut t = KeyTracker::default();
        t.press("a", Some("KeyA"));
        t.press("a", Some("KeyA"));
        assert_eq!(t.pressed.len(), 1);
        // Identity falls back to the key value when the code is missing.
        t.press("b", None);
        t.press("b", Some(""));
        assert_eq!(t.pressed.len(), 2);
    }

    #[test]
    fn keycaps_resolve_from_dom_codes() {
        assert_eq!(base_char("KeyA"), Some('a'));
        assert_eq!(base_char("Digit7"), Some('7'));
        assert_eq!(base_char("Numpad3"), Some('3'));
        assert_eq!(base_char("NumpadAdd"), Some('+'));
        assert_eq!(base_char("Space"), Some(' '));
        assert_eq!(base_char("BracketLeft"), Some('['));
        // Named keys have no keycap character — they travel by name.
        assert_eq!(base_char("Enter"), None);
        assert_eq!(base_char("F5"), None);
        assert_eq!(base_char("ControlLeft"), None);
    }

    #[test]
    fn coordinates_denormalize_onto_the_named_screen() {
        // A 1920×1080 primary with a 2560×1440 screen to its right.
        let right = ScreenRect {
            id: 7,
            x: 1920,
            y: 0,
            w: 2560,
            h: 1440,
            primary: false,
        };
        assert_eq!(right.denorm(0.0, 0.0), (1920, 0));
        assert_eq!(right.denorm(1.0, 1.0), (1920 + 2559, 1439));
        let (cx, cy) = right.denorm(0.5, 0.5);
        assert_eq!((cx, cy), (1920 + 1280, 720));
        // Out-of-range input clamps inside the screen, not off the edge.
        assert_eq!(right.denorm(7.0, -3.0), (1920 + 2559, 0));
    }

    #[test]
    fn resolve_prefers_the_named_screen_and_falls_back_to_primary() {
        let primary = ScreenRect {
            id: 1,
            x: 0,
            y: 0,
            w: 1920,
            h: 1080,
            primary: true,
        };
        let right = ScreenRect {
            id: 7,
            x: 1920,
            y: 0,
            w: 2560,
            h: 1440,
            primary: false,
        };
        let mut map = ScreenMap {
            rects: vec![primary, right],
            refreshed: Instant::now(),
        };
        assert_eq!(map.resolve(Some(7)), right);
        assert_eq!(map.resolve(None), primary);
        // An unknown id re-queries (nothing here in CI) and lands on the
        // primary of whatever the map now holds.
        let mut map = ScreenMap {
            rects: vec![primary, right],
            refreshed: Instant::now(),
        };
        let fallback = map.resolve(Some(99));
        assert!(fallback.primary);
    }

    #[test]
    fn virtual_bounds_use_the_capture_coordinate_space() {
        // A 4K primary at 250% Windows scaling is still 3840x2160 in xcap's
        // capture coordinate space. A second physical-pixel screen sits left
        // of it. The SendInput span must cover those same physical rectangles,
        // not GetSystemMetrics' DPI-virtualized 1536x864 primary.
        let map = ScreenMap {
            rects: vec![
                ScreenRect {
                    id: 1,
                    x: 0,
                    y: 0,
                    w: 3840,
                    h: 2160,
                    primary: true,
                },
                ScreenRect {
                    id: 2,
                    x: -1920,
                    y: 120,
                    w: 1920,
                    h: 1080,
                    primary: false,
                },
            ],
            refreshed: Instant::now(),
        };
        assert_eq!(
            map.virtual_bounds(),
            DesktopRect {
                x: -1920,
                y: 0,
                w: 5760,
                h: 2160,
            }
        );
    }

    #[test]
    fn absolute_coordinates_span_a_scaled_physical_desktop() {
        let desktop = DesktopRect {
            x: 0,
            y: 0,
            w: 3840,
            h: 2160,
        };
        assert_eq!(desktop.normalize_absolute(0, 0), (0, 0));
        assert_eq!(desktop.normalize_absolute(3839, 2159), (65535, 65535));

        let (x, y) = desktop.normalize_absolute(1920, 1080);
        assert!((32760..=32780).contains(&x));
        assert!((32760..=32790).contains(&y));
    }

    #[test]
    fn only_real_mouse_buttons_inject() {
        assert_eq!(dom_button(0), Some(Button::Left));
        assert_eq!(dom_button(2), Some(Button::Right));
        assert_eq!(dom_button(4), None);
    }
}

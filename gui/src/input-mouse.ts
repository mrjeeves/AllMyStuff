const mouseButtonMasks = [1, 4, 2, 8, 16];

/** Pointer Events send only the first mouse press as pointerdown and the
 * last release as pointerup. Intermediate button changes are pointermove,
 * even without motion. Handle these before motion throttling / pointer lock.
 * https://www.w3.org/TR/pointerevents3/#chorded-button-interactions
 *
 * Read only the changed button: reconciling every held bit would turn a drag
 * begun outside the remote surface into an unintended remote press.
 * Touch gestures retain their separate trackpad handling. */
export function chordedMouseButtonDown(
  event: Pick<PointerEvent, "type" | "pointerType" | "button" | "buttons">,
): boolean | null {
  if (event.type !== "pointermove" || event.pointerType !== "mouse") return null;
  // DOM button numbers are left/middle/right/back/forward, whereas the
  // buttons mask orders the first three as left/right/middle.
  const mask = mouseButtonMasks[event.button];
  if (mask === undefined) return null; // button=-1 is ordinary motion
  return (event.buttons & mask) !== 0;
}

// High-resolution trackpads often send just a few pixels per event.
// Native wheel injectors round each event to whole lines. Carry the
// remainder locally so a slow two-finger swipe isn't rounded away.
export function makeWheelInput() {
  let x = 0, y = 0, last = 0;
  let previous: string | null = null;
  return (event: Pick<WheelEvent, "deltaMode" | "deltaX" | "deltaY" | "timeStamp">, route: string | null) => {
    if (route !== previous || event.timeStamp - last > 300) x = y = 0;
    previous = route;
    last = event.timeStamp;
    const unit = event.deltaMode === 1 ? 1 : 1 / 40;
    x += event.deltaX * unit;
    y += event.deltaY * unit;
    const dx = Math.trunc(x) || 0, dy = Math.trunc(y) || 0;
    x -= dx;
    y -= dy;
    return dx || dy ? { kind: "wheel" as const, dx, dy } : null;
  };
}

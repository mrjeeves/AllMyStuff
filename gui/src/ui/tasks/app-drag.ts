// Allow native swipes and scrolling until a long press starts the drag.
// All operations also have buttons.
export type Drag = { key: string; x: number; y: number; over: string };
type Options = {
  enabled: (key: string) => boolean;
  paint: (drag: Drag | null) => void;
  drop: (from: string, to: string) => void;
};
export function appDrag(grid: HTMLElement, options: Options) {
  let start: Drag | null = null,
    dragging = false,
    hold: ReturnType<typeof setTimeout> | undefined;
  let blockClickUntil = 0;
  const events = new AbortController();
  const { signal } = events;
  function reset() {
    if (dragging) blockClickUntil = performance.now() + 450;
    clearTimeout(hold);
    start = null;
    dragging = false;
    options.paint(null);
  }
  function handleClick(event: MouseEvent) {
    if (event.detail && performance.now() < blockClickUntil) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }
  function begin(target: EventTarget | null, x: number, y: number) {
    blockClickUntil = 0;
    const key =
      target instanceof Element &&
      target.closest<HTMLElement>(".tile[data-app], .widget-move[data-app]")?.dataset.app;
    if (!key || !options.enabled(key) || start) return false;
    start = { key, x, y, over: "" };
    return true;
  }
  function move(x: number, y: number, touch: boolean) {
    if (!start) return;
    if (!dragging) {
      if (Math.hypot(x - start.x, y - start.y) < 8) return;
      if (touch) return reset();
    }
    dragging = true;
    const target = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-drop]");
    const key = target?.dataset.drop;
    start = { key: start.key, x, y, over: key && key !== start.key && grid.contains(target!) ? key : "" };
    options.paint(start);
  }
  function finish(x: number, y: number) {
    if (dragging) move(x, y, false);
    const drag = start;
    reset();
    // Open the dialog after pointerup. Otherwise that same gesture can
    // immediately dismiss it as a tap outside an open dialog.
    if (drag?.over)
      requestAnimationFrame(() => {
        if (!signal.aborted && options.enabled(drag.key)) options.drop(drag.key, drag.over);
      });
  }
  grid.addEventListener("click", handleClick, { signal, capture: true });
  grid.addEventListener(
    "pointerdown",
    (e) => {
      if (e.pointerType === "touch" || e.button !== 0 || !e.isPrimary) return;
      begin(e.target, e.clientX, e.clientY);
    },
    { signal }
  );
  window.addEventListener(
    "pointermove",
    (e) => {
      if (e.pointerType === "touch" || !start) return;
      if (!e.buttons) return reset();
      move(e.clientX, e.clientY, false);
      if (dragging) e.preventDefault();
    },
    { signal }
  );
  window.addEventListener(
    "pointerup",
    (e) => {
      if (e.pointerType !== "touch" && start) finish(e.clientX, e.clientY);
    },
    { signal }
  );
  window.addEventListener(
    "pointercancel",
    (e) => {
      if (e.pointerType !== "touch") reset();
    },
    { signal }
  );
  grid.addEventListener(
    "touchstart",
    (e) => {
      if (e.touches.length !== 1) return reset();
      const t = e.touches[0];
      if (!begin(e.target, t.clientX, t.clientY)) return;
      hold = setTimeout(() => {
        if (start) {
          dragging = true;
          options.paint(start);
        }
      }, 380);
    },
    { signal, passive: true }
  );
  grid.addEventListener(
    "touchmove",
    (e) => {
      if (!start) return;
      if (e.touches.length !== 1) return reset();
      if (dragging && e.cancelable) e.preventDefault();
      move(e.touches[0].clientX, e.touches[0].clientY, true);
    },
    { signal, passive: false }
  );
  grid.addEventListener(
    "touchend",
    (e) => {
      if (!start) return;
      if (dragging && e.cancelable) e.preventDefault();
      finish(e.changedTouches[0].clientX, e.changedTouches[0].clientY);
    },
    { signal }
  );
  grid.addEventListener("touchcancel", reset, { signal });
  grid.addEventListener(
    "contextmenu",
    (e) => {
      if (start && dragging) e.preventDefault();
    },
    { signal }
  );
  window.addEventListener("blur", reset, { signal });
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Escape" && start) reset();
    },
    { signal }
  );
  return {
    destroy() {
      clearTimeout(hold);
      events.abort();
    },
  };
}

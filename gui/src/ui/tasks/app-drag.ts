// Allow native swipes and scrolling until a long press starts the drag.
// All operations also have buttons.
export type Side = "before" | "after";
export type Drag = { key: string; x: number; y: number; over: string; side?: Side };
type Options = {
  enabled: (key: string) => boolean;
  editing: () => boolean;
  arrange: () => void;
  held?: (key: string, source: HTMLElement) => void;
  wallpaper?: () => void;
  paint: (drag: Drag | null) => void;
  drop: (from: string, to: string, side?: Side) => void;
};
export function appDrag(grid: HTMLElement, options: Options) {
  let origin: HTMLElement | undefined;
  let start: Drag | null = null,
    dragging = false,
    moved = false,
    hold: ReturnType<typeof setTimeout> | undefined;
  let blockClickUntil = 0;
  let startedEditing = false;
  const events = new AbortController();
  const { signal } = events;
  function reset() {
    if (!start) return;
    if (dragging) blockClickUntil = performance.now() + 450;
    clearTimeout(hold);
    start = null;
    origin = undefined;
    moved = dragging = false;
    options.paint(null);
  }
  function handleClick(event: MouseEvent) {
    if (event.detail && performance.now() < blockClickUntil) {
      event.preventDefault();
      event.stopImmediatePropagation();
    } else if (wallpaper(event.target)) {
      options.wallpaper?.();
    }
  }
  function wallpaper(target: EventTarget | null) {
    return target instanceof Element && target.matches(".pages, .pages > .grid");
  }
  function lift() {
    if (!start || !options.enabled(start.key)) return reset();
    dragging = true;
    options.arrange();
    if (start.key && options.enabled(start.key)) options.paint(start);
  }
  function begin(target: EventTarget | null, x: number, y: number) {
    if (start || !(target instanceof Element)) return;
    startedEditing = options.editing();
    blockClickUntil = 0;
    const source = target.closest<HTMLElement>(".tile[data-app],.widget-move[data-app],.dock [data-app]");
    const key = source?.dataset.app ?? "";
    if ((!key && (!options.wallpaper || !wallpaper(target))) || !options.enabled(key)) return;
    origin = source ?? undefined;
    start = { key, x, y, over: "" };
    hold = setTimeout(lift, key && options.editing() ? 160 : 400);
  }
  function move(x: number, y: number, touch: boolean) {
    if (!start) return;
    if (!moved) {
      if (Math.hypot(x - start.x, y - start.y) < 8) return;
      if (!start.key || (!dragging && touch && !options.editing())) return reset();
      clearTimeout(hold);
      if (!dragging) lift();
      if (!start || !dragging || !options.enabled(start.key)) return;
      moved = true;
    }
    const hit = document.elementFromPoint(x, y);
    let target = hit?.closest<HTMLElement>("[data-drop]");
    // The narrow gutter between two icons is a natural insertion point.
    if (!target && hit?.matches(".pages > .grid") && grid.contains(hit)) {
      for (const tile of hit.querySelectorAll<HTMLElement>(".tile[data-drop]")) {
        const rect = tile.getBoundingClientRect();
        if (y >= rect.top && y <= rect.bottom && x >= rect.left - 5 && x <= rect.right + 5) {
          target = tile;
          break;
        }
      }
    }
    let over = target && grid.contains(target) ? target.dataset.drop ?? "" : "";
    let side: Side | undefined;
    if (over === start.key) over = "";
    if (over && target?.matches(".pages .tile")) {
      const rect = target.getBoundingClientRect();
      const dx = x - rect.left - rect.width / 2;
      if (Math.abs(dx) > Math.min(34, rect.width * 0.28))
        side = dx < 0 ? "before" : "after";
    }
    const dialog = grid.closest("dialog");
    if (dialog) {
      const r = dialog.getBoundingClientRect();
      if (x < r.left || x > r.right || y < r.top || y > r.bottom) over = "outside";
    }
    start = { key: start.key, x, y, over, side };
    options.paint(start);
  }
  function finish(x: number, y: number) {
    if (dragging) move(x, y, false);
    const drag = start, source = origin;
    const held = dragging && !moved && !startedEditing;
    reset();
    if (held && drag?.key && source && options.held) {
      requestAnimationFrame(() => { if (!signal.aborted && source.isConnected) options.held?.(drag.key, source); });
      return;
    }
    // Open the dialog after pointerup. Otherwise that same gesture can
    // immediately dismiss it as a tap outside an open dialog.
    if (drag?.over)
      requestAnimationFrame(() => {
        if (!signal.aborted && options.enabled(drag.key)) options.drop(drag.key, drag.over, drag.side);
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
      begin(e.target, t.clientX, t.clientY);
    },
    { signal, passive: true }
  );
  grid.addEventListener(
    "touchmove",
    (e) => {
      if (!start) return;
      if (e.touches.length !== 1) return reset();
      move(e.touches[0].clientX, e.touches[0].clientY, true);
      if (dragging && e.cancelable) e.preventDefault();
    },
    { signal, passive: false }
  );
  grid.addEventListener(
    "touchend",
    (e) => {
      if (!start) return;
      if (e.touches.length) return reset();
      if (dragging && e.cancelable) e.preventDefault();
      finish(e.changedTouches[0].clientX, e.changedTouches[0].clientY);
    },
    { signal }
  );
  grid.addEventListener("touchcancel", reset, { signal });
  grid.addEventListener(
    "contextmenu",
    (e) => {
      if (start) e.preventDefault();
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

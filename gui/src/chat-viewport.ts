// The keyboard can resize the layout (Android), shrink just the visible
// rectangle, or pan it down the page (iOS). Fixed elements use layout
// coordinates, so follow both the height and the origin, once per frame.
export function watchChatViewport(update: (height: number, top: number) => void, anchor?: HTMLElement) {
  const viewport = window.visualViewport;
  const editing = () => document.activeElement?.matches(":read-write") ?? false;
  let followKeyboard = editing();
  let frame = 0;
  let settleUntil = 0;
  let lastHeight = -1;
  let lastTop = -1;
  let lastLayoutHeight = -1;
  function measure() {
    frame = 0;
    // Let the browser pan a zoomed page normally.
    const visible = followKeyboard && viewport && viewport.scale <= 1.01 ? viewport : null;
    // A negative CSS height becomes auto, which lets a long conversation
    // push the composer offscreen. WebKit can also update height and pan on
    // separate frames. Keep the entire rectangle inside the layout viewport.
    const layoutHeight = innerHeight > 0 ? innerHeight : document.documentElement.clientHeight;
    const height = visible && visible.height > 0 ? Math.min(visible.height, layoutHeight) : layoutHeight;
    const top = Math.min(layoutHeight - height, Math.max(0, visible?.offsetTop || 0));
    if (layoutHeight > 0 && (anchor || height !== lastHeight || top !== lastTop || layoutHeight !== lastLayoutHeight)) {
      update(height, top);
      lastHeight = height;
      lastTop = top;
      lastLayoutHeight = layoutHeight;
    }
    if (performance.now() < settleUntil) schedule();
  }
  function schedule() {
    if (!frame) frame = requestAnimationFrame(measure);
  }
  // On iOS, focus and the final keyboard position can arrive on different
  // frames without a corresponding resize. Follow just that transition.
  function settle() {
    settleUntil = performance.now() + 550;
    schedule();
  }
  function focusIn() {
    // Keep following the keyboard while focus moves through emoji and file pickers.
    followKeyboard ||= editing();
    settle();
  }
  function resume() {
    if (document.visibilityState === "hidden") return;
    // iOS can restore the keyboard's old height and pan even after a scroll.
    // Start fresh and ignore that rectangle until a field has focus again.
    followKeyboard = editing();
    cancelAnimationFrame(frame);
    frame = 0;
    settle();
  }
  measure();
  document.addEventListener("visibilitychange", resume);
  window.addEventListener("pageshow", resume);
  window.addEventListener("focus", resume);
  document.addEventListener("focusin", focusIn);
  document.addEventListener("focusout", settle);
  window.addEventListener("scroll", schedule);
  viewport?.addEventListener("scrollend", schedule);
  // A multiline draft or an attachment can change the anchor without
  // resizing the viewport. Observe it only while the picker is open.
  const observer = anchor && new ResizeObserver(schedule);
  if (anchor) observer?.observe(anchor);
  window.addEventListener("resize", schedule);
  viewport?.addEventListener("resize", schedule);
  viewport?.addEventListener("scroll", schedule);
  return () => {
    document.removeEventListener("visibilitychange", resume);
    window.removeEventListener("pageshow", resume);
    window.removeEventListener("focus", resume);
    document.removeEventListener("focusin", focusIn);
    document.removeEventListener("focusout", settle);
    window.removeEventListener("scroll", schedule);
    viewport?.removeEventListener("scrollend", schedule);
    observer?.disconnect();
    cancelAnimationFrame(frame);
    window.removeEventListener("resize", schedule);
    viewport?.removeEventListener("resize", schedule);
    viewport?.removeEventListener("scroll", schedule);
  };
}

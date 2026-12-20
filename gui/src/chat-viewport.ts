// The keyboard can resize the layout (Android), shrink just the visible
// rectangle, or pan it down the page (iOS). Fixed elements use layout
// coordinates, so follow both the height and the origin, once per frame.
export function watchChatViewport(update: (height: number, top: number) => void, anchor?: HTMLElement) {
  const viewport = window.visualViewport;
  let frame = 0;
  let settleUntil = 0;
  let lastHeight = -1;
  let lastTop = -1;
  function measure() {
    frame = 0;
    // Let the browser pan a zoomed page normally.
    const visible = viewport && viewport.scale <= 1.01 ? viewport : null;
    const height = visible?.height || innerHeight;
    const top = Math.max(0, visible?.offsetTop ?? 0);
    if (anchor || height !== lastHeight || top !== lastTop) {
      update(height, top);
      lastHeight = height;
      lastTop = top;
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
  measure();
  document.addEventListener("focusin", settle);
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
    document.removeEventListener("focusin", settle);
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

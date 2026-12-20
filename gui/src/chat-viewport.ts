// The keyboard can resize the layout (Android), shrink just the visible
// rectangle, or pan it down the page (iOS). Fixed elements use layout
// coordinates, so follow both the height and the origin, once per frame.
export function watchChatViewport(update: (height: number, top: number) => void, anchor?: HTMLElement) {
  const viewport = window.visualViewport;
  let frame = 0;
  function measure() {
    frame = 0;
    // Let the browser pan a zoomed page normally.
    if (viewport && viewport.scale > 1.01) update(innerHeight, 0);
    else update(viewport?.height || innerHeight, Math.max(0, viewport?.offsetTop ?? 0));
  }
  function schedule() {
    if (!frame) frame = requestAnimationFrame(measure);
  }
  measure();
  // A multiline draft or an attachment can change the anchor without
  // resizing the viewport. Observe it only while the picker is open.
  const observer = anchor && new ResizeObserver(schedule);
  if (anchor) observer?.observe(anchor);
  window.addEventListener("resize", schedule);
  viewport?.addEventListener("resize", schedule);
  viewport?.addEventListener("scroll", schedule);
  return () => {
    observer?.disconnect();
    cancelAnimationFrame(frame);
    window.removeEventListener("resize", schedule);
    viewport?.removeEventListener("resize", schedule);
    viewport?.removeEventListener("scroll", schedule);
  };
}

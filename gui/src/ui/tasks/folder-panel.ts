// Keep the icon as the expansion origin even when the finished panel has
// to shift away from a corner. Only the dialog participates in the resize.
export function positionFolder(panel: HTMLDialogElement, strip: HTMLElement, icon: HTMLElement, count: number, preview: boolean) {
  let animation: Animation | undefined;
  const icons = preview ? panel.querySelector<HTMLElement>(".inside") : null;
  function enableIcons() {
    if (icons) icons.inert = false;
  }
  function position() {
    if (!panel.open) return;
    const area = strip.getBoundingClientRect();
    const anchor = icon.getBoundingClientRect();
    const left = Math.max(0, area.left);
    const top = Math.max(0, area.top);
    const right = Math.min(innerWidth, area.right);
    const bottom = Math.min(innerHeight, area.bottom);
    const width = right - left;
    const height = bottom - top;
    if (width <= 0 || height <= 0 || !icon.isConnected) {
      panel.close();
      return;
    }

    // Prefer a roughly square grid. On short displays use spare columns
    // before scrolling. Keep the heading and controls in the same footprint.
    const compact = height < 160;
    const row = compact ? 68 : 98;
    const rows = Math.max(1, Math.floor((height - (compact ? 42 : 58)) / row));
    const columns = Math.max(1, Math.min(
      Math.floor((width - 18) / 82),
      Math.max(Math.ceil(Math.sqrt(count)), Math.ceil(count / rows))
    ));
    panel.classList.toggle("short-folder", compact);
    panel.style.setProperty("--folder-columns", String(columns));
    const preferred = columns * rows < count ? width : Math.max(210, columns * 104 + 18);
    panel.style.setProperty("--folder-width", Math.min(width, preferred) + "px");
    panel.style.setProperty("--folder-height", height + "px");

    const w = panel.offsetWidth, h = panel.offsetHeight;
    const cx = anchor.left + anchor.width / 2, cy = anchor.top + anchor.height / 2;
    const x = Math.max(left, Math.min(cx - w / 2, right - w));
    const y = Math.max(top, Math.min(cy - h / 2, bottom - h));
    panel.style.setProperty("--folder-x", x + "px");
    panel.style.setProperty("--folder-y", y + "px");
    if (!animation && w && h && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const start = `translate(${cx - x - w / 2}px, ${cy - y - h / 2}px) scale(${anchor.width / w}, ${anchor.height / h})`;
      animation = panel.animate([{ transform: start, opacity: 0.4 }, { transform: "none", opacity: 1 }],
        { duration: 190, easing: "cubic-bezier(.2,.8,.25,1)" });
      // A click meant for the group can land on an app sliding under the
      // pointer. Let the panel receive that press and pin the group instead.
      if (icons) {
        icons.inert = true;
        animation.onfinish = animation.oncancel = enableIcons;
      }
    }
  }

  position();
  const observer = new ResizeObserver(position);
  observer.observe(strip);
  observer.observe(panel);
  observer.observe(icon);
  window.addEventListener("resize", position);
  window.addEventListener("scroll", position, true);
  return () => {
    observer.disconnect();
    window.removeEventListener("resize", position);
    window.removeEventListener("scroll", position, true);
    if (animation) {
      animation.onfinish = animation.oncancel = null;
      animation.cancel();
      enableIcons();
    }
  };
}

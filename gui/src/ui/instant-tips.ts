// One delegated listener per set of cards. Mount outside scrolling and
// container-query ancestors so the viewport coordinates stay accurate.
export function instantTips(root: HTMLElement) {
  const tip = document.createElement("div");
  tip.setAttribute("role", "tooltip");
  const events = new AbortController();
  const { signal } = events;
  function hide() { tip.remove(); }
  function show(event: Event) {
    if (event instanceof PointerEvent && event.pointerType === "touch") return;
    const button = (event.target as Element).closest<HTMLElement>("[data-tip]");
    if (!button?.dataset.tip || (event.type === "focusin" && !button.matches(":focus-visible"))) return;
    const rect = button.getBoundingClientRect();
    const above = rect.top > 64;
    tip.textContent = button.dataset.tip;
    tip.className = above ? "graph-tip above" : "graph-tip";
    tip.style.left = Math.max(8, Math.min(window.innerWidth - 248, rect.left)) + "px";
    tip.style.top = (above ? rect.top - 6 : rect.bottom + 6) + "px";
    document.body.append(tip);
  }
  root.addEventListener("pointerover", show, { signal });
  root.addEventListener("focusin", show, { signal });
  for (const name of ["pointerout", "focusout", "pointerdown", "keydown", "scroll", "resize", "blur"])
    window.addEventListener(name, hide, { signal, capture: true });
  return { destroy() { events.abort(); hide(); } };
}

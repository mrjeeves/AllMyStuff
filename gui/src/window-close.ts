// A native caption lives outside the page. Our custom caption has to cross
// two boundaries: fixed scrims paint over it and showModal makes it inert.
// Keep one real button, at the caption's coordinates, in the active dialog
// when there is one. Only Close is allowed through the lock screen.
export function windowClose(button: HTMLButtonElement, close: () => void) {
  const slot = button.parentElement!;
  const hasPopover = typeof button.showPopover === "function";
  const layers: HTMLDialogElement[] = [];
  let stopped = false;

  function position() {
    const rect = slot.getBoundingClientRect();
    Object.assign(button.style, {
      left: rect.left + "px", top: rect.top + "px",
      width: rect.width + "px", height: rect.height + "px",
    });
  }
  function place() {
    if (stopped || !slot.isConnected) return;
    const parent = layers.at(-1) ?? (hasPopover ? slot : document.body);
    if (button.parentElement !== parent) parent.append(button);
    position();
    // A manual popover keeps the button above scrims without lifting any
    // application content or dismissing the user's open menu.
    if (hasPopover && !button.matches(":popover-open")) button.showPopover();
  }
  function update(dialog: HTMLDialogElement) {
    const previous = layers.indexOf(dialog);
    if (previous !== -1) layers.splice(previous, 1);
    if (dialog.isConnected && dialog.matches(":modal")) layers.push(dialog);
  }
  const observer = new MutationObserver(changes => {
    let changed = false;
    for (const change of changes) {
      if (change.type === "attributes" && change.target instanceof HTMLDialogElement) {
        update(change.target);
        changed = true;
      }
    }
    // Svelte can unmount a dialog without first removing its open attribute.
    for (const dialog of layers.slice()) {
      if (!dialog.isConnected) { update(dialog); changed = true; }
    }
    if (changed) place();
  });
  function opened(event: Event) {
    if (stopped || !hasPopover || event.target === button || !(event.target instanceof HTMLElement) ||
        (event as ToggleEvent).newState !== "open" || !event.target.matches(":popover-open") ||
        !button.matches(":popover-open")) return;
    button.hidePopover();
    place();
  }
  function requestClose(event: MouseEvent) {
    event.stopPropagation();
    close();
  }

  // An action can mount before its containing block enters the document.
  if (hasPopover) button.popover = "manual";
  button.addEventListener("click", requestClose);
  const resize = new ResizeObserver(position);
  resize.observe(slot);
  window.addEventListener("resize", position);
  // With a native popovertarget click even a beforetoggle microtask can run
  // inside the browser's show operation. Raise Close after it finishes.
  document.addEventListener("toggle", opened, true);
  queueMicrotask(() => {
    if (stopped) return;
    document.querySelectorAll<HTMLDialogElement>("dialog:modal").forEach(update);
    observer.observe(document.body, {subtree:true, childList:true, attributes:true, attributeFilter:["open"]});
    place();
  });
  return { destroy() {
    stopped = true;
    observer.disconnect();
    resize.disconnect();
    window.removeEventListener("resize", position);
    document.removeEventListener("toggle", opened, true);
    button.removeEventListener("click", requestClose);
    button.remove();
  }};
}

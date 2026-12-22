// Tauri injects the launch-time choice before any Svelte component mounts.
// There is one instance per OS window. Browser and mobile builds omit it.
type FrameConfig = { custom: boolean; windows: boolean; macos: boolean; height: number };
const config = typeof window === "undefined" ? undefined :
  (window as Window & { __AMS_FRAME__?: FrameConfig }).__AMS_FRAME__;

const current = async () => (await import("@tauri-apps/api/window")).getCurrentWindow();

class WindowFrame {
  readonly available = !!config;
  readonly custom = !!config?.custom;
  readonly height = config?.height ?? 0;
  title = $state("AllMyStuff");
  maximized = $state(false);
  resizable = $state(true);
  fullscreen = $state(false);
  popoutBar = $derived(this.available && !this.fullscreen);
  visible = $derived(this.custom && !this.fullscreen);
  trafficLights = $derived(this.visible && !!config?.macos);
  controls = $derived(this.visible && !config?.macos);
  drag = $derived(this.visible ? "true" : undefined);
  deepDrag = $derived(this.visible ? "deep" : undefined);

  connect = () => {
    if (!this.custom) return;
    let disposed = false;
    let pending = false;
    let dirty = false;
    let titleChanged = false;
    const updateTitle = (e: Event) => {
      titleChanged = true;
      this.title = (e as CustomEvent<string>).detail;
    };
    // At most one state read in flight during a resize. Always consume the
    // trailing change, including a native restore or fullscreen transition.
    const sync = async () => {
      if (pending) { dirty = true; return; }
      pending = true;
      try {
        const win = await current();
        do {
          dirty = false;
          // AppKit tracks its own buttons. Only the fullscreen inset needs syncing.
          const [fullscreen, buttons] = await Promise.all([
            win.isFullscreen(),
            config?.macos ? null : Promise.all([win.isMaximized(), win.isResizable()]),
          ]);
          if (disposed) return;
          this.fullscreen = fullscreen || !!document.fullscreenElement;
          if (buttons) [this.maximized, this.resizable] = buttons;
        } while (dirty);
      } catch (error) {
        console.warn("Could not read window state", error);
      } finally {
        pending = false;
      }
    };
    const context = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element) || !this.visible) return;
      const region = target.closest("[data-tauri-drag-region]");
      if (!region || (region !== target && region.getAttribute("data-tauri-drag-region") !== "deep")) return;
      event.preventDefault();
      void this.menu().catch(console.warn);
    };
    const events = ["resize", "focus", "allmystuff:window-fullscreen", "allmystuff:window-resizable"];
    for (const name of events) window.addEventListener(name, sync);
    window.addEventListener("allmystuff:window-title", updateTitle);
    document.addEventListener("fullscreenchange", sync);
    if (!config?.macos) document.addEventListener("contextmenu", context, true);
    void current().then(win => win.title()).then(title => {
      if (!disposed && !titleChanged && title) this.title = title;
    }).catch(console.warn);
    void sync();
    return () => {
      disposed = true;
      for (const name of events) window.removeEventListener(name, sync);
      window.removeEventListener("allmystuff:window-title", updateTitle);
      document.removeEventListener("fullscreenchange", sync);
      document.removeEventListener("contextmenu", context, true);
    };
  };

  minimize = () => void current().then(win => win.minimize()).catch(console.warn);
  toggle = () => {
    if (this.resizable) void current().then(win => win.toggleMaximize()).catch(console.warn);
  };
  // Use a real close request. The tray, sessions and terminal each have a
  // native close handler that needs the opportunity to veto or clean up.
  close = () => void current().then(win => win.close()).catch(console.warn);

  private async native(event: unknown) {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("titlebar_event", { event });
  }

  private async menu() {
    if (config?.windows) return this.native("menu");
    const { Menu } = await import("@tauri-apps/api/menu");
    const menu = await Menu.new({ items: [
      { text: "Minimize", action: this.minimize },
      { text: this.maximized ? "Restore" : "Maximize", enabled: this.resizable, action: this.toggle },
      { text: "Close", action: this.close },
    ] });
    try { await menu.popup(); } finally { await menu.close(); }
  }

  // WebView2 needs the hit rectangle in physical client pixels for Snap.
  snapTarget = (button: HTMLButtonElement) => {
    if (!config?.windows) return;
    const clear = () => {
      button.classList.remove("snap-hover");
      window.removeEventListener("pointerover", moved);
    };
    const moved = (event: PointerEvent) => {
      if (event.target !== button) clear();
    };
    const enter = (event: PointerEvent) => {
      // Touch, keyboard and pen keep using the regular accessible button.
      if (event.pointerType !== "mouse" || event.buttons || !this.resizable || !this.visible) return;
      button.classList.add("snap-hover");
      window.addEventListener("pointerover", moved);
      const r = button.getBoundingClientRect();
      const hover = [r.left, r.top, r.right, r.bottom].map(value => Math.round(value * devicePixelRatio));
      void this.native({ hover }).catch(console.warn);
    };
    const leave = () => {
      if (!button.classList.contains("snap-hover")) return;
      clear();
      void this.native("leave").catch(console.warn);
    };
    // The native target taking over causes a DOM pointerleave. Windows
    // tracks the real exit. Invalidate old bounds on layout/state changes.
    button.addEventListener("pointerenter", enter);
    window.addEventListener("resize", leave);
    window.addEventListener("blur", leave);
    window.addEventListener("allmystuff:window-resizable", leave);
    return { destroy: () => {
      leave();
      button.removeEventListener("pointerenter", enter);
      window.removeEventListener("resize", leave);
      window.removeEventListener("blur", leave);
      window.removeEventListener("allmystuff:window-resizable", leave);
    } };
  };
}

export const frame = new WindowFrame();

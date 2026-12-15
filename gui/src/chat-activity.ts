// Window focus can outlive the person using it. Measure recent input in
// this document only. No system-wide input hooks, polling or network presence.
export const chatIdleMs = 30_000;

export class ChatActivity {
  private until = 0;
  private timer?: ReturnType<typeof setTimeout>;

  current() {
    // A suspended tab can wake and receive a message before timers run.
    return this.until > Date.now() && !document.hidden && document.hasFocus();
  }

  watch(changed: (active: boolean) => void) {
    const stop = () => {
      clearTimeout(this.timer);
      this.timer = undefined;
      this.until = 0;
      changed(false);
    };
    const expire = () => {
      if (!this.current()) stop();
      else this.timer = setTimeout(expire, this.until - Date.now());
    };
    const input = (event: Event) => {
      if (!event.isTrusted || document.hidden || !document.hasFocus()) return;
      // Layout changes under a stationary mouse can also fire pointer events.
      if (event.type === "pointermove" &&
          !(event as PointerEvent).movementX && !(event as PointerEvent).movementY) return;
      const now = Date.now();
      const resumed = now >= this.until;
      this.until = now + chatIdleMs;
      if (this.timer === undefined) this.timer = setTimeout(expire, chatIdleMs);
      if (resumed) changed(true);
    };
    const events = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart", "touchmove"];
    for (const type of events) window.addEventListener(type, input, { capture: true, passive: true });
    window.addEventListener("blur", stop);
    window.addEventListener("pagehide", stop);
    document.addEventListener("visibilitychange", stop);
    return () => {
      for (const type of events) window.removeEventListener(type, input, true);
      window.removeEventListener("blur", stop);
      window.removeEventListener("pagehide", stop);
      document.removeEventListener("visibilitychange", stop);
      stop();
    };
  }
}

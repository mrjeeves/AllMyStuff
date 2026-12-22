import { onMount, tick } from "svelte";

type Handler = (signal: AbortSignal) => void | Promise<void>;

// Each desktop webview (and each browser tab) has its own module instance.
// Never forward UI work through the shared node or broadcast to other windows.
export class WindowRefresh {
  private handlers = new Map<AbortController, Handler>();

  subscribe(handler: Handler) {
    const owner = new AbortController();
    this.handlers.set(owner, handler);
    return () => {
      this.handlers.delete(owner);
      owner.abort();
    };
  }

  async run() {
    // Let the new device/session state reach the DOM before measuring it.
    await tick();
    const results = await Promise.allSettled([...this.handlers].map(async ([owner, handler]) => {
      const { signal } = owner;
      if (signal.aborted) return;
      // Closing a view while its cache request is pending releases this refresh.
      let release!: () => void;
      const closed = new Promise<void>(resolve => { release = resolve; });
      signal.addEventListener("abort", release, { once: true });
      try {
        await Promise.race([handler(signal), closed]);
      } catch (error) {
        if (!signal.aborted) throw error;
      } finally {
        signal.removeEventListener("abort", release);
      }
    }));
    const failures = results.filter(result => result.status === "rejected");
    if (failures.length) throw new AggregateError(failures.map(f => f.reason), "Some views couldn’t refresh");
  }
}

export const windowRefresh = new WindowRefresh();

/** Call during component setup. Return a promise to keep Refresh busy while
 * updating a cache. Pass signal to fetch or check it before applying late data.
 * Unmount automatically aborts and removes this view’s callback. */
export function onAmsRefresh(handler: Handler) {
  onMount(() => windowRefresh.subscribe(handler));
}

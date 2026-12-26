import { onMount, tick } from "svelte";

type Handler = (signal: AbortSignal) => void | Promise<void>;

const event = "allmystuff://refresh-views";

// Each webview owns its hooks. Home sends a redraw after its network checks,
// never a request to run the checks again on the shared node.
export class WindowRefresh {
  private handlers = new Map<AbortController, Handler>();
  private publish?: () => void | Promise<void>;
  private running?: Promise<void>;

  connect(native: boolean, receive: () => Promise<void>, failed: (error: unknown) => void) {
    let closed = false;
    const notify = () => {
      if (!closed) void receive().catch(failed);
    };
    let stop: (() => void) | undefined;
    if (native) {
      // Tauri delivers an emitted event to the sender as well.
      const sender = crypto.randomUUID();
      const events = import("@tauri-apps/api/event");
      this.publish = async () => (await events).emit(event, sender);
      void events.then(api => api.listen<string>(event, ({payload}) => {
        if (payload !== sender) notify();
      })).then(unlisten => {
        if (closed) unlisten();
        else stop = unlisten;
      }).catch(failed);
    } else {
      try {
        // Only sibling AMS tabs in this storage partition receive the event.
        const tabs = new BroadcastChannel("ams.refresh.v1");
        tabs.onmessage = ({data}) => { if (data === "refresh") notify(); };
        this.publish = () => tabs.postMessage("refresh");
        stop = () => tabs.close();
      } catch {
        // An isolated browser can still refresh its own views.
      }
    }
    return () => {
      closed = true;
      stop?.();
      this.publish = undefined;
    };
  }

  subscribe(handler: Handler) {
    const owner = new AbortController();
    this.handlers.set(owner, handler);
    return () => {
      this.handlers.delete(owner);
      owner.abort();
    };
  }

  async run(allWindows = false) {
    const local = this.running ??= this.redraw().finally(() => { this.running = undefined; });
    if (!allWindows) return local;
    // A broken local hook must not prevent other windows from refreshing.
    await Promise.all([local, this.publish?.()]);
  }

  private async redraw() {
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

import type { BrowserMeshSession } from "./index.mjs";
import { createSupportScreen, supportAppControl, type ScreenState, type SupportScreenCore } from "./browser-support-screen";

export interface FleetScreenRequest {
  peer: string;
  state: Exclude<ScreenState, "off">;
  share(): Promise<void>;
  stop(): void;
}

export function createFleetScreen(
  source: string,
  createCore: (peer: string) => SupportScreenCore,
  authorized: (peer: string) => boolean,
  changed: (value: FleetScreenRequest | null) => void,
  report: (reason: Error) => void,
) {
  type Viewer = { peer: string; link: BrowserMeshSession; screen: ReturnType<typeof createSupportScreen> };
  let active: Viewer | undefined;

  function close() {
    const viewer = active;
    active = undefined;
    viewer?.screen.close();
    changed(null);
  }

  // Bind consent to the connection which requested it. In particular, do
  // not let a reconnect or a second mesh inherit a pending picker or stream.
  function reconcile() {
    if (active && (!authorized(active.peer) || !active.link.hasPeer(active.peer))) close();
  }

  function start(peer: string, link: BrowserMeshSession): Viewer {
    const screen = createSupportScreen(peer, createCore(peer), link, state => {
      if (active?.screen !== screen) return;
      if (state === "off") { close(); return; }
      changed({
        peer, state,
        async share() {
          reconcile();
          if (active?.screen !== screen) return;
          try { await screen.share(); }
          catch (error) {
            if (!(error instanceof DOMException && error.name === "NotAllowedError")) {
              report(new Error("Couldn’t share that screen. Check screen recording permissions and try again."));
            }
          }
        },
        stop() { if (active?.screen === screen) screen.stop(); },
      });
    });
    return { peer, link, screen };
  }

  return {
    close, reconcile,
    receive(peer: string, channel: string, payload: unknown, link: BrowserMeshSession) {
      if (channel !== supportAppControl || !payload || typeof payload !== "object") return;
      const message = payload as { t?: string; kind?: string; route?: { from?: string; id?: string } };
      if (message.t !== "route") return;
      const offer = message.kind === "offer";
      if (offer ? message.route?.from !== source : message.kind !== "teardown" && message.kind !== "reject") return;
      if (!authorized(peer) || !link.hasPeer(peer)) return;
      if (offer && active && (active.peer !== peer || active.link !== link)) {
        const id = message.route?.id;
        if (typeof id === "string" && id.length <= 512) link.sendChannel(peer, channel, {
          t: "route", kind: "reject", route_id: id, reason: "Another screen request is already active.",
        });
        return;
      }
      if (offer && !active) active = start(peer, link);
      if (!active || active.peer !== peer || active.link !== link) return;
      // WASM verifies the canonical route ID, local source, media and peer's sink.
      active.screen.receive(peer, payload);
      if (active && !active.screen.routed) close();
    },
  };
}

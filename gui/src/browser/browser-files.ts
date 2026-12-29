import type { FileEvent, RouteLiveState } from "../types";

const control = "allmystuff/control/v1";
const media = "allmystuff/media/v1";
const canonical = (node: string) => node.split("-")[0];
type Send = (peer: string, channel: string, payload: unknown) => boolean;
type Chunk = Extract<FileEvent, { kind: "chunk" | "err" }>;
type Pending = {
  peer: string; folder: string; mapping: string; request: string;
  resolve: (route: string) => void; reject: (error: Error) => void; cleanup(): void;
};
type Folder = {
  peer: string; folder?: string; mapping?: string; sequence: number;
  watch?: (event: FileEvent) => void;
  reads: Map<number, (event: Chunk | Error) => void>;
};

export function createBrowserFiles(
  identity: string,
  send: Send,
  update: (route: string, state: RouteLiveState) => void,
  authorized: (peer: string, folder?: string) => boolean,
  disconnect: (route: string) => void,
  traffic?: import("./route-traffic").BrowserRouteTraffic,
) {
  const opening = new Map<string, Pending>();
  const routes = new Map<string, Folder>();
  let requestId = 2 ** 32;
  const destination = canonical(identity) + ":storage-in";

  function end(route: string, reason?: string, peerEnded = false) {
    const live = routes.get(route);
    if (!live) return;
    routes.delete(route);
    if (live.mapping) traffic?.end(route);
    if (!peerEnded && live.mapping) {
      send(live.peer, control, { t: "app", kind: "forget_drive", mapping: live.mapping });
      send(live.peer, control, { t: "route", kind: "teardown", route_id: route });
    }
    for (const read of live.reads.values()) read(new Error(reason ?? "The file connection closed."));
    if (!live.mapping) {
      if (!peerEnded) disconnect(route);
      return;
    }
    update(route, reason ? { state: "rejected", reason } : { state: "torn_down" });
  }

  function sendEvent(route: string, event: FileEvent) {
    const live = routes.get(route);
    if (!live || !authorized(live.peer, live.folder)) throw new Error("The folder share is unavailable.");
    if (!send(live.peer, media, { t: "file", route, seq: ++live.sequence, ...event })) {
      throw new Error("The folder's host disconnected.");
    }
    traffic?.count(route, "sent", event);
  }

  function open(node: string, folder: string, signal: AbortSignal) {
    const peer = canonical(node);
    if (!authorized(peer, folder)) return Promise.reject(new Error("This browser has no current share for that folder."));
    signal.throwIfAborted();
    return new Promise<string>((resolve, reject) => {
      const request = crypto.randomUUID().replaceAll("-", "");
      const mapping = crypto.randomUUID().replaceAll("-", "");
      function fail(reason: string) {
        if (!opening.has(request)) return;
        cleanup();
        send(peer, control, { t: "app", kind: "forget_drive", mapping });
        reject(new Error(reason));
      }
      const cancel = () => fail("Opening the shared folder was cancelled.");
      const timer = setTimeout(() => fail("The folder did not open. The host may be offline or the grant may have been withdrawn."), 12_000);
      function cleanup() {
        clearTimeout(timer);
        signal.removeEventListener("abort", cancel);
        opening.delete(request);
      }
      opening.set(request, { peer, folder, mapping, request, resolve, reject: reason => fail(reason.message), cleanup });
      signal.addEventListener("abort", cancel, { once: true });
      if (!send(peer, control, { t: "app", kind: "map_folder", folder, mount: "", request, mapping })) {
        fail("The folder's host is offline.");
      }
    });
  }

  function receive(peer: string, channel: string, payload: unknown) {
    if (!payload || typeof payload !== "object") return;
    if (channel === control) {
      const message = payload as {
        t?: string; kind?: string; mapping?: string; route_id?: string; reason?: string;
        route?: { id: string; from: string; to: string; media: string };
        drive?: { request?: string; mapping?: string; root?: string | null };
      };
      const route = message.route;
      if (message.t === "route" && message.kind === "offer" && route?.media === "storage" && message.drive?.request) {
        const pending = opening.get(message.drive.request);
        if (!pending || pending.peer !== peer || message.drive.mapping !== pending.mapping || message.drive.root != null ||
          typeof route.from !== "string" || typeof route.id !== "string" || route.id !== "route:" + route.from + "→" + destination ||
          route.to !== destination || canonical(route.from.split(":")[0]) !== peer ||
          route.from.split(":").slice(1).join(":") !== "folder:" + pending.folder) return;
        if (!authorized(peer, pending.folder)) { pending.reject(new Error("The host revoked this folder share.")); return; }
        if (!send(peer, control, { t: "route", kind: "accept", route_id: route.id })) {
          pending.reject(new Error("The folder's host disconnected."));
          return;
        }
        pending.cleanup();
        if (routes.has(route.id)) end(route.id, "The shared folder was reopened.", true);
        routes.set(route.id, { peer, folder: pending.folder, mapping: pending.mapping, sequence: 0, reads: new Map() });
        traffic?.start({ ...route, media: "storage" });
        update(route.id, { state: "active" });
        pending.resolve(route.id);
      } else if (message.t === "route" && ["teardown", "reject"].includes(message.kind ?? "") && message.route_id &&
        routes.get(message.route_id)?.mapping && routes.get(message.route_id)?.peer === peer) {
        end(message.route_id, message.reason || "The host closed this folder.", true);
      } else if (message.t === "app" && message.kind === "forget_drive") {
        for (const [id, live] of routes) if (live.peer === peer && live.mapping && live.mapping === message.mapping) {
          end(id, "The host removed this folder share.", true);
        }
      }
    } else if (channel === media) {
      const wire = payload as FileEvent & { t?: string; route?: string };
      if (wire.t !== "file" || typeof wire.route !== "string" || !Number.isSafeInteger(wire.req)) return;
      const live = routes.get(wire.route);
      if (!live || live.peer !== peer || !authorized(peer, live.folder)) return;
      traffic?.count(wire.route, "received", wire);
      if (wire.req >= 2 ** 32) {
        if (wire.kind === "chunk" || wire.kind === "err") live.reads.get(wire.req)?.(wire);
      } else live.watch?.(wire);
    }
  }

  function readRange(route: string, path: string, offset: number, len: number, signal: AbortSignal) {
    const live = routes.get(route);
    if (!live) return Promise.reject(new Error("The folder connection closed."));
    signal.throwIfAborted();
    return new Promise<{ bytes: Uint8Array<ArrayBuffer>; total: number }>((resolve, reject) => {
      const req = ++requestId;
      const bytes = new Uint8Array(len);
      let used = 0;
      const timer = setTimeout(() => fail(new Error("The host stopped sending the file.")), 20_000);
      const abort = () => fail(new Error("Download cancelled."));
      function cleanup() {
        clearTimeout(timer);
        signal.removeEventListener("abort", abort);
        live?.reads.delete(req);
      }
      function fail(error: Error) { cleanup(); reject(error); }
      live.reads.set(req, event => {
        if (event instanceof Error) { fail(event); return; }
        if (event.kind === "err") { fail(new Error(event.reason)); return; }
        try {
          if (typeof event.data !== "string" || !Number.isSafeInteger(event.total) || event.total < offset) {
            throw new Error("Invalid size in file response.");
          }
          const data = atob(event.data);
          if (used + data.length > len) throw new Error("The host sent more data than requested.");
          for (let i = 0; i < data.length; i++) bytes[used++] = data.charCodeAt(i);
          if (event.eof) {
            if (used !== Math.min(len, event.total - offset)) throw new Error("The host returned an incomplete file.");
            cleanup();
            resolve({ bytes: bytes.subarray(0, used), total: event.total });
          }
        } catch (error) { fail(error instanceof Error ? error : new Error(String(error))); }
      });
      signal.addEventListener("abort", abort, { once: true });
      try { sendEvent(route, { kind: "read_range", req, path, offset, len }); } catch (error) {
        fail(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  return {
    open,
    receive,
    // Fleet sessions are negotiated by the shared Rust route engine. Only
    // folder grants need the separate map / forget exchange above.
    routeState(route: string, state: RouteLiveState) {
      const match = /^route:([^:]+):files→[^:]+:files-view:/.exec(route);
      if (!match) return;
      const peer = canonical(match[1]);
      if (state.state === "offered" && authorized(peer)) {
        routes.set(route, { peer, sequence: 0, reads: new Map() });
      } else if (state.state === "rejected" || state.state === "torn_down") {
        end(route, state.state === "rejected" ? state.reason : undefined, true);
      }
    },
    hasRoute(route: string) { return routes.has(route); },
    close: end,
    async sendEvent(route: string, event: FileEvent) { sendEvent(route, event); },
    watch(route: string, callback: (event: FileEvent) => void) {
      const live = routes.get(route);
      if (!live) throw new Error("The folder connection closed.");
      live.watch = callback;
      return () => { if (live.watch === callback) live.watch = undefined; };
    },
    reconcile(online: Set<string>) {
      for (const pending of opening.values()) {
        if (!online.has(pending.peer) || !authorized(pending.peer, pending.folder)) {
          pending.reject(new Error("The folder's host disconnected or withdrew the share."));
        }
      }
      for (const [id, live] of routes) {
        if (!online.has(live.peer) || !authorized(live.peer, live.folder)) {
          end(id, "The folder's host disconnected or withdrew the share.");
        }
      }
    },
    readRange,
  };
}

export type BrowserFiles = ReturnType<typeof createBrowserFiles>;

import type { CecChatMsg, CecDialResult, CecPeer, CecSessionEvent } from "../tauri";
import { MYOWNMESH_SIGNALING } from "../tauri";
import type { BrowserDevice, BrowserIdentity, BrowserIdentityInfo, BrowserMeshSession } from "./index.mjs";
import { browserMeshConfig, joinBrowserMesh } from "./index.mjs";
import { base32Bytes } from "./browser-identity.mjs";
import { openBrowserVenue } from "./browser-venue.mjs";

type Identity = BrowserIdentity & BrowserIdentityInfo & { capabilities: BrowserDevice["capabilities"] };
type Payload = { t: string; kind?: string; session_id?: string } & Partial<CecChatMsg>;

export interface SupportProtocol {
  directory: string;
  channel: string;
  room: (number: string) => string;
  number: (id: string) => string;
  code: (id: string, session: string) => string;
  request: (session: string, name: string) => string;
  approve: (session: string) => string;
  deny: (session: string) => string;
  end: (session: string) => string;
  chat: (id: string, message: string, ts: number, receiving: boolean) => string;
  read: (payload: string) => string | undefined;
}

export interface BrowserSupport {
  updateName(name: string): void;
  dial(number: string, name: string): Promise<CecDialResult>;
  dialNode(node: string, name: string): Promise<CecDialResult>;
  cancel(): void;
  end(): void;
  forget(node: string): void;
  sendChat(node: string, text: string): { id: string; ts: number } | null;
  mediaSession(peer: string): BrowserMeshSession | undefined;
  sendRoute(peer: string, channel: string, message: unknown): boolean;
}

type Call = {
  id: string;
  number: string;
  controller: AbortController;
  peer?: string;
  device?: BrowserDevice;
  link?: BrowserMeshSession;
  resolve: (result: CecDialResult) => void;
  reject: (error: Error) => void;
  timer?: ReturnType<typeof setTimeout>;
  repeat?: ReturnType<typeof setInterval>;
  phase: "connecting" | "requested" | "active";
};

const appControl = "allmystuff/control/v1";
const appMedia = "allmystuff/media/v1";

export function isSupportRoute(channel: string, message: unknown) {
  if (!message || typeof message !== "object") return false;
  const frame = message as { t?: string; kind?: string; route_id?: string; route?: { media?: string } };
  if (channel === appControl && frame.t === "app") {
    return frame.kind === "toolbox" || frame.kind === "toolbox_result" || frame.kind === "control_panel_applet";
  }
  if (channel === appControl && frame.t === "route") {
    if (frame.kind === "offer") return ["display", "input", "audio", "video", "clipboard"].includes(frame.route?.media ?? "");
    return typeof frame.route_id === "string" && !/(?::(?:term|files)-view:|:storage-in$)/.test(frame.route_id);
  }
  return channel === appMedia && (["video", "vstat", "input", "clip"].includes(frame.t ?? "") ||
    (typeof frame.route === "string" && "pcm" in frame));
}

export async function discoverNumber(identity: BrowserIdentityInfo, protocol: SupportProtocol, number: string, signal: AbortSignal) {
    const config = browserMeshConfig(protocol.directory, MYOWNMESH_SIGNALING);
    const controller = new AbortController();
    // Give a native peer time to join its fallback pool after a primary outage.
    const timeout = AbortSignal.timeout(38_000);
    const search = AbortSignal.any([signal, timeout, controller.signal]);
    try {
      return await new Promise<string>((resolve, reject) => {
        search.addEventListener("abort", () => {
          reject(new Error(signal.aborted ? "Support connection cancelled." : "No device answered. Ask them to open AllMyStuff and check their Connect Number."));
        }, { once: true });
        void openBrowserVenue({
          ...config, discoveryOnly: true, deviceId: identity.id, signal: search, onClose: (message: string) => reject(new Error(message)),
          onMessage(message: { from: string }) {
            try { base32Bytes(message.from, 32); } catch { return; }
            if (protocol.number(message.from) === number) resolve(message.from);
          },
        }).catch(reject);
      });
    } finally {
      controller.abort();
    }
  }

export function createBrowserSupport(
  identity: Identity,
  protocol: SupportProtocol,
  events: {
    directory(rows: CecPeer[]): void;
    session(event: CecSessionEvent, code?: string): void;
    device(device?: BrowserDevice): void;
    chat(peer: string, message: CecChatMsg): void;
    route(peer: string, channel: string, message: unknown): void;
    notice(message: string): void;
  },
): BrowserSupport {
  const key = "allmystuff.browser-support.devices:" + identity.id;
  const rows = new Map<string, CecPeer>();
  try {
    for (const row of JSON.parse(localStorage.getItem(key) || "[]") as CecPeer[]) {
      if (typeof row.node === "string" && typeof row.label === "string" &&
          row.number === protocol.number(row.node)) {
        rows.set(row.node, { ...row, online: false });
      }
    }
  } catch { /* saved devices are optional */ }
  let call: Call | undefined;
  events.directory([...rows.values()]);

  function save() {
    const roster = [...rows.values()];
    try { localStorage.setItem(key, JSON.stringify(roster)); } catch { /* current session remains available */ }
    events.directory(roster);
  }

  function finish(current: Call, state: "ended" | "denied", error?: Error, notify = false) {
    if (call !== current) return;
    call = undefined;
    clearInterval(current.repeat);
    clearTimeout(current.timer);
    current.controller.abort();
    if (current.peer) {
      if (notify) current.link?.sendChannel(current.peer, protocol.channel, JSON.parse(protocol.end(current.id)));
      const row = rows.get(current.peer);
      if (row) {
        rows.set(current.peer, { ...row, online: false });
        save();
      }
    }
    current.link?.close();
    current.reject(error ?? new Error("Support connection cancelled."));
    if (current.phase === "active") events.device();
    if (current.peer && current.phase !== "connecting") {
      events.session({ session_id: current.id, state, peer: current.peer });
      if (error) events.notice(error.message);
    }
  }

  function join(current: Call, peer: string, name: string) {
    current.peer = peer;
    const peerRequest = JSON.parse(protocol.request(current.id, name));
    const sendRequest = () => current.link?.sendChannel(peer, protocol.channel, peerRequest);
    current.link = joinBrowserMesh(
      browserMeshConfig(protocol.room(current.number), MYOWNMESH_SIGNALING),
      identity,
      {
        onStatus(state, detail) {
          if (state === "idle") finish(current, "ended", new Error(detail));
        },
        onDevices(devices) {
          if (call !== current) return;
          const device = devices.find(candidate => candidate.id === peer);
          if (!device) {
            if (current.phase !== "connecting") finish(current, "ended", new Error("The support device disconnected."));
            return;
          }
          current.device = device;
          if (current.phase === "active") {
            events.device(device);
            return;
          }
          if (current.phase !== "connecting") return;
          current.phase = "requested";
          const previous = rows.get(peer);
          rows.set(peer, {
            node: peer, number: current.number, label: device.name || previous?.label || "Support device",
            hostname: device.hostname ?? previous?.hostname, online: false, last_used: previous?.last_used ?? Math.floor(Date.now() / 1000),
          });
          save();
          events.session({ session_id: current.id, state: "requested", peer }, protocol.code(identity.id, current.id));
          if (!sendRequest()) {
            finish(current, "ended", new Error("The support device disconnected."));
            return;
          }
          current.resolve({ node: peer, session_id: current.id });
          current.repeat = setInterval(sendRequest, 2000);
          clearTimeout(current.timer);
          current.timer = setTimeout(() => finish(current, "ended",
            new Error("The support request expired before they answered."), true), 120_000);
        },
        onChannel(from, channel, message) {
          if (call !== current || from !== peer) return;
          if (channel !== protocol.channel) {
            if (current.phase === "active" && isSupportRoute(channel, message)) events.route(peer, channel, message);
            return;
          }
          const parsed = protocol.read(JSON.stringify(message));
          if (!parsed) return;
          const frame: Payload = JSON.parse(parsed);
          if (frame.t === "chat" && current.phase === "active" && frame.id && frame.text && frame.ts !== undefined) {
            events.chat(peer, { id: frame.id, from: "client", text: frame.text, ts: frame.ts });
          }
          if (frame.t !== "connect" || frame.session_id !== current.id) return;
          if (frame.kind === "approve" && current.phase === "requested") {
            current.phase = "active";
            clearInterval(current.repeat);
            clearTimeout(current.timer);
            const row = rows.get(peer)!;
            rows.set(peer, { ...row, online: true, last_used: Math.floor(Date.now() / 1000) });
            save();
            // Older native hosts already support this profile refresh request.
            // They only expose their profile to Support peers after consent.
            current.link?.sendChannel(peer, appControl, { t: "profile_request" });
            events.device(current.device);
            events.session({ session_id: current.id, state: "active", peer });
          } else if (frame.kind === "deny" && current.phase === "requested") {
            finish(current, "denied");
          } else if (frame.kind === "end") {
            finish(current, "ended");
          }
        },
      },
      { targetPeer: peer },
    );
  }

  function dial(number: string, name: string, savedPeer?: string): Promise<CecDialResult> {
    const digits = number.replace(/[^0-9]/g, "");
    if (digits.length !== 9) return Promise.reject(new Error("Enter a nine-digit Connect Number."));
    if (digits === protocol.number(identity.id)) return Promise.reject(new Error("That’s this browser’s Connect Number."));
    if (call?.phase === "active" && call.number === digits && call.peer) {
      events.session({ session_id: call.id, peer: call.peer, state: "active" });
      return Promise.resolve({ node: call.peer, session_id: call.id });
    }
    if (call) finish(call, "ended", undefined, true);
    return new Promise((resolve, reject) => {
      const current: Call = { id: "cec-web-" + crypto.randomUUID(), number: digits, controller: new AbortController(),
        phase: "connecting", resolve, reject };
      call = current;
      current.timer = setTimeout(() => finish(current, "ended", new Error("Couldn't connect to the support device.")), 50_000);
      void (savedPeer ? Promise.resolve(savedPeer) : discoverNumber(identity, protocol, digits, current.controller.signal)).then(peer => {
        if (call === current) join(current, peer, name);
      }).catch(error => finish(current, "ended", error));
    });
  }

  return {
    updateName(name) {
      identity.name = name;
      call?.link?.rename(name);
    },
    dial,
    dialNode(node, name) {
      const row = rows.get(node);
      return row ? dial(row.number, name, row.node) : Promise.reject(new Error("That support device is no longer saved."));
    },
    cancel() { if (call && call.phase !== "active") finish(call, "ended", undefined, true); },
    end() { if (call) finish(call, "ended", undefined, true); },
    forget(node) {
      if (call?.peer === node) finish(call, "ended", undefined, true);
      if (rows.delete(node)) save();
    },
    sendChat(node, text) {
      if (call?.phase !== "active" || node !== call.peer || new TextEncoder().encode(text).length > 4096) return null;
      const id = crypto.randomUUID();
      const ts = Math.floor(Date.now() / 1000);
      return call.link?.sendChannel(node, protocol.channel, JSON.parse(protocol.chat(id, text, ts, false))) ? { id, ts } : null;
    },
    mediaSession(peer) {
      return call?.phase === "active" && peer === call.peer ? call.link : undefined;
    },
    sendRoute(peer, channel, message) {
      return call?.phase === "active" && peer === call.peer && isSupportRoute(channel, message) &&
        (call.link?.sendChannel(peer, channel, message) ?? false);
    },
  };
}

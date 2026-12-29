import { captureCall, channelFrames, type CallSource, type CapturePacket } from "./browser-call-capture";
import { playReceiver } from "./browser-playback";
import type { BrowserMeshSession } from "./index.mjs";
import { loadBrowserCore } from "./browser-presence";
import { browserClipboard } from "./browser-clipboard";
import { browserAudio, type AudioPacket } from "./browser-audio";
import type {
  Capability, Grant, InputAction, Route, RouteLiveState, Share, TerminalSessionInfo, VideoFrameMsg,
} from "../types";
import type { BrowserRouteTransport, VideoHostStatus } from "../tauri";
import type { SupportProtocol } from "./browser-support";
import type { SupportScreenCore } from "./browser-support-screen";

const controlChannel = "allmystuff/control/v1";
const mediaChannel = "allmystuff/media/v1";
const canonical = (id: string) => id.split("-")[0];

type WireFrame = {
  width(): number;
  height(): number;
  source_width(): number;
  source_height(): number;
  seq(): number;
  jpeg(): Uint8Array<ArrayBuffer>;
};

type TerminalFrame = {
  free(): void;
  is_data(): boolean;
  is_exit(): boolean;
  cols(): number;
  rows(): number;
  code(): number | undefined;
  bytes(): Uint8Array<ArrayBuffer>;
};
type TermExit = { route: string; code: number | null };
type TermResize = { route: string; cols: number; rows: number };
type Sessions = { from: string; sessions: TerminalSessionInfo[] };

interface RouteCore {
  offer_call(peer: string, room: string, from: string, to: string, track: boolean): string | undefined;
  accept_call(peer: string, room: string, payload: string): string | undefined;
  call_audio(route: string, seq: number, rate: number, samples: Int16Array): string | undefined;
  call_video(route: string, seq: number, width: number, height: number, jpeg: Uint8Array): string | undefined;
  apply_presence(peer: string, payload: string): string | undefined;
  forget_profile(peer: string): void;
  free(): void;
  offer(peer: string, from: string, to: string, media: string, attach?: string): string | undefined;
  offer_track(peer: string, from: string, to: string, media: string): string | undefined;
  feedback(route: string, fps: number, fails: number, queued: number): string | undefined;
  receive_control(peer: string, payload: string): string | undefined;
  teardown(route: string): string | undefined;
  refresh(route: string): string | undefined;
  tune(route: string, maxEdge: number | undefined, fps: number | undefined, bitrate: number | undefined, game: boolean, mode?: string): string | undefined;
  input(route: string, action: string): string | undefined;
  audio(peer: string, payload: string): AudioPacket | undefined;
  video(peer: string, payload: string): WireFrame | undefined;
  terminal_send(route: string, payload: string): string | undefined;
  terminal_receive(peer: string, payload: string): TerminalFrame | undefined;
}

type FleetBindings = import("./browser-fleet").FleetBindings;

export interface RouteModule {
  mesh_display_id(id: string): string;
  browser_chat(book:string, args:string): string;
  browser_chat_channel(): string;
  browser_chat_relay: FleetBindings["chatRelay"];
  browser_chat_proof(peer:string, key?:string): string;
  browser_chat_thread(mine:string, peer:string, proof:string): string | undefined;
  browser_incoming_key(grant:string): string | undefined;
  browser_connection_key(networkOrAnchor:string):string;
  browser_share_inventory(peer:string, wire:string, members:string):string | undefined;
  browser_management_channel():string;
  browser_management_read(fleet:string, nonce:string, link?:string):string | undefined;
  browser_management_reply(wire:string):string | undefined;
  browser_connection_code(ticket:string):string;
  browser_room_message(value: string): string | undefined;
  browser_profile(node: string, label: string, boot: number, now: number, details: string): string | undefined;
  browser_claim_code: FleetBindings["claimCode"];
  browser_claim_network: FleetBindings["claimNetwork"];
  browser_fleet_network: FleetBindings["network"];
  browser_fleet_display_id: FleetBindings["displayId"];
  browser_verify_fleet: FleetBindings["verify"];
  browser_fleet_payload: FleetBindings["payload"];
  browser_fleet_commit: FleetBindings["commit"];
  browser_fleet_message: FleetBindings["message"];
  default(options: { module_or_path: URL }): Promise<unknown>;
  BrowserRouteSession: new (identity: string) => RouteCore;
  browser_console_capabilities(identity: string): string;
  browser_peer_command(command: string, args: string): string | undefined;
  browser_site_reply(payload: string): string | undefined;
  browser_device_support_reply(payload: string): string | undefined;
  browser_terminal_sessions_request(): string;
  browser_terminal_sessions_reply(payload: string): string | undefined;
  browser_support_directory(): string;
  browser_support_channel(): string;
  browser_support_room: SupportProtocol["room"];
  browser_support_number: SupportProtocol["number"];
  browser_support_code: SupportProtocol["code"];
  browser_support_request: SupportProtocol["request"];
  browser_support_approve: SupportProtocol["approve"];
  browser_support_deny: SupportProtocol["deny"];
  browser_support_end: SupportProtocol["end"];
  BrowserSupportScreen: new (identity: string, peer: string) => SupportScreenCore;
  browser_support_display(identity: string): string;
  browser_support_chat: SupportProtocol["chat"];
  browser_support_read: SupportProtocol["read"];
}

type WireControl = {
  route?: Route;
  room?: string;
  lane?: number;
  media?: string;
  audio?: string[];
  video?: string[];
  t?: string;
  kind?: string;
  route_id?: string;
  from?: { name?: string };
  grants?: Grant[];
  grant_id?: string;
};

export async function loadBrowserRoutes(identity: string) {
  const bindings = await loadBrowserCore();
  return {
    chatCore: bindings,
    capabilities: JSON.parse(bindings.browser_console_capabilities(identity)) as Capability[],
    roomMessage: bindings.browser_room_message,
    peerCommand: bindings.browser_peer_command,
    siteReply: bindings.browser_site_reply,
    supportReply: bindings.browser_device_support_reply,
    createCore: () => new bindings.BrowserRouteSession(identity),
    terminalSessionsRequest: bindings.browser_terminal_sessions_request,
    terminalSessionsReply: bindings.browser_terminal_sessions_reply,
    fleet: {
      connectNumber: bindings.browser_support_number,
      claimCode: bindings.browser_claim_code,
      claimNetwork: bindings.browser_claim_network,
      network: bindings.browser_fleet_network,
      displayId: bindings.browser_fleet_display_id,
      chatProof: bindings.browser_chat_proof,
      chatRelay: bindings.browser_chat_relay,
      verify: bindings.browser_verify_fleet,
      payload: bindings.browser_fleet_payload,
      commit: bindings.browser_fleet_commit,
      message: bindings.browser_fleet_message,
    } satisfies FleetBindings,
    support: {
      directory: bindings.browser_support_directory(),
      channel: bindings.browser_support_channel(),
      room: bindings.browser_support_room,
      number: bindings.browser_support_number,
      code: bindings.browser_support_code,
      request: bindings.browser_support_request,
      approve: bindings.browser_support_approve,
      deny: bindings.browser_support_deny,
      end: bindings.browser_support_end,
      chat: bindings.browser_support_chat,
      read: bindings.browser_support_read,
    } satisfies SupportProtocol,
    supportDisplay: JSON.parse(bindings.browser_support_display(identity)) as Capability,
    createSupportScreen: (peer: string) => new bindings.BrowserSupportScreen(identity, peer),
  };
}

export function createBrowserRoutes(
  identity: string,
  bindings: Awaited<ReturnType<typeof loadBrowserRoutes>>,
  mediaSession: (peer: string) => BrowserMeshSession | undefined,
  send: (peer: string, channel: string, payload: unknown) => boolean,
  state: (route: string, state: RouteLiveState, session?: string) => void,
  sharesChanged: () => void,
  inFleet: (peer: string) => boolean,
  saveClipboard: (files: File[]) => void,
  callEvents: {
    link(peer: string): BrowserMeshSession | undefined;
    validSource(route: Route): boolean;
    route(room: string, route: Route): void;
    remove(id: string): void;
    source(room: string, id: string, on: boolean): void;
    warn(message: string): void;
  },
  traffic?: import("./route-traffic").BrowserRouteTraffic,
) {
  const storageKey = "allmystuff.browser-console.shares:" + canonical(identity);
  let shares: Record<string, Share & {link?:string}> = {};
  try { shares = JSON.parse(localStorage.getItem(storageKey) || "{}"); } catch { /* optional cache */ }
  const core = bindings.createCore();
  type TerminalOutput = {
    receive?: (bytes: Uint8Array) => void;
    chunks: Uint8Array[];
    pendingBytes: number;
    resize?: TermResize;
    exit?: TermExit;
  };
  type Track = {
    receiver: RTCRtpReceiver;
    fallback: () => void;
    stop?: () => void;
  };
  type CallBinding = {
    room: string;
    source?: string;
    sender?: RTCRtpSender;
    attached?: MediaStreamTrack;
    link: BrowserMeshSession;
    kind: "audio" | "video";
    codec: boolean;
  };
  type ActiveRoute = { call?: CallBinding; videoTrack?: boolean; track?: Track; peer: string; clipboard?: boolean; ready?: boolean; timer?: ReturnType<typeof setTimeout>; terminal?: TerminalOutput; audio?: ReturnType<typeof browserAudio> };
  const routes = new Map<string, ActiveRoute>();
  const termExits = new Set<(event: TermExit) => void>();
  const termResizes = new Set<(event: TermResize) => void>();
  const termSessions = new Set<(event: Sessions) => void>();
  const queriedTermHosts = new Set<string>();
  const video = new Map<string, (frame: VideoFrameMsg) => void>();
  const status = new Map<string, (frame: VideoHostStatus) => void>();
  const hostStatuses = new Map<string, VideoHostStatus>();

  function wire(peer: string, channel: string, payload: string | undefined) {
    return payload !== undefined && send(peer, channel, JSON.parse(payload));
  }

  function listen<T>(listeners: Set<(event: T) => void>, receive: (event: T) => void) {
    listeners.add(receive);
    return () => { listeners.delete(receive); };
  }

  const clip = browserClipboard((id, packet) => {
    const live = routes.get(id);
    if (!live?.clipboard || !live.ready || !send(live.peer, mediaChannel, packet)) return false;
    traffic?.count(id, "sent", packet);
    return true;
  }, saveClipboard);
  function releaseTrack(live?: ActiveRoute) {
    live?.track?.stop?.();
    if (live) live.track = undefined;
  }

  function end(route: string, reason?: string, notify = true, closeApplication = false) {
    const live = routes.get(route);
    if (!live) return;
    clearTimeout(live.timer);
    releaseTrack(live);
    clip.close(route);
    live.audio?.close();
    const message = core.teardown(route);
    routes.delete(route);
    traffic?.end(route);
    hostStatuses.delete(route);
    if (live.call) {
      detachSender(live.call);
      callEvents.remove(route);
      const source = live.call.source;
      if (source && ![...routes.values()].some(r => r.call?.source === source)) stopSource(source);
      if (reason && source) callEvents.warn(reason);
    }
    if (notify && message && closeApplication && route.includes(":application:")) {
      send(live.peer, controlChannel, { ...JSON.parse(message), close_application: true });
    } else if (notify) wire(live.peer, controlChannel, message);
    state(route, reason ? { state: "rejected", reason } : { state: "torn_down" });
  }

  function handleShare(peer: string, message: WireControl, link?:string) {
    if (canonical(peer) === canonical(identity) || inFleet(canonical(peer))) return;
    if (message.kind === "invite" && Array.isArray(message.grants)) {
      const grants = message.grants.filter(grant =>
        typeof grant?.id === "string" && typeof grant.label === "string" &&
        ["provide","consume","both"].includes(grant.role) &&
        typeof grant.capability === "string" && canonical(grant.capability.split(":")[0]) === peer &&
        ((grant.media === "display" || grant.media === "audio") && ["provide", "both"].includes(grant.role) ||
         grant.media === "input" && ["consume", "both"].includes(grant.role) ||
         grant.media === "clipboard" && grant.capability.endsWith(":clipboard") ||
         grant.media === "generic" && (grant.capability.endsWith(":terminal") ||
           grant.capability.endsWith(":sites") || /^[^:]+:site:.+/.test(grant.capability)) ||
         grant.media === "storage" && ["provide", "both"].includes(grant.role) &&
           /^[^:]+:folder:[^:]+$/.test(grant.capability)));
      if (link && (grants.length !== message.grants.length || grants.length > 512)) return;
      const name = typeof message.from?.name === "string" ? message.from.name.slice(0, 96) : "";
      if (!grants.length) {
        if (!shares[peer] || (link && shares[peer].link !== link)) return;
        delete shares[peer];
      } else {
        shares[peer] = { person: { id: "person:" + peer, name: name || peer.slice(0, 12) }, grants, link };
      }
      // Same acknowledgement as a desktop that extended no grants back.
      if (!link) send(peer, controlChannel, { t: "share", kind: "accept", grants: [], fleet: [] });
    } else if (message.kind === "revoke" && shares[peer]) {
      shares[peer] = { ...shares[peer], grants: shares[peer].grants.filter(grant => grant.id !== message.grant_id) };
    } else {
      return;
    }
    saveShares();
  }

  function saveShares() {
    try { localStorage.setItem(storageKey, JSON.stringify(shares)); } catch { /* session still works */ }
    sharesChanged();
  }

  function receiveTerminal(peer: string, route: string, frame: unknown, output: TerminalOutput) {
    const packet = core.terminal_receive(peer, JSON.stringify(frame));
    if (!packet) return;
    if (packet.is_data()) {
      traffic?.count(route, "received", frame);
      const bytes = packet.bytes();
      if (output.receive) output.receive(bytes);
      else {
        output.chunks.push(bytes);
        output.pendingBytes += bytes.byteLength;
        // A new terminal can receive scrollback before xterm mounts.
        while (output.pendingBytes > 1024 * 1024) {
          output.pendingBytes -= output.chunks.shift()!.byteLength;
        }
      }
      return;
    }
    if (packet.is_exit()) {
      const event = { route, code: packet.code() ?? null };
      if (output.receive) for (const receive of termExits) receive(event);
      else output.exit = event;
    } else {
      const cols = packet.cols();
      const rows = packet.rows();
      if (cols && rows) {
        const event = { route, cols, rows };
        if (output.receive) for (const receive of termResizes) receive(event);
        else output.resize = event;
      }
    }
    packet.free();
  }

  // Room permissions are a 30-second lease renewed by the same joined-room
  // store as native. They never become fleet grants or authorize capture.
  const scopes = new Map<string, { peers: Set<string>; expires: number; timer: ReturnType<typeof setTimeout> }>();
  type LocalCapture = { room: string; abort: AbortController; track?: MediaStreamTrack; fallback?: () => void };
  const sources = new Map<string, LocalCapture>();
  const permitted = (room: string, peer: string) => {
    const scope = scopes.get(room);
    return !!scope && scope.expires > performance.now() && scope.peers.has(peer) && peer !== canonical(identity);
  };
  function stopSource(source: string) {
    const live = sources.get(source);
    if (!live) return;
    sources.delete(source);
    live.abort.abort();
    callEvents.source(live.room, source, false);
  }
  function leave(room: string) {
    clearTimeout(scopes.get(room)?.timer);
    scopes.delete(room);
    for (const [source, live] of sources) if (live.room === room) stopSource(source);
    for (const [id, live] of routes) if (live.call?.room === room) end(id);
  }
  function scope(room: string, members: string[]) {
    const previous = scopes.get(room);
    if (!members.includes(canonical(identity))) { leave(room); return; }
    clearTimeout(previous?.timer);
    const peers = new Set(members);
    scopes.set(room, { peers, expires: performance.now() + 30_000, timer: setTimeout(() => leave(room), 30_000) });
    for (const [id, live] of routes) {
      if (live.call?.room === room && !permitted(room, live.peer)) end(id);
    }
  }

  function toggle(room: string, kind: CallSource, source: string) {
    if (!scopes.has(room)) return;
    const previous = sources.get(source);
    if (previous) {
      if (previous.room === room) stopSource(source);
      else callEvents.warn("Stop sharing this device in the other call first.");
      return;
    }
    const abort = new AbortController();
    const current: LocalCapture = { room, abort };
    sources.set(source, current);
    const stop = () => { if (sources.get(source) === current) stopSource(source); };
    let seq = 0;
    function targets(packet?: CapturePacket) {
      if (abort.signal.aborted) return false;
      if (packet) seq++;
      for (const [id, live] of routes) {
        if (!live.ready || live.call?.source !== source || live.call.room !== room || !permitted(room, live.peer)) continue;
        if (live.call.sender) continue;
        const link = live.call.link;
        if (!link?.canSendMedia(live.peer)) continue;
        if (!packet) return true;
        if ("samples" in packet) {
          const frame = core.call_audio(id, seq, packet.rate, packet.samples);
          if (frame) {
            const message = JSON.parse(frame);
            if (link.sendChannel(live.peer, mediaChannel, message)) traffic?.count(id, "sent", message);
          }
        } else {
          const frames = core.call_video(id, seq, packet.width, packet.height, packet.jpeg);
          if (frames) for (const f of JSON.parse(frames)) {
            if (!link.sendChannel(live.peer, mediaChannel, f)) break;
            traffic?.count(id, "sent", f);
          }
        }
      }
      return false;
    }
    const fail = (error: unknown) => {
      if (abort.signal.aborted) return;
      stop();
      const what = kind === "mic" ? "Microphone" : kind === "cam" ? "Camera" : "Screen sharing";
      callEvents.warn(what + " unavailable. " + (error instanceof Error ? error.message : "Check your browser permissions."));
    };
    void captureCall(kind, abort.signal, stop).then(track => {
      if (abort.signal.aborted || !track) return;
      current.track = track;
      current.fallback = () => {
        current.fallback = undefined;
        void channelFrames(track, kind, abort.signal, stop, targets, targets).catch(fail);
      };
      callEvents.source(room, source, true);
    }).catch(fail);
  }

  // Reserve each negotiated sender for exactly one accepted route. Cloning
  // lets us immediately revoke one recipient while others keep the source.
  function detachSender(call: CallBinding) {
    call.attached?.stop();
    if (call.attached) void call.sender?.replaceTrack(null).catch(() => {});
    call.attached = undefined;
    call.sender = undefined;
  }
  function attachSender(id: string, live: ActiveRoute, call: CallBinding) {
    const track = sources.get(call.source!)?.track;
    if (!track || call.attached) return;
    if (!call.sender) { sources.get(call.source!)?.fallback?.(); return; }
    // Native receivers bind video by route id, even on a single-lane
    // connection. Queue that binding before attaching the accepted source.
    if (call.kind === "video" && !call.link.sendChannel(live.peer, controlChannel,
        { t: "route", kind: "video_lane", route_id: id, lane: 0 })) {
      detachSender(call);
      sources.get(call.source!)?.fallback?.();
      return;
    }
    const copy = track.clone();
    call.attached = copy;
    void call.sender.replaceTrack(copy).catch(() => {
      if (routes.get(id) !== live || call.attached !== copy) return;
      detachSender(call);
      sources.get(call.source!)?.fallback?.();
    });
  }
  function watchCall(id: string, live: ActiveRoute, lane: number) {
    const call = live.call;
    if (!call || call.source || !call.codec || live.track || !Number.isInteger(lane) || lane < 0 || lane > 255) return;
    const receiver = call.link.receiver(live.peer, call.kind, lane);
    if (!receiver || [...routes.values()].some(r => r.track?.receiver === receiver)) return;
    if (call.kind === "video" && !HTMLVideoElement.prototype.requestVideoFrameCallback) return;
    const fallback = () => {
      if (routes.get(id) !== live || !live.track) return;
      releaseTrack(live);
      // A browser sender can switch back to native channel frames without
      // restarting the room or reopening the device picker.
      if (call.link.isBrowser(live.peer)) {
        call.link.sendChannel(live.peer, controlChannel, { t: "route", kind: "dead_lane", media: call.kind, lane });
      }
    };
    live.track = { receiver, fallback };
    live.track.stop = playReceiver(receiver, live.audio, frame => video.get(id)?.(frame), fallback);
  }

  function offerCall(room: string, from: string, to: string) {
    const peer = canonical(to.split(":")[0]);
    const capture = sources.get(from);
    const link = callEvents.link(peer);
    if (!link || !capture?.track || capture.room !== room || !permitted(room, peer)) return null;
    const kind = capture.track.kind === "audio" ? "audio" : "video";
    const candidate = link.callSender(peer, kind);
    const sender = candidate && ![...routes.values()].some(r => r.call?.sender === candidate) ? candidate : undefined;
    const payload = core.offer_call(peer, room, from, to, !!sender);
    if (!payload) return null;
    const { route } = JSON.parse(payload) as { route: Route };
    const id = route.id;
    routes.set(id, { peer, call: { room, source: from, sender, codec: !!sender, kind, link }, timer: setTimeout(() => end(id, "Call offer timed out."), 15_000) });
    callEvents.route(room, route);
    state(id, { state: "offered" });
    if (!link.sendChannel(peer, controlChannel, JSON.parse(payload))) { end(id, "The device is offline.", false); return null; }
    return id;
  }

  function incomingCall(peer: string, room: string, control: WireControl, link: BrowserMeshSession) {
    const route = control.route;
    if (!route || typeof route.from !== "string" || typeof route.id !== "string" || !permitted(room, peer)) return;
    const id = route.id;
    const previous = routes.get(id);
    if (previous && (previous.peer !== peer || previous.call?.room !== room || previous.call.source)) return;
    // Bind the offer to a known, authenticated source. Never turn a request
    // for a local source into a room viewer, even for a fleet owner.
    if (!callEvents.validSource(route)) return;
    const reply = core.accept_call(peer, room, JSON.stringify(control));
    if (!reply) return;
    if (!previous) {
      const kind = route.media === "audio" ? "audio" : "video";
      const codec = kind === "audio" ? Array.isArray(control.audio) && control.audio.includes("opus")
        : Array.isArray(control.video) && control.video.includes("h264");
      const live: ActiveRoute = { peer, ready: true, call: { room, link, codec, kind } };
      routes.set(id, live);
      if (route.media === "audio") {
        try { live.audio = browserAudio(); }
        catch { end(id, "Audio playback is unavailable."); return; }
      }
      callEvents.route(room, route);
      traffic?.start(route, () => live.track?.receiver);
      state(id, { state: "active" });
      // Desktop announces a pinned video lane after Accept. Browser peers
      // have one lane per kind and can start immediately.
      if (codec && (kind === "audio" || link.isBrowser(peer))) watchCall(id, live, 0);
    }
    if (!link.sendChannel(peer, controlChannel, JSON.parse(reply))) end(id, undefined, false);
  }

  const transport: BrowserRouteTransport = {
    hasVideoTrack: id => !!routes.get(id)?.videoTrack,
    connect(from, to, media, attach, codec, room) {
      if (room) return offerCall(room, from, to);
      if (routes.get("route:" + from + "→" + to)?.call) return null;
      const peer = canonical((media === "input" || media === "clipboard" ? to : from).split(":")[0]);
      if (from.endsWith(":files") && !inFleet(peer)) return null;
      const kind = media === "audio" ? "audio"
        : (media === "display" || media === "video") &&
          typeof globalThis.HTMLVideoElement?.prototype?.requestVideoFrameCallback === "function" ? "video" : undefined;
      // A single negotiated receiver must never render a sibling route. A
      // second monitor or camera uses the original channel transport.
      const receiver = kind && ![...routes.values()].some(r =>
        r.peer === peer && r.track?.receiver.track.kind === kind)
        ? mediaSession(peer)?.receiver(peer, kind) : undefined;
      const useTrack = kind === "video" && codec === "mjpeg" ? undefined : receiver;
      const payload = useTrack ? core.offer_track(peer, from, to, media)
        : core.offer(peer, from, to, media, attach);
      if (!payload) return null;
      const id: string = JSON.parse(payload).route.id;
      const previous = routes.get(id);
      traffic?.end(id);
      releaseTrack(previous);
      previous?.audio?.close();
      clearTimeout(previous?.timer);
      hostStatuses.delete(id);
      const timer = setTimeout(() => end(id, "The host did not answer the connection request."), 15_000);
      const terminal = from.endsWith(":terminal") ? { chunks: [], pendingBytes: 0 } : undefined;
      const active: ActiveRoute = { peer, timer, terminal, clipboard: media === "clipboard" };
      routes.set(id, active);
      active.videoTrack = kind === "video" && !!receiver;
      if (useTrack) {
        active.track = { receiver: useTrack, fallback() {
          if (routes.get(id) !== active || !active.track) return;
          releaseTrack(active);
          wire(peer, controlChannel, core.teardown(id));
          const retry = core.offer(peer, from, to, media, attach);
          active.ready = false;
          traffic?.end(id);
          active.timer = setTimeout(() => end(id, "The host did not answer the compatibility request."), 15_000);
          state(id, { state: "offered" });
          if (!wire(peer, controlChannel, retry)) end(id, "The device is offline.", false);
        }};
      }
      if (media === "audio") {
        try { active.audio = browserAudio(); }
        catch {
          end(id, "Audio playback is unavailable in this browser.", false);
          return null;
        }
      }
      state(id, { state: "offered" });
      if (!wire(peer, controlChannel, payload)) end(id, "The device is offline.", false);
      return id;
    },
    disconnect: (route, close) => end(route, undefined, true, close),
    input(route, action: InputAction) {
      const live = routes.get(route);
      if (live) wire(live.peer, mediaChannel, core.input(route, JSON.stringify(action)));
    },
    refresh(route) {
      const live = routes.get(route);
      if (live) wire(live.peer, controlChannel, core.refresh(route));
    },
    tune(route, tune) {
      const live = routes.get(route);
      if (live) wire(live.peer, controlChannel, core.tune(route, tune.maxEdge, tune.fps, tune.bitrate, !!tune.game, tune.mode));
    },
    feedback(route, fps, fails, queued) {
      const live = routes.get(route);
      if (live?.ready) wire(live.peer, controlChannel, core.feedback(route, fps, fails, queued));
    },
    watchVideo(route, receive) {
      video.set(route, receive);
      return () => { if (video.get(route) === receive) video.delete(route); };
    },
    watchStatus(route, receive) {
      status.set(route, receive);
      const last = hostStatuses.get(route);
      if (last) receive(last);
      return () => { if (status.get(route) === receive) status.delete(route); };
    },
    sendTerminal(route, event) {
      const live = routes.get(route);
      const encoded = live?.terminal && core.terminal_send(route, JSON.stringify(event));
      if (!live || !encoded) throw new Error("This terminal session is no longer active.");
      for (const frame of JSON.parse(encoded)) {
        if (!send(live.peer, mediaChannel, frame)) throw new Error("The terminal host disconnected.");
        traffic?.count(route, "sent", frame);
      }
    },
    watchTerminal(route, receive) {
      const output = routes.get(route)?.terminal;
      if (!output) return () => {};
      output.receive = receive;
      if (output.resize) for (const callback of termResizes) callback(output.resize);
      for (const bytes of output.chunks) receive(bytes);
      if (output.exit) for (const callback of termExits) callback(output.exit);
      output.chunks = [];
      output.pendingBytes = 0;
      output.resize = undefined;
      output.exit = undefined;
      return () => { if (output.receive === receive) output.receive = undefined; };
    },
    onTermExit: receive => listen(termExits, receive),
    onTermResize: receive => listen(termResizes, receive),
    requestTerminalSessions(node) {
      const peer = canonical(node);
      if (wire(peer, controlChannel, bindings.terminalSessionsRequest())) queriedTermHosts.add(peer);
    },
    onTerminalSessions: receive => listen(termSessions, receive),
  };

  return {
    transport, clip, calls: { scope, leave, toggle, close: () => { for (const room of scopes.keys()) leave(room); } },
    profile(peer: string, advert: unknown) {
      const data = core.apply_presence(peer, JSON.stringify(advert));
      return data ? JSON.parse(data) as NonNullable<import("../tauri").SessionSnapshot["peers"]>[number] : undefined;
    },
    forgetProfile(peer: string) { core.forget_profile(peer); },
    receivedShares: () => shares,
    directShares(link:string,peer:string,name:string,grants:Grant[]) {
      handleShare(peer,{kind:"invite",from:{name},grants},link);
    },
    pruneShares(links:import("../tauri").ConnectionState["links"], members: ReadonlySet<string>) {
      let dirty=false;
      for (const [peer,row] of Object.entries(shares)) {
        if (canonical(peer) === canonical(identity) || members.has(canonical(peer))
          || (row.link && !links.some(l=>l.id===row.link && l.remote.devices.some(d=>d.key===peer)))) {
          delete shares[peer];
          dirty=true;
        }
      }
      if (dirty) saveShares();
    },
    forgetShare(person: string) {
      for (const [peer, share] of Object.entries(shares)) {
        if (share.person.id === person) delete shares[peer];
      }
      saveShares();
    },
    receive(peer: string, channel: string, message: unknown, link?: BrowserMeshSession) {
      if (!message || typeof message !== "object") return;
      if (channel === controlChannel) {
        const control = message as WireControl;
        if (control.t === "share") { handleShare(peer, control); return; }
        if (control.t !== "route") return;
        if (control.kind === "offer" && typeof control.room === "string") {
          if (link) incomingCall(peer, control.room, control, link);
          return;
        }
        if (control.kind === "dead_lane" && control.lane === 0 && link) {
          for (const live of routes.values()) {
            const call = live.call;
            if (live.peer === peer && call?.link === link && call.sender && call.kind === control.media && call.source) {
              detachSender(call);
              if (live.ready) sources.get(call.source)?.fallback?.();
            }
          }
          return;
        }
        if (control.kind === "terminal_sessions" && queriedTermHosts.has(peer)) {
          const reply = bindings.terminalSessionsReply(JSON.stringify(control));
          if (reply) for (const receive of termSessions) receive({ from: peer, sessions: JSON.parse(reply) });
          return;
        }
        if (!control.route_id || routes.get(control.route_id)?.peer !== peer) return;
        const call = routes.get(control.route_id)?.call;
        if (call && !permitted(call.room, peer)) { end(control.route_id); return; }
        if (call && control.kind === "video_lane" && call.kind === "video" && control.lane !== undefined) {
          watchCall(control.route_id, routes.get(control.route_id)!, control.lane);
          return;
        }
        const encoded = core.receive_control(peer, JSON.stringify(control));
        if (!encoded) return;
        const live = JSON.parse(encoded) as {
          route: Route; state: RouteLiveState; term_session?: string;
        };
        const route = live.route.id;
        if (live.state.state === "active") {
          const binding = routes.get(route);
          if (binding && !binding.ready) {
            binding.ready = true;
            traffic?.start(live.route, () => binding.track?.receiver ?? binding.call?.sender);
            if (binding.call?.source) attachSender(route, binding, binding.call);
            const track = binding.track;
            if (track) track.stop = playReceiver(track.receiver, binding.audio,
              frame => video.get(route)?.(frame), track.fallback);
          }
          clearTimeout(routes.get(route)?.timer);
          state(route, live.state, live.term_session);
        } else {
          const terminalEnded = live.state.state === "torn_down" && routes.get(route)?.terminal;
          const hungUp = !!call && live.state.state === "torn_down";
          end(route, terminalEnded || hungUp ? undefined : live.state.reason || "The host ended the route.", false);
        }
      } else if (channel === mediaChannel) {
        const media = message as { route?: string; t?: string } & Partial<VideoHostStatus>;
        const route = media.route;
        if (!route) return;
        const active = routes.get(route);
        if (!active || active.peer !== peer) return;
        if (active.call && (active.call.source || !permitted(active.call.room, peer))) return;
        if (active.clipboard && active.ready && media.t === "clip") {
          traffic?.count(route, "received", media);
          clip.receive(route, message as {kind:string});
        }
        else if (active.audio) {
          const packet = core.audio(peer, JSON.stringify(media));
          if (packet) {
            releaseTrack(active);
            traffic?.count(route, "received", media);
            active.audio.play(packet);
          }
        } else if (media.t === "term" && active.terminal) {
          receiveTerminal(peer, route, media, active.terminal);
        } else if (media.t === "vstat" && typeof media.state === "string") {
          const update: VideoHostStatus = { route, state: media.state, detail: typeof media.detail === "string" ? media.detail : null };
          hostStatuses.set(route, update);
          status.get(route)?.(update);
        } else if (media.t === "video" && video.has(route)) {
          const f = core.video(peer, JSON.stringify(media));
          if (!f) return;
          releaseTrack(active);
          traffic?.count(route, "received", media);
          video.get(route)?.({
            kind: "jpeg", key: true, width: f.width(), height: f.height(),
            sourceWidth: f.source_width(), sourceHeight: f.source_height(), seq: f.seq(), data: f.jpeg(),
          });
        }
      }
    },
    revokeTerminalAccess(node: string) {
      const peer = canonical(node);
      queriedTermHosts.delete(peer);
      for (const [id, route] of routes) {
        if (route.peer === peer && route.terminal) end(id, "The host revoked terminal access.");
      }
    },
    disconnectPeer(peer: string) {
      queriedTermHosts.delete(peer);
      for (const [id, route] of routes) {
        if (route.peer === peer) end(id, "The device disconnected.");
      }
    },
    keepOnlinePeers(online: Set<string>, supportPeer?: string) {
      for (const [id, route] of routes) {
        if (!online.has(route.peer) && (route.terminal || route.peer !== supportPeer)) {
          end(id, "The device disconnected.", false);
        }
      }
    },
    close() {
      for (const room of scopes.keys()) leave(room);
      for (const route of routes.keys()) end(route);
      core.free();
    },
  };
}

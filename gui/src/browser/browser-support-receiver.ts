import { directChannel } from "./browser-direct";
import type { Capability } from "../types";
import { MYOWNMESH_SIGNALING, type CecChatMsg, type CecPending } from "../tauri";
import { browserMeshConfig, joinBrowserMesh, type BrowserIdentity, type BrowserIdentityInfo, type BrowserMeshSession } from "./index.mjs";
import type { SupportProtocol } from "./browser-support";
import { createSupportScreen, supportAppControl, type ScreenState, type SupportScreenCore } from "./browser-support-screen";

export interface BrowserSupportReceiverState {
  online: boolean;
  starting: boolean;
  number?: string;
  pending?: CecPending;
  technician?: CecPending;
  screen: ScreenState;
  error?: string;
}

export interface BrowserSupportReceiver {
  updateName(name: string): void;
  ensureListening(): void;
  start(): void;
  stop(): void;
  suspend(): boolean;
  approve(): void;
  decline(): void;
  end(): void;
  share(): Promise<void>;
  stopSharing(): void;
  sendChat(text: string): boolean;
}

const requestLifetime = 120_000;

type ReceiverEvents = {
  introduction(peer:string,message:unknown,reply:(payload:unknown)=>boolean):void;
  state(value: BrowserSupportReceiverState): void;
  chat(message: CecChatMsg): void;
  newRequest(): void;
  resetChat(): void;
};

export function createBrowserSupportReceiver(
  identity: BrowserIdentity & BrowserIdentityInfo,
  protocol: SupportProtocol,
  displayCapability: Capability,
  createScreen: (peer: string) => SupportScreenCore,
  events: ReceiverEvents,
): BrowserSupportReceiver {
  const number = protocol.number(identity.id);
  const canShareScreen = !!navigator.mediaDevices?.getDisplayMedia;
  let state: BrowserSupportReceiverState = { online: false, starting: false, screen: "off", number };
  events.state(state);
  // An explicit stop must outlive switching between Support and Overview.
  // Failure or page suspension is temporary and must not change this choice.
  const pauseKey = "allmystuff.support.paused." + identity.id;
  let paused = false;
  try { paused = localStorage.getItem(pauseKey) === "1"; } catch { /* session only */ }
  function setPaused(value: boolean) {
    paused = value;
    try {
      if (value) localStorage.setItem(pauseKey, "1");
      else localStorage.removeItem(pauseKey);
    } catch { /* session only */ }
  }
  let receiving = false;
  let generation = 0;
  let directory: BrowserMeshSession | undefined;
  let room: BrowserMeshSession | undefined;
  let requestTimer: ReturnType<typeof setTimeout> | undefined;
  let screen: ReturnType<typeof createSupportScreen> | undefined;
  let lastDeclined: { peer: string; session: string } | undefined;

  function update(patch: Partial<BrowserSupportReceiverState>) {
    state = { ...state, ...patch };
    events.state(state);
  }

  function control(peer: string, message: string) {
    room?.sendChannel(peer, protocol.channel, JSON.parse(message));
  }

  function end(notify = true) {
    const technician = state.technician;
    if (!technician) return;
    const capture = screen;
    screen = undefined;
    update({ technician: undefined, screen: "off", error: undefined });
    lastDeclined = { peer: technician.tech, session: technician.session_id };
    capture?.close();
    if (notify) control(technician.tech, protocol.end(technician.session_id));
    room?.publishPresence(technician.tech, []);
  }

  function decline() {
    const request = state.pending;
    if (!request) return;
    clearTimeout(requestTimer);
    lastDeclined = { peer: request.tech, session: request.session_id };
    control(request.tech, protocol.deny(request.session_id));
    update({ pending: undefined });
  }

  function stop(error?: string) {
    if (!receiving) return;
    receiving = false;
    generation += 1;
    end();
    decline();
    directory?.close();
    room?.close();
    directory = undefined;
    room = undefined;
    lastDeclined = undefined;
    update({ online: false, starting: false, error });
  }

  function request(peer: string, session: string, name: unknown, wantControl: boolean) {
    if (!state.online || !session || session.length > 128) return;
    const active = state.technician;
    if (active?.tech === peer && active.session_id === session) {
      control(peer, protocol.approve(session));
      return;
    }
    const pending = state.pending;
    if (pending?.tech === peer && pending.session_id === session) return;
    if (active || pending || (lastDeclined?.peer === peer && lastDeclined.session === session)) {
      control(peer, protocol.deny(session));
      return;
    }
    update({ pending: { tech: peer, session_id: session, want_control: wantControl,
      agent_name: typeof name === "string" ? name.trim().slice(0, 96) : "",
      verification_code: protocol.code(peer, session),
    } });
    requestTimer = setTimeout(decline, requestLifetime);
    events.newRequest();
  }

  function receive(peer: string, channel: string, message: unknown) {
    if (channel === directChannel) {
      const active = room;
      events.introduction(peer,message,payload => !!active && room === active && active.sendChannel(peer,channel,payload));
      return;
    }
    if (channel === protocol.channel) {
      const encoded = protocol.read(JSON.stringify(message));
      if (!encoded) return;
      const frame = JSON.parse(encoded);
      if (frame.t === "connect" && frame.kind === "request") {
        request(peer, frame.session_id, frame.agent_name, frame.want_control);
      } else if (frame.t === "connect" && frame.kind === "end") {
        if (state.technician?.tech === peer && state.technician.session_id === frame.session_id) end(false);
        if (state.pending?.tech === peer && state.pending.session_id === frame.session_id) {
          clearTimeout(requestTimer);
          update({ pending: undefined });
        }
      } else if (frame.t === "chat" && state.technician?.tech === peer) {
        events.chat({ id: frame.id, text: frame.text, ts: frame.ts, from: "technician" });
      }
    } else if (channel === supportAppControl && state.technician?.tech === peer) {
      if (canShareScreen) screen?.receive(peer, message);
    }
  }

  function start() {
    if (receiving) return;
    if (!globalThis.RTCPeerConnection) {
      update({ error: "This browser does not support WebRTC." });
      return;
    }
    receiving = true;
    const current = ++generation;
    update({ error: undefined, starting: true });
    room = joinBrowserMesh(browserMeshConfig(protocol.room(number), MYOWNMESH_SIGNALING), identity, {
      onStatus(phase, detail) {
        if (current !== generation) return;
        if (phase === "idle") stop(detail);
        if (phase !== "joined") return;
        directory = joinBrowserMesh(browserMeshConfig(protocol.directory, MYOWNMESH_SIGNALING), identity, {
          onStatus(status, reason) {
            if (current !== generation) return;
            if (status === "idle") stop(reason);
            else if (status === "joined") update({ number, online: true, starting: false });
          },
          onDevices() {},
          onChannel() {},
        }, { mode: "announce" });
      },
      onDevices(devices) {
        if (current !== generation) return;
        if (state.technician && !devices.some(device => device.id === state.technician?.tech)) end(false);
        if (state.pending && !devices.some(device => device.id === state.pending?.tech)) {
          clearTimeout(requestTimer);
          update({ pending: undefined });
        }
      },
      onChannel: receive,
    }, { mode: "answer" });
  }

  return {
    updateName(name) {
      identity.name = name;
      room?.rename(name);
      directory?.rename(name);
    },
    ensureListening() { if (!paused) start(); },
    start() { setPaused(false); start(); },
    stop() { setPaused(true); stop(); },
    suspend() {
      const wasListening = receiving;
      stop();
      return wasListening;
    },
    decline,
    end,
    approve() {
      const request = state.pending;
      const link = room;
      if (!request || !link || state.technician) return;
      clearTimeout(requestTimer);
      screen = createSupportScreen(request.tech, createScreen(request.tech), link, status => update({ screen: status }));
      events.resetChat();
      update({ pending: undefined, technician: request, screen: "off" });
      control(request.tech, protocol.approve(request.session_id));
      // The display endpoint belongs to the Support link only.
      link.publishPresence(request.tech, canShareScreen ? [displayCapability] : []);
    },
    async share() {
      update({ error: undefined });
      try { await screen?.share(); } catch (error) {
        if (!state.technician) return;
        const declined = error instanceof DOMException && error.name === "NotAllowedError";
        update({ error: declined ? "Screen sharing was cancelled or blocked." : "Couldn't share the selected screen." });
      }
    },
    stopSharing() { screen?.stop(); },
    sendChat(text) {
      const technician = state.technician;
      if (!technician || new TextEncoder().encode(text).length > 4096) return false;
      const id = crypto.randomUUID();
      const ts = Math.floor(Date.now() / 1000);
      if (!room?.sendChannel(technician.tech, protocol.channel, JSON.parse(protocol.chat(id, text, ts, true)))) return false;
      events.chat({ id, text, ts, from: "client" });
      return true;
    },
  };
}

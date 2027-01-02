import { localCallDescription, nativeCallDescription } from "./browser-call-sdp.mjs";
import { recordFrame } from "./browser-traffic";
import { base32 } from "./browser-identity.mjs";
import { createBrowserTls } from "./browser-tls.mjs";
import { signChallenge } from "./device-signer.mjs";
import { CAP_TAG_ALLMYSTUFF } from "../types";
import { AMS_PRESENCE_CHANNEL, browserCapabilities, browserPresence } from "./browser-presence";

const utf8 = new TextEncoder();
const reader = new TextDecoder("utf-8", { fatal: true });
const channelLabel = "myownmesh";

function fingerprint(description) {
  const value = description?.sdp?.match(/^a=fingerprint:(.+)$/m)?.[1].trim().toLowerCase();
  if (!value) throw new Error("The peer channel has no DTLS fingerprint.");
  return value;
}

function label(value) {
  return typeof value === "string" ? value.trim().slice(0, 96) : "";
}

function deviceSummary(value) {
  if (typeof value?.os !== "string" || typeof value.cpu !== "string" ||
      !Number.isSafeInteger(value.ram_bytes) || value.ram_bytes < 0 ||
      !Number.isSafeInteger(value.device_count) || value.device_count < 0) return undefined;
  return { os: label(value.os), cpu: label(value.cpu), ram_bytes: value.ram_bytes,
    device_count: value.device_count, product: label(value.product) };
}

export function createBrowserPeer({ core, mesh, identity, boot, peerId, iceServers, direct, onDevice, onLatency, onChannel, onMeshFrame, onClose, initiate = false, governance = false, denial }) {
  // Reject an invalid wire identity before allocating a peer connection.
  const nonce = base32(crypto.getRandomValues(new Uint8Array(32)));
  let handshake = new core.BrowserHandshake(identity.id, peerId, nonce);
  let pc;
  try { pc = new RTCPeerConnection({ iceServers }); }
  catch (error) { handshake.free(); throw error; }
  // Negotiate empty lanes once, before opening the data channel. Only an
  // accepted call with local consent can attach a sender via replaceTrack.
  const receivers = new Map();
  function mediaLane(kind, offered) {
    const codec = kind === "video" ? "video/h264" : "audio/opus";
    const preferences = globalThis.RTCRtpReceiver?.getCapabilities?.(kind)?.codecs?.filter(c =>
      c.mimeType.toLowerCase() === codec && (kind !== "video" || /packetization-mode=1/.test(c.sdpFmtpLine ?? "")));
    if (!preferences?.length || !pc.addTransceiver) return;
    try {
      const lane = offered ?? pc.addTransceiver(kind, { direction: "sendrecv" });
      if (offered) lane.direction = "sendrecv";
      receivers.set(kind, lane);
      lane.setCodecPreferences?.(preferences);
    } catch { /* the reliable media channel is always available */ }
  }
  function receiver(kind, callLane) {
    const lane = callLane === undefined || callLane === 0 ? receivers.get(kind)
      : pc.getTransceivers().filter(t => t.receiver.track.kind === kind)[callLane];
    if (!active || closed || (runtime === "browser" && callLane === undefined) || !lane?.currentDirection?.includes("recv")) return;
    const remote = lane.receiver;
    const codec = kind === "video" ? "video/h264" : "audio/opus";
    if (remote.track.readyState === "live" &&
        remote.getParameters?.()?.codecs?.some(c => c.mimeType.toLowerCase() === codec)) return remote;
  }
  const code = base32(crypto.getRandomValues(new Uint8Array(4))).slice(0, 6);
  const candidates = [];
  let offerId;
  let appliedOffer;
  let lastSent;
  const replayCandidates = new Set();
  const candidateLimit = core.mesh_candidate_limit();
  let channel;
  let closed = false;
  let verified = false;
  let tls;
  let peerApproved = false;
  let active = false;
  let peerLabel = "";
  let hostname = "";
  let appVersion = "";
  let os = "";
  let app = false;
  let runtime;
  let summary;
  let owner;
  let fleetName;
  let fleetOwner;
  let capabilities = [];
  let features = [];
  let pendingPing;
  let heartbeat;
  let lastMessage = 0;
  let incoming = Promise.resolve();
  let signaling = Promise.resolve();
  // One wake-up owns this attempt. Replaying never buys another deadline.
  const expires = performance.now() + core.mesh_open_timeout_ms();
  let deadline;
  function schedule() {
    clearTimeout(deadline);
    if (closed || channel?.readyState === "open") return;
    const now = performance.now();
    const replayAt = lastSent !== undefined && !pc.remoteDescription
      ? lastSent + core.mesh_replay_ms() : expires;
    deadline = setTimeout(() => {
      if (closed || channel?.readyState === "open") return;
      if (performance.now() >= expires) return close();
      signaling = signaling.then(replay).catch(() => close());
    }, Math.max(1, Math.ceil(Math.min(expires, replayAt) - now)));
  }
  async function replay() {
    if (closed || performance.now() >= expires) return close();
    if (lastSent !== undefined && pc.signalingState === "have-local-offer" &&
        core.mesh_replay_due(performance.now() - lastSent, !!pc.remoteDescription, channel?.readyState === "open")) {
      lastSent = performance.now();
      await direct("offer", { offer_id: offerId, sdp: pc.localDescription.sdp });
    }
    schedule();
  }
  schedule();

  function close(flush = false) {
    if (closed) return;
    closed = true;
    handshake?.free();
    handshake = undefined;
    tls?.free();
    tls = undefined;
    clearTimeout(deadline);
    clearInterval(heartbeat);
    finishPing(new Error("The device disconnected."));
    // Retire the peer immediately, but let the ordered data channel drain
    // the final key, departure or signed eviction before closing WebRTC.
    if (flush === true && channel?.readyState === "open") {
      const janitor = setTimeout(() => pc.close(), 1000);
      channel.addEventListener("close", () => {
        clearTimeout(janitor);
        pc.close();
      }, { once: true });
      channel.close();
    } else pc.close();
    onClose({ unanswered: !flush && lastSent !== undefined && !pc.remoteDescription });
  }

  function send(frame) {
    if (channel?.readyState !== "open") throw new Error("The peer channel is closed.");
    const bytes = utf8.encode(JSON.stringify(frame));
    if (tls) sendRecords(tls.seal(bytes));
    else channel.send(bytes);
    if (mesh) recordFrame(mesh, frame, "sent", bytes.byteLength);
  }

  // The same MoM packetizer runs in the native sender and in WASM.
  function sendRecords(packet) {
    while (packet) {
      channel.send(packet);
      if (packet.byteLength < 65_535) break;
      packet = tls.flight();
    }
  }

  function approve() {
    verified = true;
    const refusal = denial?.(peerId);
    if (refusal) {
      send(refusal);
      close(true);
      return;
    }
    send({ kind: "approve" });
    onReady();
  }

  let presence;
  function reportDevice() {
    onDevice({ id: peerId, dataProtection: tls ? "hybrid_tls" : "classical", name: peerLabel, hostname, appVersion, os, app, runtime, presence, summary, owner, fleetName, fleetOwner, capabilities, features });
  }

  function finishPing(error) {
    if (!pendingPing) return;
    const { start, timer, resolve, reject } = pendingPing;
    clearTimeout(timer);
    pendingPing = undefined;
    if (error) { reject(error); return; }
    const elapsed = Math.max(1, Math.round(performance.now() - start));
    // A pong changes the latency reading only. Publishing presence here would
    // replay roster, fleet and session reconciliation once per peer.
    onLatency?.(peerId, elapsed);
    resolve(elapsed);
  }

  function ping() {
    if (!active || closed) return Promise.reject(new Error("The device is offline."));
    if (pendingPing) return pendingPing.result;
    const t = Date.now();
    const ping = {
      t, start: performance.now(),
      timer: setTimeout(() => finishPing(new Error("No reply from the device.")), 5000),
    };
    ping.result = new Promise((resolve, reject) => Object.assign(ping, { resolve, reject }));
    pendingPing = ping;
    try { send({ kind: "ping", t }); } catch { close(); }
    return ping.result;
  }

  // A Support link can have a different, consent-dependent endpoint set.
  // Profile refreshes and label changes must keep that exact set.
  let advertised = identity.capabilities;
  function publishPresence(capabilities = advertised) {
    advertised = capabilities;
    if (!active || closed) return;
    // Recheck the verified roster on each presence refresh. A device can
    // meet the same peer on the private fleet link and an ordinary mesh.
    const display = identity.screenFor?.(peerId);
    const caps = display ? [...(capabilities ?? []), display] : capabilities;
    try {
      const frame = browserPresence({ ...identity, capabilities: caps }, boot);
      // This is per connection. A sender-initiated room offer needs to
      // know that this sink can actually play the negotiated Opus lane.
      if (receiver("audio", 0)) frame.payload.features.push("room-opus-v1");
      send(frame);
    } catch { close(); }
  }

  function onReady() {
    if (active || !verified || !peerApproved) return;
    active = true;
    clearTimeout(deadline);
    lastMessage = performance.now();
    let lastTick = lastMessage;
    heartbeat = setInterval(() => {
      const now = performance.now();
      const resumed = core.mesh_wake_gap(now - lastTick);
      lastTick = now;
      if (closed) return;
      if (resumed) {
        // A suspended tab missed its own heartbeats. Reuse the existing
        // ping deadline and let any fresh authenticated traffic prove life.
        finishPing(new Error("The browser resumed during the probe."));
        const before = lastMessage;
        void ping().catch(() => {
          if (!closed && lastMessage === before && core.mesh_peer_timed_out(performance.now() - before)) close();
        });
      } else if (core.mesh_peer_timed_out(now - lastMessage)) close();
      else void ping().catch(() => {});
    }, core.mesh_heartbeat_ms());
    reportDevice();
    publishPresence();
    void ping().catch(() => {});
  }

  function readCapabilities(capabilities) {
    if (Array.isArray(capabilities?.tags) && capabilities.tags.includes(CAP_TAG_ALLMYSTUFF)) {
      app = true;
      runtime = capabilities.extra?.runtime === "browser" ? "browser" : undefined;
      appVersion = label(capabilities.app_version);
      summary = deviceSummary(capabilities.extra?.summary) ?? summary;
      os = label(capabilities.extra?.summary?.os) || os;
    }
  }

  async function onFrame(data) {
    if (closed || (typeof data !== "string" && !(data instanceof ArrayBuffer))) return;
    if ((data.byteLength ?? data.length) > 65_535) throw new Error("Oversize mesh packet.");
    if (tls) {
      // Once the signed offer verifies, even approval and keepalive must
      // be authenticated records. No plaintext fallback on any TLS error.
      if (typeof data === "string") throw new Error("Unprotected mesh frame.");
      data = await tls.open(new Uint8Array(data));
      if (closed) return;
      sendRecords(tls.flight());
      if (!verified && tls.ready()) approve();
      if (!data || closed) return;
    }
    const frame = JSON.parse(typeof data === "string" ? data : reader.decode(data));
    if (mesh && frame) recordFrame(mesh, frame, "received", typeof data === "string" ? utf8.encode(data).byteLength : data.byteLength);
    if (active) lastMessage = performance.now();

    switch (frame.kind) {
      case "hello": {
        if (!handshake) throw new Error("Unexpected hello.");
        const proofs = await signChallenge(handshake, identity.privateKey,
          JSON.stringify(frame), fingerprint(pc.localDescription));
        if (closed) return;
        const response = handshake.answer(...proofs);
        peerLabel = label(frame.label);
        readCapabilities(frame.capabilities);
        send(JSON.parse(response));
        break;
      }
      case "auth_response": {
        if (!handshake) throw new Error("Unexpected authentication response.");
        const hybrid = handshake.verify(JSON.stringify(frame), fingerprint(pc.remoteDescription));
        handshake.free();
        handshake = undefined;
        if (!hybrid) { approve(); break; }
        const link = await createBrowserTls(identity, peerId, pc.localDescription.type === "offer");
        if (closed) { link.free(); return; }
        tls = link;
        peerApproved = false;
        sendRecords(tls.flight());
        break;
      }
      case "approve":
        peerApproved = true;
        onReady();
        break;
      case "deny":
        if (verified) onMeshFrame?.(peerId, frame);
        close();
        break;
      case "ping":
        if (active && Number.isSafeInteger(frame.t)) send({ kind: "pong", t: frame.t });
        break;
      case "pong":
        if (active && pendingPing?.t === frame.t) finishPing();
        break;
      case "capabilities_update":
        if (active) {
          readCapabilities(frame.capabilities);
          reportDevice();
        }
        break;
      case "channel": {
        const profile = frame.payload;
        if (active && frame.channel === AMS_PRESENCE_CHANNEL && typeof profile?.node === "string" &&
            profile.node.split("-")[0] === peerId) {
          presence = profile;
          peerLabel = label(profile.label) || peerLabel;
          hostname = label(profile.hostname);
          os = label(profile.summary?.os) || os;
          app = true;
          appVersion = label(profile.version) || appVersion;
          summary = deviceSummary(profile.summary) ?? summary;
          owner = label(profile.owner) || undefined;
          fleetName = label(profile.fleet_name) || undefined;
          fleetOwner = label(profile.fleet_owner) || undefined;
          capabilities = (Array.isArray(profile.capabilities) ? profile.capabilities : [])
            .filter(cap => typeof cap?.id === "string" && typeof cap.node === "string" &&
              typeof cap.label === "string" && typeof cap.origin === "string" &&
              cap.node.split("-")[0] === peerId && cap.id.split(":")[0].split("-")[0] === peerId &&
              ["display", "input", "video", "audio"].includes(cap.media) && ["source", "sink", "duplex"].includes(cap.flow));
          features = (Array.isArray(profile.features) ? profile.features : []).filter(value => typeof value === "string");
          reportDevice();
        } else if (active && frame.channel === "allmystuff/control/v1" && profile?.t === "profile_request") {
          publishPresence();
        } else if (active && typeof frame.channel === "string") {
          onChannel?.(peerId, frame.channel, frame.payload);
        }
        break;
      }
      default:
        if (active) onMeshFrame?.(peerId, frame);
    }
  }

  function attach(dataChannel) {
    if (channel || dataChannel.label !== channelLabel) { dataChannel.close(); return; }
    channel = dataChannel;
    channel.binaryType = "arraybuffer";
    channel.addEventListener("open", () => {
      if (closed) return;
      clearTimeout(deadline);
      deadline = setTimeout(close, core.mesh_handshake_timeout_ms());
      try {
        send(JSON.parse(handshake.hello(identity.name ?? "", code, JSON.stringify(browserCapabilities), governance)));
      } catch { close(); }
    });
    channel.addEventListener("message", event => {
      incoming = incoming.then(() => onFrame(event.data)).catch(close);
    });
    channel.addEventListener("close", close);
    channel.addEventListener("error", close);
  }

  async function setDescription(description) {
    await pc.setRemoteDescription(nativeCallDescription(description));
    for (const candidate of candidates.splice(0)) await pc.addIceCandidate(candidate).catch(() => {});
  }

  // Trickle frames can be lost with the original answer. A later copy
  // carries gathered candidates. Only accept them for the applied bundle.
  async function answerReplay(message) {
    if (!appliedOffer || message.offer_id !== offerId || active ||
        pc.localDescription?.type !== "answer" || pc.signalingState !== "stable" ||
        !core.mesh_same_offer_generation(appliedOffer, message.sdp)) return;
    const sections = message.sdp.split(/^m=/m);
    const session = sections.shift();
    for (const [index, section] of sections.entries()) {
      const mid = section.match(/^a=mid:(\S+)/m)?.[1];
      const ufrag = section.match(/^a=ice-ufrag:(\S+)/m)?.[1] ?? session.match(/^a=ice-ufrag:(\S+)/m)?.[1];
      for (const match of section.matchAll(/^a=(candidate:[^\r\n]+)/gm)) {
        if (closed || replayCandidates.size >= candidateLimit) break;
        const candidate = match[1];
        const key = index + "/" + candidate;
        const fragment = candidate.match(/\bufrag\s+(\S+)/)?.[1];
        if (replayCandidates.has(key) || (fragment && fragment !== ufrag)) continue;
        replayCandidates.add(key);
        await pc.addIceCandidate({ candidate, sdpMid: mid, sdpMLineIndex: index, usernameFragment: ufrag }).catch(() => {});
      }
    }
    if (!closed && !active) await direct("answer", { offer_id: offerId, sdp: pc.localDescription.sdp });
  }

  async function negotiate(message) {
    if (closed) return;
    switch (message.kind) {
      case "announce":
        // The relay replays presence but directed offers are ephemeral.
        // We may have offered before the other browser even subscribed.
        // On a new announce, re-send that same pending offer (including
        // gathered candidates). Never renegotiate an established session.
        if (offerId) {
          if (lastSent !== undefined && !pc.remoteDescription) await replay();
          break;
        }
        if (!initiate && identity.id >= peerId) break;
        offerId = crypto.randomUUID();
        mediaLane("video");
        mediaLane("audio");
        attach(pc.createDataChannel(channelLabel));
        await pc.setLocalDescription(await localCallDescription(pc, "offer", receivers.get("video")));
        if (closed) return;
        lastSent = performance.now();
        schedule();
        await direct("offer", { offer_id: offerId, sdp: pc.localDescription.sdp });
        break;
      case "offer":
        if (!message.offer_id || typeof message.offer_id !== "string" || typeof message.sdp !== "string") break;
        if (offerId) {
          await answerReplay(message);
          break;
        }
        offerId = message.offer_id;
        await setDescription({ type: "offer", sdp: message.sdp });
        appliedOffer = message.sdp;
        for (const lane of pc.getTransceivers?.() ?? []) {
          const kind = lane.receiver.track.kind;
          if (!receivers.has(kind)) mediaLane(kind, lane);
        }
        await pc.setLocalDescription(await localCallDescription(pc, "answer", receivers.get("video")));
        if (!closed) await direct("answer", { offer_id: offerId, sdp: pc.localDescription.sdp });
        break;
      case "answer":
        if (offerId === message.offer_id && pc.signalingState === "have-local-offer") {
          await setDescription({ type: "answer", sdp: message.sdp });
          schedule();
        }
        break;
      case "candidate": {
        if (typeof message.candidate !== "string") break;
        const candidate = { candidate: message.candidate, sdpMid: message.sdp_mid,
          sdpMLineIndex: message.sdp_mline_index, usernameFragment: message.username_fragment };
        if (pc.remoteDescription) await pc.addIceCandidate(candidate).catch(() => {});
        else if (candidates.length < candidateLimit) candidates.push(candidate);
        break;
      }
    }
  }

  pc.addEventListener("datachannel", event => attach(event.channel));
  pc.addEventListener("icecandidate", ({ candidate }) => {
    if (!closed && candidate) void direct("candidate", {
      candidate: candidate.candidate, sdp_mid: candidate.sdpMid,
      sdp_mline_index: candidate.sdpMLineIndex, username_fragment: candidate.usernameFragment,
    });
  });
  pc.addEventListener("connectionstatechange", () => {
    if (pc.connectionState === "failed") close();
  });

  return {
    // The lower ID owns a crossed initial dial. Replacement is limited
    // to initial setup and must never evict a working channel.
    supersededBy(message) {
      if (closed || message.kind !== "offer" || typeof message.offer_id !== "string" ||
          !message.offer_id || message.offer_id === offerId || typeof message.sdp !== "string" ||
          !core.mesh_same_offer_generation(message.sdp, message.sdp)) return false;
      return core.mesh_yield_initial(identity.id, peerId, !!offerId, !!pc.remoteDescription, channel?.readyState === "open") ||
        (pc.remoteDescription?.type === "offer" && !channel &&
         (pc.connectionState === "new" || pc.connectionState === "connecting"));
    },
    handle(message) { signaling = signaling.then(() => negotiate(message)).catch(close); },
    close,
    ping,
    publishPresence,
    receiver,
    callSender(kind) {
      const lane = receivers.get(kind);
      if (!active || closed || !lane?.currentDirection?.includes("send")) return;
      const codec = kind === "video" ? "video/h264" : "audio/opus";
      const primary = lane.sender.getParameters?.()?.codecs?.[0];
      if (primary?.mimeType.toLowerCase() === codec &&
          (kind !== "video" || /packetization-mode=1/.test(primary.sdpFmtpLine ?? ""))) return lane.sender;
    },
    canSendMedia() {
      return active && !closed && channel.readyState === "open" && channel.bufferedAmount <= 65_536;
    },
    sendChannel(name, payload) {
      return this.sendMeshFrame({ kind: "channel", channel: name, payload });
    },
    sendMeshFrame(frame) {
      if (!active || closed) return false;
      try {
        send(frame);
        return true;
      } catch {
        close();
        return false;
      }
    },
  };
}

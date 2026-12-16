import { nativeCallDescription } from "./browser-call-sdp.mjs";
import { recordFrame } from "./browser-traffic";
import { base32, base32Bytes } from "./browser-identity.mjs";
import { CAP_TAG_ALLMYSTUFF } from "../types";
import { AMS_PRESENCE_CHANNEL, browserCapabilities, browserPresence, loadBrowserCore } from "./browser-presence";

const utf8 = new TextEncoder();
const reader = new TextDecoder("utf-8", { fatal: true });
const channelLabel = "myownmesh";
const heartbeatIntervalMs = 30_000;

function signatureInput(nonce, signer, verifier, description) {
  const fingerprint = description?.sdp?.match(/^a=fingerprint:(.+)$/m)?.[1].trim().toLowerCase();
  if (!fingerprint) throw new Error("The peer channel has no DTLS fingerprint.");
  return utf8.encode("myownmesh-mesh-auth-v1:" + [nonce, signer, verifier, fingerprint].join("|"));
}

function hybridProof(payload) {
  const prefix = utf8.encode("myownmesh-hybrid-tls-v1:");
  const result = new Uint8Array(prefix.length + payload.length);
  result.set(prefix);
  result.set(payload, prefix.length);
  return result;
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

export function createBrowserPeer({ mesh, identity, boot, peerId, iceServers, direct, onDevice, onLatency, onChannel, onMeshFrame, onClose, initiate = false, governance = false, denial }) {
  const pc = new RTCPeerConnection({ iceServers });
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
      lane.setCodecPreferences?.(preferences);
      receivers.set(kind, lane);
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
  const nonce = base32(crypto.getRandomValues(new Uint8Array(32)));
  const code = base32(crypto.getRandomValues(new Uint8Array(4))).slice(0, 6);
  const candidates = [];
  let offerId;
  let retryOffer;
  let retries = 0;
  let channel;
  let closed = false;
  let remoteHello = false;
  let verified = false;
  let expectsHybrid = false;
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
  const deadline = setTimeout(close, 45_000);

  function close(flush = false) {
    if (closed) return;
    closed = true;
    tls?.free();
    tls = undefined;
    clearTimeout(deadline);
    clearTimeout(retryOffer);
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
    onClose();
  }

  function send(frame) {
    if (channel?.readyState !== "open") throw new Error("The peer channel is closed.");
    const bytes = utf8.encode(JSON.stringify(frame));
    if (tls) sendRecords(tls.seal(bytes));
    else channel.send(bytes);
    if (mesh) recordFrame(mesh, frame, "sent", bytes.byteLength);
  }

  // Each SCTP packet starts with MoM's eight-byte marker. The length
  // and contents of the original frame travel inside the TLS stream.
  function sendRecords(wire) {
    if (!wire) return;
    const size = 65_535, prefix = 8;
    channel.send(wire.subarray(0, size));
    for (let start = size; start < wire.length; start += size - prefix) {
      const part = wire.subarray(start, start + size - prefix);
      const packet = new Uint8Array(prefix + part.length);
      packet.set(wire.subarray(0, prefix));
      packet.set(part, prefix);
      channel.send(packet);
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
    heartbeat = setInterval(() => {
      if (performance.now() - lastMessage > 75_000) close();
      else void ping().catch(() => {});
    }, heartbeatIntervalMs);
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
      data = tls.open(new Uint8Array(data));
      sendRecords(tls.flight());
      if (!verified && tls.ready()) approve();
      if (!data || closed) return;
    }
    const frame = JSON.parse(typeof data === "string" ? data : reader.decode(data));
    if (mesh && frame) recordFrame(mesh, frame, "received", typeof data === "string" ? utf8.encode(data).byteLength : data.byteLength);
    if (active) lastMessage = performance.now();

    switch (frame.kind) {
      case "hello": {
        if (remoteHello || frame.protocol !== 1 || frame.device_id !== peerId) throw new Error("Unexpected hello.");
        base32Bytes(frame.nonce, 32);
        remoteHello = true;
        expectsHybrid = Array.isArray(frame.features) && frame.features.includes("hybrid_tls_v1");
        peerLabel = label(frame.label);
        readCapabilities(frame.capabilities);
        const payload = signatureInput(frame.nonce, identity.id, peerId, pc.localDescription);
        const [signature, proof] = await Promise.all([payload, hybridProof(payload)].map(
          input => crypto.subtle.sign("Ed25519", identity.privateKey, input)));
        if (!closed) send({ kind: "auth_response", signature: base32(new Uint8Array(signature)),
          hybrid_signature: base32(new Uint8Array(proof)) });
        break;
      }
      case "auth_response": {
        if (!remoteHello || verified || tls) throw new Error("Unexpected authentication response.");
        const key = await crypto.subtle.importKey("raw", base32Bytes(peerId, 32), "Ed25519", false, ["verify"]);
        const payload = signatureInput(nonce, peerId, identity.id, pc.remoteDescription);
        if (!await crypto.subtle.verify("Ed25519", key, base32Bytes(frame.signature, 64), payload) || closed) {
          close(); return;
        }
        if (frame.hybrid_signature == null && !expectsHybrid) {
          approve(); // Legacy peer, as in MoM's compatibility mode.
          break;
        }
        if (typeof frame.hybrid_signature !== "string" ||
            !await crypto.subtle.verify("Ed25519", key, base32Bytes(frame.hybrid_signature, 64), hybridProof(payload))) {
          throw new Error("Missing or invalid hybrid proof.");
        }
        if (closed) return;
        peerApproved = false;
        const { BrowserTls } = await loadBrowserCore();
        const secret = new Uint8Array(await crypto.subtle.exportKey("pkcs8", identity.privateKey));
        try {
          if (closed) return;
          tls = new BrowserTls(secret, peerId, pc.localDescription.type === "offer");
        } finally { secret.fill(0); }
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
      try {
        send({ kind: "hello", protocol: 1, device_id: identity.id, nonce, label: identity.name,
          verification_code: code,
          features: ["hybrid_tls_v1", "typed_channels", "capabilities_update", ...(governance ? ["network_state_v1"] : [])],
          capabilities: browserCapabilities });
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

  async function negotiate(message) {
    if (closed) return;
    switch (message.kind) {
      case "announce":
        // The relay replays presence but directed offers are ephemeral.
        // We may have offered before the other browser even subscribed.
        // On a new announce, re-send that same pending offer (including
        // gathered candidates). Never renegotiate an established session.
        if (offerId) {
          if (pc.signalingState === "have-local-offer" && !retryOffer && retries < 2) {
            retryOffer = setTimeout(() => {
              retryOffer = undefined;
              if (closed || pc.signalingState !== "have-local-offer") return;
              retries++;
              void direct("offer", { offer_id: offerId, sdp: pc.localDescription.sdp });
            }, 200);
          }
          break;
        }
        if (!initiate && identity.id >= peerId) break;
        offerId = crypto.randomUUID();
        mediaLane("video");
        mediaLane("audio");
        attach(pc.createDataChannel(channelLabel));
        await pc.setLocalDescription(await pc.createOffer());
        await direct("offer", { offer_id: offerId, sdp: pc.localDescription.sdp });
        break;
      case "offer":
        if (offerId || typeof message.offer_id !== "string") break;
        offerId = message.offer_id;
        await setDescription({ type: "offer", sdp: message.sdp });
        for (const lane of pc.getTransceivers?.() ?? []) {
          const kind = lane.receiver.track.kind;
          if (!receivers.has(kind)) mediaLane(kind, lane);
        }
        await pc.setLocalDescription(await pc.createAnswer());
        await direct("answer", { offer_id: offerId, sdp: pc.localDescription.sdp });
        break;
      case "answer":
        if (offerId === message.offer_id && pc.signalingState === "have-local-offer") {
          await setDescription({ type: "answer", sdp: message.sdp });
        }
        break;
      case "candidate": {
        if (typeof message.candidate !== "string") break;
        const candidate = { candidate: message.candidate, sdpMid: message.sdp_mid,
          sdpMLineIndex: message.sdp_mline_index, usernameFragment: message.username_fragment };
        if (pc.remoteDescription) await pc.addIceCandidate(candidate).catch(() => {});
        else if (candidates.length < 32) candidates.push(candidate);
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
    // A reload can send a new offer while our answer to the old tab is
    // still waiting for ICE. Reuse retries of the same offer, and never
    // replace an outgoing offer or an established transport via signaling.
    supersededBy(message) {
      return message.kind === "offer" && typeof message.offer_id === "string" &&
        !!message.offer_id && message.offer_id !== offerId && typeof message.sdp === "string" &&
        pc.remoteDescription?.type === "offer" && !channel &&
        (pc.connectionState === "new" || pc.connectionState === "connecting");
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

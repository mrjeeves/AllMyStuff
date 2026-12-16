import { recordSignal } from "./browser-traffic";
import { schnorr } from "@noble/curves/secp256k1.js";
import { sha256 } from "./browser-identity.mjs";

const presenceKind = 1077;
const negotiationKind = 21077;
const eventWindowSeconds = 120;
const maxFrameLength = 65_536;

function hex(bytes) {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
}

function hexBytes(value, bytes) {
  if (typeof value !== "string" || value.length !== bytes * 2 || !/^[a-f0-9]+$/.test(value)) {
    throw new Error("Invalid Nostr event key or signature.");
  }
  return Uint8Array.from(value.match(/../g), byte => parseInt(byte, 16));
}

function eventDigest({ pubkey, created_at, kind, tags, content }) {
  return sha256(JSON.stringify([0, pubkey, created_at, kind, tags, content]));
}

// MyOwnMesh 0.3.22 uses kind 1077 for replayable presence and 21077 for
// directed negotiation. Ed25519 authentication happens on the WebRTC channel.
export async function openBrowserVenue({ mesh, relay, deviceId, signal, onMessage, onClose, discoveryOnly = false }) {
  const room = hex(await sha256("myownmesh-cloud-mesh-v1:" + mesh));
  signal.throwIfAborted();
  const secret = schnorr.utils.randomSecretKey();
  const pubkey = hex(schnorr.getPublicKey(secret));
  const socket = new WebSocket(relay);
  const seen = new Set();
  let incoming = Promise.resolve();
  let outgoing = Promise.resolve();
  let opened = false;

  function send(kind, to, fields = {}) {
    outgoing = outgoing.then(async () => {
      if (signal.aborted || socket.readyState !== WebSocket.OPEN) return;
      const announce = kind === "announce";
      const tags = [["r", room]];
      if (to) tags.push(["p", to]);
      const event = {
        pubkey,
        created_at: Math.floor(Date.now() / 1000),
        kind: announce ? presenceKind : negotiationKind,
        tags,
        content: JSON.stringify({ from: deviceId, to, peer_id: deviceId, kind, ...fields }),
      };
      const digest = await eventDigest(event);
      if (!signal.aborted && socket.readyState === WebSocket.OPEN) {
        recordSignal(mesh, announce, "sent");
        socket.send(JSON.stringify(["EVENT", {
          ...event, id: hex(digest), sig: hex(schnorr.sign(digest, secret)),
        }]));
      }
    }).catch(() => onClose("Couldn't send to the venue."));
    return outgoing;
  }

  socket.addEventListener("message", event => {
    if (typeof event.data !== "string" || event.data.length > maxFrameLength) return;
    incoming = incoming.then(async () => {
      if (signal.aborted) return;
      const [type, subscription, item] = JSON.parse(event.data);
      const announce = subscription === "presence" && item?.kind === presenceKind;
      const directed = subscription === "negotiation" && item?.kind === negotiationKind;
      if (type !== "EVENT" || (!announce && !directed) || item.pubkey === pubkey ||
          seen.has(item.id) || !Array.isArray(item.tags) ||
          !item.tags.some(tag => tag[0] === "r" && tag[1] === room) ||
          !Number.isInteger(item.created_at) ||
          Math.abs(Date.now() / 1000 - item.created_at) > eventWindowSeconds) return;
      const message = JSON.parse(item.content);
      if (message.peer_id !== message.from || message.from === deviceId ||
          (announce ? message.kind !== "announce" || message.to != null :
            !["offer", "answer", "candidate"].includes(message.kind) || message.to !== deviceId)) return;
      const digest = await eventDigest(item);
      if (item.id !== hex(digest) || !schnorr.verify(hexBytes(item.sig, 64), digest, hexBytes(item.pubkey, 32))) return;
      seen.add(item.id);
      if (seen.size > 256) seen.delete(seen.values().next().value);
      if (!signal.aborted) {
        recordSignal(mesh, announce, "received");
        onMessage(message);
      }
    }).catch(() => { /* Ignore malformed relay events. */ });
  });

  signal.addEventListener("abort", () => socket.close(), { once: true });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error("The venue did not respond within 10 seconds."));
      socket.close();
    }, 10_000);
    socket.addEventListener("open", () => {
      clearTimeout(timer);
      if (signal.aborted) {
        reject(signal.reason);
        return;
      }
      const since = Math.floor(Date.now() / 1000) - eventWindowSeconds;
      socket.send(JSON.stringify(["REQ", "presence", {
        kinds: [presenceKind], "#r": [room], since, limit: discoveryOnly ? 512 : 32,
      }]));
      if (!discoveryOnly) socket.send(JSON.stringify(["REQ", "negotiation", {
        kinds: [negotiationKind], "#r": [room], "#p": [deviceId], since,
      }]));
      opened = true;
      resolve();
    }, { once: true });
    socket.addEventListener("close", () => {
      secret.fill(0);
      clearTimeout(timer);
      if (!opened) reject(new Error("Couldn't open the venue. Check its address and TLS certificate."));
      else if (!signal.aborted) onClose("The venue disconnected.");
    }, { once: true });
  });

  return {
    announce: () => send("announce", null, { caps: ["ptag"] }),
    direct: (peerId, kind, fields) => send(kind, peerId, fields),
  };
}

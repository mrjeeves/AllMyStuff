// Reference rendezvous server. Publish behind a TLS proxy with origin,
// connection and rate limits. No AMS credentials or fleet membership.
import { randomInt, randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { WebSocketServer } from "ws";

const send = (p, data) => {
  if (p.ws.bufferedAmount > 128 * 1024) return p.ws.terminate();
  if (p.ws.readyState === 1) p.ws.send(JSON.stringify(data));
};

export function serve(port = 8787, timeout = 45_000) {
  const server = new WebSocketServer({
    host: "127.0.0.1",
    port,
    maxPayload: 32768,
    verifyClient: ({ req }) => req.headers["sec-websocket-protocol"] === "ams-room-v1",
  });
  const rooms = new Map(),
    queue = new Map();

  function admit(room, guest) {
    room.members.push(guest);
    guest.room = room;
    for (const p of room.members)
      send(p, {
        type: "joined",
        me: p.id,
        members: room.members.map((m) => m.id),
        code: p === room.owner ? room.code : undefined,
      });
  }

  function pair(room, guest, match) {
    const owner = room.owner;
    const pending = { guest, owner, room, match, accepted: new Set(), id: randomUUID() };
    for (const p of [owner, guest]) {
      p.pending = pending;
      p.expires = Date.now() + timeout;
      send(p, { type: "review", id: pending.id, count: room.members.length, match });
    }
  }

  function clear(p) {
    if (queue.get(p.key) === p) queue.delete(p.key);
    if (p.pending) {
      const { owner, guest, match } = p.pending;
      owner.pending = guest.pending = null;
      owner.expires = Infinity;
      if (match) owner.ws.close(1000, "Match ended");
      else send(owner, { type: "cancelled" });
      guest.ws.close(1000, "Invitation ended");
    }
    if (!p.room) return;
    const room = p.room;
    p.room = null;
    if (room.owner === p) {
      rooms.delete(room.code);
      for (const m of room.members)
        if (m !== p) {
          m.room = null;
          m.ws.close(1000, "Host left");
        }
    } else {
      room.members = room.members.filter((m) => m !== p);
      for (const m of room.members) send(m, { type: "left", peer: p.id });
    }
  }

  server.on("connection", (ws) => {
    if (server.clients.size > 256) return ws.close(1013);
    const p = { id: randomUUID(), ws, expires: Date.now() + timeout, alive: true, rate: 0 };
    ws.client = p;
    ws.on("error", () => ws.terminate());
    ws.on("close", () => clear(p));
    ws.on("pong", () => (p.alive = true));
    ws.on("message", (data, binary) => {
      const reject = () => ws.close(1008, "Request unavailable");
      if (binary || ++p.rate > 120 || Date.now() >= p.expires) return reject();
      let msg;
      try {
        msg = JSON.parse(data.toString());
      } catch {
        return reject();
      }
      if (!msg || typeof msg !== "object") return reject();
      if (!p.key) {
        const { app, mode, type, code } = msg;
        if (
          typeof app !== "string" ||
          !/^[a-z][a-z0-9._-]{0,79}$/.test(app) ||
          !["hubs", "ring", "full_mesh"].includes(mode)
        )
          return reject();
        p.key = app + ":" + mode;
        p.limit = 8;
        if (msg.page !== undefined) {
          if (typeof msg.page !== "string" || !/^[a-z0-9.-]{1,40}$/i.test(msg.page) ||
              !Number.isInteger(msg.players) || msg.players < 2 || msg.players > 8) return reject();
          p.key += ":page:" + msg.page + ":" + msg.players;
          p.limit = msg.players;
        }
        if (type === "host") {
          let code;
          do {
            code = String(randomInt(100000000, 1000000000));
          } while (rooms.has(code));
          const room = { code, owner: p, members: [] };
          rooms.set(code, room);
          p.expires = Infinity;
          return admit(room, p);
        }
        if (type === "join") {
          const room = rooms.get(code);
          if (
            !room ||
            room.owner.key !== p.key ||
            room.members.length >= p.limit ||
            room.owner.pending ||
            room.owner.ws.readyState !== 1
          )
            return reject();
          return pair(room, p, false);
        }
        if (type !== "match") return reject();
        const other = queue.get(p.key);
        if (!other || other.ws.readyState !== 1 || other.expires <= Date.now()) {
          queue.set(p.key, p);
          return send(p, { type: "waiting" });
        }
        queue.delete(p.key);
        return pair({ owner: other, members: [] }, p, true);
      }
      if (msg.type === "accept" && p.pending && msg.id === p.pending.id) {
        const { owner, guest, room, match, accepted } = p.pending;
        if (owner.ws.readyState !== 1 || guest.ws.readyState !== 1) return reject();
        accepted.add(p);
        if (accepted.size === 2) {
          owner.pending = guest.pending = null;
          owner.expires = guest.expires = Infinity;
          if (match) admit(room, owner);
          admit(room, guest);
        }
        return;
      }
      if (msg.type === "decline" && p.pending && msg.id === p.pending.id) {
        const { guest } = p.pending;
        clear(guest);
        return;
      }
      if (
        msg.type === "signal" &&
        p.room &&
        typeof msg.sdp === "string" &&
        ["offer", "answer"].includes(msg.kind)
      ) {
        const peer = p.room.members.find((m) => m.id === msg.to && m !== p);
        if (peer) send(peer, { type: "signal", from: p.id, kind: msg.kind, sdp: msg.sdp });
        return;
      }
      reject();
    });
  });
  const timer = setInterval(
    () => {
      for (const ws of server.clients) {
        const p = ws.client;
        if (!p || !p.alive || Date.now() > p.expires) ws.terminate();
        else {
          p.rate = 0;
          p.alive = false;
          ws.ping();
        }
      }
    },
    Math.min(15000, timeout)
  ).unref();
  server.on("close", () => clearInterval(timer));
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  serve(Number(process.env.PORT || 8787)).on("listening", function () {
    console.log("Rendezvous listening on ws://127.0.0.1:" + this.address().port);
  });
}

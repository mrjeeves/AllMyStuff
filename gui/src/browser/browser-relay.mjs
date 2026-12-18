// A physical link is shared only within this browser identity and venue.
// Room owners keep their own codecs, admission, retry and peer lifetimes.
const links = new Set();
let serial = 0;

// Leave credit for subscription changes and other traffic on older venues.
// One budget across all rooms. Only a real backlog schedules a wakeup.
export function publicationQueue(write, now = Date.now, schedule = setTimeout, cancel = clearTimeout) {
  const queue = [];
  let timer, next = 0;
  function drain() {
    timer = undefined;
    while (queue.length) {
      const time = now();
      // A suspended tab may wake well after ICE has moved on. Match
      // the native signaling replay window and discard expired sends.
      if (time - queue[0].at > 10_000) { queue.shift(); continue; }
      const delay = next - 31 * 22 - time;
      if (delay > 0) {
        timer = schedule(drain, delay);
        return;
      }
      const { owner, data } = queue.shift();
      next = Math.max(time, next) + 22;
      write(owner, data);
    }
  }
  return {
    push(owner, data) {
      // Bound stale work to less than the mesh's negotiation lifetime.
      if (queue.length >= 384) return false;
      queue.push({ owner, data, at: now() });
      if (timer === undefined) drain();
      return true;
    },
    remove(owner) {
      for (let i = queue.length - 1; i >= 0; i--) {
        if (queue[i].owner === owner) queue.splice(i, 1);
      }
      if (!queue.length) { cancel(timer); timer = undefined; }
    },
  };
}

function createLink(url, device, pool) {
  const ws = new WebSocket(url);
  const members = new Set();
  const routes = new Map();
  const queue = publicationQueue((owner, data) => {
    if (!members.has(owner) || ws.readyState !== WebSocket.OPEN) return;
    try { ws.send(data.text); owner.sent(data.announce); }
    catch { ws.close(); }
  });
  const link = { url, device, ws, members, routes, queue, scoped: pool ? undefined : false };
  if (pool) links.add(link);
  ws.addEventListener("open", () => {
    // The first subscription negotiates scoped departure. A legacy relay
    // gets just this one room, even during simultaneous joins.
    members.values().next().value?.subscribe();
  });
  ws.addEventListener("close", () => {
    links.delete(link);
    for (const member of [...members]) member.close();
  }, { once: true });
  ws.addEventListener("message", event => {
    if (typeof event.data !== "string" || event.data.length > 65_536) return;
    let frame;
    try { frame = JSON.parse(event.data); } catch { return; }
    if (!Array.isArray(frame)) return;
    const [kind, id] = frame;
    if (kind === "NOTICE") {
      for (const member of [...members]) member.message(frame);
      return;
    }
    const route = routes.get(id);
    if (!route || !["EVENT", "EOSE", "CLOSED"].includes(kind)) return;
    if (kind === "EOSE" && route.name === "presence" && link.scoped === undefined) {
      link.scoped = frame[2] === "mom-room-v1";
      if (!link.scoped) links.delete(link);
      for (const member of [...members]) {
        if (member !== route.member) {
          if (link.scoped) member.subscribe();
          else member.isolate();
        }
      }
    }
    // WASM verifies the signed room, peer and event regardless of routing.
    frame[1] = route.name;
    route.member.message(frame);
  });
  return link;
}

export function subscribeRoom({ url, device, mesh, shared, subscriptions, opened, message, lost, sent }) {
  let link, subscribed = false, closed = false;
  const prefix = shared ? "mom/" + (++serial) + "/" : "";
  const member = {
    mesh, message, sent,
    subscribe() {
      if (closed) return;
      try {
        for (const sub of subscriptions()) {
          const frame = JSON.parse(sub);
          const name = frame[1];
          // Resume needs one acknowledgement. Keep the live negotiation
          // filter installed while refreshing presence under its old ID.
          if (subscribed && name !== "presence") continue;
          frame[1] = prefix + name;
          link.routes.set(frame[1], { member, name });
          link.ws.send(JSON.stringify(frame));
        }
      } catch { member.close(); return; }
      if (!subscribed) { subscribed = true; opened(member); }
    },
    isolate() {
      link.members.delete(member);
      try {
        link = createLink(url, device, false);
        link.members.add(member);
      } catch { member.close(); }
    },
    send(data) {
      if (closed || !subscribed || link.ws.readyState !== WebSocket.OPEN) return;
      if (!link.queue.push(member, data)) member.close();
    },
    close() {
      if (closed) return;
      closed = true;
      link.members.delete(member);
      link.queue.remove(member);
      for (const [id, route] of link.routes) {
        if (route.member !== member) continue;
        link.routes.delete(id);
        if (link.scoped && link.members.size && link.ws.readyState === WebSocket.OPEN) {
          try { link.ws.send(JSON.stringify(["CLOSE", id])); } catch { link.ws.close(); }
        }
      }
      if (!link.members.size || (subscribed && link.scoped === undefined)) {
        links.delete(link);
        link.ws.close();
      }
      lost(member);
    },
  };
  if (shared) link = [...links].find(item => item.url === url && item.device === device &&
    item.members.size < 8 && item.ws.readyState <= WebSocket.OPEN &&
    ![...item.members].some(other => other.mesh === mesh));
  link ??= createLink(url, device, shared);
  link.members.add(member);
  if (link.scoped && link.ws.readyState === WebSocket.OPEN) queueMicrotask(member.subscribe);
  return member;
}

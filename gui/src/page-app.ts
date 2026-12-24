import type { RoomState, Action } from "./app-room";
import type { Installation } from "./fleet-apps";

const saveLimit = 256 * 1024;
function validSave(value: unknown): value is string {
  if (typeof value !== "string" || value.length > saveLimit || new TextEncoder().encode(value).length > saveLimit) return false;
  const rows = JSON.parse(value);
  return Array.isArray(rows) && rows.every(pair => Array.isArray(pair) && pair.length === 2 &&
    typeof pair[0] === "string" && typeof pair[1] === "string");
}

// The parent chooses the namespace. Never let a frame request a key in
// the AMS origin, even if the installed app is later replaced.
export function pageStorage(fleet: string | null, device: string, record: Installation) {
  const key = "ams.page/v1:" + JSON.stringify([fleet, device, record.app.id, record.instance]);
  return {
    read() {
      try {
        const value = localStorage.getItem(key);
        if (validSave(value)) return value;
      } catch { /* Storage may be disabled in private browsing. */ }
      return "[]";
    },
    write(value: unknown) {
      if (!validSave(value)) throw Error("Invalid app save.");
      if (value === "[]") localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    },
  };
}

// Keep the frame opaque. It gets a synchronous, app-only storage facade
// and a message port, never the browser's Storage object or AMS APIs.
export function pageDocument(html: string, saved = "[]", loader = "", snapshot = "") {
  const local = loader ? " blob:" : "";
  const initial = JSON.stringify(saved).replaceAll("<", "\\u003c");
  return `<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'; script-src 'unsafe-inline'${local}; style-src 'unsafe-inline'${local}; img-src data:${local}; media-src data:${local}; font-src data:${local}; connect-src 'none'; frame-src 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<script>
(() => {
  const handlers = new Map();
  let port;
  const values = new Map(JSON.parse(${initial}));
  let pending;
  function save(next) {
    const value = JSON.stringify([...next]);
    if (new TextEncoder().encode(value).length > ${saveLimit}) throw new DOMException("App save exceeds 256 KiB","QuotaExceededError");
    values.clear();
    for (const [k,v] of next) values.set(k,v);
    if (port) port.postMessage({save:value});
    else pending = value;
  }
  Object.defineProperty(window,"localStorage",{value:Object.freeze({
    get length(){return values.size;},
    key(i){return [...values.keys()][i] ?? null;},
    getItem(k){return values.get(String(k)) ?? null;},
    setItem(k,v){save(new Map(values).set(String(k),String(v)));},
    removeItem(k){const next=new Map(values);if(next.delete(String(k)))save(next);},
    clear(){save(new Map());}
  })});
  window.ams = Object.freeze({
    on(event, fn) {
      if (!["state","message","error"].includes(event) || typeof fn !== "function") throw Error("Unknown app event");
      const list = handlers.get(event) || new Set();
      list.add(fn); handlers.set(event,list);
      return () => list.delete(fn);
    },
    send(data) {
      if (!port) throw Error("Wait for the room to connect");
      const wire = JSON.stringify(data);
      if (!wire || new TextEncoder().encode(wire).length > 4096) throw Error("Message exceeds 4096 bytes");
      port.postMessage(wire);
    }
  });
  addEventListener("message", e => {
    if (port || e.source !== parent || e.data !== "ams.page/v1" || !e.ports[0]) return;
    port = e.ports[0];
    if (pending) {port.postMessage({save:pending});pending=undefined;}
    port.onmessage = ({ data }) => {
      for (const fn of handlers.get(data.event) || []) fn(data.value);
    };
  });
})();
${snapshot}
</script>` + (loader ? "<script>" + loader + "</script><body></body>" : html);
}

export type RoomRequest = {
  action?: Action | "accept" | "decline" | "leave" | "status" | "send";
  code?: string;
  request?: string;
  data?: unknown;
};

export function roomAction(req: RoomRequest, room: RoomState | undefined) {
  const action = req.action ?? "status";
  if (action === "status") return action;
  if (action === "host" || action === "match" || action === "join") {
    if (room && !room.ended) throw Error("Leave the current room first.");
    if (action === "join" && !/^\d{9}$/.test(req.code ?? "")) throw Error("Enter a nine-digit room number.");
    return action;
  }
  if (!room || room.ended) throw Error("Open a room first.");
  if (action === "accept" || action === "decline") {
    if (!room.review || room.review !== req.request) throw Error("The join request changed. Check room status.");
  } else if (action === "send") {
    const wire = JSON.stringify(req.data);
    if (!room.connected || !wire || new TextEncoder().encode(wire).length > 4096)
      throw Error("Connect a peer and provide at most 4096 bytes of JSON.");
  } else if (action !== "leave") throw Error("Unknown room action.");
  return action;
}

type Control = (request: RoomRequest, preview: boolean) => unknown;
// The authenticated local CLI can drive the main window. Never open a
// second session behind a popout, or forward commands to an earlier install.
const rooms = new Map<Installation, Control>();
export function registerRoom(record: Installation, control: Control) {
  rooms.set(record,control);
  return () => { if (rooms.get(record) === control) rooms.delete(record); };
}
export function activeRoom(record: Installation) { return rooms.get(record); }

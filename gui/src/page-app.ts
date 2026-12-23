import type { RoomState, Action } from "./app-room";
import type { Installation } from "./fleet-apps";

// The sandbox never sees an AMS object. The parent gives this frame one
// message port, with a protocol limited to the current app's room.
export function pageDocument(html: string) {
  return `<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; media-src data:; font-src data:; connect-src 'none'; frame-src 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<script>
(() => {
  const handlers = new Map();
  let port;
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
    port.onmessage = ({ data }) => {
      for (const fn of handlers.get(data.event) || []) fn(data.value);
    };
  });
})();
</script>` + html;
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

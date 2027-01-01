// A launch hint, never permission to access data. Using an existing manifest
// tag keeps packaged apps readable on hosts that reject unknown page fields.
// The frame still has to open its live link explicitly, with file sync on.
export function concurrentLaunch(app: {
  page?: {bundle?: unknown; multiplayer: boolean; dropIn?: boolean};
  tags?: string[];
}) {
  const p=app.page;
  return !!(p?.bundle && p.multiplayer && p.dropIn &&
    app.tags?.some(tag=>tag.toLowerCase()==="co-editing"));
}

// A short-lived channel between open copies on the authenticated own-fleet
// transport. No app receives a roster, device address or arbitrary send target.
type Host = {
  scope: string;
  peers: () => string[];
  send: (peer: string, data: string) => Promise<boolean>;
  deliver: (data: string) => void;
};
const valid = (v:unknown): v is string =>
  typeof v === "string" && v.length > 0 && v.length <= 3800 && /^[A-Za-z0-9+/=]+$/.test(v);

export function coEditors(host: Host) {
  const seen = new Map<string, number>();
  let windowStart = 0, sent = 0;
  const wire = (body:string) => "co1/" + host.scope + "/" + body;
  function send(peer:string, body:string) {
    void host.send(peer,wire(body)).catch(()=>false);
  }
  function probe() {
    const peers = host.peers();
    for (const id of seen.keys())
      if (!peers.includes(id) || Date.now() - seen.get(id)! > 24000) seen.delete(id);
    for (const id of peers) send(id,"?");
  }
  function receive(id:string, packet:string) {
    if (typeof packet !== "string" || !packet.startsWith(wire("")) || !host.peers().includes(id)) return;
    const body = packet.slice(wire("").length);
    if (body !== "?" && body !== "!" && !valid(body)) return;
    const now=Date.now(), last=seen.get(id);
    const joined = last === undefined || now-last >= 24000;
    seen.set(id,now);
    if (body === "?") send(id,"!");
    if (joined) host.deliver("");
    if (valid(body)) host.deliver(body);
  }
  function publish(data:unknown) {
    if (!valid(data)) return;
    const now=Date.now();
    if (now-windowStart >= 1000) { windowStart=now; sent=0; }
    if (++sent > 48) return;
    for (const id of host.peers()) {
      const last = seen.get(id);
      if (last !== undefined && now - last < 24000) send(id,data);
    }
  }
  return { probe, receive, publish, reset:()=>seen.clear() };
}

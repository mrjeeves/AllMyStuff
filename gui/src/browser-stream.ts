// Short-lived, addressed messages on the authenticated fleet app transport.
// Never put page pixels, input, or an authorization in the replicated library.
export type TabAction = { action: string; id?: string; url?: string; [key: string]: unknown };
export type Tab = { id: string; title: string; url: string };
export type Download = { id: string; name: string; ready: boolean };
export type TabReply = {
  available?: boolean;
  desktop?: boolean;
  session?: string;
  id?: string;
  tabs?: Tab[];
  url?: string;
  title?: string;
  data?: string;
  saved?: string;
  downloads?: Download[] | number;
};
type Packet = {
  browser: string;
  token: string;
  request?: TabAction;
  part?: number;
  count?: number;
  body?: string;
};
type Link = {
  valid: (peer: string) => boolean;
  send: (peer: string, packet: Packet) => Promise<void>;
  serve?: (peer: string, request: TabAction) => Promise<TabReply>;
  allowed?: (peer: string) => boolean;
};
// Do not connect a temporary session to a preview host with a persistent profile.
export const tabProtocol = "ams-tab/2";
const block = 41000;
const remote = new Set([
  "probe",
  "desktop-open",
  "desktop-read",
  "desktop-input",
  "desktop-leave",
  "list",
  "new",
  "navigate",
  "back",
  "forward",
  "reload",
  "close",
  "frame",
  "down",
  "move",
  "up",
  "scroll",
  "text",
  "key",
  "save",
  "take",
]);
const failure = "That fleet browser is unavailable. Check the computer is online and AMS is unlocked.";
export function tabStream(link: Link) {
  let disposed = false,
    running = 0;
  const pending = new Map<string, { peer: string; receive: (p: Packet) => void; cancel: () => void }>();
  const seen = new Map<string, number>();
  const controls = new Map<string, { peer: string; until: number }>();
  const valid = (peer: string) => !disposed && !!peer && link.valid(peer);
  const allowed = (peer: string) => valid(peer) && !!link.allowed?.(peer);
  function call(peer: string, request: TabAction): Promise<TabReply> {
    if (!valid(peer) || pending.size >= 32 || !remote.has(request.action)) return Promise.reject(Error(failure));
    const token = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const parts = new Map<number, string>();
      let total = 0;
      const timer = setTimeout(
        () => fail("No response. Keep AMS running and unlocked on the fleet computer."),
        request.action === "probe" ? 2500 : request.action === "desktop-open" ? 30000 : request.action === "list" ? 4500 : 15000
      );
      function finish() {
        clearTimeout(timer);
        pending.delete(token);
      }
      function fail(msg: string) {
        finish();
        reject(Error(msg));
      }
      pending.set(token, {
        peer,
        cancel: () => fail(failure),
        receive(p) {
          const { part, count, body } = p;
          if (!valid(peer)) return fail(failure);
          if (
            typeof part !== "number" ||
            typeof count !== "number" ||
            typeof body !== "string" ||
            body.length > block ||
            !Number.isInteger(count) ||
            count < 1 ||
            count > 32 ||
            !Number.isInteger(part) ||
            part < 0 ||
            part >= count ||
            (total && total !== count)
          )
            return fail("Invalid browser frame.");
          total = count;
          parts.set(part, body);
          if (parts.size !== total) return;
          finish();
          try {
            const { result, error } = JSON.parse(Array.from({ length: total }, (_, i) => parts.get(i)).join(""));
            if (error || !result || typeof result !== "object")
              reject(Error(typeof error === "string" ? error.slice(0, 200) : failure));
            else resolve(result);
          } catch {
            reject(Error("Incomplete browser response."));
          }
        },
      });
      void link.send(peer, { browser: tabProtocol, token, request }).catch(() => fail(failure));
    });
  }
  async function receive(peer: string, p: Packet) {
    if (!valid(peer) || p?.browser !== tabProtocol || typeof p.token !== "string" || !/^[a-f0-9-]{36}$/.test(p.token))
      return;
    const { request, token } = p;
    if (!request) {
      const consumer = pending.get(token);
      if (consumer?.peer === peer) consumer.receive(p);
      return;
    }
    if (
      !link.serve ||
      !allowed(peer) ||
      !remote.has(request.action) ||
      JSON.stringify(request).length > 12000 ||
      running >= 12
    )
      return;
    const now = Date.now();
    for (const [k, v] of seen) if (now > v) seen.delete(k);
    for (const [k, v] of controls) if (now > v.until) controls.delete(k);
    if (seen.has(token) || seen.size >= 2048) return;
    seen.set(token, now + 30000);
    running++;
    try {
      let output;
      try {
        const id = request.id;
        if (id && request.action !== "save") {
          if (typeof id !== "string" || !/^[a-fA-F0-9]{32}$/.test(id)) throw Error("Invalid tab.");
          const owner = controls.get(id);
          if (owner && owner.peer !== peer && request.action !== "take")
            throw Error("Another device is using this tab.");
          if (controls.size > 64) throw Error("Too many active tabs.");
          if (request.action === "frame" || request.action === "take")
            controls.set(id, { peer, until: now + 6000 });
        }
        if (!allowed(peer)) return;
        output = { result: await link.serve(peer, request) };
      } catch (e) {
        output = { error: String(e instanceof Error ? e.message : e).slice(0, 200) };
      }
      // ASCII chunks have predictable byte counts even for non-ASCII titles.
      const raw = JSON.stringify(output).replace(
        /[^\x20-\x7e]/g,
        (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0")
      );
      const count = Math.ceil(raw.length / block);
      if (count > 32) return;
      for (let part = 0; part < count; part++) {
        if (!allowed(peer)) return;
        await link.send(peer, {
          browser: tabProtocol,
          token,
          part,
          count,
          body: raw.slice(part * block, (part + 1) * block),
        });
      }
    } catch {
      /* A disconnect leaves the tab alive on its host. */
    } finally {
      running--;
    }
  }
  return {
    call,
    receive,
    close() {
      disposed = true;
      for (const c of pending.values()) c.cancel();
      controls.clear();
      seen.clear();
    },
  };
}

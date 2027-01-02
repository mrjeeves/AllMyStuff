// VersionStamp order and operation IDs match node/src/fleetfiles.rs.
// Only the authenticated fleet link may call receive, never a public mesh.
export const fleetChannel = "allmystuff/fleetfiles/v1";
type Stamp = { actor: string; counter: number };
export type Entry = { operation: string; path: string; version: Stamp; kind: "file" | "directory" | "delete";
  size: number; sha256?: string | null; tombstone: boolean };
type Message = Partial<Omit<Entry, "kind">> & { kind: string; entries?: Entry[]; next_cursor?: unknown;
  offset?: number; data?: string; accepted?: boolean; needs_content?: boolean; detail?: string; cache_only?: boolean };
const maxBody = 64 * 1024 * 1024;
const encoder = new TextEncoder();
export function validPath(path: string) {
  return typeof path === "string" && path.length > 0 && encoder.encode(path).length <= 32768 &&
    path.split("/").every(s => s && !/[. ]$|[<>:"\\|?*\p{Cc}]|^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/iu.test(s));
}
function valid(e: Entry): boolean {
  return !!e && validPath(e.path) && typeof e.version?.actor === "string" && !!e.version.actor && e.version.actor.length <= 512 &&
    Number.isSafeInteger(e.version.counter) && e.version.counter >= 0 && typeof e.operation === "string" &&
    ["file","directory","delete"].includes(e.kind) && typeof e.tombstone === "boolean" &&
    Number.isSafeInteger(e.size) && e.size >= 0 && (e.kind !== "file" || /^[a-f0-9]{64}$/.test(e.sha256 ?? ""));
}
export function newest(a: Entry, b: Entry) {
  return b.version.counter - a.version.counter ||
    (b.version.actor > a.version.actor ? 1 : b.version.actor < a.version.actor ? -1 : 0);
}
export function currentFiles(entries: Entry[]) {
  const current = new Map<string, Entry>();
  for (const e of entries) {
    const old = current.get(e.path);
    if (!old || newest(e, old) < 0) current.set(e.path,e);
  }
  return [...current.values()].filter(e => {
    if (e.tombstone || e.kind === "delete") return false;
    let path = e.path;
    while (path.includes("/")) {
      path = path.slice(0,path.lastIndexOf("/"));
      const parent = current.get(path);
      if (parent && (parent.tombstone || parent.kind !== "directory") && newest(parent,e) <= 0) return false;
    }
    return true;
  }).sort((a,b) => a.path.localeCompare(b.path));
}
async function hash(bytes: ArrayBuffer) {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), n => n.toString(16).padStart(2,"0")).join("");
}
export function createLedger(send: (peer:string, channel:string, data:unknown) => boolean) {
  const calls = new Map<string, { peer:string; accept:(msg:Message)=>void; reject:(e:Error)=>void }>();
  function request(peer:string, msg:Message, expected:string, signal:AbortSignal, body?:Entry): Promise<Message & {blob?:Blob}> {
    const id = msg.operation!;
    return new Promise((resolve,reject) => {
      let chunks: Uint8Array<ArrayBuffer>[] | undefined;
      let offset = 0;
      let timer: ReturnType<typeof setTimeout>;
      const reset = () => { clearTimeout(timer); timer = setTimeout(() => fail(new Error("No response from this fleet member.")), 18000); };
      const abort = () => fail(new Error("Transfer cancelled."));
      function done() { clearTimeout(timer); calls.delete(id); signal.removeEventListener("abort",abort); }
      function fail(error: Error) { done(); reject(error); }
      function accept(frame: Message) {
        if (frame.accepted === false) return fail(new Error(frame.detail || "The source declined this request."));
        if (!body && frame.operation === id && frame.kind === expected) { done(); resolve(frame); return; }
        if (!body || frame.operation !== id+"-body") return;
        const operation = frame.operation;
        if (frame.kind === "file_begin" && !chunks && frame.cache_only && frame.path === body.path &&
            frame.size === body.size && frame.sha256 === body.sha256 && frame.version?.actor === body.version.actor &&
            frame.version?.counter === body.version.counter) {
          chunks = [];
          send(peer, fleetChannel, { kind:"ready", operation, accepted:true, needs_content:true });
        } else if (frame.kind === "file_chunk" && chunks && offset === frame.offset && typeof frame.data === "string" && frame.data.length <= 65536) {
          const bytes = Uint8Array.from(atob(frame.data), ch => ch.charCodeAt(0));
          offset += bytes.length;
          if (!bytes.length || offset > body.size || chunks.length > 16384) return fail(new Error("Invalid file length."));
          chunks.push(bytes);
        } else if (frame.kind === "file_commit" && chunks && offset === body.size) {
          const blob = new Blob(chunks);
          chunks = undefined;
          void blob.arrayBuffer().then(hash).then(digest => {
            if (!calls.has(id)) return;
            const accepted = digest === body.sha256;
            send(peer, fleetChannel, { kind:"committed", operation, accepted });
            if (!accepted) return fail(new Error("File verification failed."));
            done(); resolve({ ...frame, blob });
          }).catch(fail);
        } else return fail(new Error("Invalid file response."));
        reset();
      }
      if (signal.aborted) return abort();
      calls.set(id,{peer,accept,reject:fail});
      signal.addEventListener("abort",abort,{once:true});
      reset();
      try { if (!send(peer,fleetChannel,msg)) fail(new Error("The fleet member is offline.")); }
      catch { fail(new Error("The fleet connection closed.")); }
    });
  }
  return {
    receive(peer:string, channel:string, payload:unknown) {
      if (channel !== fleetChannel) return;
      const msg = payload as Message;
      if (typeof msg?.operation !== "string") return;
      const call = calls.get(msg.operation.replace(/-body$/,""));
      if (call?.peer !== peer) return;
      try { call.accept(msg); } catch { call.reject(new Error("Malformed Fleetfiles response.")); }
    },
    reconcile(peers:string[]) {
      for (const call of calls.values()) if (!peers.includes(call.peer)) call.reject(new Error("Fleet member disconnected."));
    },
    async index(peer:string,signal:AbortSignal) {
      const entries: Entry[] = [];
      let after: unknown = null;
      do {
        const page = await request(peer,{kind:"ledger_page_request",operation:crypto.randomUUID(),after,limit:128} as Message,"ledger_page",signal);
        if (!Array.isArray(page.entries) || !page.entries.every(valid) || (page.next_cursor && (!page.entries.length ||
            JSON.stringify(page.next_cursor) === JSON.stringify(after)))) throw new Error("Invalid fleet history.");
        entries.push(...page.entries);
        if (entries.length > 100000) throw new Error("Fleet history exceeds this browser’s limit.");
        after = page.next_cursor;
      } while (after);
      return entries;
    },
    async read(peer:string,entry:Entry,signal:AbortSignal) {
      if (!valid(entry) || entry.kind !== "file" || entry.size > maxBody) throw new Error("Choose a file up to 64 MiB.");
      const { path, version, size, sha256 } = entry;
      const reply = await request(peer,{kind:"body_request",operation:crypto.randomUUID(),path,version,size,sha256},"verified",signal,entry);
      if (!reply.blob) throw new Error("No verified body received.");
      return reply.blob;
    },
    async write(peer:string, actor:string, path:string, counter:number, content:Blob | "directory", signal:AbortSignal) {
      if (!validPath(path) || !Number.isSafeInteger(counter)) throw new Error("Choose a portable file or folder name.");
      if (typeof content !== "string" && content.size > maxBody) throw new Error("Choose a file up to 64 MiB.");
      const bytes = new ArrayBuffer(8);
      new DataView(bytes).setBigUint64(0, BigInt(counter), true);
      const key = await hash(await new Blob([actor,bytes,path]).arrayBuffer());
      const operation = actor+"-"+counter+"-"+key;
      const base = {operation, path, version:{actor,counter}};
      if (content === "directory") {
        await request(peer,{...base, kind:"directory"},"committed",signal);
        return;
      }
      const sha256 = await hash(await content.arrayBuffer());
      const ready = await request(peer,{...base, kind:"file_begin", size:content.size, sha256, cache_only:false},"ready",signal);
      if (!ready.accepted) throw new Error("The host refused this file.");
      if (!ready.needs_content) return;
      for (let offset=0;offset<content.size;offset+=12288) {
        const raw = new Uint8Array(await content.slice(offset,offset+12288).arrayBuffer());
        signal.throwIfAborted();
        if (!send(peer,fleetChannel,{kind:"file_chunk",operation,offset,data:btoa(String.fromCharCode(...raw))})) throw new Error("Upload interrupted.");
        if (offset % 98304 === 0) await new Promise(resolve => setTimeout(resolve,16));
      }
      const reply = await request(peer,{kind:"file_commit",operation},"committed",signal);
      if (!reply.accepted) throw new Error("The host did not confirm the upload.");
    },
  };
}

// The desktop workspace uses logical paths relative to Desktop. Some earlier
// browser builds published paths without that prefix. Preserve the exact wire
// path for authenticated body requests, and prefer an actual Desktop record
// (including its tombstone) over a legacy alias of the same name.
export function fleetIndex(ledger: Entry[]) {
  const entries = new Map<string, Entry>();
  const history = new Map<string, Entry[]>();
  const native = new Set(ledger.filter(e => e.path.startsWith("Desktop/")).map(e => e.path));
  const logical = (path: string) => path.startsWith("Desktop/") ? path : "Desktop/" + path;
  let counter = 0;
  for (const e of ledger) {
    counter = Math.max(counter, e.version.counter);
    if (e.path === "Desktop") continue;
    const path = logical(e.path);
    const prior = history.get(path);
    if (prior) prior.push(e);
    else history.set(path, [e]);
  }
  const source = new Map<string, Entry>();
  const normalized: Entry[] = [];
  for (const entry of ledger) {
    const path = logical(entry.path);
    if (entry.path === "Desktop" || (path !== entry.path && native.has(path))) continue;
    source.set(entry.operation, entry);
    normalized.push(path === entry.path ? entry : { ...entry, path });
  }
  const active = currentFiles(normalized);
  for (const e of active) entries.set(e.path, source.get(e.operation)!);
  // A ledger can contain children before a directory record has arrived.
  for (const e of active) {
    let path = e.path;
    while (true) {
      path = path.slice(0, path.lastIndexOf("/"));
      if (!path || path === "Desktop" || entries.has(path)) break;
      entries.set(path, { ...e, path, kind: "directory", size: 0, sha256: null });
    }
  }

  // Compute the same recursive file count shown by desktop once per snapshot.
  const counts = new Map<string, number>();
  const children = new Map<string, string[]>();
  for (const [path, entry] of entries) {
    if (entry.kind === "file") {
      for (let end = path.indexOf("/"); end > 0; end = path.indexOf("/", end + 1)) {
        const folder = path.slice(0, end);
        counts.set(folder, (counts.get(folder) ?? 0) + 1);
      }
    }
    const parent = path.slice(0,path.lastIndexOf("/"));
    const group = children.get(parent);
    if (group) group.push(path);
    else children.set(parent, [path]);
  }
  const byName = new Intl.Collator(undefined, { numeric:true, sensitivity:"base" });
  const compare = (a:string, b:string) => Number(entries.get(b)?.kind === "directory") -
    Number(entries.get(a)?.kind === "directory") || byName.compare(a,b);
  for (const group of children.values()) group.sort(compare);
  function row(path: string) {
    const e = entries.get(path)!;
    return {
      path, name: path.slice(path.lastIndexOf("/") + 1),
      kind: e.kind === "directory" ? "directory" as const : "file" as const,
      size: e.size, sha256: e.sha256 ?? undefined, modified: 0, version: e.version,
      materialized: false, contentAvailable: false,
    };
  }
  function page(paths: string[], cursor = "", limit = 256) {
    const offset = Number(cursor);
    const next = offset + limit;
    return { entries: paths.slice(offset, next).map(row), nextCursor: next < paths.length ? String(next) : undefined };
  }
  const versions = (path: string) => [...history.get(path) ?? []].sort((a,b) =>
    Number(b.path === path) - Number(a.path === path) || newest(a,b));
  return {
    counter,
    get: (path: string) => entries.get(path),
    fileCount: (folder: string) => counts.get(folder) ?? 0,
    list: (parent: string, cursor?: string) => ({ parent, ...page(children.get(parent) ?? [],cursor) }),
    search(query: string, cursor?: string) {
      const term = query.trim().toLocaleLowerCase();
      const hash = /^sha256:([0-9a-f]{64})$/.exec(term)?.[1];
      const paths = Array.from(entries.keys()).filter(path => hash
        ? entries.get(path)?.sha256===hash
        : path.slice(8).toLocaleLowerCase().includes(term));
      return { query, ...page(paths,cursor) };
    },
    versions,
    removed() {
      return [...history.keys()].filter(path => !entries.has(path) &&
        history.get(path)!.some(e => e.kind === "file" && !e.tombstone)).sort();
    },
  };
}

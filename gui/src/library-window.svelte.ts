// Home owns the single downloads queue and all Chat approvals even when the
// library window closes. A second receiver would answer every request twice.
import { fleetLibrary as owner } from "./fleet-library.svelte";
import { deviceLock } from "./device-lock.svelte";
import { app } from "./store.svelte";
import { appPermissions } from "./app-permissions.svelte";
import type { Answer } from "./app-permissions";
import { reviewArchive, stageReview } from "./bundle-cache";
import type { AppLibrary } from "./app-library.svelte";
import type { Installation } from "./fleet-apps";
import type { Offer } from "./app-catalog";

const ask = "allmystuff://library-action";
const reply = "allmystuff://library-result";
const scope = () => JSON.stringify([app.localId, app.fleetNetworkId]);

type Action =
  | { type: "watch" | "scan" }
  | { type: "request"; switching?:boolean; device: string; thread: string; id: string; version: string; visibility: string }
  | { type: "dismiss" | "retry" | "review"; nonce: string }
  | { type: "review-part"; nonce: string; offset: number }
  | { type: "permission"; ref: string; choice: Answer }
  | { type: "decide"; ref: string; approve: boolean };
type Request = { sender: string; scope: string; id: string; action: Action };
type Response = Installation | string | undefined;
type Result = { scope: string; id?: string; view?: View; value?: Response; error?: string };
const partSize = 192 * 1024;

// No bundle parts, previous versions, client bindings or approval records.
// Send a verified definition only on an explicit Review.
export function librarySnapshot(source: typeof owner) {
  return {
    fleets: source.fleets, scanning: source.scanning, checking: source.checking ?? [],
    jobs: source.jobs.map(({item, thread, device, availability, title, nonce, ref, state, size, done, entry, error}) =>
      ({item, thread, device, availability, title, nonce, ref, state, size, done, entry: !!entry, error})),
    permissions: appPermissions.requests,
    requests: source.requests.map(({title, ref, record: { app: { name, version, icon } }}) =>
      ({title, ref, name, version, icon})),
  };
}
type View = ReturnType<typeof librarySnapshot>;
const empty: View = { fleets: [], jobs: [], requests: [], permissions: [], scanning: false, checking: [] };
let mirror = $state.raw<View>(empty);
let send: ((action: Action) => Promise<Response>) | undefined;

// Resolve every reference against the live owner. No other window supplies
// an app definition, route, permission or install instruction.
export async function handleLibraryAction(action: Action, source = owner) {
  switch (action.type) {
    case "scan": source.scan(); break;
    case "request": {
      const offer = source.fleets.find(f => f.thread === action.thread)?.apps.find(a =>
        a.device === action.device && a.item.id === action.id && a.item.version === action.version &&
        a.item.visibility === action.visibility);
      if (!offer) throw Error("The listing changed. Refresh App Library.");
      source.request(offer,action.switching === true);
      break;
    }
    case "retry": {
      const offer=source.retryOffer(action.nonce);
      source.request(offer,offer.availability.state==="conflict");
      break;
    }
    case "dismiss": source.dismiss(action.nonce); break;
    case "review": return source.review(action.nonce,true);
    case "review-part": {
      // Resolve from the ready job on every read. A caller cannot supply a
      // cache key, a path or a package, and snapshots never contain bytes.
      const entry = source.review(action.nonce, true);
      const ref = entry.app.page?.bundle;
      const { offset } = action;
      if (!ref || !Number.isSafeInteger(offset) || offset < 0 || offset >= ref.bytes || offset % partSize)
        throw Error("Invalid package request.");
      const archive = reviewArchive(ref);
      if (!archive) throw Error("The downloaded package expired. Retry the download.");
      const bytes = new Uint8Array(await archive.slice(offset, offset + partSize).arrayBuffer());
      if (source.review(action.nonce, true) !== entry) throw Error("The download changed. Review it again.");
      let binary = "";
      for (let i = 0; i < bytes.length; i += 16384)
        binary += String.fromCharCode(...bytes.subarray(i, i + 16384));
      return btoa(binary);
    }
    case "permission": appPermissions.respond(action.ref,action.choice); break;
    case "decide": {
      const request = source.requests.find(r => r.ref === action.ref);
      if (!request || typeof action.approve !== "boolean") throw Error("This request is no longer available.");
      await source.decide(request, action.approve);
      break;
    }
  }
  return undefined;
}

function dispatch(action: Action) {
  if (app.appWindow !== "library") return handleLibraryAction(action);
  if (!send) throw Error("App Library is starting. Refresh to try again.");
  return send(action);
}
const local = $derived.by(() => librarySnapshot(owner));
export const libraryView = {
  get current() { return app.appWindow === "library" ? mirror : local; },
  scan: () => dispatch({type:"scan"}),
  request: ({device, thread, item, availability}: Offer) => dispatch({type:"request", switching:availability.state==="conflict", device, thread, id:item.id,
    version:item.version, visibility:item.visibility}),
  retry: (nonce:string) => dispatch({type:"retry", nonce}),
  dismiss: (nonce:string) => dispatch({type:"dismiss", nonce}),
  respond: (ref:string, choice:Answer) => dispatch({type:"permission", ref, choice}),
  decide: (ref:string, approve:boolean) => dispatch({type:"decide", ref, approve}),
  async review(nonce:string) {
    const entry = await dispatch({type:"review", nonce});
    if (!entry || typeof entry === "string") throw Error("Refresh App Library to review this download.");
    if (app.appWindow === "library" && entry.app.page?.bundle) {
      const ref = entry.app.page.bundle;
      await stageReview(entry, async offset => {
        const data = await dispatch({type:"review-part", nonce, offset});
        const size = Math.min(partSize, ref.bytes - offset);
        if (typeof data !== "string" || data.length !== 4 * Math.ceil(size / 3))
          throw Error("Incomplete download. Review the app again.");
        const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0));
        if (bytes.length !== size) throw Error("Incomplete download. Review the app again.");
        return bytes;
      });
    }
    return entry;
  },
};

export async function connectLibraryWindow(library: AppLibrary) {
  const { getCurrentWebviewWindow } = await import("@tauri-apps/api/webviewWindow");
  const { emitTo } = await import("@tauri-apps/api/event");
  return bindLibraryWindow(library, getCurrentWebviewWindow(), emitTo);
}

export async function bindLibraryWindow(library: AppLibrary,
  win: Pick<import("@tauri-apps/api/webviewWindow").WebviewWindow, "label" | "listen">,
  emitTo: typeof import("@tauri-apps/api/event").emitTo) {
  const ready = () => library.ready && !library.error && !deviceLock.locked &&
    library.securityScope === (app.fleetNetworkId ?? "") && library.policy === deviceLock.policy;
  if (win.label === "main") {
    let watching = $state<{label:string}>();
    let expiry: ReturnType<typeof setTimeout>;
    const stop = await win.listen<Request>(ask, async ({payload: req}) => {
      if (!/^ams-app-library-[0-9a-f]{32}$/.test(req.sender)) return;
      if (req.action.type === "watch") {
        watching = {label:req.sender};
        clearTimeout(expiry);
        expiry = setTimeout(() => watching = undefined, 35000);
        return;
      }
      const result: Result = { scope:req.scope, id:req.id };
      try {
        if (req.scope !== scope() || !ready()) throw Error("Fleet changed or locked. Refresh App Library.");
        result.value = await handleLibraryAction(req.action);
        if (req.scope !== scope() || !ready()) result.value = undefined;
      } catch (e) { result.error = e instanceof Error ? e.message : String(e); }
      await emitTo(req.sender, reply, result).catch(() => {});
    });
    // Coalesce bursts of chunk progress without waiting for the download to finish.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = $effect.root(() => {
      $effect(() => {
        if (!watching) return;
        void scope(); void ready(); void local;
        timer ??= setTimeout(() => {
          timer = undefined;
          if (!watching) return;
          const result: Result = { scope:scope(), view:ready() ? local : empty };
          void emitTo(watching.label, reply, result).catch(() => {});
        }, 60);
      });
    });
    return () => { clearTimeout(timer); clearTimeout(expiry); stop(); unsubscribe(); };
  }

  const pending = new Map<string, (result:Result) => void>();
  const stop = await win.listen<Result>(reply, ({payload: result}) => {
    if (result.id) pending.get(result.id)?.(result);
    else if (result.view) mirror = result.scope === scope() && !deviceLock.locked ? result.view : empty;
  });
  const post = (action:Action, id = "") => emitTo("main", ask, {sender:win.label, id, action, scope:scope()});
  send = action => new Promise((resolve, reject) => {
    const id = crypto.randomUUID();
    const fail = () => { pending.delete(id); reject(Error("Couldn’t reach Home. Refresh App Library.")); };
    const timeout = setTimeout(fail, 15000);
    pending.set(id, result => {
      pending.delete(id);
      clearTimeout(timeout);
      if (result.scope !== scope() || !ready()) reject(Error("Fleet changed or locked. Refresh App Library."));
      else if (result.error) reject(Error(result.error));
      else resolve(result.value);
    });
    void post(action,id).catch(() => { clearTimeout(timeout); fail(); });
  });
  const watch = () => void post({type:"watch"}).catch(() => {});
  const observe = $effect.root(() => {
    $effect(() => {
      void scope();
      mirror = empty;
      if (ready()) watch();
    });
  });
  const interval = setInterval(watch, 15000);
  return () => {
    clearInterval(interval);
    observe(); stop(); send = undefined; mirror = empty;
    for (const finish of pending.values()) finish({scope:""});
  };
}

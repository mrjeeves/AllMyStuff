import type { AppLibrary } from "./app-library.svelte";
import { app, canonicalNodeId } from "./store.svelte";
import { expired, failed, verify, type Policy, type Failure, type Attempt, type PinAction } from "./security";
import { IncidentCameras } from "./incident-capture.svelte";
import { notify } from "./notifications";
import { isTauri, meshIdentity } from "./tauri";

const clean = (s: string) => s.replace(/[\p{Cc}\p{Cf}]/gu, "").slice(0, 48);
function reportDetails() {
  const rows: string[] = [];
  const label = (key: string) => clean(app.node(key)?.label || key);
  if (app.consoleNodeId)
    rows.push("Remote " + (app.consoleControl ? "control" : "view") + " · " + label(app.consoleNodeId));
  for (const r of app.cecRequests)
    rows.push("Support request · " + clean(r.agent_name) + (r.want_control ? " · control" : " · view"));
  for (const s of app.cecSessions)
    rows.push("Support session · " + clean(s.name || s.node || "Unknown") + " · " + clean(s.state));
  for (const g of app.cecGrantList)
    rows.push("Support approval · " + clean(g.agent_name) + (g.control ? " · control" : " · view"));
  const web = app.browserReceivingSupport;
  if (web.pending) rows.push("Browser support request pending");
  if (web.technician) rows.push("Browser support · " + web.screen);
  for (const route of app.catalog.routes) {
    if (["input", "video", "display", "clipboard"].includes(route.media))
      rows.push(route.media + " route · " + label(route.from) + " → " + label(route.to));
  }
  for (const n of app.catalog.nodes) if (n.online && !app.isMe(n.id)) rows.push("Online · " + clean(n.label));
  return rows.slice(0, 24);
}
// A session ID correlates a live window's reply with one successful unlock.
// No PIN, verifier or recovery data is sent through the channel.
type WindowAttempt = Attempt & { session?: string };
const empty = (): WindowAttempt => ({ active: 0, locked: true, failures: 0, until: 0 });
const stateKey = (p: Policy) => "ams.pin.v1." + p.id;
const captureKey = (p: Policy) => "ams.local-capture.v1." + p.id;
const slotKey = (scope: string, source: string) => "ams.failures." + scope + "." + source;
const unavailable = "No stills available";
const storageError = "Couldn’t save PIN status. Allow storage or free up space, then try again.";
function trimReport(report: Failure) {
  const encoder = new TextEncoder();
  while (encoder.encode(JSON.stringify(report)).length > 8100 && report.details.length) report.details.pop();
}
function read(p: Policy): WindowAttempt {
  try {
    const s = JSON.parse(localStorage.getItem(stateKey(p)) ?? "null");
    if (
      s &&
      Number.isSafeInteger(s.active) && s.active >= 0 &&
      Number.isSafeInteger(s.failures) && s.failures >= 0 &&
      Number.isSafeInteger(s.until) && s.until >= 0 &&
      (s.session === undefined || typeof s.session === "string") &&
      typeof s.locked === "boolean"
    )
      return s;
  } catch {
    /* fail closed */
  }
  return empty();
}

class DeviceLock {
  policy = $state.raw<Policy | null>(null);
  state = $state.raw<WindowAttempt>(empty());
  now = $state(Date.now());
  locked = $derived(!!this.policy && this.policy.screenLock!==false && expired(this.policy, this.state, this.now));
  cameras = new IncidentCameras();
  missing = $derived(this.cameras.missing(this.policy));
  remaining = $derived(Math.max(0, Math.ceil((this.state.until - this.now) / 1000)));
  warning = $state("");
  private library?: AppLibrary;
  private lockChanges?: BroadcastChannel;
  private liveSession?: string;
  private save(p: Policy, next: WindowAttempt) {
    try {
      localStorage.setItem(stateKey(p), JSON.stringify(next));
    } catch {
      // Lock even when the origin is full. Discard a stale unlock where
      // possible, but never delete the old policy's state during setup.
      if (this.policy?.id === p.id) {
        this.liveSession = undefined;
        this.state = { ...next, locked: true };
        if (!read(p).locked) {
          try { localStorage.removeItem(stateKey(p)); } catch { /* storage disabled */ }
        }
        this.lockChanges?.postMessage({ lock: true });
      }
      if (!next.locked) throw Error(storageError);
      return;
    }
    const changed = next.locked !== this.state.locked || next.session !== this.state.session;
    this.liveSession = next.locked ? undefined : next.session;
    this.state = next;
    if (changed && this.policy === p) this.lockChanges?.postMessage({ session: this.liveSession });
  }
  private unlock(p: Policy) {
    this.save(p, { active: this.now, locked: false, until: 0, failures: 0, session: crypto.randomUUID() });
  }
  lock() {
    const p = this.policy;
    if (p) this.save(p, { ...read(p), locked: true });
  }
  // One key per PIN generation, shared by same-origin AMS windows.
  watch(library: AppLibrary, p: Policy | null) {
    this.library = library;
    this.policy = p;
    this.now = Date.now();
    if (!p) {
      this.state = empty();
      this.liveSession = undefined;
      return;
    }
    if(p.screenLock===false){
      // Keep failed PIN attempts and the lockout deadline, even without a lock screen.
      this.state=read(p);
      this.liveSession=undefined;
      return;
    }
    const native = isTauri();
    const sync = (confirmed?: string) => {
      this.now = Date.now();
      const current = read(p);
      if (expired(p, current, this.now)) {
        this.liveSession = undefined;
        if (!current.locked) this.save(p, { ...current, locked: true });
        else this.state = current;
      } else if (native || (current.session && (current.session === this.liveSession || current.session === confirmed))) {
        this.liveSession = current.session;
        this.state = current;
      } else {
        // A browser reopening after the last tab closed must authenticate.
        // A new popout can join a still-open session in this profile.
        this.liveSession = undefined;
        this.state = { ...current, locked: true };
        return current.session;
      }
      return undefined;
    };
    // Storage and BroadcastChannel are independent event queues. An unlock
    // signal can arrive before its storage write is visible here. Ask the
    // live window once when we actually see that new session, never on a timer.
    const refresh = () => {
      const request = sync();
      if (request) this.lockChanges?.postMessage({ request });
    };
    const activity = (e: Event) => {
      if (!e.isTrusted || this.locked || !p.idle || Date.now() - this.state.active < 850) return;
      sync();
      if (!this.locked) {
        try { this.save(p, { ...this.state, active: this.now }); }
        catch { /* save has already locked this window */ }
      }
    };
    const changed = (e: StorageEvent) => {
      if (e.key === stateKey(p) || !e.key) refresh();
      // Only a failed attempt in this profile can ask another AMS window
      // for stills. A fleet patch or notification can never start capture.
      if (e.isTrusted && e.key === captureKey(p) && e.newValue && this.cameras.sources.length) {
        const { id, slot } = JSON.parse(e.newValue);
        if (!Number.isInteger(slot) || slot < 0 || slot >= 16 || typeof id !== "string") return;
        void this.addStills(library, p, id, slot).catch(
          () => (this.warning = "Couldn’t attach local stills.")
        );
      }
    };
    const events = ["keydown", "pointerdown", "pointermove", "wheel", "touchstart"];
    // Some webviews defer storage events. Match every reply to the current,
    // unexpired attempt for this PIN generation before opening any window.
    try {
      this.lockChanges = new BroadcastChannel(stateKey(p));
      this.lockChanges.onmessage = ({ data }) => {
        if (data?.lock) {
          this.liveSession = undefined;
          this.state = { ...this.state, locked: true };
          return;
        }
        sync(data?.session);
        if (!this.locked && this.liveSession && data?.request === this.liveSession)
          this.lockChanges?.postMessage({ session: this.liveSession });
      };
    } catch {
      // Storage, focus and visibility changes also synchronize the lock.
    }
    refresh();
    for (const event of events) window.addEventListener(event, activity, true);
    window.addEventListener("storage", changed);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    const timer = setInterval(() => {
      if (this.remaining || (!this.locked && p.idle)) sync();
    }, 500);
    return () => {
      clearInterval(timer);
      this.lockChanges?.close();
      this.lockChanges = undefined;
      for (const event of events) window.removeEventListener(event, activity, true);
      window.removeEventListener("storage", changed);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
      this.cameras.stop();
    };
  }
  async authenticate(input: string, recovery = false, action?: PinAction) {
    const p = this.policy,
      lib = this.library;
    if (!p || !lib || !lib.ready) throw Error("Waiting for fleet policy.");
    const check = async () => {
      const s = read(p);
      if (!recovery && s.until > Date.now()) throw Error("Wait for the lockout to end.");
      // Refuse an attempt if the profile cannot record failures. Writing the
      // unchanged value is a no-op for other windows when storage is healthy.
      try {
        localStorage.setItem(stateKey(p), JSON.stringify(s));
      } catch {
        throw Error(storageError);
      }
      const ok = await verify(p, input, recovery);
      if (p !== lib.policy || !lib.ready || this.policy !== p) throw Error("PIN changed. Try again.");
      this.now = Date.now();
      if (!ok) {
        const next = failed(p, s, this.now);
        this.save(p, next);
        void this.report(lib, p, next, s.failures + 1, action).catch(
          () => (this.warning = "Couldn’t save the incident. Check fleet sync.")
        );
        throw Error(recovery ? "That recovery file doesn’t match." : "Incorrect PIN.");
      }
      if (action === "app") {
        // A successful app check never creates an AMS unlock session.
        if (this.locked) throw Error("Unlock AMS first.");
        this.save(p, { ...read(p), failures: 0, until: 0 });
      } else this.unlock(p);
    };
    if (navigator.locks) return navigator.locks.request(stateKey(p), check);
    return check();
  }
  // Use the active credential immediately after confirmed setup on the authoring device.
  acceptSetup(p: Policy) {
    this.now = Date.now();
    this.unlock(p);
  }
  private async report(lib: AppLibrary, p: Policy, s: Attempt, count: number, action?: PinAction) {
    const scope = lib.securityScope;
    // Lightweight native popouts do not create a second graph session.
    const local = isTauri() && app.localId === "this" ? await meshIdentity() : null;
    if (p !== lib.policy || scope !== lib.securityScope) return;
    const source = canonicalNodeId(local?.pubkey || local?.device_id || app.localId);
    const cursor = slotKey(scope, source);
    const slot = ((Number(localStorage.getItem(cursor)) || 0) + 1) % 16;
    localStorage.setItem(cursor, String(slot));
    const event: Failure = {
      id: crypto.randomUUID(),
      source,
      device: clean(local?.label || app.localNode?.label || "This device"),
      at: Date.now(),
      attempts: count,
      action, policy: p.id,
      until: s.until,
      details: reportDetails(),
      evidence: "No images requested",
      images: [],
    };
    if (p.camera || p.screen) event.evidence = unavailable;
    trimReport(event);
    await lib.recordFailure(event, slot, scope);
    if (event.evidence !== unavailable || lib.policy !== p) return;
    if (this.cameras.sources.length) return this.addStills(lib, p, event.id, slot, source);

    // Notify only other windows on this device. The ticket contains no
    // images or credentials. A missing helper still leaves a complete log.
    localStorage.setItem(captureKey(p), JSON.stringify({ id: event.id, slot }));
    localStorage.removeItem(captureKey(p));
  }
  private async addStills(
    lib: AppLibrary,
    p: Policy,
    id: string,
    slot: number,
    source = canonicalNodeId(app.localId)
  ) {
    const scope = lib.securityScope;
    const work = async () => {
      if (!lib.ready || lib.policy !== p || this.policy !== p) return;
      const record = await lib.localFailure(scope, source, slot);
      if (
        !record ||
        record.id !== id ||
        record.evidence !== unavailable ||
        Math.abs(Date.now() - record.at) > 10000 ||
        lib.policy !== p ||
        this.policy !== p
      )
        return;
      const report = { ...record, details: [...record.details], images: [] as string[] };
      if (!this.locked || !read(p).locked) return;
      await this.cameras.sample(report, p, slotKey(scope, source) + "." + slot);
      if (lib.policy !== p || this.policy !== p || (await lib.localFailure(scope, source, slot))?.id !== id)
        return;
      trimReport(report);
      await lib.recordFailure(report, slot, scope);
    };
    if (navigator.locks) return navigator.locks.request(captureKey(p) + "." + slot, work);
    return work();
  }
  announce(library: AppLibrary) {
    const scope = library.securityScope;
    const key = "ams.security.notified." + scope;
    if (!library.incidents.length) return;
    const publish = () => {
      if (scope !== library.securityScope || !library.ready) return;
      const seen = new Set<string>(JSON.parse(localStorage.getItem(key) ?? "[]"));
      const fresh = library.incidents.filter((e) => !seen.has(e.id));
      if (!fresh.length) return;
      localStorage.setItem(key, JSON.stringify(library.incidents.map((e) => e.id)));
      // Never wake a phone for a historical import or an old fleet.
      if (isTauri() && scope && scope === app.fleetNetworkId &&
        fresh.some(item => Math.abs(Date.now() - item.at) < 120_000)) {
        void import("@tauri-apps/api/core").then(({invoke}) =>
          invoke("chat_action",{payload:{action:"security_wake",scope}})).catch(()=>{});
      }
      for (const item of fresh.reverse()) {
        notify({ kind: "security", id: item.id, sender: item.device, until: item.until, action:item.action, source:item.source, policy:item.policy, occurred:item.at });
      }
    };
    // All main tabs share a single notification history. Only one tab
    // should write each incident when updates arrive simultaneously.
    if (navigator.locks) void navigator.locks.request(key, publish);
    else publish();
  }
}
export const deviceLock = new DeviceLock();

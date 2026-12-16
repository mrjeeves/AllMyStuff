import type { Appearance, DeviceStyles, StyleEdit } from "../device-map";

// Mirror the native device_styles.rs register. Only the verified home
// transport calls receive. A reset is a versioned null, not a missing key.
type Style = { revision: number; writer: string; art: Appearance | null };
type Styles = Record<string, Style>;
type Frame = { type: "device_styles"; changes: Styles };
const batchSize = 32;
const limit = 4096;
const device = (id: string) => typeof id === "string" && /^[a-z2-7]{52}$/.test(id);
const color = (s?: string) => s == null || (typeof s === "string" && /^#[0-9a-fA-F]{6}$/.test(s));

function valid(id: string, s: Style) {
  if (!device(id) || !s || !device(s.writer) || !Number.isSafeInteger(s.revision) || s.revision < 1) return false;
  const a = s.art;
  return a === null || (!!a && typeof a.icon === "string" && /^[a-z0-9-]{1,32}$/.test(a.icon)
    && color(a.color) && color(a.trim) && (!a.trim || !!a.color));
}
function newer(next: Style, old?: Style) {
  if (!old || old.revision !== next.revision) return !old || next.revision > old.revision;
  if (next.writer !== old.writer) return next.writer > old.writer;
  if (next.art?.icon !== old.art?.icon) return (next.art?.icon ?? "") > (old.art?.icon ?? "");
  if (next.art?.color !== old.art?.color) return (next.art?.color ?? "") > (old.art?.color ?? "");
  return (next.art?.trim ?? "") > (old.art?.trim ?? "");
}

export function browserDeviceStyles(me: string, send: (peer: string, frame: Frame) => void,
  changed: (value: DeviceStyles | null) => void) {
  let scope = "", store = "", prefs: Styles = {}, siblings = new Set<string>();
  const personal = "ams.device-styles.v1." + me + ".solo";
  let members = new Set<string>();
  const allowed = (id: string) => id === me || members.has(id);
  function snapshot() {
    if (!scope) return null;
    return {scope, items: Object.fromEntries(Object.entries(prefs).map(([id,s]) => [id,s.art]))};
  }
  function batch(peer: string, changes: Styles) {
    const entries = Object.entries(changes).filter(([id]) => allowed(id));
    for (let i = 0; i < entries.length; i += batchSize) {
      send(peer, {type:"device_styles", changes:Object.fromEntries(entries.slice(i,i+batchSize))});
    }
  }
  function merge(changes: Styles, except?: string) {
    const delta: Styles = {};
    for (const [id,s] of Object.entries(changes)) {
      if (!newer(s,prefs[id])) continue;
      const art = s.art && {icon:s.art.icon, color:s.art.color ?? undefined, trim:s.art.trim ?? undefined};
      delta[id] = {revision:s.revision, writer:s.writer, art};
    }
    if (!Object.keys(delta).length) return;
    const next = {...prefs,...delta};
    if (Object.keys(next).length > limit) throw Error("This fleet has reached the device icon limit.");
    localStorage.setItem(store,JSON.stringify(next));
    prefs = next;
    if (delta[me] && store !== personal) {
      // Only the device's own appearance follows it into another fleet.
      try { localStorage.setItem(personal, JSON.stringify({[me]: {revision:1, writer:me, art:delta[me].art}})); }
      catch { /* already saved in this fleet */ }
    }
    changed(snapshot());
    for (const peer of siblings) if (peer !== except) batch(peer,delta);
  }
  return {
    art(id: string) { return prefs[id]?.art ?? undefined; },
    reconcile(key: string, online: Set<string>, roster: Set<string>) {
      members = roster;
      siblings = new Set([...online].filter(id => id !== me && members.has(id)));
      if (scope === key) return;
      scope = key;
      store = "ams.device-styles.v1." + me + "." + scope;
      prefs = {};
      if (!scope) return changed(null);
      try {
        const stored: Styles = JSON.parse(localStorage.getItem(store) ?? "{}");
        for (const [id,s] of Object.entries(stored)) if (valid(id,s)) prefs[id] = s;
        if (!prefs[me] && store !== personal) {
          const own = JSON.parse(localStorage.getItem(personal) ?? "{}")[me];
          if (valid(me,own)) prefs[me] = {revision:1, writer:me, art:own.art};
        }
      } finally { changed(snapshot()); }
    },
    sendSaved(peer: string) {
      if (scope && siblings.has(peer)) batch(peer,prefs);
    },
    receive(peer: string, frame: unknown) {
      if (!scope || !siblings.has(peer)) return;
      const changes = (frame as Frame)?.changes;
      if (!changes || typeof changes !== "object" || Array.isArray(changes)) return;
      const rows = Object.entries(changes);
      if (rows.length > batchSize || rows.some(([id,s]) => !valid(id,s))) return;
      merge(Object.fromEntries(rows.filter(([id]) => allowed(id))),peer);
    },
    change(edit: StyleEdit) {
      if (!scope || scope !== edit.scope) throw Error("Your fleet changed. Reopen the icon picker.");
      const id = edit.device;
      if (!allowed(id)) throw Error("Choose a device in your fleet.");
      const old = prefs[id];
      const revision = edit.import ? 1 : (old?.revision ?? 1) + 1;
      const s = {revision,writer:me,art:edit.art};
      if (!valid(id,s)) throw Error("Invalid device or icon.");
      if (!edit.import || !old) merge({[id]:s});
      return snapshot();
    }
  };
}

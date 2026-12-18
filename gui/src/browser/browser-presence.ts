import { CAP_TAG_ALLMYSTUFF, type Capability } from "../types";

import { browserProduct, type Appearance } from "../device-map";
import type { RouteModule } from "./browser-route-transport";
export const AMS_PRESENCE_CHANNEL = "allmystuff/presence/v1";

export const browserCapabilities = {
  tags: [CAP_TAG_ALLMYSTUFF],
  extra: { runtime: "browser" },
};

type BrowserIdentity = { chatFleet?: {key:string; signature:string}; displayId: string; name: string; capabilities?: Capability[]; claimable?: boolean; owner?: string; fleetId?: string; fleetName?: string };

// All sessions of this identity should announce the same appearance,
// including mesh sessions already open when a fleet edit arrives.
const appearances = new Map<string, Appearance>();
const updates = new EventTarget();
export function setBrowserAppearance(id: string, art?: Appearance | null) {
  if (JSON.stringify(appearances.get(id)) === JSON.stringify(art ?? undefined)) return;
  if (art) appearances.set(id, { icon: art.icon, color: art.color, trim: art.trim });
  else appearances.delete(id);
  updates.dispatchEvent(new Event(id));
}
export function watchBrowserAppearance(id: string, publish: () => void, signal: AbortSignal) {
  updates.addEventListener(id, publish, { signal });
}

let core: Promise<RouteModule> | undefined;
let buildProfile: RouteModule["browser_profile"] | undefined;

export function loadBrowserCore(): Promise<RouteModule> {
  if (!core) {
    const url = new URL(/* @vite-ignore */ "./ams-browser-core.js", import.meta.url).href;
    core = import(/* @vite-ignore */ url).then(async (module: RouteModule) => {
      await module.default();
      buildProfile = module.browser_profile;
      return module;
    }).catch(error => { core = undefined; throw error; });
  }
  return core;
}

export function browserPresence(identity: BrowserIdentity, boot: number) {
  // Pass only public fields to the protocol layer. In particular never
  // serialize the browser identity object (which also contains a key).
  const profile = buildProfile?.(identity.displayId, identity.name, boot, Date.now(), JSON.stringify({
    capabilities: identity.capabilities ?? [],
    claimable: identity.claimable ?? false,
    owner: identity.owner,
    fleet_id: identity.fleetId,
    fleet_name: identity.fleetName,
  }));
  if (!profile) throw new Error("Could not generate the browser device profile.");
  const payload = JSON.parse(profile);
  payload.summary.product = browserProduct();
  payload.art = appearances.get(identity.displayId);
  if (identity.chatFleet) payload.chat_fleet = identity.chatFleet;
  return { kind: "channel" as const, channel: AMS_PRESENCE_CHANNEL, payload };
}

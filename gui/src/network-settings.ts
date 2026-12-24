// Network-settings envelope — the small JSON shape you export from one
// device and import on another so a network's full connection details
// (its handle + signaling / STUN / TURN servers) travel as a file instead
// of being re-typed by hand.
//
// Deliberately flatter than the daemon's on-disk `NetworkConfig`:
//
//   - `signaling_servers` is a string[] — each URL is one entry in
//     `SignalingCfg.servers`.
//   - `stun_servers` is a string[] — each URL becomes one `{ urls: [url] }`.
//   - `turn_servers` is `{ url, username?, credential? }[]` — each becomes
//     one `{ urls: [url], username, credential }`.
//
// The local `id` is NEVER in the envelope: dropping it lets the same file
// apply on many devices without colliding (each mints its own fresh id on
// import). Per-device governance choices (auto-approve, topology) are left
// out too — the file describes *how to reach* a network, not how you police
// it. A `kind` marker gates import so an unrelated JSON can't apply by
// accident; we also accept MyOwnMesh's marker since it's the same mesh.

import { buildNetworkConfig } from "./tauri";
import type { NetworkConfigFull } from "./types";
import { exportVenue, isVenueExport, venueFromExport, type VenueExport } from "./venue-settings";
import { publicVenue, unionServers, type Venue } from "./venues";
import type { MeshCard } from "./mesh-card";

export const NETWORK_SETTINGS_KIND = "allmystuff.network-settings";
export const NETWORK_SETTINGS_VERSION = 1;

// A file exported from MyOwnMesh describes the very same network, so accept
// its marker too — importing it here Just Works.
const ACCEPTED_KINDS = new Set<string>([NETWORK_SETTINGS_KIND, "myownmesh.network-settings"]);

/** One TURN relay as it travels in the envelope (creds optional). */
export interface EnvelopeTurn {
  url: string;
  username?: string;
  credential?: string;
}

export interface NetworkSettingsExport {
  kind: string;
  version: number;
  network_id: string;
  /** Cosmetic label — optional, since the sender's name for it may not
   *  mean anything on the receiving device. */
  label?: string;
  signaling_servers: string[];
  stun_servers: string[];
  turn_servers: EnvelopeTurn[];
  /** The venues this mesh uses, travelling with it so importing the mesh
   *  brings them too. Each is exported by its own rule (remote → just its url,
   *  static → its servers). The flat *_servers above remain the union, so
   *  older AllMyStuff / MyOwnMesh files still import. Optional; older builds
   *  ignore it. */
  venues?: VenueExport[];
  /** Use the importing device's built-in Public login. */
  public_venue?: true;
}

/** Flatten a daemon `NetworkConfigFull` into the shareable envelope —
 *  strips the local `id` and the urls-array nesting. */
export function exportNetworkSettings(cfg: NetworkConfigFull, venues: Venue[] = []): NetworkSettingsExport {
  return {
    kind: NETWORK_SETTINGS_KIND,
    version: NETWORK_SETTINGS_VERSION,
    network_id: cfg.network_id,
    ...(cfg.label ? { label: cfg.label } : {}),
    signaling_servers: cfg.signaling?.servers ?? [],
    stun_servers: (cfg.stun_servers ?? []).flatMap((s) => s.urls),
    turn_servers: (cfg.turn_servers ?? []).map((t) => ({
      url: t.urls[0] ?? "",
      ...(t.username ? { username: t.username } : {}),
      ...(t.credential ? { credential: t.credential } : {}),
    })),
    ...(venues.length ? { venues: venues.map(exportVenue) } : {}),
  };
}

/** Export exactly the invitation. Never look up a matching local mesh, which
 * could have private servers or credentials the sender chose to omit. */
export function exportMeshCard(card: MeshCard): NetworkSettingsExport {
  const custom: Venue[] = [];
  const venues = card.venues.map(v => {
    if (v === "public") return {...publicVenue(),turn:[]};
    // Pick fields explicitly. An extension in a Chat payload cannot turn a
    // static snapshot into a remote configuration URL on a later import.
    const {label,signaling,stun,turn} = v;
    const snapshot = {id:"",label,signaling,stun,turn};
    custom.push(snapshot);
    return snapshot;
  });
  const cfg = buildNetworkConfig({networkId:card.mesh,...unionServers(venues)});
  const env = exportNetworkSettings(cfg,custom);
  if (card.venues.includes("public")) env.public_venue = true;
  return env;
}

/** Recreate the venues an imported mesh brought with it — remote ones come
 *  back pointing at their url (servers fetched separately), static ones with
 *  their servers inline. Empty when the file predates venue-aware exports. */
export function venuesFromEnvelope(env: NetworkSettingsExport): Venue[] {
  return (env.venues ?? []).filter(isVenueExport).map(venueFromExport);
}

/** Cheap shape check: does this parsed value carry a marker we accept and a
 *  network id? Field-level cleanup happens in `coerce`. */
export function isNetworkSettingsExport(raw: unknown): raw is NetworkSettingsExport {
  if (!raw || typeof raw !== "object") return false;
  const obj = raw as Record<string, unknown>;
  return typeof obj.kind === "string" && ACCEPTED_KINDS.has(obj.kind) && typeof obj.network_id === "string";
}

/** Parse a JSON string into an envelope, or null when it isn't JSON, isn't
 *  an object, or doesn't carry a marker we accept. Tolerant of malformed
 *  individual entries — "import a JSON" shouldn't fail over one bad URL. */
export function tryParseNetworkSettings(text: string): NetworkSettingsExport | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isNetworkSettingsExport(parsed)) return null;
  return coerce(parsed);
}

function coerce(raw: NetworkSettingsExport): NetworkSettingsExport {
  const strings = (v: unknown): string[] =>
    Array.isArray(v) ? v.filter((s): s is string => typeof s === "string") : [];
  const turn: EnvelopeTurn[] = Array.isArray(raw.turn_servers)
    ? raw.turn_servers
        .filter((t): t is EnvelopeTurn => !!t && typeof t === "object" && typeof t.url === "string")
        .map((t) => ({
          url: t.url,
          ...(typeof t.username === "string" && t.username ? { username: t.username } : {}),
          ...(typeof t.credential === "string" && t.credential ? { credential: t.credential } : {}),
        }))
    : [];
  return {
    kind: NETWORK_SETTINGS_KIND,
    version: NETWORK_SETTINGS_VERSION,
    network_id: String(raw.network_id ?? ""),
    ...(raw.public_venue === true ? {public_venue:true} : {}),
    ...(typeof raw.label === "string" && raw.label ? { label: raw.label } : {}),
    signaling_servers: strings(raw.signaling_servers),
    stun_servers: strings(raw.stun_servers),
    turn_servers: turn,
    ...(Array.isArray(raw.venues) ? { venues: raw.venues.filter(isVenueExport) } : {}),
  };
}

/** Turn an imported envelope into the `mesh_network_add` payload, reusing the
 *  same builder Create/Join use — but with the file's servers instead of the
 *  defaults. Empty server lists fall back to the daemon's own defaults. */
export function networkAddPayloadFromEnvelope(
  env: NetworkSettingsExport,
  label?: string,
): ReturnType<typeof buildNetworkConfig> {
  const identity = { networkId: env.network_id, label: label ?? env.label };
  // A name-only invitation has no destination-specific settings. A new
  // browser needs explicit defaults just as it does for a typed mesh name.
  if (!env.signaling_servers.length && !env.stun_servers.length && !env.turn_servers.length)
    return buildNetworkConfig(identity);
  const defaults = env.public_venue ? publicVenue() : undefined;
  return buildNetworkConfig({
    ...identity,
    signaling: env.signaling_servers,
    stun: env.stun_servers,
    turn: [...env.turn_servers,...(defaults?.turn.filter(t=>!env.turn_servers.some(entry=>entry.url===t.url)) ?? [])],
  });
}

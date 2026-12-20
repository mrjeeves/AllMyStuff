/** A managed destination is a specific route to a signer, never a display name.
 * The same fleet may be reachable through several independent links. */
export interface Contact { name: string; peer: string; fleet: string }
export interface Link { id: string; contact: Contact; include: boolean; pin?: {manager:boolean; epoch?:string | null}; moving?: {target:string}; device_access?: boolean; bridge?: "on" | "off" | "deleted" }
export interface Destination {
  gateway: string;
  route: Link[];
}
export interface ClaimOptions {
  home: Contact;
  destinations: Link[];
  available: string[];
  unavailable?: string | null;
}
export interface Choice extends Destination {
  ready: boolean;
  available: string[];
  error?: string;
}

export function routeKey(d: Destination): string {
  return JSON.stringify([d.gateway, ...d.route.map(l => [l.id, l.contact.peer, l.contact.fleet])]);
}

export function endpoint(d: Destination): Contact {
  const last = d.route.at(-1);
  if (!last) throw new Error("Choose a managed fleet.");
  return last.contact;
}

export function fleetLabel(name: string): string {
  const owner = name.trim();
  if (!owner) return "Unnamed fleet";
  return /\bfleet$/i.test(owner) ? owner : owner + "’s fleet";
}

export function managedRequest(d: Destination, task: { op: "claim_options" }
  | { op: "claim"; device: string } | { op: "claim_by_id"; code: string }) {
  const destination = endpoint(d).fleet;
  if (!destination || !d.gateway || !d.route.every(link => link.id)) throw new Error("Select the fleet again.");
  return { kind: "manage", gateway: d.gateway, route: d.route.map(l => l.id),
    task: task.op === "claim_options" ? task : { ...task, destination } };
}

// Expand only an explicitly visited path. Don't walk the whole delegation graph.
export function nextDestinations(parent: Destination, page: Pick<ClaimOptions, "home" | "destinations">): Destination[] {
  if (parent.route.length) verifySigner(parent, page.home);
  if (parent.route.length >= 5) return [];
  return page.destinations.filter(link => !parent.route.some(step => step.contact.fleet === link.contact.fleet))
    .map(link => ({ gateway: parent.gateway, route: [...parent.route, link] }));
}

export function verifySigner(d: Destination, contact: Contact) {
  if (endpoint(d).fleet !== contact.fleet || endpoint(d).peer !== contact.peer)
    throw new Error("The signing device changed. Refresh and select the fleet again.");
}

export function confirmedDestination(d: Destination, page: ClaimOptions): Choice {
  verifySigner(d, page.home);
  const route = [...d.route.slice(0, -1), { ...d.route[d.route.length - 1], contact: page.home }];
  return { gateway: d.gateway, route, ready: !page.unavailable, available: page.available, error: page.unavailable ?? undefined };
}

// Look up control rights only for fleets in the graph. Never use display names
// or send a request to a peer supplied by an untrusted device advertisement.
export function visibleDestination(d: Destination, groups: { key: string; ids: string[] }[]) {
  const { fleet, peer } = endpoint(d);
  return groups.some(g => g.key.startsWith("fleet:id:") ? g.key === "fleet:id:" + fleet
    : g.key !== "mine" && g.key !== "unknown" && g.ids.includes(peer));
}

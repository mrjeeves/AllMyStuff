import type { MeshPolicy, MeshRequest, MeshSigner } from "../mesh-approval";
import { signFleetChange, type PreparedFleetChange } from "./fleet-signing";
import { restoreBrowserFleet } from "./restore-fleet";
import { claimFor, phoneId, phonePin, readInvite, type PhoneRequest, type PhoneReview } from "../phone-setup";
import { createClaims, matchingOffer, ownershipChannel as control, type ClaimSource, type ClaimTarget, type MeshOffer } from "./browser-claims";
import type { NetworkConfigFull, OwnedRoster } from "../types";
import { MYOWNMESH_SIGNALING } from "../tauri";
import { useIdentityStore } from "./browser-identity.mjs";
import { sealFleet, openFleet, type ProtectedFleet } from "./credential-vault";
import {
  browserMeshConfig, joinBrowserMesh, type BrowserDevice, type BrowserIdentity, type BrowserIdentityInfo,
  type BrowserMeshAddress, type BrowserMeshSession,
} from "./index.mjs";


const canonical = (id: string) => id.split("-")[0];
type Role = "owner" | "controller" | "member" | "limited";
type Proof = { transitions: unknown[]; member_log: unknown[] };
export type Verdict = { proof: Proof; roles: Record<string, Role>; removed: string[]; topology?: OwnedRoster["topology"] };
type Identity = BrowserIdentity & BrowserIdentityInfo & { capabilities?: BrowserDevice["capabilities"] };
export type Credential = { revision?: string; owner: string; key?: string; name?: string; venue?: string; code?: string; proof?: Proof; labels?: Record<string, string> };
type RosterFrame = { kind: string; transitions?: unknown[]; member_log?: unknown[]; entries?: { device_id: string; label: string }[] };

export interface FleetBindings {
  connectNumber(device: string): string;
  chatProof(peer:string, key?:string): string;
  chatRelay(key:string, helper:string, signature:string): string;
  claimCode(bytes: Uint8Array): string | undefined;
  claimNetwork(code: string): string;
  network(key: string): string;
  displayId(key: string): string;
  prepare(network: string, signer: string, previous: string | undefined, action: string, target: string,
    at: number): PreparedFleetChange | undefined;
  message(kind: string, owner: string, key: string, name: string, venue?: string): string | undefined;
  verify(network: string, owner: string, known: string | undefined, received: string): string | undefined;
}

export interface BrowserFleetStatus {
  code?: string;
  phonePin?: string;
  phoneNumber?: string;
  approvedNumber?: string;
  until?: number;
  joining: boolean;
  progress?: string;
  publicClaims?: boolean;
  meshOffer?: MeshOffer;
  offering?: boolean;
  error?: string;
}

function addressFor(network: string, rawVenue?: string) {
  const venue = rawVenue ? JSON.parse(rawVenue) as NetworkConfigFull : undefined;
  const servers = venue?.signaling?.servers?.filter(server => /^wss?:\/\//i.test(server));
  const relays = [...new Set(servers?.map(server => browserMeshConfig(network, server).relay))];
  const config = browserMeshConfig(network, relays[0] ?? MYOWNMESH_SIGNALING);
  const ice: RTCIceServer[] = [
    ...(venue?.stun_servers ?? []),
    ...(venue?.turn_servers ?? []).map(server => ({
      urls: server.urls, username: server.username ?? undefined, credential: server.credential ?? undefined,
    })),
  ];
  return { ...config, publicFallback: venue?.signaling?.public_fallback, denylist: venue?.signaling?.denylist,
    relays: relays.length ? relays : [config.relay], iceServers: venue?.stun_servers || venue?.turn_servers ? ice : config.iceServers };
}

export async function createBrowserFleet(identity: Identity, protocol: FleetBindings, events: {
  authorize?(target:string,action:import("../owner-security").Operation,current:string,mesh?:MeshRequest):Promise<void|import("../owner-security").Proof>;
  confirmTab?(): boolean;
  ready?(ready: boolean): void;
  latency?(peer: string, ms: number): void;
  status(value: BrowserFleetStatus): void;
  devices(roster: OwnedRoster | null, address: BrowserMeshAddress | undefined, peers: BrowserDevice[], meshId: string, pending: Pick<BrowserDevice, "id" | "name">[], fleetId?:string): void;
  profile(value: Pick<BrowserIdentity, "owner" | "fleetId" | "fleetName" | "chatFleet">, home?:string): void;
  channel(peer: string, channel: string, data: unknown, link: BrowserMeshSession): void;
}) {
  const storageKey = ["browser-fleet", identity.id];
  const stored = await useIdentityStore("readonly", store => store.get(storageKey)) as Credential | ProtectedFleet | undefined;
  let credential = stored && await openFleet(identity.id, stored);
  let proof: Verdict | undefined;
  let fleetId = credential?.key ? protocol.displayId(credential.key) : undefined;
  let claimLink: BrowserMeshSession | undefined;
  // A LAN offer is scoped to a single discovery session. No remote ID
  // or public advertisement is created and a queued claim cannot reuse it.
  // Setup publishes only on the chosen mesh. It doesn't create a claim-code link.
  let meshOffer: MeshOffer | undefined;
  let fleetLink: BrowserMeshSession | undefined;
  let currentAddress: BrowserMeshAddress | undefined;
  let peers: BrowserDevice[] = [];
  let claimCode: string | undefined;
  let phone: { owner: string; pin?: string; until: number; byNumber?: boolean } | undefined;
  // Public visibility is opt-in per offer. The code alone never exposes
  // this browser for adoption to every peer on all its ordinary meshes.
  let publicClaims = false;
  let claimUntil = 0;
  let claimTimer: ReturnType<typeof setTimeout> | undefined;
  let round = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  let reconnectDelay = 2000;
  let revision = 0;
  let progress: string | undefined;
  let serial = Promise.resolve();
  let rosterTimer: ReturnType<typeof setTimeout> | undefined;
  const lastRosterRequest = new Map<string, number>();

  // UI commands need the rejection. A failed command must not poison the
  // serial queue used by incoming claims and signed roster updates.
  function command(work: () => Promise<void>) {
    const result = serial.then(work);
    serial = result.catch(() => {});
    return result;
  }

  function serialize(work: () => Promise<void>) {
    return command(work).catch(error => {
      events.status({ ...status(),
        error: error instanceof Error ? error.message : String(error) });
    });
  }

  // Keep the last committed revision separate from the active proof. An
  // authenticated removal cannot leave access in place after an I/O failure.
  let persisted = credential;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let retryDelay = 1000;
  let storageWarning: string | undefined;
  let stopped = false;
  class StaleFleet extends Error {}

  async function persist(next: Credential | undefined) {
    // Compare within the write transaction. Two tabs must never silently
    // replace one another's founder credentials or signed membership log.
    let stale = false;
    const sealed = next && await sealFleet(identity.id, next);
    try {
      await useIdentityStore("readwrite", store => {
        const request = store.get(storageKey);
        request.onsuccess = () => {
          const current: Credential | ProtectedFleet | undefined = request.result;
          if (!!current !== !!persisted || current?.revision !== persisted?.revision) {
            stale = true;
            store.transaction.abort();
          } else if (sealed) store.put(sealed, storageKey);
          else store.delete(storageKey);
        };
        return request;
      });
    } catch (error) {
      if (stale) throw new StaleFleet("Fleet settings changed in another tab. Reload this tab to continue.");
      throw error;
    }
    persisted = next;
    clearTimeout(retryTimer);
    retryTimer = undefined;
    storageWarning = undefined;
    retryDelay = 1000;
  }

  // Preserve the revision while protecting existing devices. A simultaneous
  // fleet edit in another tab wins the original revision check above.
  if (stored && !("format" in stored)) await persist(credential);

  function retryRemoval(error: unknown) {
    if (error instanceof StaleFleet) {
      // Never overwrite newer state from a different tab.
      clearTimeout(retryTimer);
      retryTimer = undefined;
      storageWarning = error.message;
      return;
    }
    storageWarning = "Fleet access changed. Keep this tab open while the browser retries saving it.";
    if (stopped || retryTimer !== undefined) return;
    retryTimer = setTimeout(() => void serialize(async () => {
      retryTimer = undefined;
      if (stopped || !storageWarning || credential === persisted) return;
      // Read the latest state inside the same queue as claims and removals.
      // A later successful edit supersedes a failed write, including a rejoin.
      try { await persist(credential); }
      catch (reason) { retryRemoval(reason); }
      events.status(status());
    }), retryDelay);
    retryDelay = Math.min(retryDelay * 2, 30_000);
  }

  async function save(value: Credential | undefined, removal = false) {
    const next = value && { ...value, revision: crypto.randomUUID() };
    try { await persist(next); }
    catch (error) {
      if (!removal) throw error;
      retryRemoval(error);
    }
    if (next?.key !== credential?.key) fleetId = next?.key ? protocol.displayId(next.key) : undefined;
    credential = next;
  }

  function isOwner() {
    return credential?.owner === identity.id && proof?.roles[identity.id] === "owner";
  }

  function message(kind: string, owner = identity.displayId) {
    const handoff = kind === "fleet_key";
    const raw = protocol.message(kind, owner, handoff ? credential!.key! : "",
      handoff ? credential?.name ?? "" : "", handoff ? credential?.venue : undefined);
    if (!raw) throw new Error("Could not prepare the fleet message.");
    return JSON.parse(raw);
  }

  async function sign(key: string, previous: Proof | undefined, action: "found" | "admit" | "remove" | "promote" | "demote", target = "") {
    const network = protocol.network(key);
    const change = protocol.prepare(network, identity.id, previous && JSON.stringify(previous),
      action, target, Math.floor(Date.now() / 1000));
    const encoded = await signFleetChange(identity.privateKey, change);
    if (!encoded) throw new Error("The signed fleet change did not verify.");
    return JSON.parse(encoded) as Verdict;
  }

  function cleanName(raw: string) {
    const name = raw.trim();
    if (!name || Array.from(name).length > 120) throw new Error("Enter an owner name between 1 and 120 characters.");
    return name;
  }

  function checkCanClaim() {
    if (claimLink || meshOffer) throw new Error("Stop offering this device before claiming another device.");
    // Before the signed roster arrives, the saved claimer is only a bootstrap
    // peer. It cannot give this browser authority to admit a new device.
    if (credential && (!inFleet() || !isAuthority(identity.id))) {
      throw new Error("Use an owner or manager device to add devices to this fleet.");
    }
  }

  function memberLabel(peer: string, label?: string) {
    return label?.trim().slice(0, 96) || peer.slice(0, 12);
  }

  async function found(name: string, first?: ClaimTarget) {
    checkCanClaim();
    if (credential) throw new Error("This browser is already in a fleet.");
    const key = Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, "0")).join("");
    const genesis = await sign(key, undefined, "found");
    // Nothing is advertised or sent until the founder, first member and
    // signed log have committed together in one IndexedDB transaction.
    const next = first ? await sign(key, genesis.proof, "admit", first.peer) : genesis;
    const labels = first ? { [first.peer]: memberLabel(first.peer, first.label) } : undefined;
    await save({ owner: identity.id, name, key, proof: next.proof, labels });
    proof = next;
    revision++;
    connectFleet();
  }

  function sendRoster(peer: string) {
    if (!proof || !inFleet() || !allowed(peer)) return;
    const entries = Object.entries(proof.roles).map(([device_id, role]) => ({
      device_id, role, approved_at: 0, granted_by: credential!.owner,
      label: device_id === identity.id ? identity.name : credential?.labels?.[device_id] ?? device_id.slice(0, 12),
    }));
    fleetLink?.sendMeshFrame(peer, { kind: "roster_entries", entries, ...proof.proof });
  }

  async function memberChange(peer: string, action: "admit" | "remove" | "promote" | "demote" | "depart", label?: string) {
    if (action === "admit") checkCanClaim();
    else if (!inFleet() || !isAuthority(identity.id) || proof?.roles[peer] === "owner") {
      throw new Error("Only owners and managers can manage members and other managers.");
    }
    if (!credential?.key || !proof || peer === identity.id) throw new Error("Invalid fleet change.");
    const before=proof;
    const prior = action === "depart" && proof.roles[peer] === "controller"
      ? await sign(credential.key, proof.proof, "demote", peer) : proof;
    const change = action === "depart" ? "remove" : action;
    const edit=protocol.prepare(protocol.network(credential.key),identity.id,JSON.stringify(prior.proof),
      change,peer,Math.floor(Date.now()/1000));
    if(!edit)throw Error("Refresh the fleet before changing this device.");
    try {
      const raw=edit.approval_request?.();
      const mesh:MeshRequest|undefined=raw?JSON.parse(raw):undefined;
      if(action!=="depart"){
        const proofAnswer=await events.authorize?.(peer,action==="promote"?"controller":action==="demote"?"member":action,proof.roles[peer]??"new",mesh);
        if(mesh&&mesh.mode!=="allow"&&(!proofAnswer?.mesh_signature||!edit.attach_approval?.(JSON.stringify({signer:proofAnswer.signer,signature:proofAnswer.mesh_signature}))))
          throw Error("Wait for the signed fleet policy to sync.");
      }
      if(before!==proof||!credential?.key)throw Error("Fleet changed. Review the request again.");
    }catch(e){edit.free();throw e;}
    const encoded=await signFleetChange(identity.privateKey,edit);
    if(!encoded)throw Error("The signed fleet change did not verify.");
    const next=JSON.parse(encoded) as Verdict;
    const labels = { ...credential.labels };
    if (change === "remove") delete labels[peer];
    else if (change === "admit") labels[peer] = memberLabel(peer, label);
    await save({ ...credential, labels, proof: next.proof }, action === "depart");
    // Deliver the signed removal before pruning the departing peer's link.
    proof = next;
    revision++;
    if (change === "remove") {
      fleetLink?.sendMeshFrame(peer, { kind: "roster_entries", entries: [], ...proof.proof });
      fleetLink?.sendChannel(peer, control, message("release"));
      fleetLink?.prunePeers(allowed);
    }
    for (const device of peers) sendRoster(device.id);
    publish();
  }

  const claims = createClaims(identity, {
    connect: (network, events) => joinBrowserMesh(browserMeshConfig(network, MYOWNMESH_SIGNALING), identity, events),
    network: protocol.claimNetwork,
    message: () => message("claim"),
    progress(value) { progress = value; publish(); },
    accept: target => command(async () => {
      try {
        checkCanClaim();
        if (!credential) await found("", target);
        else if (!proof?.roles[target.peer]) await memberChange(target.peer, "admit", target.label);
      } catch (error) {
        // The peer has recorded us as its owner. Undo that reservation
        // when local signing or durable storage fails before admission.
        target.send(message("release"));
        throw error;
      }
      if (!target.send(message("fleet_key"))) {
        throw new Error("The device was admitted but disconnected before receiving the fleet key. Reconnect it and retry.");
      }
    }),
  });

  async function updateFleet(change: { name: string } | { venue: string }) {
    if (!isOwner() || !credential) throw new Error("Only the fleet owner can change these settings.");
    await save({ ...credential, ...change });
    revision++;
    for (const peer of peers) {
      if (allowed(peer.id)) fleetLink?.sendChannel(peer.id, control, message("fleet_key"));
    }
    // Hand the new servers to authorized members over the existing link.
    if ("venue" in change) refreshFleetVenues();
    else publish();
  }

  function inFleet() {
    return !!proof?.roles[identity.id];
  }

  function status(): BrowserFleetStatus {
    return { error: storageWarning, offering: !credential && !!(claimCode || meshOffer),
      meshOffer: !credential ? meshOffer : undefined, code: !credential && !phone ? claimCode : undefined,
      approvedNumber: !credential && phone?.byNumber ? protocol.connectNumber(phone.owner) : undefined,
      phoneNumber: !credential && phone && !phone.pin && !phone.byNumber ? protocol.connectNumber(identity.id) : undefined,
      phonePin: !credential ? phone?.pin : undefined, until: !credential && claimLink ? claimUntil : undefined,
      publicClaims: publicClaims && !credential,
      progress, joining: !!credential && !inFleet() };
  }

  // Only signed membership may populate ordinary and fleet presence.
  // Support and claim sessions use a separate identity without these fields.
  function fleetProfile() {
    return {
      owner: inFleet() && !isOwner() ? credential?.owner : undefined,
      fleetName: inFleet() ? credential?.name : undefined,
      fleetId: inFleet() ? fleetId : undefined,
    };
  }

  let certificate: {scope?:string; proof:NonNullable<BrowserIdentity["chatFleet"]>} | undefined;
  function publish() {
    const profile = fleetProfile();
    fleetLink?.setProfile(profile);
    if (!certificate || certificate.scope !== profile.fleetId) {
      // The secret never leaves this module except to derive its public proof in WASM.
      certificate={scope:profile.fleetId,proof:JSON.parse(protocol.chatProof(identity.id, inFleet() ? credential?.key : undefined))};
    }
    events.profile({...profile,chatFleet:certificate.proof},currentAddress?.mesh);
    const roster: OwnedRoster | null = inFleet() && proof && credential
      ? {
          key: "", in_fleet: true, is_owner: isOwner(), name: credential.name || "",
          version: revision, network_id: currentAddress?.mesh, topology: proof.topology,
          members: Object.entries(proof.roles).map(([device, role]) => ({
            device, role, label: device === identity.id ? identity.name : credential?.labels?.[device] || device.slice(0, 10) + "…",
          })),
        }
      : null;
    // Unverified sightings belong only in the directory. They must never
    // reach application routes or the authorized Fleetfiles peer list.
    const members = roster ? peers.filter(peer => !!proof?.roles[peer.id]) : [];
    if (roster) {
      roster.link_protection = {};
      for (const {id, dataProtection} of members) {
        if (dataProtection === "hybrid_tls") roster.link_protection[id] = "hybrid_tls";
        if (dataProtection === "classical") roster.link_protection[id] = "classical_dtls";
      }
    }
    const pending = roster ? peers.filter(peer => !allowed(peer.id) && !proof?.removed.includes(canonical(peer.id)))
      .map(({ id, name }) => ({ id, name })) : [];
    events.devices(roster, currentAddress, members, certificate.proof.key, pending, roster ? fleetId : undefined);
    events.status(status());
  }

  function closeClaim() {
    clearTimeout(claimTimer);
    claimCode = undefined;
    phone = undefined;
    meshOffer = undefined;
    publicClaims = false;
    const link = claimLink;
    claimLink = undefined;
    link?.close();
  }

  function closeFleet() {
    clearTimeout(rosterTimer);
    clearTimeout(reconnectTimer);
    round += 1;
    const link = fleetLink;
    fleetLink = undefined;
    link?.close();
    lastRosterRequest.clear();
    peers = [];
    currentAddress = undefined;
    events.ready?.(false);
  }

  async function clear(reason: "leave" | "revoked" | "expired") {
    const leaving = reason === "leave" && credential && !isOwner();
    const owner = credential?.owner;
    const authorities = Object.keys(proof?.roles ?? {}).filter(peer => peer !== identity.id && isAuthority(peer));
    const departed = leaving ? message("fleet_departed") : undefined;
    await save(undefined, reason === "revoked");
    // Send only after commit, with both transports still available.
    try {
      if (departed && owner) {
        for (const peer of authorities) fleetLink?.sendChannel(peer, control, departed);
        claimLink?.sendChannel(owner, control, departed);
      }
    } finally {
      proof = undefined;
      closeClaim();
      closeFleet();
      publish();
    }
  }

  function allowed(peer: string) {
    return inFleet() ? !!proof?.roles[canonical(peer)] : credential?.owner === canonical(peer);
  }

  // A returning evictee may authenticate solely to receive the same
  // signed denial as in MyOwnMesh. It never enters the active roster.
  function denial(peer: string) {
    if (!isOwner() || !proof?.removed.includes(peer)) return undefined;
    return { kind: "deny", reason: "evicted", ...proof.proof };
  }

  function isAuthority(peer: string) {
    if (!inFleet()) return credential?.owner === peer;
    const role = proof?.roles[peer];
    return role === "owner" || role === "controller";
  }

  // The first signed roster can race establishment of the control channel.
  // Keep the verified session intact and retry only while admission is pending.
  function checkRoster() {
    clearTimeout(rosterTimer);
    if (stopped || !credential?.key) return;
    if (!fleetLink) return;
    for (const peer of peers) requestRoster(peer.id);
    if (!proof) rosterTimer = setTimeout(checkRoster, 3000);
  }

  function requestRoster(peer: string) {
    if (!isAuthority(peer)) return;
    const now = Date.now();
    if (now - (lastRosterRequest.get(peer) ?? 0) < 1000) return;
    if (fleetLink?.sendMeshFrame(peer, { kind: "roster_request", include_all: true })) lastRosterRequest.set(peer, now);
  }

  async function applyProof(peer: string, frame: RosterFrame, generation: number) {
    const recorded = credential;
    if (generation !== round || !recorded?.key || !currentAddress || !isAuthority(peer) || !Array.isArray(frame.transitions)) return;
    const verified = protocol.verify(currentAddress.mesh, recorded.owner, proof ? JSON.stringify(proof.proof) : undefined, JSON.stringify(frame));
    if (!verified) return;
    const next: Verdict = JSON.parse(verified);
    if (!next.roles[identity.id]) {
      if (proof || next.removed.includes(identity.id)) await clear("revoked");
      return;
    }
    const labels = { ...recorded.labels };
    for (const entry of frame.entries ?? []) {
      if (typeof entry?.device_id !== "string" || typeof entry.label !== "string") continue;
      const id = canonical(entry.device_id);
      if (next.roles[id] && entry.label.trim()) labels[id] = entry.label.trim().slice(0, 96);
    }
    if (JSON.stringify(recorded.proof) !== JSON.stringify(next.proof) || JSON.stringify(recorded.labels) !== JSON.stringify(labels)) {
      const revoked = !!proof && Object.keys(proof.roles).some(id => !next.roles[id]);
      await save({ ...recorded, code: undefined, proof: next.proof, labels }, revoked);
    }
    proof = next;
    clearTimeout(rosterTimer);
    revision += 1;
    closeClaim();
    // publish() re-advertises the profile and endpoints after the first signed roster.
    fleetLink?.prunePeers(allowed);
    publish();
  }

  function refreshFleetVenues() {
    if (!credential?.key) return;
    const address = addressFor(protocol.network(credential.key), credential.venue);
    if (!fleetLink || currentAddress?.mesh !== address.mesh) return connectFleet();
    currentAddress = address;
    fleetLink.setVenues(address);
    publish();
  }

  function connectFleet() {
    if (!credential?.key) return;
    const address = addressFor(protocol.network(credential.key), credential.venue);
    closeFleet();
    const generation = round;
    currentAddress = address;
    const local = { ...identity, ...fleetProfile() };
    // Keep the mesh and its WASM retry state alive across venue loss.
    // Only initialization failures should fall through to the outer retry.
    let retrying = false;
    fleetLink = joinBrowserMesh(address, local, {
      onReady(value) { if (generation === round) events.ready?.(value); },
      onRetry(detail) {
        if (generation !== round || retrying) return;
        retrying = true;
        events.status({ ...status(), error: detail + " Retrying…" });
      },
      onLatency: events.latency,
      onStatus(phase, detail) {
        if (generation !== round) return;
        if (phase === "joined") {
          reconnectDelay = 2000;
          if (retrying) { retrying = false; events.status(status()); }
          return;
        }
        if (phase !== "idle") return;
        fleetLink = undefined;
        peers = [];
        publish();
        events.status({ joining: !inFleet(), error: detail });
        if (credential?.key) {
          reconnectTimer = setTimeout(connectFleet, reconnectDelay);
          reconnectDelay = Math.min(reconnectDelay * 2, 30_000);
        }
      },
      onDevices(devices) {
        if (generation !== round) return;
        const known = new Set(peers.map(peer => peer.id));
        peers = devices;
        if (inFleet() && isAuthority(identity.id)) {
          for (const peer of devices) if (!known.has(peer.id) && allowed(peer.id)) {
            sendRoster(peer.id);
            if (isOwner()) fleetLink?.sendChannel(peer.id, control, message("fleet_key"));
          }
        }
        if (!proof) checkRoster();
        publish();
      },
      onMeshFrame(peer, frame) {
        if (generation !== round || !allowed(peer)) return;
        if (frame.kind === "network_state" || frame.kind === "roster_summary") requestRoster(peer);
        else if (frame.kind === "roster_entries" || frame.kind === "deny" && Array.isArray(frame.transitions)) {
          void serialize(() => applyProof(peer, frame as RosterFrame, generation));
        } else if (frame.kind === "roster_request" && inFleet() && proof) {
          sendRoster(peer);
        }
      },
      onChannel(peer, channel, data) {
        if (generation !== round || !allowed(peer)) return;
        if (fleetLink && !receiveOwnership(peer, channel, data) && inFleet()) events.channel(peer, channel, data, fleetLink);
      },
    }, { allowPeer: peer => allowed(peer) || !!denial(peer), denial });
    publish();
  }

  function receiveOwnership(peer: string, channel: string, value: unknown, reply?: (message: unknown) => boolean,
    source: ClaimSource = "mesh") {
    if (channel !== control || typeof value !== "object" || !value) return false;
    const frame = value as { t?: string; kind?: string; owner?: string; key?: string; name?: string; venue?: string };
    if (frame.t !== "ownership") return false;
    if (frame.kind === "claimed" || frame.kind === "declined") {
      claims.receive(peer, channel, value);
      return true;
    }
    const currentOffer = () => matchingOffer(source, claimUntil, undefined, claimLink, publicClaims, meshOffer);
    const offer = currentOffer();
    void serialize(async () => {
      if (frame.kind === "claim" && reply && offer && offer === currentOffer() &&
          typeof frame.owner === "string" && canonical(frame.owner) === peer) {
        if (!credential) {
          try { await save({ owner: peer, code: claimCode }); }
          catch (error) {
            reply(message("declined"));
            throw error;
          }
          claimLink?.setProfile({ claimable: false, owner: peer });
          publish();
        }
        if (credential?.owner === peer && !inFleet()) {
          reply(message("claimed", frame.owner));
        }
      } else if (frame.kind === "fleet_departed" && isOwner() && peer !== identity.id && proof?.roles[peer]) {
        await memberChange(peer, "depart");
      } else if (frame.kind === "fleet_key" && credential?.owner === peer && isAuthority(peer) &&
          (!inFleet() || proof?.roles[peer] === "owner") &&
          typeof frame.key === "string" && /^[a-f0-9]{64}$/.test(frame.key)) {
        if (credential.key && credential.key !== frame.key) return;
        const venue = typeof frame.venue === "string" && frame.venue.length <= 16_384 ? frame.venue : credential.venue;
        addressFor(protocol.network(frame.key), venue);
        const rejoin = !fleetLink || credential.venue !== venue;
        await save({ ...credential, key: frame.key, venue, name: typeof frame.name === "string" ? frame.name.slice(0, 120) : "" });
        if (rejoin) refreshFleetVenues();
        else publish();
      } else if (frame.kind === "release" && credential?.owner === peer && isAuthority(peer)) {
        await clear("revoked");
      }
    });
    return true;
  }

  // Show a verified peer from this invitation before sending any ownership
  // message. The visible number is derived locally from its full peer key.
  let stopReview: (() => void) | undefined;
  async function reviewPhone(invite: string, changed: (request?: PhoneRequest) => void,
    failed: (reason: string) => void): Promise<PhoneReview> {
    const code = await claimFor(invite);
    const { owner, until } = readInvite(invite);
    checkCanClaim();
    if (stopped || owner !== identity.id || stopReview || claims.busy()) throw Error("Start a new phone invitation.");
    const destination = credential?.key;
    let active = true, approved = false;
    let request: PhoneRequest | undefined;
    const timer = setTimeout(close, until - Date.now());
    function close() {
      if (!active) return;
      active = false;
      clearTimeout(timer);
      stopReview = undefined;
      session.close();
    }
    const session = joinBrowserMesh(browserMeshConfig(protocol.claimNetwork(code), MYOWNMESH_SIGNALING), identity, {
      onStatus(phase, detail) {
        if (phase === "idle" && active && !approved) { close(); failed(detail); }
      },
      onDevices(devices) {
        if (!active || approved) return;
        const phones = devices.filter(p => p.app && !p.owner && p.id !== identity.id &&
          (p.presence as {claimable?:boolean} | undefined)?.claimable === true);
        if (phones.length > 1 || (request && phones[0]?.id !== request.id)) {
          close();
          failed("The phone changed or disconnected. Scan a new code.");
          return;
        }
        const phone = phones[0];
        if (!phone || request) return;
        request = { id:phone.id, name:phone.name || "Phone", number:protocol.connectNumber(phone.id) };
        changed(request);
      },
      onChannel(peer, channel, data) {
        if (active && approved && peer === request?.id) claims.receive(peer, channel, data);
      },
    });
    stopReview = close;
    return {
      number: protocol.connectNumber(owner), close,
      async approve(peer: string) {
        checkCanClaim();
        if (!active || approved || !request || request.id !== peer || !session.hasPeer(peer) ||
            destination !== credential?.key || Date.now() >= until) throw Error("Scan a fresh code on this PC.");
        approved = true;
        clearTimeout(timer);
        try {
          await claims.claim({peer, label:request.name, send:message=>active && session.sendChannel(peer,control,message)});
        } finally { close(); }
      }
    };
  }

  async function linkPhone(invite: string) {
    const { owner, until, legacy } = readInvite(invite);
    const pin = legacy ? phonePin() : undefined;
    const code = await claimFor(invite, pin);
    if (stopped || credential || Date.now() >= until || owner === identity.id ||
        !startClaim(code, { owner, until, pin })) {
      throw new Error("Setup changed. Stop the other setup or scan a new code.");
    }
  }

  function startClaim(code?: string, pairing?: typeof phone) {
    if (claimLink || meshOffer || claims.busy() || inFleet() || credential && !code) return;
    claimCode = code ?? protocol.claimCode(crypto.getRandomValues(new Uint8Array(16)));
    if (!claimCode) return;
    // Only the scanned PC may see this offer or send an ownership request.
    // An interrupted, already accepted claim resumes bound to its saved owner.
    const expected = pairing?.owner ?? credential?.owner;
    let sawPC = false;
    const session: BrowserMeshSession = joinBrowserMesh(browserMeshConfig(protocol.claimNetwork(claimCode), MYOWNMESH_SIGNALING),
      { ...identity, claimable: !credential, owner: credential?.owner }, {
        onStatus(phase, detail) {
          if (phase !== "idle" || session !== claimLink) return;
          closeClaim();
          events.status({ joining: !!credential && !inFleet(), error: detail });
        },
        onDevices(devices) {
          if (!pairing || pairing.pin || pairing.byNumber || session !== claimLink || credential) return;
          if (devices.some(device => device.id === expected)) { sawPC = true; return; }
          if (!sawPC) return;
          // A successful claim may be saving ownership while the PC leaves.
          void serialize(async () => {
            if (credential || session !== claimLink) return;
            closeClaim();
            events.status({ joining: false, error: "The PC closed the invitation or disconnected. Scan a new code." });
          });
        },
        onChannel(peer, channel, data) {
          if (session !== claimLink || (expected && peer !== expected)) return;
          receiveOwnership(peer, channel, data, message => session.sendChannel(peer, control, message), "code");
        },
      }, expected ? { allowPeer: id => id === expected } : undefined,
    );
    claimLink = session;
    phone = pairing;
    armOffer();
    return true;
  }

  function armOffer(meshKey?: string) {
    claimUntil = phone?.until ?? Date.now() + 5 * 60_000;
    if (meshKey) meshOffer = { key: meshKey, until: claimUntil };
    const timer = claimTimer = setTimeout(() => {
      void serialize(async () => {
        if (timer !== claimTimer || inFleet()) return;
        if (credential && !credential.key) await clear("expired");
        else { closeClaim(); publish(); }
      });
    }, Math.max(0, claimUntil - Date.now()));
    publish();
  }

  if (credential?.key) {
    if (credential.proof) {
      proof = await restoreBrowserFleet(credential, protocol, save);
    }
    connectFleet();
  }
  if (credential?.code && !inFleet()) startClaim(credential.code);
  publish();

  return {
    setOwnerPolicy: (policy:MeshPolicy,signer:MeshSigner)=>command(async()=>{
      if(!inFleet()||!proof||proof.roles[identity.id]!=="owner"||!credential?.key) throw Error("Use an owner device.");
      const before=proof;
      const edit=protocol.prepare(protocol.network(credential.key),identity.id,JSON.stringify(proof.proof),
        "policy",JSON.stringify(policy),Math.floor(Date.now()/1000));
      if(!edit)throw Error("Update your web app and reconnect to the fleet.");
      try{
        const raw=edit.approval_request?.();
        if(!raw)throw Error("Update your web app to protect the fleet.");
        const seal=await signer(JSON.parse(raw));
        if(proof!==before||!edit.attach_approval?.(JSON.stringify(seal)))throw Error("Fleet changed. Try again.");
      }catch(e){edit.free();throw e}
      const encoded=await signFleetChange(identity.privateKey,edit);
      if(!encoded||proof!==before)throw Error("The fleet policy did not verify.");
      const next=JSON.parse(encoded) as Verdict;
      await save({...credential,proof:next.proof});
      proof=next;
      revision++;
      for(const device of peers)sendRoster(device.id);
      publish();
    }),
    attestChat(author:string,signature:string) {
      if(inFleet() && proof?.roles[author] && credential?.key && signature)
        return protocol.chatRelay(credential.key,identity.id,signature);
      return undefined;
    },
    start: (name: string) => command(() => found(cleanName(name))),
    rename: (name: string) => command(() => updateFleet({ name: cleanName(name) })),
    setVenues: (config: NetworkConfigFull) => command(async () => {
      if (!credential?.key || config.network_id !== protocol.network(credential.key)) {
        throw new Error("The selected fleet has changed.");
      }
      const { signaling, stun_servers, turn_servers } = config;
      const venue = JSON.stringify({ signaling, stun_servers, turn_servers });
      if (!signaling?.servers?.length || venue.length > 16_384) throw new Error("Check the fleet’s venue servers.");
      addressFor(config.network_id, venue);
      await updateFleet({ venue });
    }),
    setManager: (peer: string, enabled: boolean) => command(() => memberChange(peer, enabled ? "promote" : "demote")),
    remove: (peer: string) => command(() => memberChange(peer, "remove")),
    claim(source: string | ClaimTarget, expected?: string) {
      checkCanClaim();
      return claims.claim(source, expected);
    },
    approveJoin(owner: string) {
      if (events.confirmTab?.() === false || stopped || credential || owner === identity.id ||
          !/^[a-z2-7]{52}$/.test(owner) || !startClaim(undefined,{owner,byNumber:true,until:Date.now()+90_000})) {
        throw Error("This device is no longer available to join a fleet.");
      }
      return phoneId(claimCode!);
    },
    cancelOutgoing: claims.cancel,
    reviewPhone,
    reviewingPhone: () => !!stopReview && !stopped && !claims.busy(),
    // Gate user-initiated offers, never interrupt an accepted claim resuming.
    async linkPhone(invite: string) {
      if (events.confirmTab?.() !== false) await linkPhone(invite);
    },
    startClaim() { if (events.confirmTab?.() !== false) startClaim(); },
    startMeshClaim(key: string) {
      if (events.confirmTab?.() === false) return;
      if (!key || meshOffer || claimLink || claims.busy() || credential) {
        throw new Error("Finish the current fleet action before publishing.");
      }
      armOffer(key);
    },
    setPublicClaims(on: boolean) {
      if (on && (phone || !claimLink || credential || Date.now() >= claimUntil)) {
        throw new Error("Choose Make claimable before sharing this offer.");
      }
      publicClaims = on;
      publish();
      return on;
    },
    cancelClaim() { if (!credential) { closeClaim(); publish(); } },
    leave: () => command(async () => {
      if (claims.busy()) throw new Error("Finish or cancel the current claim first.");
      if (isOwner() && proof && Object.keys(proof.roles).length > 1) {
        throw new Error("Remove the other devices before dissolving this fleet.");
      }
      if(isOwner() && proof){
        const before=proof;
        await events.authorize?.(identity.id,"dissolve","owner");
        if(before!==proof)throw Error("Fleet changed. Review the request again.");
      }
      await clear("leave");
    }),
    checkPresence() {
      if (stopped) return;
      if (!fleetLink && credential?.key) connectFleet();
      checkRoster();
      publish();
    },
    reconnect() {
      if (credential?.key) connectFleet();
      if (credential?.code && !inFleet()) startClaim(credential.code);
    },
    updateName(name: string) {
      identity.name = name;
      claimLink?.rename(name);
      fleetLink?.rename(name);
      publish();
    },
    // Transport membership remains bidirectional. Only the initiating
    // device needs ambient permission to control another device.
    mayControl(peer: string) {
      const role=proof?.roles[canonical(peer)];
      return inFleet() && (role==="owner" || role==="controller" || role==="member");
    },
    owns(peer: string) { return inFleet() && proof?.roles[identity.id]!=="limited" && !!proof?.roles[peer]; },
    reconnectPeer(peer: string) {
      return inFleet() && allowed(peer) && !!fleetLink?.reconnectPeer(peer);
    },
    probe(peer: string) {
      return inFleet() && allowed(peer) ? fleetLink?.probe(peer) : undefined;
    },
    mediaSession(peer: string) {
      return inFleet() && allowed(peer) && fleetLink?.hasPeer(peer) ? fleetLink : undefined;
    },
    send(peer: string, channel: string, value: unknown) {
      return inFleet() && allowed(peer) && (fleetLink?.sendChannel(peer, channel, value) ?? false);
    },
    receiveOwnership,
    close() { stopped = true; stopReview?.(); clearTimeout(retryTimer); claims.cancel(); closeFleet(); closeClaim(); },
  };
}

export type BrowserFleet = Awaited<ReturnType<typeof createBrowserFleet>>;

import type { joinBrowserMesh, BrowserDevice, BrowserIdentityInfo, BrowserMeshSession } from "./index.mjs";

export const ownershipChannel = "allmystuff/control/v1";
export type ClaimTarget = { local?: boolean; peer: string; label: string; send(message: unknown): boolean };
export type ClaimSource = "code" | "mesh" | "local" | { meshKey: string };
export type MeshOffer = { key: string; until: number };

// Return the identity of this particular offer, so a claim waiting in the
// storage queue cannot be matched against a replacement after cancellation.
export function matchingOffer(source: ClaimSource, until: number, local: symbol | undefined,
  remote: BrowserMeshSession | undefined, visibleOnMeshes: boolean, meshOffer?: MeshOffer) {
  if (Date.now() >= until) return undefined;
  // Bind authorization to the actual receiving session, never a peer-supplied name.
  if (meshOffer) return typeof source === "object" && source.meshKey === meshOffer.key ? meshOffer : undefined;
  if (source === "local") return local;
  return source === "code" || visibleOnMeshes ? remote : undefined;
}

type Pending = {
  target?: ClaimTarget;
  link?: BrowserMeshSession;
  timer?: ReturnType<typeof setTimeout>;
  deadline: number;
  accepting?: boolean;
  resolve(): void;
  reject(reason: Error): void;
};

// A remote claim ID is a temporary rendezvous. Keep it out of the user's
// saved meshes and rosters. As on desktop, a reply can return over another
// authenticated link, but only the exact peer we asked can complete a claim.
export function createClaims(identity: Pick<BrowserIdentityInfo, "id">, actions: {
  connect(network: string, events: Parameters<typeof joinBrowserMesh>[2]): BrowserMeshSession;
  network(code: string): string;
  message(): unknown;
  accept(target: ClaimTarget): Promise<void>;
  progress(message?: string): void;
}) {
  let pending: Pending | undefined;
  function finish(call: Pending, error?: Error) {
    if (pending !== call) return;
    pending = undefined;
    clearTimeout(call.timer);
    call.link?.close();
    actions.progress();
    if (error) call.reject(error);
    else call.resolve();
  }

  function arm(call: Pending, ms: number, message: string) {
    clearTimeout(call.timer);
    call.deadline = Date.now() + ms;
    call.timer = setTimeout(() => finish(call, new Error(message)), ms);
  }

  function ask(call: Pending, target: ClaimTarget) {
    if (pending !== call || call.target || Date.now() >= call.deadline) return;
    call.target = target;
    actions.progress("Waiting for " + target.label + " to confirm…");
    arm(call, 45_000, "The device did not confirm the claim. Check its claim mode and try again.");
    if (!target.send(actions.message())) finish(call, new Error("The device disconnected before the claim was sent."));
  }

  function receive(peer: string, channel: string, raw: unknown) {
    const call = pending;
    if (!call?.target || call.target.peer !== peer || call.accepting || channel !== ownershipChannel ||
        !raw || typeof raw !== "object" || Date.now() >= call.deadline) return;
    const frame = raw as { t?: string; kind?: string; owner?: string; reason?: string };
    if (frame.t !== "ownership") return;
    if (frame.kind === "declined") {
      finish(call, new Error(typeof frame.reason === "string" ? frame.reason.slice(0, 300) : "The device declined the claim."));
    } else if (frame.kind === "claimed" && typeof frame.owner === "string" && frame.owner.split("-")[0] === identity.id) {
      call.accepting = true;
      clearTimeout(call.timer);
      actions.progress("Signing the fleet roster…");
      void actions.accept(call.target).then(() => finish(call), reason =>
        finish(call, reason instanceof Error ? reason : new Error(String(reason))));
    }
  }

  function claim(source: string | ClaimTarget, expected?: string) {
    if (pending) throw new Error("There is already a claim in progress.");
    const network = typeof source === "string" ? actions.network(source) : "";
    if (typeof source === "string" && !/^amsclaim-[a-z2-7]{26}$/.test(network)) {
      throw new Error("Enter the 26-character remote claim ID shown on the other device.");
    }
    return new Promise<void>((resolve, reject) => {
      const call: Pending = { resolve, reject, deadline: Infinity };
      pending = call;
      try {
        if (typeof source !== "string") return ask(call, source);
        actions.progress(expected ? "Adding the approved device…" : "Looking for a device on that claim ID…");
        arm(call, 75_000, expected ? "The approved device did not connect. Try a new request." : "No claimable device answered. Check the ID and make sure the other device is still offering it.");
        call.link = actions.connect(network, {
          onStatus(phase, detail) {
            if (phase === "idle" && !call.accepting) finish(call, new Error(detail || "The claim connection closed."));
          },
          onDevices(devices: BrowserDevice[]) {
            if (pending !== call || call.target) return;
            const device = devices.find(peer => (!expected || peer.id === expected) && peer.id !== identity.id && peer.app && !peer.owner &&
              (peer.presence as { claimable?: boolean } | undefined)?.claimable === true);
            if (device) ask(call, { peer: device.id, label: device.name || "device",
              send: message => !!call.link?.sendChannel(device.id, ownershipChannel, message) });
          },
          onChannel: receive,
        });
      } catch (error) { finish(call, new Error(String(error))); }
    });
  }

  return {
    claim, receive,
    busy: () => !!pending,
    cancel() {
      if (pending && !pending.accepting) finish(pending, new Error("Claim cancelled."));
    },
  };
}

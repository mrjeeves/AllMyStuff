import type { Commands } from "./browser-backend";
import type { loadBrowserRoutes } from "./browser-route-transport";
import type { NodeSitesEvent } from "../tauri";

const control = "allmystuff/control/v1";
const canonical = (id: string) => id.split("-")[0];

export function createBrowserControls(
  core: Pick<Awaited<ReturnType<typeof loadBrowserRoutes>>, "peerCommand" | "siteReply" | "supportReply">,
  links: {
    send(peer: string, channel: string, payload: unknown): boolean;
    owns(peer: string): boolean;
    label(peer: string): string;
    sites(event: NodeSitesEvent): void;
    notice(message: string): void;
  },
) {
  // SiteControl has no request token. Only one outstanding list per peer.
  const pending = new Map<string, ReturnType<typeof setTimeout>>();
  const commands: Commands = {};
  // A support session alone never authorizes managing someone else's
  // approvals. Match the node's peer, request ID and live fleet checks.
  const support = new Map<string, { peer: string; finish(error?: string, value?: unknown): void }>();
  commands.device_support = async ({ node, action, technician, sessionId }) => {
    const peer = canonical(String(node ?? ""));
    if (!peer || !links.owns(peer)) throw new Error("Choose a verified fleet device.");
    if (support.size >= 32) throw new Error("Too many pending support requests.");
    const request = crypto.randomUUID();
    const wire = core.peerCommand("device_support", JSON.stringify({ request, action, technician, sessionId }));
    if (!wire) throw new Error("Unsupported support action.");
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => finish("The device did not respond."), 15000);
      function finish(error?: string, value?: unknown) {
        clearTimeout(timer);
        support.delete(request);
        if (error || !value) reject(new Error(error || "No support status returned."));
        else resolve(value);
      }
      support.set(request, { peer, finish });
      try {
        if (!links.send(peer, control, JSON.parse(wire))) finish("The device is offline.");
      } catch { finish("The connection closed."); }
    });
  };

  function requestList(peer: string) {
    if (pending.has(peer) || !links.owns(peer)) return;
    const request = core.peerCommand("site_remote_list", "{}");
    if (!request || !links.send(peer, control, JSON.parse(request))) {
      links.notice("The Sites host is offline.");
      return;
    }
    pending.set(peer, setTimeout(() => {
      pending.delete(peer);
      links.notice(links.label(peer) + " did not answer the Sites request.");
    }, 12000));
  }
  commands.site_remote_list = ({ node }) => requestList(canonical(String(node)));
  for (const name of [
    "refresh_node", "site_remote_set_exposed", "kvm_attach", "kvm_detach",
    "kvm_mesh_add", "kvm_mesh_remove", "upgrade_node", "restart_node", "restart_device",
  ]) {
    commands[name] = args => {
      const peer = canonical(String(args.node ?? ""));
      if (!peer || (name !== "refresh_node" && !links.owns(peer))) {
        throw new Error("This operation needs a verified fleet device.");
      }
      const wire = core.peerCommand(name, JSON.stringify(name === "kvm_attach"
        ? { ...args, label: links.label(String(args.target)) } : args));
      if (!wire || !links.send(peer, control, JSON.parse(wire))) throw new Error("The device is offline.");
      if (name === "site_remote_set_exposed") requestList(peer);
    };
  }
  return {
    commands,
    receive(peer: string, channel: string, payload: unknown) {
      if (channel !== control) return;
      if (support.size && (payload as { kind?: string } | null)?.kind === "device_support_result") {
        const wire = core.supportReply(JSON.stringify(payload));
        if (!wire) return;
        const { request, status, error } = JSON.parse(wire);
        const call = support.get(request);
        if (call?.peer !== peer) return;
        if (!links.owns(peer)) call.finish("Fleet access ended.");
        else call.finish(error, status);
        return;
      }
      if (!pending.has(peer) || !links.owns(peer) ||
          (payload as { t?: string } | null)?.t !== "site") return;
      const reply = core.siteReply(JSON.stringify(payload));
      if (!reply) return;
      clearTimeout(pending.get(peer));
      pending.delete(peer);
      const { services, exposed } = JSON.parse(reply);
      links.sites({ from: peer, services: services ?? [], exposed: exposed ?? {} });
    },
    reconcile(online: Set<string>) {
      for (const { peer, finish } of support.values()) {
        if (!online.has(peer) || !links.owns(peer)) finish("The device disconnected or fleet access ended.");
      }
      for (const [peer, timer] of pending) if (!online.has(peer) || !links.owns(peer)) {
        clearTimeout(timer);
        pending.delete(peer);
      }
    },
  };
}

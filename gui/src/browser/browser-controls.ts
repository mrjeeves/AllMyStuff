import type { Commands } from "./browser-backend";
import type { loadBrowserRoutes } from "./browser-route-transport";
import type { NodeSitesEvent } from "../tauri";

const control = "allmystuff/control/v1";
const canonical = (id: string) => id.split("-")[0];

export function createBrowserControls(
  core: Pick<Awaited<ReturnType<typeof loadBrowserRoutes>>, "peerCommand" | "siteReply">,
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
      if (channel !== control || !pending.has(peer) || !links.owns(peer) ||
          (payload as { t?: string } | null)?.t !== "site") return;
      const reply = core.siteReply(JSON.stringify(payload));
      if (!reply) return;
      clearTimeout(pending.get(peer));
      pending.delete(peer);
      const { services, exposed } = JSON.parse(reply);
      links.sites({ from: peer, services: services ?? [], exposed: exposed ?? {} });
    },
    reconcile(online: Set<string>) {
      for (const [peer, timer] of pending) if (!online.has(peer) || !links.owns(peer)) {
        clearTimeout(timer);
        pending.delete(peer);
      }
    },
  };
}

// Only the remote node runs tools. Bind each response to the same peer and
// transport that received the request, including Support-only sessions.
const channel = "allmystuff/control/v1";
export function createToolboxClient(
  encode: (name: string, payload: string) => string | undefined,
  access: (peer: string) => "support" | "mesh" | null,
  send: (peer: string, channel: string, frame: unknown, support: boolean) => boolean,
) {
  const pending = new Map<string, {
    peer: string; support: boolean; finish: (error?: string, value?: unknown) => void;
  }>();
  return {
    async call({ node, operation }: Record<string, unknown>) {
      const peer = String(node).split("-")[0];
      const path = access(peer);
      if (!path) throw new Error("The remote Toolbox requires active control permission.");
      if (pending.size >= 32) throw new Error("Too many pending Toolbox requests.");
      const request = crypto.randomUUID();
      const payload = encode("toolbox", JSON.stringify({ request, operation }));
      if (!payload) throw new Error("This Toolbox operation is unavailable.");
      const support = path === "support";
      return new Promise<unknown>((resolve, reject) => {
        // Match the node's single-flight resize deadline. Other operations
        // (including tool launches) can legitimately take much longer.
        const timeout = (operation as { kind?: string } | null)?.kind === "resize_window" ? 1500 : 12000;
        const timer = setTimeout(() => finish("The remote Toolbox did not respond."), timeout);
        function finish(error?: string, value?: unknown) {
          clearTimeout(timer);
          pending.delete(request);
          if (error) reject(new Error(error));
          else resolve(value);
        }
        pending.set(request, { peer, support, finish });
        try {
          if (!send(peer, channel, JSON.parse(payload), support)) finish("The remote device is offline.");
        } catch { finish("The Toolbox connection closed."); }
      });
    },
    receive(peer: string, lane: string, payload: unknown, support: boolean) {
      const reply = payload as { t?: string; kind?: string; request?: string; result?: unknown; error?: string };
      if (lane !== channel || reply?.t !== "app" || reply.kind !== "toolbox_result" || !reply.request) return;
      const call = pending.get(reply.request);
      if (call?.peer !== peer || support !== call.support) return;
      if (access(peer) !== (support ? "support" : "mesh")) call.finish("Permission ended.");
      else if (reply.error || reply.result == null) call.finish(reply.error || "The device returned no Toolbox result.");
      else call.finish(undefined, reply.result);
    },
    reconcile() {
      for (const { peer, support, finish } of pending.values()) {
        if (access(peer) !== (support ? "support" : "mesh")) finish("Toolbox access ended.");
      }
    },
  };
}

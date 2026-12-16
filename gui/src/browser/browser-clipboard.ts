// Inbound transfers are accepted only during a user-initiated pull on a live
// clipboard leg. No background reads, global clipboard polling or silent files.
const limit = 32 * 1024 * 1024;
const maxText = 32 * 1024;
const chunkSize = 12 * 1024;
type Item = { name: string; size: number };
type Clip = { kind: string; text?: string; content?: string; items?: Item[]; transfer?: number;
  item?: number; data?: string; error?: string };
type Pull = { finish: (error?: string) => void; binary?: {
  id: number; items: Item[]; chunks: Uint8Array<ArrayBuffer>[][]; received: number[]; image: boolean;
} };

export function browserClipboard(send: (route: string, packet: unknown) => boolean,
  save: (files: File[]) => void) {
  const pulls = new Map<string, Pull>();
  const receipts = new Map<string, { id: number; finish: (error?: string) => void }>();
  let sequence = 0;
  function emit(route: string, payload: Clip) {
    if (!send(route, { t: "clip", route, seq: ++sequence, ...payload })) throw new Error("Clipboard is disconnected.");
  }
  async function upload(route: string, files: File[], image = false) {
    if (!files.length || files.length > 64 || files.reduce((sum, f) => sum + f.size, 0) > limit)
      throw new Error("Choose up to 64 files totaling 32 MiB or less.");
    if (receipts.has(route)) throw new Error("Another clipboard transfer is in progress.");
    const transfer = crypto.getRandomValues(new Uint32Array(1))[0];
    const items = files.map(({ name, size }) => ({ name, size }));
    const applied = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => finish("The host did not confirm the clipboard transfer."), 30000);
      function finish(reason?: string) {
        clearTimeout(timer); receipts.delete(route);
        if (reason) reject(new Error(reason)); else resolve();
      }
      receipts.set(route, { id: transfer, finish });
    });
    void applied.catch(() => {});
    try {
      emit(route, { kind: "open", transfer, content: image ? "image" : "files", items });
      for (const [item, file] of files.entries()) {
        for (let offset = 0; offset < file.size; offset += chunkSize) {
          const bytes = new Uint8Array(await file.slice(offset, offset + chunkSize).arrayBuffer());
          if (receipts.get(route)?.id !== transfer) return applied;
          emit(route, { kind: "chunk", transfer, item, data: btoa(String.fromCharCode(...bytes)) });
          if ((offset / chunkSize) % 8 === 7) await new Promise(resolve => setTimeout(resolve, 16));
        }
      }
      emit(route, { kind: "close", transfer });
    } catch (error) { receipts.get(route)?.finish(String(error)); }
    return applied;
  }
  return {
    upload,
    async paste(route: string) {
      let text = "";
      if (navigator.clipboard?.read) {
        const [item] = await navigator.clipboard.read();
        if (item?.types.includes("image/png")) {
          return upload(route, [new File([await item.getType("image/png")], "image.png", { type: "image/png" })], true);
        }
        if (item?.types.includes("text/plain")) text = await (await item.getType("text/plain")).text();
      } else text = await navigator.clipboard.readText();
      if (!text || new TextEncoder().encode(text).length > maxText) throw new Error("Paste text up to 32 KiB or a PNG.");
      emit(route, { kind: "text", text });
    },
    pull(route: string) {
      if (pulls.has(route)) return Promise.reject(new Error("A copy is already in progress."));
      return new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => finish("No clipboard response."), 15000);
        function finish(reason?: string) {
          clearTimeout(timer); pulls.delete(route);
          if (reason) reject(new Error(reason)); else resolve();
        }
        pulls.set(route, { finish });
        try { emit(route, { kind: "pull" }); } catch (error) { finish(String(error)); }
      });
    },
    close(route: string) {
      pulls.get(route)?.finish("Clipboard disconnected.");
      receipts.get(route)?.finish("Clipboard disconnected.");
    },
    receive(route: string, msg: Clip) {
      if (msg.kind === "applied") {
        const receipt = receipts.get(route);
        if (receipt && receipt.id === msg.transfer) receipt.finish(msg.error);
        return;
      }
      const pull = pulls.get(route);
      if (!pull) return;
      try {
        if (!pull.binary && msg.kind === "text" && typeof msg.text === "string" && msg.text.length <= maxText) {
          pulls.delete(route);
          void navigator.clipboard.writeText(msg.text).then(() => pull.finish(), e => pull.finish(String(e)));
          return;
        }
        const { items, transfer } = msg;
        if (!pull.binary && msg.kind === "open" && typeof transfer === "number" && Array.isArray(items) && items.length &&
            items.length <= 64 && items.every(i => Number.isSafeInteger(i.size) && i.size >= 0 && typeof i.name === "string" && i.name.length <= 255) &&
            items.reduce((sum, item) => sum + item.size, 0) <= limit && ["image","files"].includes(msg.content ?? "")) {
          pull.binary = { id: transfer, items, chunks: items.map(() => []), received: items.map(() => 0), image: msg.content === "image" };
          return;
        }
        const bin = pull.binary;
        if (!bin || bin.id !== transfer) return pull.finish("Unsupported clipboard transfer or over 32 MiB.");
        if (msg.kind === "chunk" && typeof msg.data === "string" && msg.data.length <= 65536) {
          const i = msg.item ?? -1;
          const bytes = Uint8Array.from(atob(msg.data), c => c.charCodeAt(0));
          if (!Number.isInteger(i) || !bin.items[i] || bin.chunks[i].length >= 4096 ||
              (bin.received[i] += bytes.length) > bin.items[i].size) return pull.finish("Invalid clipboard data.");
          bin.chunks[i].push(bytes);
        } else if (msg.kind === "close") {
          if (bin.items.some((item,i) => bin.received[i] !== item.size)) return pull.finish("Incomplete clipboard transfer.");
          const files = bin.items.map((item,i) => new File(bin.chunks[i],item.name.replace(/[\\/]/g,"_"),{ type: bin.image ? "image/png" : "" }));
          if (bin.image && files.length === 1 && navigator.clipboard.write && typeof ClipboardItem !== "undefined") {
            void navigator.clipboard.write([new ClipboardItem({ "image/png": files[0] })]).catch(() => save(files));
          } else save(files);
          pull.finish();
        } else pull.finish("Unexpected clipboard data.");
      } catch (e) { pull.finish(String(e)); }
    },
  };
}

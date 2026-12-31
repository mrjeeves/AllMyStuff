// The desktop bridge handles bounded chunks. Browser transfers stay Blobs.
import { invoke } from "@tauri-apps/api/core";
import { MiB } from "./app-bundle";
export async function readNativePackage(path: string, size: number) {
  const pieces: Blob[] = [];
  for (let offset = 0; offset < size; offset += MiB) {
    const bytes = await invoke<ArrayBuffer>("app_package_read", { path, offset, size });
    if (!offset && !bytes.byteLength) return;
    if (bytes.byteLength !== Math.min(size - offset, MiB)) throw Error("Incomplete package read.");
    pieces.push(new Blob([bytes]));
  }
  return new Blob(pieces);
}
type Ticket = { token: string; path: string };
export function discardPackage(token: string) {
  return invoke("app_package_stage", { token, discard: true });
}
export async function stageNativePackage(data: Blob) {
  const ticket = await invoke<Ticket>("app_package_stage", { discard: false });
  try {
    for (let pos = 0; pos < data.size; pos += 512 * 1024) {
      const part = new Uint8Array(await data.slice(pos, pos + 512 * 1024).arrayBuffer());
      let encoded = "";
      for (let i = 0; i < part.length; i += 32766)
        encoded += btoa(String.fromCharCode(...part.subarray(i, i + 32766)));
      await invoke("app_package_stage", { token: ticket.token, data: encoded, discard: false });
    }
    return ticket;
  } catch (error) {
    await discardPackage(ticket.token);
    throw error;
  }
}

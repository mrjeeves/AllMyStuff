import type { PendingAttachment } from "./chat";

// The desktop shell can read a chosen path. Phone pickers hand us temporary
// webview files instead. Copy in chunks so a large video never becomes a
// single JSON argument. Only the embedded node supplies the staging target.
const chunkSize = 192 * 1024;

export async function sendPhoneFile(
  file: PendingAttachment,
  message: Record<string, unknown>,
  request: <T>(payload: Record<string, unknown>) => Promise<T>,
  current: () => boolean
) {
  const body = file.photo?.bytes ?? file.blob;
  if (!body) throw Error("Choose the attachment again.");
  const size = body instanceof ArrayBuffer ? body.byteLength : body.size;
  const stage = await request<string>({ action: "mobile_begin", size });
  try {
    for (let offset = 0; offset < size; offset += chunkSize) {
      if (!current()) throw Error("Chat changed. Select the conversation again.");
      const part = body.slice(offset, offset + chunkSize);
      const bytes = new Uint8Array(part instanceof ArrayBuffer ? part : await part.arrayBuffer());
      if (bytes.length !== Math.min(chunkSize, size - offset))
        throw Error("Couldn’t read the file. Choose it again.");
      let data = "";
      for (let i = 0; i < bytes.length; i += 8192)
        data += String.fromCharCode(...bytes.subarray(i, i + 8192));
      await request({ action: "mobile_chunk", stage, offset, chunk: btoa(data) });
    }
    if (!current()) throw Error("Chat changed. Select the conversation again.");
    return await request<string | {thread:string;id:string}>({
      ...message,
      action: "send",
      file: { name: file.name, preview: file.preview, stage },
    });
  } catch (error) {
    await request({ action: "mobile_cancel", stage }).catch(() => {});
    throw error;
  }
}

type SaveHandle = { createWritable(): Promise<FileSystemWritableFileStream> };
const fallbackLimit = 64 * 1024 * 1024;
const rangeBytes = 512 * 1024;
export const browserSavePicker = () =>
  (window as Window & { showSaveFilePicker?: (options: { suggestedName: string }) => Promise<SaveHandle> }).showSaveFilePicker?.bind(window);

export async function saveBrowserFile(
  name: string,
  size: number,
  signal: AbortSignal,
  read: (offset: number, length: number) => Promise<{ bytes: Uint8Array<ArrayBuffer>; total: number }>,
  progress: (written: number) => void,
) {
  const picker = browserSavePicker();
  // Chromium writes directly to the chosen file. Other browsers get a bounded
  // Blob download so a large transfer can never run the page out of memory.
  let writer: FileSystemWritableFileStream | undefined;
  const parts: Uint8Array<ArrayBuffer>[] = [];
  if (!Number.isSafeInteger(size) || size < 0) throw new Error("Invalid file size.");
  try {
    if (picker) {
      const handle = await picker({ suggestedName: name });
      signal.throwIfAborted();
      writer = await handle.createWritable();
    } else if (size > fallbackLimit) {
      throw new Error("Use the desktop app or a browser with a save-file picker for files over 64 MiB.");
    }
    let offset = 0;
    do {
      signal.throwIfAborted();
      const { bytes, total } = await read(offset, Math.max(1, Math.min(size - offset, rangeBytes)));
      signal.throwIfAborted();
      if (total !== size) throw new Error("The file size changed. Refresh the folder and try again.");
      if (writer) await writer.write(bytes);
      else parts.push(bytes);
      offset += bytes.byteLength;
      progress(offset);
    } while (offset < size);
    signal.throwIfAborted();
    if (writer) {
      await writer.close();
    } else {
      const url = URL.createObjectURL(new Blob(parts));
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
    }
  } catch (error) {
    await writer?.abort().catch(() => {});
    throw error;
  }
}

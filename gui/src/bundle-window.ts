import { bundleReader, cacheable, type Opened, type ReadRequest } from "./bundle-reader";

// Some embedded browsers don't support SharedWorker or block worker URLs.
// They get the same reader, scoped to the current window.
export function windowReader() {
  const local = bundleReader();
  let worker: SharedWorker | undefined;
  const pending = new Set<() => void>();
  function close() {
    worker?.port.close();
    worker = undefined;
    for (const retry of pending) retry();
  }
  if (typeof SharedWorker !== "undefined") {
    try {
      worker = new SharedWorker(new URL("./bundle-worker.ts", import.meta.url), { type: "module" });
      worker.onerror = close;
    } catch { /* Local reader is sufficient. */ }
  }
  function read(request: ReadRequest): Promise<Opened | undefined> {
    const port = worker?.port;
    if (!port || !cacheable(request.content)) return local(request);
    return new Promise((resolve, reject) => {
      const { port1, port2 } = new MessageChannel();
      const timeout = setTimeout(close, 15000);
      function finish() {
        clearTimeout(timeout);
        pending.delete(retry);
        port1.close();
      }
      function retry() {
        finish();
        resolve(local(request));
      }
      pending.add(retry);
      port1.onmessageerror = retry;
      port1.onmessage = ({ data }) => {
        finish();
        if (data.error) reject(Error(data.error));
        else resolve(data.files);
      };
      try { port.postMessage(request, [port2]); }
      catch { retry(); }
    });
  }
  return { read, close };
}

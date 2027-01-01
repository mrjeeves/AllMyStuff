import { bundleReader, type ReadRequest } from "./bundle-reader";

// Home keeps the reader alive when an individual desktop app window closes.
// Each request has its own return port. No broadcast of app contents.
const read = bundleReader();
self.addEventListener("connect", event => {
  const port = (event as MessageEvent).ports[0];
  port.onmessage = async ({ data, ports }: MessageEvent<ReadRequest>) => {
    const reply = ports[0];
    try {
      reply.postMessage({ files: await read(data) });
    } catch (error) {
      reply.postMessage({ error: error instanceof Error ? error.message : String(error),
        unreadable: error instanceof DOMException && error.name === "NotReadableError" });
    } finally {
      reply.close();
    }
  };
});

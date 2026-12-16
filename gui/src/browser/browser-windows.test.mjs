import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "vite";

test("popout placement follows the source, preserving the frame under fullscreen", async t => {
  const server = await createServer({ optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false, watch: null } });
  t.after(() => server.close());
  const { reserveViewer, rememberViewerFrame, viewerWantsFullscreen } =
    await server.ssrLoadModule("/src/browser/browser-windows.ts");
  const primary = { availLeft: 0, availTop: 0, availWidth: 1920, availHeight: 1040, isExtended: true };
  const left = { ...primary, availLeft: -1920 };
  const storage = new Map();
  const document = () => Object.assign(new EventTarget(), {
    documentElement: { style: {} }, body: { style: {} }, querySelectorAll: () => [],
  });
  let screens = [primary, left], requests = 0;
  const host = {
    async getScreenDetails() { requests++; return { screens }; },
    open(_url, _name, features) {
      // Simulate a browser that initially clamps the popup to the primary.
      return Object.assign(new EventTarget(), {
        features, document: document(), screen: primary, screenX: 0, screenY: 0,
        innerWidth: 1040, innerHeight: 700, outerWidth: 1056, outerHeight: 750,
        clearTimeout, moveTo(x, y) { this.screenX = x; this.screenY = y; },
        resizeTo(w, h) { this.outerWidth = w; this.outerHeight = h; },
      });
    },
  };
  for (const [key, value] of Object.entries({
    window: host, document: document(),
    localStorage: { getItem: k => storage.get(k), setItem: (k, v) => storage.set(k, v) },
  })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, key, original);
      else delete globalThis[key];
    });
  }

  const first = reserveViewer("me", "peer-A1234:display:2", "Left");
  first.moveTo(-1760, 92);
  rememberViewerFrame(first);
  first.document.fullscreenElement = first.document.documentElement;
  first.innerWidth = 1920;
  first.innerHeight = 1080;
  first.document.dispatchEvent(new Event("fullscreenchange"));
  first.dispatchEvent(new Event("pagehide"));
  const main = reserveViewer("me", "peer-A1234:display:1", "Main");
  assert.equal(viewerWantsFullscreen(main), false);
  assert.equal(requests, 0, "no permission prompt on first popout");

  const reopened = reserveViewer("me", "peer-B4321:display:2", "Left");
  await Promise.resolve();
  assert.equal(reopened.features, "popup,width=1040,height=700,left=-1760,top=92");
  assert.deepEqual([reopened.screenX, reopened.screenY], [-1760, 92]);
  assert.equal(viewerWantsFullscreen(reopened), true);

  reopened.screen = left;
  reopened.moveTo(-1920, 0);
  reopened.resizeTo(1920, 1040);
  reopened.document.dispatchEvent(new Event("fullscreenchange"));
  reopened.dispatchEvent(new Event("pagehide"));
  const maximized = reserveViewer("me", "peer:display:2", "Left");
  await Promise.resolve();
  assert.equal(viewerWantsFullscreen(maximized), false);
  assert.deepEqual([maximized.screenX, maximized.outerWidth, maximized.outerHeight], [-1920, 1920, 1040]);

  screens = [primary];
  const fallback = reserveViewer("me", "peer:display:2", "Left");
  await Promise.resolve();
  assert.equal(fallback.screenX, 0, "never move a popup onto a missing display");
});

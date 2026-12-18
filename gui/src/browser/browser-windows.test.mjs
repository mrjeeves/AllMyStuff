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

test("mobile Toolbox pinch zoom stays inside the picture and touch input follows the zoom", async t => {
  const server = await createServer({ optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false, watch: null } });
  t.after(() => server.close());
  const { mobileApplicationTouch } = await server.ssrLoadModule("/src/browser/mobile-application-touch.ts");
  const sent = [];
  let transform;
  const stage = {
    clientWidth: 400, clientHeight: 600,
    getBoundingClientRect: () => ({ left: 0, top: 52, width: 400, height: 600 }),
    style: { setProperty: (_, value) => { transform = value; } },
  };
  const canvas = {
    clientWidth: 400, clientHeight: 300,
    getBoundingClientRect: () => ({ width: 800, height: 600 }),
  };
  const pad = mobileApplicationTouch(stage, canvas, () => true, () => true, action => sent.push(action));
  t.after(() => pad.reset());
  const finger = (pointerId, clientX) => ({ pointerId, clientX, clientY: 352 });
  pad.down(finger(1, 150));
  pad.down(finger(2, 250));
  pad.move(finger(1, 100));
  pad.move(finger(2, 300));
  pad.up(finger(2, 300));
  pad.up(finger(1, 100));
  assert.match(transform, /scale\(2\)/);
  assert.deepEqual(sent, [], "pinching never clicks the remote window");
  pad.down(finger(3, 100));
  pad.move(finger(3, 180));
  pad.up(finger(3, 180));
  assert.deepEqual(sent, [{ kind: "mouse_move", x: 0.6, y: 0.5 }]);
  pad.down(finger(4, 180));
  pad.up(finger(4, 180));
  assert.deepEqual(sent.slice(1), [true, false].map(down =>
    ({ kind: "mouse_button", button: 0, down, position: [0.6, 0.5] })));
});

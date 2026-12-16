import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "vite";

// Exercise the actual shared store. The only fake is the host at the
// transport boundary. Never open a network connection or a native window.
test("an open console follows its device, not the lifetime of a route", async t => {
  const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const originalWindow = globalThis.window;
  let server;
  t.after(async () => {
    await server?.close();
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
    if (storage) Object.defineProperty(globalThis, "localStorage", storage);
    else delete globalThis.localStorage;
  });
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true, value: { getItem: () => null, setItem: () => {} },
  });
  globalThis.window = { location: { search: "" } };
  server = await createServer({ optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, hmr: false, watch: null } });
  const { app } = await server.ssrLoadModule("/src/store.svelte.ts");
  const { setBrowserRouteTransport } = await server.ssrLoadModule("/src/tauri.ts");
  const sent = [];
  setBrowserRouteTransport({
    connect(from, to, media, _, codec) {
      const id = `route:${from}→${to}`;
      sent.push({ from, media, codec });
      app.applyBrowserRouteState(id, { state: "offered" });
      return id;
    },
    disconnect(id) { app.applyBrowserRouteState(id, { state: "torn_down" }); },
    tune() {},
  });
  const host = "workstation";
  function endpoint(node, media, flow, name = media) {
    return { id: node + ":" + name, node, media, flow, label: name, origin: "screen" };
  }
  const primary = endpoint(host, "display", "source", "primary");
  const second = endpoint(host, "display", "source", "second");
  const capabilities = [primary, second, endpoint("local", "display", "sink")];
  for (const media of ["input", "audio", "clipboard"]) {
    const sending = media === "audio";
    capabilities.push(endpoint(host, media, sending ? "source" : "sink"),
      endpoint("local", media, sending ? "sink" : "source"));
  }
  app.toast = () => {};
  app.localId = "local";
  app.backendConnected = true;
  app.catalog = { nodes: [
    { id: "local", kind: "this", label: "Local", online: true, relationship: { kind: "mine" } },
    { id: host, kind: "machine", label: "PC", online: true, relationship: { kind: "mine" }, app: true },
  ], capabilities, routes: [] };
  const device = app.machineByAnyId(host);
  const online = async value => {
    device.online = value;
    app.reconcileOpenViewers();
    await new Promise(resolve => setImmediate(resolve));
  };
  const accept = () => app.applyBrowserRouteState(app.consoleVideoLive, { state: "active" });
  const offers = () => sent.splice(0).map(s => s.media);
  t.after(() => app.closeConsole());

  app.openConsoleHere(host, second.id);
  await Promise.resolve();
  assert.equal(app.consoleInput, second.id);
  accept();
  assert.deepEqual(offers(), ["display", "audio", "input", "clipboard"]);
  app.setConsoleInput(second.id);
  assert.deepEqual(offers(), [], "an automatic re-selection must not restart the stream");
  app.activateConsoleInput(second.id);
  app.activateConsoleInput(second.id);
  assert.deepEqual(sent, [], "rapid retry clicks wait for the same pending teardown");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(app.consoleInput, second.id);
  accept();
  assert.deepEqual(offers(), ["display"], "clicking the active monitor retries only video");
  assert.equal(app.consoleControl, true);
  app.toggleConsoleAudio();
  app.toggleConsoleClipboard();
  app.setConsoleTune({ fps: 24 });
  app.setConsoleCodec("h264");
  await new Promise(resolve => setImmediate(resolve));
  accept();
  assert.deepEqual(offers(), ["display"]);
  await online(false);
  assert.equal(app.consoleWaiting, true);
  assert.equal(app.consoleVideoLive, null);
  assert.equal(app.consoleControl, false);
  assert.equal(app.catalog.routes.length, 0);
  app.catalog.capabilities = capabilities.filter(c => c.id !== second.id);
  await online(true);
  assert.deepEqual(sent, [], "never switch to an unrelated screen");
  app.catalog.capabilities = capabilities;
  await online(true);
  assert.equal(sent[0].from, second.id);
  assert.equal(sent[0].codec, "h264");
  assert.equal(app.consoleTune.fps, 24);
  assert.deepEqual(offers(), ["display"]);
  accept();
  await online(true);
  assert.deepEqual(offers(), ["input"], "respect the off switches and avoid duplicate offers");
  await online(false);
  await app.closeConsole();
  await online(true);
  assert.deepEqual(sent, [], "closing while offline cancels recovery");

  app.openConsoleHere(host, primary.id, true);
  await Promise.resolve();
  accept();
  await online(false);
  await online(true);
  accept();
  assert.deepEqual(offers(), ["display", "audio", "display", "audio"], "view-only survives reconnect");
  await app.closeConsole();
  app.openConsoleHere(host, second.id);
  await Promise.resolve();
  accept();
  offers();
  app.reconcileOpenViewers(new Set([host]));
  assert.deepEqual(sent, [], "same-ID reuse waits for the old teardown");
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(offers(), ["display"]);
  accept();
  assert.deepEqual(offers(), ["audio", "input", "clipboard"]);
  await online(false);
  device.relationship = { kind: "unclaimed" };
  await online(true);
  assert.equal(app.consoleNodeId, null);
  assert.deepEqual(sent, [], "lost authorization must not send an offer");

  device.relationship = { kind: "mine" };
  app.initVideoPopout("cap:" + second.id);
  assert.deepEqual(offers(), ["display"]);
  await online(false);
  assert.equal(app.videoPopoutLive, null);
  assert.equal(app.waitingPopouts[second.id], true);
  await online(true);
  await online(true);
  assert.deepEqual(offers(), ["display"], "an independent popout also re-offers exactly once");
  await online(false);
  await app.closeVideoPopout();
  await online(true);
  assert.deepEqual(sent, []);

  app.openConsoleHere(host, primary.id);
  await Promise.resolve();
  app.applyBrowserRouteState(app.consoleVideoLive, { state: "rejected", reason: "Permission denied" });
  await online(false);
  await online(true);
  assert.deepEqual(offers(), ["display"], "a refusal is not a transient network outage");
  app.activateConsoleInput(primary.id);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(offers(), ["display"], "the user can explicitly try a refused stream again");
  await app.closeConsole();

  app.openConsoleHere(host, primary.id);
  await Promise.resolve();
  accept();
  offers();
  await online(false);
  await online(true);
  await app.closeConsole();
  await online(true);
  assert.deepEqual(offers(), ["display"], "no late control activation after close");

  app.openConsoleHere(host, primary.id);
  await Promise.resolve();
  accept();
  offers();
  app.reconcileOpenViewers(new Set([host]));
  await app.closeConsole();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(sent, [], "a pending teardown cannot reopen a closed window");
});

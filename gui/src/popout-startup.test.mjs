import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "vite";

test("popouts see both accepts during startup and an older snapshot cannot undo them", async t => {
  const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const originalWindow = globalThis.window;
  const listeners = new Map();
  let server;
  t.after(async () => {
    await server?.close();
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
    if (storage) Object.defineProperty(globalThis, "localStorage", storage);
    else delete globalThis.localStorage;
  });
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true, value: { getItem: () => null, setItem() {} },
  });
  const cap = "host:application:event_viewer";
  const control = "host:app-control:event_viewer";
  const routes = [
    { id: "display", from: cap, to: "local:screen", media: "display" },
    { id: "input", from: "local:input", to: control, media: "input" },
  ];
  const snapshot = state => ({ ready: true, peers: [], routes: routes.map(route => ({ route, state: { state } })) });
  globalThis.window = {
    addEventListener() {}, location: { search: "" },
    __TAURI_INTERNALS__: {
      transformCallback: callback => callback,
      async invoke(command, args) {
        if (command === "plugin:event|listen") listeners.set(args.event, args.handler);
        if (command === "session_snapshot") {
          listeners.get("allmystuff://session")?.({ payload: snapshot("active") });
          return snapshot("offered");
        }
      },
    },
  };
  server = await createServer({ optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, hmr: false, watch: null } });
  const { app } = await server.ssrLoadModule("/src/store.svelte.ts");
  for (const method of ["loadRooms", "loadCec", "checkUpdates", "loadIdentity", "refreshNetworks", "syncMeshGraph"]) {
    app[method] = () => {};
  }
  app.hydrateFromBackend = () => {
    app.localId = "local";
    app.backendConnected = true;
    app.catalog.capabilities = [
      { id: cap, node: "host", media: "display", flow: "source" },
      { id: control, node: "host", media: "input", flow: "sink" },
    ];
    assert.equal(app.canStartVideoPopout(cap), false);
    app.catalog.capabilities.push({ id: "local:screen", node: "local", media: "display", flow: "sink" });
    assert.equal(app.canStartVideoPopout(cap), false);
    app.catalog.capabilities.push({ id: "local:input", node: "local", media: "input", flow: "source" });
    assert.equal(app.canStartVideoPopout(cap), true);
  };
  // Pause at the first unrelated startup job, before any other session updates.
  const stop = new Error("startup checkpoint");
  app.loadOwnedFleet = () => { throw stop; };
  await assert.rejects(app.init(), error => error === stop);
  assert.equal(app.routeStates.display.state, "active");
  assert.equal(app.routeStates.input.state, "active");
});

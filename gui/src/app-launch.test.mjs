import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "vite";

async function renderer(t, search = "") {
  const previous = globalThis.window;
  const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: () => null, setItem() {}, removeItem() {} },
  });
  const calls = [];
  const server = await createServer({
    // Other Node test workers create Vite servers in the same checkout.
    // Keep the launcher fixture out of their dependency cache and HMR port.
    cacheDir: "node_modules/.vite-app-launch-test",
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  });
  globalThis.window = {
    location: { search },
    addEventListener() {},
    __TAURI_INTERNALS__: {
      invoke: async (name, args) => {
        calls.push({ name, args });
      },
    },
  };
  t.after(async () => {
    await server.close();
    if (storage) Object.defineProperty(globalThis, "localStorage", storage);
    else delete globalThis.localStorage;
    if (previous) globalThis.window = previous;
    else delete globalThis.window;
  });
  const { app } = await server.ssrLoadModule("/src/store.svelte.ts");
  return {
    app,
    calls,
    flush: async (count) => {
      for (let i = 0; calls.length < count && i < 100; i++)
        await new Promise((resolve) => setTimeout(resolve, 10));
    },
  };
}

test("desktop dispatch keeps the caller on Apps and preserves deep-link arguments", async (t) => {
  const { app, calls, flush } = await renderer(t);
  app.openTask("apps");
  app.openTask("rooms", undefined, "dm:peer");
  app.openTask("sites");
  app.openTask("drives");
  app.openTask("userApp", undefined, "studio.editor", true);
  app.openTask("performance");
  await flush(5);
  assert.equal(app.taskLocation.page, "apps");
  const launches = calls.filter((c) => c.name === "launch_app_view").map((c) => c.args);
  assert.equal(launches.length, 4);
  assert.equal(launches.find((a) => a.page === "rooms").selected, "dm:peer");
  assert.equal(launches.find((a) => a.page === "files").filter, "Drives");
  assert.equal(launches.find((a) => a.page === "sites").inline, true);
  assert.equal(launches.find((a) => a.page === "userApp").inline, true);
  assert.ok(calls.some((c) => c.name === "open_performance_window"));
  app.showTask({ page: "sites" });
  app.backFromApp();
  assert.equal(app.taskLocation.page, "apps");
});

test("a secondary window cannot become a different app and refocus retains a selected thread", async (t) => {
  const { app, calls, flush } = await renderer(t, "?ams-app=rooms");
  app.showTask({ page: "rooms", selected: "dm:peer" });
  app.showTask({ page: "rooms" });
  app.showTask({ page: "files" });
  assert.equal(app.taskLocation.selected, "dm:peer");
  assert.equal(app.taskHistory.length, 0);
  app.focusNode("peer");
  await flush(1);
  const command = calls.find((c) => c.name === "launch_app_view");
  assert.equal(command.args.page, "devices");
  assert.equal(command.args.selected, "peer");
});

// Run with --standalone or against the GUI preview. No native daemon or live fleet.
import assert from "node:assert/strict";
import { checkSecurity } from "./test-security.mjs";
import { chromium } from "playwright-core";
import { fileURLToPath } from "node:url";
import { once } from "node:events";
import { studioClock } from "./examples/studio-clock/server.mjs";
import { serve } from "./examples/app-rooms/server.mjs";
const preview = process.argv.includes("--standalone")
  ? await (
      await import("vite")
    ).createServer({
      root: fileURLToPath(new URL(".", import.meta.url)),
      cacheDir: "node_modules/.vite-home-suite",
      server: { host: "127.0.0.1", port: 5487, strictPort: false, open: false, hmr: false, watch: null },
      optimizeDeps: { entries: ["index.html"], include: ["@noble/hashes/sha2.js", "@noble/hashes/utils.js"] },
    })
  : undefined;
await preview?.listen();
const base = preview?.resolvedUrls.local[0] ?? process.env.AMS_PREVIEW ?? "http://127.0.0.1:5198/";
const browser = await chromium.launch(
  process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : { channel: "msedge" }
);
const coordinator = serve(0);
await once(coordinator, "listening");
const timer = studioClock(0);
await once(timer, "listening");
const errors = [];
async function checkBreak(page) {
  const frame = page.locator(".app-frame iframe");
  await frame.contentFrame().getByRole("heading", { name: "Break" }).waitFor();
  assert.match(await frame.getAttribute("src"), /#cue\/break$/);
  assert.equal(await frame.getAttribute("sandbox"), "allow-scripts");
  assert.equal(await frame.getAttribute("referrerpolicy"), "no-referrer");
  assert.equal(await frame.contentFrame().locator("output").innerText(), "05:00");
}
const button = (page, name) => page.getByRole("button", { name, exact: true }).first();
const click = (page, name) => button(page, name).click();
const access = (p) => p.locator('dialog[open][aria-labelledby="access-title"]');
async function launcherAction(page, name) {
  await click(page, "Launcher menu");
  if (["App Library", "Install app", "Create app", "Share app"].includes(name))
    await click(page.getByRole("group", { name: "Launcher controls" }), "Apps");
  await click(page, name);
}
async function backToApps(settings) {
  const header = settings.locator(":scope > header");
  await click(header, "Back");
  await settings.locator("section[aria-label]").first().waitFor();
  assert.equal(await header.locator("strong").innerText(), "Apps");
}
const open = (page, name) => click(page, name);
async function checkPhoneLabels(page) {
  const original = page.viewportSize();
  const label = button(page.locator(".pages"), "Performance").locator("strong");
  await page.evaluate(() => document.fonts.ready.then(() => true));
  for (const width of [360, 375]) {
    await page.setViewportSize({ ...original, width });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    assert.ok(await label.evaluate(el => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const tile = el.closest(".tile").getBoundingClientRect();
      const text = range.getBoundingClientRect();
      return range.getClientRects().length === 1 && text.left >= tile.left && text.right <= tile.right;
    }), "Performance fits one line at " + width + "px");
  }
  await page.setViewportSize(original);
}

async function view(mobile, emptyGrid = false) {
  const context = await browser.newContext(
    mobile
      ? { viewport: { width: 390, height: 844 }, userAgent: "Android Mobile", isMobile: true, hasTouch: true }
      : { viewport: { width: 1090, height: 780 } }
  );
  // Route demo mappings to a real local service without binding the advertised port.
  await context.route(/^http:\/\/127\.0\.0\.1:\d+\/$/, async (route) => {
    if (new URL(route.request().url()).origin === new URL(base).origin) return route.continue();
    await route.fulfill({
      response: await route.fetch({ url: "http://127.0.0.1:" + timer.address().port + "/" }),
    });
  });
  await context.route("https://studio.example.org/**", (route) =>
    route.fulfill({ contentType: "text/html", body: "<h1>Studio</h1>" })
  );
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on("pageerror", (e) => {
    console.error(e);
    errors.push(e.message);
  });
  if (emptyGrid) await page.addInitScript(() => localStorage.setItem("allmystuff.home.widgets.v1", "[]"));
  await page.goto(base);
  await page.getByRole("heading", { name: "Home", exact: true }).waitFor();
  await page.locator(".tile").first().waitFor();
  await button(page, "Tools group").waitFor();
  assert.equal(await page.locator(".tile").count(), 7);
  assert.deepEqual(await page.locator(".dock button").evaluateAll((els) => els.map((el) => el.ariaLabel)), [
    "Settings",
    "Support",
    "Files & drives",
    "Remote control",
    "Chat",
  ]);
  assert.equal(await page.locator(".page-controls .dot").count(), 1);
  assert.ok(await button(page, "Previous page").isDisabled());
  assert.ok(await button(page, "Next page").isDisabled());
  assert.equal(await page.locator("nav[aria-label=Tasks]").count(), 0);
  for (const name of ["Devices", "Agents", "Sharing", "Performance", "App Library"]) await button(page.locator(".pages"), name).waitFor();
  for (const name of ["Networking", "This Device"]) await button(page.locator(".topbar"), name).waitFor();
  assert.equal(await page.locator(".topbar .claim,.topbar .gear").count(), 0);
  return page;
}
async function screenshot(page, label) {
  if (process.env.AMS_SHOTS) await page.screenshot({ path: process.env.AMS_SHOTS + "/" + label + ".png" });
}
async function install(page, definition, action = "Install") {
  await launcherAction(page, "Install app");
  await page.locator("dialog textarea").fill(JSON.stringify(definition));
  await click(page, "Review invitation");
  const review = page.getByRole("dialog", { name: "Install app", exact: true });
  assert.equal(await review.getByLabel("Open after installing").count(), 0);
  await click(review, action);
  await click(review, "Done");
}
async function checkFleetChanges() {
  const p = await view(true);
  await p.evaluate(async () => {
    const { createBrowserApps } = await import("/src/browser/browser-apps.ts");
    const { registerBrowserBackend } = await import("/src/browser/browser-backend.ts");
    const { AppLibrary } = await import("/src/app-library.svelte.ts");
    const { parsePackage } = await import("/src/fleet-apps.ts");
    const { change, pinShortcut } = await import("/src/app-layout.ts");
    const device = { id: "moving-device", name: () => "Studio", belongs: (id) => id === "oldserver" };
    const backend = createBrowserApps(device.id, () => false);
    registerBrowserBackend(backend.commands);
    const lib = new AppLibrary();
    let stop;
    const open = async (scope) => {
      stop?.();
      backend.reconcile(scope, []);
      stop = lib.connect(scope, true, device);
      for (let i = 0; i < 100 && !lib.ready; i++) await new Promise((r) => setTimeout(r, 10));
      if (!lib.ready) throw Error(lib.error || "No scoped snapshot");
    };
    try {
      const app = {
        format: "ams.app/v1",
        id: "test.studio",
        name: "Studio service",
        view: "service",
        visibility: "private",
      };
      await open("");
      await lib.saveBackground({ preset: "Midnight" });
      await lib.pin(0, "files");
      await lib.saveWidgets([]);
      await open("old-fleet");
      await lib.install({
        ...parsePackage(JSON.stringify(app)),
        source: "own",
        binding: { host: "oldserver", site: "tcp:443" },
      });
      await lib.install({
        ...parsePackage(JSON.stringify({ ...app, id: "test.invite", name: "Invitation" })),
        source: "hosted",
        binding: { host: "oldserver", site: "tcp:8123" },
      });
      await lib.install({
        ...parsePackage(JSON.stringify({ ...app, id: "test.other" })),
        binding: { host: "elsewhere", site: "tcp:1234" },
      });
      await lib.saveBackground({ preset: "Aurora" });
      await lib.pin(3, "terminal");
      await open("");
      if (
        lib.shortcuts[0] !== "settings" ||
        lib.shortcuts[3] !== "remote" ||
        lib.widgets !== null ||
        lib.background.preset !== "Tideline" ||
        lib.installed.length
      )
        throw Error("Standalone layout was not reset");
      const [group] = lib.previousFleets;
      if (
        group?.name !== "Studio" ||
        group.entries.length !== 2 ||
        group.entries.some((r) => r.instance) ||
        JSON.stringify(group).includes("tcp:8123")
      )
        throw Error("Previous fleet leaked private connections or lost an app");
      const scope = "new-fleet";
      stop();
      backend.reconcile(scope, []);
      await backend.commands.app_library_apply({
        scope,
        mutations: [
          change(":launcher/background", { preset: "Lagoon" }),
          ...pinShortcut(lib.shortcuts, 0, "agents"),
        ],
      });
      await open(scope);
      if (lib.background.preset !== "Lagoon" || lib.shortcuts[0] !== "agents" || !lib.previousFleets.length)
        throw Error("Did not adopt the destination layout");
      const data = JSON.stringify(await backend.commands.app_library_snapshot({ scope }));
      if (/oldserver|old-fleet|Studio|test.invite/.test(data))
        throw Error("A saved shortcut leaked into the new fleet");
      // Feed the same local group to the preview renderer without joining a real fleet.
      const { app: workspace } = await import("/src/store.svelte.ts");
      const original = AppLibrary.prototype.connect;
      AppLibrary.prototype.connect = function (scope, browser) {
        return original.call(this, scope, browser, device);
      };
      workspace.ownedFleet = { ...workspace.ownedFleet, network_id: "demo-recovery" };
    } finally {
      stop?.();
      registerBrowserBackend({});
    }
  });
  await click(p, "Fleet: Studio group");
  await screenshot(p, "Fleet-group");
  await click(p, "Invitation");
  await p.getByText(/ask the owner for a new invitation/i).waitFor();
  await click(p.getByRole("dialog", { name: "Reconnect app" }), "Close");
  await click(p, "Fleet: Studio group");
  await click(p, "Studio service");
  const dialog = p.getByRole("dialog", { name: "Reconnect app" });
  assert.equal(await dialog.getByLabel("Primary service").inputValue(), "");
  await screenshot(p, "Reconnect");
  const primary = dialog.getByLabel("Primary service");
  await primary.selectOption({ index: 1 });
  await click(dialog, "Review installation");
  const install = p.getByRole("dialog", { name: "Install app", exact: true });
  await click(install, "Install");
  await click(install, "Done");
  await button(p, "Studio service").waitFor();
  const restored = await p.evaluate(
    () => JSON.parse(localStorage.getItem("ams.apps.preview.v1")).find((r) => r.id === "test.studio")?.value
  );
  assert.ok(restored.instance && restored.binding.host !== "oldserver");
  await p.context().close();
}

async function checkArtwork() {
  const p = await view(true);
  const seafoam = p.locator(".workspace-wallpaper > [data-art=tideline] img[data-preset=Tideline]");
  await seafoam.evaluate(img => img.decode());
  await screenshot(p, "Home");
  await click(p, "Launcher menu");
  await screenshot(p, "Home-menu");
  await button(p, "Apps").tap();
  await click(p, "Create app");
  const create = p.getByRole("dialog", { name: "Create app", exact: true });
  await create.getByLabel("App name").fill("Studio");
  await click(create, "Choose app icon");
  const source = await p.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 512;
    const ctx = canvas.getContext("2d");
    const paint = ctx.createLinearGradient(0, 0, 340, 490);
    paint.addColorStop(0, "#fe57af");
    paint.addColorStop(1, "#5527c3");
    ctx.fillStyle = paint;
    ctx.fillRect(0, 0, 512, 512);
    ctx.font = "bold 200px Arial";
    ctx.fillStyle = "white";
    ctx.fillText("AM", 100, 333);
    return canvas.toDataURL().split(",")[1];
  });
  const upload = create.locator('input[aria-label="Custom app icon"]');
  await upload.setInputFiles({ name: "bad.png", mimeType: "image/png", buffer: Buffer.from("<svg/>") });
  await create.getByRole("alert").waitFor();
  await upload.setInputFiles({
    name: "own.png",
    mimeType: "image/png",
    buffer: Buffer.from(source, "base64"),
  });
  const image = create.locator('[data-app-icon="custom"]').first();
  await image.waitFor();
  const icon = await image.getAttribute("src");
  assert.ok(Buffer.from(icon.split(",")[1], "base64").length <= 32768);
  await screenshot(p, "custom-icon");
  await click(create, "Done");
  await click(create, "Close");
  const stats = await p.evaluate(async (icon) => {
    const { parsePackage, sharePackage, chatInvitation, readChatInvitation, sameInvitation } = await import(
      "/src/fleet-apps.ts"
    );
    const { artworkEdits, artworkReader } = await import("/src/app-artwork.ts");
    const { compactInvitation } = await import("/src/app-icon-file.ts");
    const { windowIcon } = await import("/src/window-icon.ts");
    const { change } = await import("/src/app-layout.ts");
    const app = {
      format: "ams.app/v1",
      id: "test.studio",
      name: "Studio",
      view: "checklist",
      visibility: "public",
      icon,
    };
    const entry = { ...parsePackage(JSON.stringify(app)), source: "own" };
    const invite = sharePackage(entry, "copy");
    const full = parsePackage(JSON.stringify(invite));
    const small = await compactInvitation(invite);
    const text = chatInvitation(small);
    const card = readChatInvitation(text);
    if (!card || !sameInvitation(full, card) || full.app.icon !== icon)
      throw Error("Artwork changed app identity");
    const next = { ...entry, app: { ...entry.app, id: "test.second" } };
    const writes = artworkEdits([change(app.id, entry), change(next.app.id, next)], [], new Map());
    const pieces = writes.filter((r) => r.id.startsWith(":launcher/art/"));
    if (!pieces.length || writes.some((r) => JSON.stringify(r.value).length > 8192))
      throw Error("Unbounded artwork");
    const record = writes.find((r) => r.id === app.id);
    if (
      artworkReader(writes)(record.value).app.icon !== icon ||
      artworkReader(writes.slice(1))(record.value).app.icon
    )
      throw Error("Partial artwork");
    const layout = new Map(writes.map((r) => [r.id, r.value]));
    const remove = change(app.id, null);
    if (
      artworkEdits([remove], [entry, next], layout).length !== 1 ||
      artworkEdits([remove], [entry], layout).length !== 1 + pieces.length
    )
      throw Error("Incorrect last reference");
    const pixels = await Promise.all([icon, "rooms", "film:indigo", "performance"].map(windowIcon));
    if (
      pixels.some(
        (p) =>
          p.length !== 64 * 64 * 4 || p[3] || p[8323] !== 255 || !p.some((v, i) => i % 4 === 0 && v > 245)
      )
    )
      throw Error("Wrong taskbar icon pixels");
    return [new TextEncoder().encode(text).length, pieces.length, icon.length];
  }, icon);
  assert.ok(stats[0] <= 6144 + 60 && stats[1] <= 6 && stats[2] > 6144, JSON.stringify(stats));
  console.log("Chat bytes, shared chunks and original encoded icon length", stats);
  await p.context().close();
}

async function checkFrame(p) {
  const btn = (name, root = p) => root.getByRole("button", { name, exact: true }).first();
  const tap = (name, root = p) => btn(name, root).click();
  const menu = async (name) => {
    await tap("Launcher menu");
    await tap(name);
  };
  const layouts = p.getByRole("group", { name: "Saved layouts" });
  const pick = async (name) => {
    await menu("Layouts");
    await tap(name, layouts);
  };
  const option = (name) => p.getByRole("checkbox", { name, exact: true });
  const open = () => tap("Page sync settings");
  const frame = p.locator(".grid.frame:not([inert])");
  const titles = () => frame.locator(".tile").evaluateAll((list) => list.map((el) => el.ariaLabel));
  await btn("Tools group").waitFor();
  const dockKeys = () => p.locator(".dock [data-app]").evaluateAll(els => els.map(el => el.dataset.app));
  const originalDock = await dockKeys();
  assert.deepEqual(originalDock, ["settings", "support", "files", "remote", "rooms"]);
  await menu("Layouts");
  await tap("Save current layout");
  await p.getByPlaceholder("Studio", { exact: true }).fill("Travel");
  await tap("Save");
  await tap("Change background for Home", layouts);
  const background = p.getByRole("dialog", { name: "AllMyStuff background" });
  await background.getByRole("heading", { name: "Background for Home" }).waitFor();
  await tap("Classic", background);
  await tap("Lagoon", background);
  await tap("Apply to layout", background);
  await background.waitFor({ state: "hidden" });
  const wallpaper = p.locator(".workspace-wallpaper [data-preset]");
  assert.equal(await wallpaper.getAttribute("data-preset"), "Tideline");
  assert.deepEqual(await dockKeys(), originalDock);
  await menu("Arrange");
  await tap("Change shortcut 2, Support");
  await tap("Chat", p.getByRole("dialog", {name:"Choose quick launch app"}));
  await tap("Done");
  const travelDock = ["settings", "rooms", "files", "remote", "support"];
  assert.deepEqual(await dockKeys(), travelDock);
  await menu("Background");
  await background.getByRole("heading", { name: "Background for Travel" }).waitFor();
  await tap("Classic", background);
  await tap("Iris", background);
  await tap("Apply to layout", background);
  await background.waitFor({ state: "hidden" });
  await menu("Layouts");
  await btn("Change background for Home", layouts).locator('[data-preset="Lagoon"]').waitFor();
  await btn("Change background for Travel", layouts).locator('[data-preset="Iris"]').waitFor();
  await tap("Home", layouts);
  assert.equal(await wallpaper.getAttribute("data-preset"), "Lagoon");
  assert.deepEqual(await dockKeys(), originalDock);
  // Existing linked pages still work even though Home no longer offers to create one.
  await p.evaluate(async () => {
    const { AppLibrary } = await import("/src/app-library.svelte.ts");
    const library = new AppLibrary();
    const stop = library.connect("", false);
    try {
      await new Promise(resolve => setTimeout(resolve, 0));
      const apps = Array.from(document.querySelectorAll(".grid:not([inert]) .tile[data-app]"), tile => {
        const key = tile.dataset.app;
        return { key, group: library.groups.find(g => g.id === key) };
      });
      const { starterKeys } = await import("/src/quick-access.ts");
      const pins = starterKeys.map((key, i) => ({
        id: "slot-" + i, pin: { key }, size: "small", page: 0, row: 0, column: i * 2
      }));
      await library.syncPage({ index: 0, frame: "", apps, natural: apps, widgets: pins, pins },
        [library.layouts.find(l => l.name === "Travel").id]);
    } finally { stop(); }
  });
  await p.reload();
  await frame.waitFor();
  const initial = await titles();
  assert.ok(initial.includes("Devices"));
  await pick("Travel");
  await p.reload();
  await frame.waitFor();
  assert.equal(await wallpaper.getAttribute("data-preset"), "Iris");
  assert.deepEqual(await dockKeys(), travelDock);
  assert.deepEqual(await titles(), initial);
  await menu("Arrange");
  await tap("Security", frame);
  await tap("Devices", frame);
  await tap("Done");
  const changed = await titles();
  assert.notDeepEqual(changed, initial);
  await pick("Home");
  assert.deepEqual(await dockKeys(), originalDock);
  assert.deepEqual(await titles(), changed);
  await p.setViewportSize({ width: 320, height: 568 });
  await btn("Scroll down for more apps").waitFor();
  assert.deepEqual(await titles(), changed);
  await tap("Scroll down for more apps");
  await p.waitForFunction(() => document.querySelector(".grid.frame")?.scrollTop > 0);
  // The six default tiles can now fill more than one scroll step.
  await frame.evaluate(grid => grid.scrollTo({top: grid.scrollHeight, behavior: "instant"}));
  await btn("Top of page").waitFor();
  await p.setViewportSize({ width: 390, height: 844 });
  await open();
  await option("Travel").uncheck();
  await tap("Cancel");
  await open();
  assert.ok(await option("Travel").isChecked());
  await option("Travel").uncheck();
  await tap("Stop syncing");
  await menu("Arrange");
  await tap("Security", frame);
  await tap("Agents", frame);
  await tap("Done");
  assert.deepEqual(await titles(), initial);
  await pick("Travel");
  assert.deepEqual(await titles(), changed);
  await open();
  await tap("Return to regular pages");
  await frame.waitFor({ state: "hidden" });
  assert.equal(await p.locator(".pages .tile").count(), initial.length);
}
async function checkPages(mobile) {
  const p = await view(mobile, true);
  const strip = p.locator(".pages");
  const shown = strip.locator(".grid:not([inert])");
  const names = () =>
    strip.locator(".tile").evaluateAll((tiles) => tiles.map((t) => t.getAttribute("aria-label")));
  if (mobile) await p.setViewportSize({ width: 319, height: 808 });
  const size = mobile ? 12 : 18;
  const ids = Array.from({ length: size + 1 - (await names()).length }, (_, i) => String(i).padStart(2, "0"));
  for (const id of ids) {
    await install(p, { format: "ams.app/v1", id: "test.page" + id, name: "List " + id, view: "checklist" });
  }
  await button(p, "Previous page").waitFor();
  const last = "List " + ids.at(-1);
  await button(shown, last).waitFor();
  assert.equal(await strip.locator(".grid").count(), 2);
  assert.equal(await shown.locator(".tile").count(), 1);
  await click(p, "Go to page 1");
  await button(shown, "Tools group").waitFor();
  if (mobile) {
    // A page without widgets uses the entire grid.
    await p.waitForFunction(() => document.querySelector(".pages .grid").childElementCount === 12);
    const bounds = await p.evaluate(() => {
      const box = (selector) => document.querySelector(selector).getBoundingClientRect();
      const viewport = document.querySelector(".viewport");
      return {
        header: box(".topbar").height,
        title: box(".launcher .head").height,
        footer: box(".dock").bottom,
        headerActions: box(".home-actions").top < box(".pages").top,
        toolbar:
          box(".pager").bottom <= box(".dock").top &&
          box(".menu-toggle").left >= box(".home-actions").right &&
          box(".menu-toggle").bottom <= box(".pages").top,
        overflow: viewport.scrollWidth - viewport.clientWidth,
      };
    });
    assert.ok(bounds.header <= 60 && bounds.title <= 48, JSON.stringify(bounds));
    assert.ok(bounds.footer >= 790 && bounds.footer <= 808, JSON.stringify(bounds));
    assert.ok(bounds.headerActions && bounds.toolbar);
    assert.equal(bounds.overflow, 0);
    assert.equal(await shown.locator(".tile").count(), size);
    const client = await p.context().newCDPSession(p);
    const rect = await strip.boundingBox();
    const touch = (type, x) =>
      client.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: x ? [{ x: rect.x + rect.width * x, y: rect.y + 54 }] : [],
      });
    await touch("touchStart", 0.83);
    for (const x of [0.7, 0.5, 0.32, 0.1]) await touch("touchMove", x);
    await touch("touchEnd");
    await client.detach();
  } else {
    await button(shown, "Tools group").hover();
    await p.mouse.wheel(0, 100);
    await button(shown, last).waitFor();
    await p.mouse.wheel(0, -100);
    await button(shown, "Tools group").waitFor();
    await strip.dispatchEvent("wheel", { deltaY: 100, ctrlKey: true, bubbles: true });
    assert.ok(await button(p, "Previous page").isDisabled());
    await button(shown, "Tools group").press("ArrowRight");
  }
  await button(shown, last).waitFor();
  assert.equal(await p.locator("dialog[open]").count(), 0);
  const position = () => button(shown, last).evaluate((el) => Math.round(el.getBoundingClientRect().top));
  const top = await position();
  await launcherAction(p, "Arrange");
  assert.equal(await position(), top);
  await click(shown, last);
  assert.equal(await position(), top);
  assert.ok(await p.locator(".hint strong").evaluate((el) => el.scrollWidth <= el.clientWidth));
  await click(p, "Cancel move");
  assert.equal(await position(), top);
  await click(shown, last);
  await click(p, "Previous page");
  assert.match(await p.locator(".hint").innerText(), /1\s*\/\s*2/);
  await click(shown, "Tools group");
  const manual = await names();
  assert.deepEqual(manual.slice(0, 3), [last, "Tools group", "Performance"]);
  assert.equal(new Set(manual).size, size + 1);
  await click(p, "Auto A–Z");
  assert.deepEqual(await names(), [...manual].sort());
  await click(p, "Manual");
  await click(p, "Done");
  await p.reload();
  await button(p, "Tools group").waitFor();
  assert.deepEqual(await names(), manual);
  await click(p, "Next page");
  const tail = manual.at(-1);
  await button(shown, tail).waitFor();
  await p.setViewportSize({ width: 844, height: 390 });
  await p.waitForFunction(count => document.querySelector(".pages .grid").childElementCount === count,
    Math.min(14, manual.length));
  await button(shown, tail).waitFor();
  const viewport = p.locator(".viewport");
  assert.ok(await viewport.evaluate((el) => el.scrollHeight <= el.clientHeight + 1));
  assert.deepEqual(await names(), manual);
  if (mobile) {
    // A short phone can show six icons across and two rows without pushing
    // the Search button, pager or Quick launch below the screen.
    await p.setViewportSize({width:750, height:402});
    await p.waitForFunction(() => document.querySelector(".pages .grid").childElementCount === 12);
    await click(p, "Go to page 1");
    await button(shown, manual[0]).waitFor();
    const checkRows = () => shown.evaluate(grid => {
      const tiles = [...grid.querySelectorAll(".tile")];
      const rect = el => el.getBoundingClientRect();
      const pager = document.querySelector(".pager");
      const dock = document.querySelector(".dock");
      return tiles.length === 12 && new Set(tiles.map(t => rect(t).top)).size === 2 &&
        tiles.every(t => rect(t.querySelector("strong")).bottom <= rect(t).bottom + 1 &&
          rect(t.querySelector(".art")).top >= rect(t).top - 1 && rect(t).height >= 44) &&
        rect(grid).bottom <= rect(pager).top + 1 && rect(pager).bottom <= rect(dock).top + 1 &&
        rect(dock).bottom <= innerHeight + 1;
    });
    assert.ok(await checkRows());
    if (process.env.AMS_LANDSCAPE_SHOT) await p.screenshot({path:process.env.AMS_LANDSCAPE_SHOT});
    await launcherAction(p, "Arrange");
    assert.ok(await checkRows());
    await click(p, "Done");
    await p.setViewportSize({width:568, height:320});
    await p.waitForFunction(() => document.querySelector(".pages .grid").childElementCount === 5);
    assert.ok(await viewport.evaluate(el => el.scrollHeight <= el.clientHeight + 1));
    assert.deepEqual(await names(), manual);
    await p.setViewportSize({width:844, height:390});
    await p.waitForFunction(() => document.querySelector(".pages .grid").childElementCount === 13);
  }
  await p.keyboard.press("/");
  await p.waitForFunction(
    () => document.activeElement?.getAttribute("aria-label") === "Search all your stuff"
  );
  await p.context().close();
}

async function checkDesktopStartup() {
  const page = await browser.newPage();
  page.setDefaultTimeout(15000);
  page.on("pageerror", e => errors.push(e.message));
  // Hold the native backend offline. The PIN state must remain unknown and
  // the shell inert until the first successful settings snapshot.
  await page.addInitScript(() => {
    let id = 0;
    window.snapshots = 0;
    window.closeRequests = 0;
    window.__AMS_FRAME__ = {height:32,custom:true,windows:true,macos:false};
    window.__TAURI_INTERNALS__ = {
      metadata: {currentWindow:{label:"main"}, currentWebview:{label:"main"}},
      transformCallback: () => ++id, unregisterCallback() {}, convertFileSrc: () => "",
      async invoke(cmd) {
        if (cmd === "plugin:window|close") { window.closeRequests++; return; }
        if (cmd === "plugin:window|is_resizable") return true;
        if (cmd === "plugin:event|listen") return ++id;
        if (cmd === "performance_settings")
          return {overallFontScale:100,featureFontScale:100,graphFontScale:100,consoleFontScale:100};
        if (cmd === "local_file_locations") return [];
        if (cmd === "app_library_snapshot") {
          window.snapshots++;
          if (window.nodeAvailable) return [];
        }
        if (["app_library_snapshot","app_pin_status","scan_self","mesh_networks"].includes(cmd))
          throw Error("Local process unavailable");
        return null;
      },
    };
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = {unregisterListener() {}};
  });
  await page.goto(base);
  const lock = page.locator(".lock[open]");
  const panel = lock.locator(".refresh-panel");
  await panel.getByText("Starting AllMyStuff").waitFor();
  const close = page.getByRole("button", {name:"Close window",exact:true});
  async function checkClose() {
    const before = await page.evaluate(() => window.closeRequests);
    assert.equal(await close.count(),1);
    const box = await close.boundingBox();
    assert.ok(box && box.width >= 25 && box.height >= 28 && box.y < 3 &&
      Math.abs(box.x + box.width - page.viewportSize().width) < 3, JSON.stringify(box));
    await close.click();
    await page.waitForFunction(n => window.closeRequests === n+1,before);
  }
  assert.equal(await page.locator(".toast.warn").count(),0);
  assert.equal(await lock.getByRole("button").count(),1);
  await checkClose();
  assert.equal(await lock.evaluate(el => el.matches(":modal")),true);
  await page.evaluate(async () => {
    const {app} = await import("/src/store.svelte.ts");
    app.backendConnected = true;
    app.localId = "startup-test";
  });
  await panel.getByText("Loading your apps and security settings").waitFor();
  await page.waitForFunction(() => window.snapshots > 0);
  assert.equal(await lock.evaluate(el => el.matches(":modal")),true);
  await page.evaluate(() => window.nodeAvailable = true);
  await lock.waitFor({state:"detached"});
  assert.ok(await page.evaluate(() => window.snapshots >= 2));
  await checkClose();
  await page.evaluate(async () => {
    const {app}=await import("/src/store.svelte.ts");
    app.updateRepair={title:"Updating",note:"Working",progress:35,phase:"running"};
  });
  await page.locator(".update-curtain").waitFor();
  await checkClose();
  for (const id of ["first","second"]) {
    await page.evaluate(id => {
      const dialog = document.createElement("dialog");
      dialog.id = id;
      dialog.textContent = "Testing " + id;
      document.body.append(dialog);
      dialog.showModal();
    }, id);
    await checkClose();
    assert.equal(await page.locator("#"+id).evaluate(el => el.matches(":modal")),true);
  }
  await page.evaluate(() => document.querySelector("#second").remove());
  await checkClose();
  await page.evaluate(() => document.querySelector("#first").close());
  await page.setViewportSize({width:380,height:660});
  await checkClose();
  await page.close();
}

async function checkFolderPreviews(mobile) {
  const page = await view(mobile, true);
  const group = button(page, "Tools group");
  const folder = group.locator(".folder");
  const panel = page.getByRole("dialog", { name: "Tools", exact: true });
  const homeRects = () => page.locator(".pages, .pages .tile, .pager, .dock").evaluateAll(elements =>
    elements.map(el => el.getBoundingClientRect().toJSON()));
  for (const count of [4, 5, 6, 7, 8]) {
    await page.evaluate(async (count) => {
      const { AppLibrary } = await import("/src/app-library.svelte.ts");
      const library = new AppLibrary();
      const stop = library.connect("", false);
      try {
        await new Promise(resolve => setTimeout(resolve, 0));
        const apps = ["devices", "agents", "sharing", "performance", "sites", "security", "terminal", "library"];
        await library.saveGroup(library.groups[0], "Tools", apps.slice(0, count));
        // Exercise a center cell and both edges with real saved positions.
        const grid = getComputedStyle(document.querySelector(".pages .grid"));
        const lastColumn = grid.gridTemplateColumns.split(" ").length - 1;
        const lastRow = grid.gridTemplateRows.split(" ").length - 1;
        const group = library.groups[0];
        const column = count === 5 ? Math.floor(lastColumn / 2) : count === 6 || count === 8 ? lastColumn : 0;
        const row = count === 5 ? 1 : count === 6 || count === 7 ? lastRow : 0;
        await library.place(group.id, { page: 0, row, column }, "", [{ key: group.id, group }]);
      } finally { stop(); }
    }, count);
    await page.reload();
    await folder.waitFor();
    const widths = await folder.evaluate(el =>
      Array.from(el.querySelectorAll(":scope > :not(.folder-corner), :scope > .folder-corner > *"), icon => icon.offsetWidth)
    );
    if (count === 4) assert.deepEqual(widths, Array(4).fill(21));
    else if (count === 8) assert.deepEqual(widths, Array(8).fill(14));
    else assert.deepEqual(widths, [21, 21, 21, ...Array(count - 3).fill(10)]);
    await screenshot(page, "folder-" + count + (mobile ? "-mobile" : "-desktop"));
    const before = await homeRects();
    const icon = await folder.boundingBox();
    const area = await page.locator(".pages").boundingBox();
    const hover = !mobile && count === 4;
    if (hover) await folder.hover();
    else if (mobile) await group.tap();
    else await group.click();
    await panel.waitFor();
    await panel.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)));
    const box = await panel.boundingBox();
    for (const [axis, length] of [["x", "width"], ["y", "height"]]) {
      const centered = icon[axis] + (icon[length] - box[length]) / 2;
      const expected = Math.max(area[axis], Math.min(centered, area[axis] + area[length] - box[length]));
      assert.ok(box[length] <= area[length] + 1 && Math.abs(box[axis] - expected) <= 1);
    }
    assert.deepEqual(await homeRects(), before);
    assert.equal(await panel.locator(".inside .tile").count(), count);
    await screenshot(page, "expanded-" + count + (mobile ? "-mobile" : "-desktop"));
    if (hover) await page.mouse.move(1, 1);
    else if (mobile) await button(panel, "Close group").tap();
    else await page.keyboard.press("Escape");
    await panel.waitFor({ state: "hidden" });
  }
  if (!mobile) {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.mouse.move(1, 1);
    await folder.hover();
    await panel.waitFor();
    assert.ok(await button(panel, "Devices").isVisible());
    await page.mouse.move(1, 1);
    await panel.waitFor({state:"hidden"});
    await page.emulateMedia({ reducedMotion: "no-preference" });

    // Freeze the real hover expansion with an app directly under the mouse.
    // Playwright's locator.click() would normally wait until motion stops.
    await page.locator('dialog[aria-labelledby="group-title"]').evaluate(el => {
      el.animate = function (...args) {
        delete this.animate;
        const animation = this.animate(...args);
        animation.pause();
        animation.currentTime = 85;
        return animation;
      };
    });
    await folder.hover();
    await panel.waitFor();
    const tile = panel.locator(".inside .tile").first();
    const box = await tile.boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    assert.ok(await panel.evaluate(el => el.matches(":modal")));
    // A press that starts during expansion must not launch on release either.
    await page.mouse.down();
    await panel.evaluate(el => el.getAnimations()[0].finish());
    await button(panel, "Devices").waitFor();
    await page.mouse.up();
    assert.ok(await panel.isVisible());
    await button(panel, "Devices").click();
    await panel.waitFor({state:"hidden"});
  } else {
    // A large folder should scroll its own icons, including across rotation.
    await page.evaluate(async () => {
      const { AppLibrary } = await import("/src/app-library.svelte.ts");
      const { parsePackage } = await import("/src/fleet-apps.ts");
      const { memberKey } = await import("/src/app-layout.ts");
      const library = new AppLibrary();
      const stop = library.connect("", false);
      try {
        await new Promise(resolve => setTimeout(resolve, 0));
        for (let i = 0; i < 20; i++) {
          const app = { format: "ams.app/v1", id: "test.list" + i, name: "List " + i, view: "checklist" };
          await library.install({ ...parsePackage(JSON.stringify(app)), source: "own" });
        }
        const tools = library.groups[0];
        await library.saveGroup(tools, tools.name, [...tools.members, ...library.installed.map(memberKey)]);
      } finally { stop(); }
    });
    await page.reload();
    await group.tap();
    await panel.waitFor();
    await panel.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)));
    for (const size of [{ width: 390, height: 844 }, { width: 844, height: 390 }]) {
      await page.setViewportSize(size);
      await page.waitForFunction(() => {
        const panel = document.querySelector("dialog.expanded[open]");
        const area = document.querySelector(".pages").getBoundingClientRect();
        const box = panel.getBoundingClientRect();
        return ["top", "left", "bottom", "right"].every(edge => Math.abs(box[edge] - area[edge]) < 1);
      });
      const inside = panel.locator(".inside");
      await inside.locator(".tile").last().scrollIntoViewIfNeeded();
      assert.ok(await inside.evaluate(el => el.scrollTop > 0));
      await screenshot(page, "expanded-full-" + size.width);
    }
    await button(panel, "Close group").tap();
  }
  await page.context().close();
}
async function checkIconGestures(mobile) {
  const p = await view(mobile, true);
  const grid = p.locator(".pages .grid:not([inert])");
  const dock = p.locator(".dock");
  const client = mobile ? await p.context().newCDPSession(p) : null;
  const touch = (type, ...touchPoints) => client.send("Input.dispatchTouchEvent", { type, touchPoints });
  const point = async (locator, left = 0.5, top = 0.5) => {
    const b = await locator.boundingBox();
    return { x: b.x + left * b.width, y: b.y + top * b.height };
  };
  const down = async ({x, y}) => {
    if (mobile) return touch("touchStart", {x, y});
    await p.mouse.move(x, y);
    await p.mouse.down();
  };
  const move = ({x, y}) => mobile ? touch("touchMove", {x, y}) : p.mouse.move(x, y);
  const up = () => mobile ? touch("touchEnd") : p.mouse.up();
  const lift = async source => {
    await down(await point(source));
    await p.locator(".ghost").waitFor();
  };
  const drop = async target => {
    await move(target);
    await up();
    await p.locator(".ghost").waitFor({state: "detached"});
  };
  const blank = await point(grid, 0.8, 0.85);
  const launcher = button(p, "Launcher menu");
  const controls = p.getByRole("group", { name: "Launcher controls" });
  await p.mouse.click(blank.x, blank.y, { button: "right" });
  await controls.waitFor();
  const bounds = await controls.boundingBox();
  const toggle = await launcher.boundingBox();
  assert.ok(bounds.y + bounds.height <= p.viewportSize().height);
  if (mobile) {
    assert.ok(Math.abs(bounds.x + bounds.width - toggle.x - toggle.width) < 2);
    assert.ok(Math.abs(bounds.y - toggle.y - toggle.height - 6) < 2);
  } else {
    assert.ok(Math.abs(bounds.x - blank.x) < 2);
    await button(controls, "Layouts").hover();
    await controls.getByRole("group", { name: "Saved layouts" }).waitFor();
    await p.keyboard.press("Escape");
  }
  await p.keyboard.press("Escape");
  await controls.waitFor({ state: "hidden" });
  // Dismissing the layout editor over a Home icon or shortcut must consume
  // the whole gesture, even though the menu closes on pointerdown.
  // The inline layout menu covers the icon grid on narrow phones.
  const targets=[dock.locator("button").first()];
  if(!mobile)targets.push(grid.locator(".tile").first());
  for (const target of targets) {
    const pos=await point(target);
    await launcherAction(p, "Layouts");
    await click(controls,"Save current layout");
    await controls.locator("form").waitFor();
    assert.equal(await p.evaluate(({x,y})=>!!document.elementFromPoint(x,y)?.closest(".tools"),pos),false);
    await down(pos);
    await up();
    await controls.waitFor({state:"hidden"});
    await launcher.waitFor();
    assert.equal(await p.locator("dialog[open]").count(),0);
  }
  await grid.locator(".tile").first().click({ button: "right" });
  assert.equal(await controls.count(), 0);
  await p.getByRole("menuitem", {name:"Arrange Home"}).waitFor();
  await p.keyboard.press("Escape");
  await p.locator(".home-actions-menu[open]").waitFor({state:"detached"});
  await down(blank);
  await button(p, "Done").waitFor();
  await up();
  assert.equal(await p.locator(".ghost").count(), 0);
  const art = grid.locator(".art").first();
  const animation = () => art.evaluate(el => getComputedStyle(el).animationName);
  assert.match(await animation(), /jiggle/);
  await p.emulateMedia({ reducedMotion: "reduce" });
  assert.equal(await animation(), "none");
  await p.emulateMedia({ reducedMotion: "no-preference" });
  await screenshot(p, "editing-" + (mobile ? "mobile" : "desktop"));
  await down(blank);
  await up();
  await button(p, "Launcher menu").waitFor();

  // Holding an icon and releasing in place must not launch it.
  const devices = button(grid, "Devices");
  await lift(devices);
  await up();
  await button(p, "Done").waitFor();
  await devices.focus();
  await p.keyboard.press("Enter");
  await button(p,"Cancel move").waitFor();
  await button(p,"Cancel move").click();
  await lift(devices);
  const gap = grid.locator(".empty-slot").last();
  const address = el => [el.style.gridRow, el.style.gridColumn];
  const expected = await gap.evaluate(address);
  await move(await point(gap));
  await grid.locator(".empty-slot.over").waitFor();
  await screenshot(p, "placing-" + (mobile ? "mobile" : "desktop"));
  await drop(await point(gap));
  await p.locator(".hint").getByText(/Moved/).waitFor();
  assert.deepEqual(await devices.evaluate(address), expected);
  await click(p, "Auto A–Z");
  assert.notDeepEqual(await devices.evaluate(address), expected);
  await click(p, "Manual");
  await click(p, "Done");
  await p.reload();
  await devices.waitFor();
  assert.deepEqual(await devices.evaluate(address), expected);

  // A canceled drag never changes the persisted position.
  await lift(devices);
  await move(await point(button(grid, "Sharing")));
  if (mobile) await touch("touchCancel");
  else {
    await p.keyboard.press("Escape");
    await up();
  }
  await p.locator(".ghost").waitFor({ state: "detached" });
  assert.deepEqual(await devices.evaluate(address), expected);
  await lift(devices);
  const first = grid.locator(".tile").first();
  await move(await point(first, 0.1));
  await grid.locator(".before").waitFor();
  await up();
  await grid.locator(".tile").first().filter({ hasText: "Devices" }).waitFor();
  assert.equal(await p.locator("dialog[open]").count(), 0);

  // The edge offers one temporary page. A real drop makes it permanent.
  await lift(devices);
  await move(await point(grid, 0.99));
  await p.locator(".hint").getByText(/New page/).waitFor();
  await drop(await point(grid.locator(".empty-slot").first()));
  await devices.waitFor();
  await click(p, "Done");
  assert.equal(await p.locator(".pages .grid").count(), 2);
  await p.reload();
  await click(p, "Next page");
  await devices.waitFor();
  await lift(devices);
  await drop(await point(dock.locator("button").first()));
  await button(dock, "Change shortcut 1, Devices").waitFor();
  assert.equal(await p.locator(".pages .grid").count(), 1);
  await lift(dock.locator("button").first());
  await drop(await point(dock.locator("button").nth(1)));
  await button(dock, "Change shortcut 2, Devices").waitFor();
  await lift(dock.locator("button").nth(1));
  await drop(await point(grid.locator(".empty-slot").last()));
  await button(dock, "Add shortcut 2").waitFor();
  await devices.waitFor();
  await click(p, "Done");

  // Dragging one app out preserves the folder and its remaining app.
  await click(grid, "Tools group");
  await lift(button(p.locator("dialog[open]"), "Terminal"));
  await drop({x: 12, y: 30});
  await button(grid, "Terminal").waitFor();
  await click(grid, "Tools group");
  await button(p.locator("dialog[open]"), "Services").waitFor();
  assert.equal(await button(p.locator("dialog[open]"), "Terminal").count(), 0);
  await p.keyboard.press("Escape");
  await p.locator("dialog[open]").waitFor({ state: "detached" });
  await launcherAction(p, "Arrange");
  await click(grid, "Remove Devices from Home");
  await click(p, "Cancel");
  await devices.waitFor();
  await click(grid, "Remove Devices from Home");
  await click(p, "Remove from Home");
  await devices.waitFor({state:"detached"});
  await click(p, "Done");
  await p.reload();
  await launcherAction(p, "App Library");
  const library = p.getByRole("region", { name: "App Library" });
  await library.waitFor();
  await library.getByRole("heading", {name:"Built into AMS"}).waitFor();
  await button(library, "Open Sharing").waitFor();
  await screenshot(p, "library-index-" + (mobile ? "mobile" : "desktop"));
  await library.getByRole("searchbox").fill("devi");
  await button(library, "Devices").waitFor();
  assert.equal(await library.locator(".shelf .entry").count(), 1);
  await screenshot(p, "library-" + (mobile ? "mobile" : "desktop"));
  await click(library, "Add Devices to Home");
  await click(p, "Back");
  await devices.waitFor();
  const terminal = button(grid, "Terminal");
  const [row, column] = await devices.evaluate(address);
  await lift(terminal);
  await drop(await point(devices, 0.1));
  await p.locator(".hint").getByText(/Moved/).waitFor();
  assert.deepEqual(await terminal.evaluate(address), [row, String(Number(column) - 1)]);
  assert.deepEqual(await devices.evaluate(address), [row, column]);
  await client?.detach();
  await p.context().close();
  console.log("Home icon gestures passed on " + (mobile ? "touch" : "desktop"));
}

async function checkOrder(p, mobile) {
  const group = button(p, "Tools group");
  const icons = p.locator(".launcher .pages");
  const names = (root) =>
    root.locator(".tile").evaluateAll((nodes) => nodes.map((n) => n.getAttribute("aria-label")));
  const before = await names(icons);
  await launcherAction(p, "Arrange");
  if (mobile) {
    await group.tap();
    await button(p, "Services").tap();
  } else await group.dragTo(button(p, "Services"));
  await icons.locator(".tile").first().filter({ hasText: "Tools" }).waitFor();
  assert.equal(await p.locator("dialog[open]").count(), 0);
  await click(p, "Before recording");
  await click(p, "Services");
  const manual = [
    "Tools group",
    "Before recording",
    ...before.filter((n) => n !== "Tools group" && n !== "Before recording"),
  ];
  assert.deepEqual(await names(icons), manual);
  await click(p, "Done");
  await group.click();
  const inside = p.locator("dialog[open] .inside");
  const original = await names(inside);
  await button(p.locator("dialog[open]"), "Arrange").click();
  await click(p, original[1]);
  await click(p, original[0]);
  const moved = [original[1], original[0], ...original.slice(2)];
  assert.deepEqual(await names(inside), moved);
  await click(p, "Done");
  await click(p, "Close group");
  await launcherAction(p, "Arrange");
  await click(p, "Auto A–Z");
  await click(p, "Done");
  await p.reload();
  await group.waitFor();
  assert.deepEqual(await names(icons), [...manual].sort());
  await group.click();
  assert.deepEqual(await names(inside), [...original].sort());
  await click(p, "Close group");
  await launcherAction(p, "Arrange");
  await click(p, "Manual");
  await click(p, "Done");
  await p.reload();
  await group.waitFor();
  assert.deepEqual(await names(icons), manual);
  await group.click();
  assert.deepEqual(await names(inside), moved);
  await click(p, "Close group");
}

async function checkWidgets(mobile) {
  const p = await view(mobile);
  const visible = p.locator(".pages .grid:not([inert])");
  const editor = p.locator("dialog[open]");
  const performance = visible.locator(".widget:has(.performance-link)");
  const act = async (name) => {
    const root = name.endsWith(" widget") ? visible : p;
    return mobile ? button(root, name).tap() : click(root, name);
  };
  assert.equal(await visible.locator(".widget").count(), 2);
  assert.equal(await visible.locator('.widget[data-size="small"]').count(), 2);
  await visible.locator(".get-help").waitFor();
  if (mobile) {
    await p.setViewportSize({width:750, height:402});
    await p.waitForFunction(() => document.querySelector(".pages .grid")?.style.getPropertyValue("--rows") === "2");
    const help = visible.locator(".get-help");
    assert.ok(await help.evaluate(el => {
      const number = el.querySelector(".number-block").getBoundingClientRect();
      const box = el.getBoundingClientRect();
      return number.top >= box.top && number.bottom <= box.bottom + 1;
    }), "The Connect Number must fit a single landscape widget");
    await p.setViewportSize({width:390, height:844});
    await p.waitForFunction(() => !document.querySelector(".pages.landscape"));
  }
  const status = visible.getByRole("article", { name: "App Status" });
  await button(status, "Set up notifications").waitFor();
  await click(status, "2 ready to claim");
  await p.getByRole("dialog", { name: "Devices ready to claim" }).waitFor();
  await p.keyboard.press("Escape");
  await previewState(p);
  await p.evaluate(() => (window.preview.app.browserUpdate = { id: "newer", version: "1.2.3" }));
  await button(status, "Update available").waitFor();
  await p.evaluate(() => (window.preview.app.browserUpdate = null));
  await button(status, "Set up notifications").waitFor();
  await launcherAction(p, "Add widget");
  await editor.getByLabel("Find a widget").fill("Performance");
  await editor.locator(".pick").first().click();
  await click(editor, "Large");
  await click(editor, "Choose position");
  await act("Next page");
  await act("Place at row 2, column 2");
  await performance.waitFor();
  const position = () =>
    performance.evaluate((el) => [el.dataset.size, el.style.gridRow, el.style.gridColumn]);
  assert.deepEqual(await position(), ["large", "2 / span 2", "2 / span 2"]);
  assert.equal(await visible.locator(".tile").count(), 0);
  await p.reload();
  await button(p, "Tools group").waitFor();
  assert.equal(await performance.count(), 0);
  await act("Next page");
  assert.deepEqual(await position(), ["large", "2 / span 2", "2 / span 2"]);
  await launcherAction(p, "Arrange");
  await act("Edit Performance widget");
  await click(editor, "Small");
  await click(editor, "Save");
  assert.deepEqual(await position(), ["small", "2 / span 1", "2 / span 2"]);
  await act("Move Performance widget");
  await act("Next page");
  await act("Cancel move");
  assert.equal(await p.locator(".pages .grid").count(), 2);
  assert.deepEqual(await position(), ["small", "2 / span 1", "2 / span 2"]);
  if (mobile) {
    const client = await p.context().newCDPSession(p);
    const source = await button(visible, "Move Performance widget").boundingBox();
    const touch = (type, ...touchPoints) => client.send("Input.dispatchTouchEvent", { type, touchPoints });
    await touch("touchStart", { x: source.x + source.width / 2, y: source.y + source.height / 2 });
    const target = await button(visible, "Place at row 1, column 1").boundingBox();
    await touch("touchMove", { x: target.x + target.width / 2, y: target.y + target.height / 2 });
    await touch("touchEnd");
    await client.detach();
  } else {
    const source = await button(visible, "Move Performance widget").boundingBox();
    const grid = await visible.boundingBox();
    await p.mouse.move(source.x + source.width / 2, source.y + source.height / 2);
    await p.mouse.down();
    await p.mouse.move(grid.x + 20, grid.y + 20, { steps: 5 });
    await button(visible, "Place at row 1, column 1").waitFor();
    await p.mouse.up();
  }
  await p.waitForFunction(
    () => document.querySelector(".grid:not([inert]) .widget")?.style.gridRow === "1 / span 1"
  );
  assert.deepEqual(await position(), ["small", "1 / span 1", "1 / span 2"]);
  await act("Move Performance widget");
  await act("Previous page");
  await act("Place at row 1, column 1");
  await act("Done");
  assert.equal(await p.locator(".pages .grid").count(), 1);
  assert.equal(await performance.count(), 1);
  assert.equal(await visible.locator(".tile").count(), 7);
  await p.context().close();
}

async function checkStorage(mobile) {
  const p = await view(mobile);
  const label = mobile ? "phone" : "desktop";
  if(!mobile) await p.setViewportSize({width:1160,height:1100});
  await install(p, {format:"ams.app/v1",id:"test.notes",name:"Studio notes",visibility:"private",
    view:"page",page:{html:"<p>Notes</p>"}});
  for(const [id,name] of [["test.archive","Archive"],["test.sketch","Sketchbook"],["test.docs","Docs"]]){
    await install(p,{format:"ams.app/v1",id,name,visibility:"private",view:"page",page:{html:"<p>Document</p>"}});
  }
  await p.evaluate(async (mobile) => {
    const {registerBrowserBackend}=await import("/src/browser/browser-backend.ts");
    const {app}=await import("/src/store.svelte.ts");
    const {appData}=await import("/src/app-data.ts");
    for(const [id,bytes] of [["test.notes",1024],["test.sketch",16384],["test.docs",1024]]){
      const record=JSON.parse(localStorage.getItem("ams.apps.preview.v1")).find(r=>r.id===id).value;
      const volume=appData(record,app.fleetNetworkId??"",app.localId,{actor:"test",records:()=>[]},()=>true);
      await volume.request({action:"write",path:"sample",data:new Blob([new Uint8Array(bytes)])});
    }
    const GiB=1024**3;
    const devices=app.catalog.nodes;
    devices[0].summary={...devices[0].summary,storage:[
      {id:"data",kind:"ssd",name:"Studio SSD",total_bytes:512*GiB,available_bytes:232*GiB,removable:false}
    ]};
    const plan={
      allocations:devices.slice(0,3).map((node,i)=>({device:node.id,volume:"data",quotaBytes:GiB*[40,32,28][i],enabled:true})),
      deviceIntents:[],policy:{value:{replicas:2,reservePercent:10,pauseOnMetered:true,versionRetentionDays:30,rebalanceGibPerDay:50,attachmentLimitBytes:16*GiB}}
    };
    if(mobile) {
      app.browserWorkspace={};
      Object.defineProperty(navigator,"storage",{value:{estimate:async()=>({usage:3*GiB,quota:8*GiB})}});
    }
    let pinned=false,local=true;
    registerBrowserBackend({
      chat_action:()=>({used:GiB}),
      fleet_storage_status:()=>({plan,profiles:[],logicalUsedBytes:27*GiB,attachmentUsedBytes:6*GiB,appReplicaBytes:2*GiB,protectedCapacityBytes:(plan.policy.value.replicas===2?45:25.2)*GiB}),
      fleet_storage_set_allocation:({device,volume,quotaBytes,enabled})=>{
        Object.assign(plan.allocations.find(a=>a.device===device && a.volume===volume),{quotaBytes,enabled});
        window.changedVolume={volume,quotaBytes,enabled};
      },
      fleet_storage_set_policy:({policy})=>{plan.policy.value=policy;window.newPolicy=policy;},
      fleetfiles_logical_list:({parent})=>({parent,entries:[
        {path:parent+"/Project.mp4",name:"Project.mp4",kind:"file",size:GiB,materialized:local},
        {path:"Desktop/Attachments",name:"Attachments",kind:"directory"}]}),
      fleetfiles_activity:({paths})=>({active:[],queued:1,issues:[],waiting:[{path:"Desktop/Project.mp4",detail:"Preparing copy"}],goal:2,items:Object.fromEntries(paths.map(path=>[path,{state:pinned?"pinned":local?"local":"online",copies:1,pinned}]))}),
      fleetfiles_storage_action:({action})=>{pinned=action==="pin";if(action==="free") local=false;return {completed:1};}
    });
  },mobile);
  await click(p,"Settings");
  const panel=p.getByRole("region",{name:"Settings",exact:true});
  const sections=panel.getByRole("navigation",{name:"Settings sections"});
  await click(sections,"Storage");
  const content=panel.locator(".content");
  const back=()=>click(panel.locator(":scope > header"),"Back");
  const row=name=>content.getByRole("button",{name:new RegExp("^"+name)}).first().click();
  await content.getByRole("img",{name:/used.*available/}).waitFor();
  await screenshot(p,"storage-"+label);
  assert.ok(await content.evaluate(el=>el.scrollWidth<=el.clientWidth));
  if(!mobile) {
    assert.match(await content.innerText(),/21(\.0)? GB/);
    await row("Distribution");
    await content.getByLabel("Copies",{exact:true}).selectOption("3");
    await p.waitForFunction(()=>window.newPolicy?.replicas===3);
    assert.equal(await p.evaluate(()=>window.newPolicy.attachmentLimitBytes),16*1024**3);
    await content.getByLabel("Copies",{exact:true}).selectOption("2");
    await p.waitForFunction(()=>window.newPolicy?.replicas===2);
    await content.getByText("Waiting for a copy").click();
    await content.getByText(/Preparing copy/).waitFor();
    await screenshot(p,"storage-copies");
    await back();
    await row("Devices");
    await content.locator("summary").first().click();
    const drive=content.getByRole("switch",{name:"Studio SSD"});
    await drive.waitFor();
    await screenshot(p,"storage-devices");
    await drive.click();
    await p.waitForFunction(()=>window.changedVolume?.enabled===false);
    assert.equal(await p.evaluate(()=>window.changedVolume.quotaBytes),40*1024**3);
    await drive.click();
    await p.waitForFunction(()=>window.changedVolume.enabled);
    await back();
    await row("Files & folders");
    await content.locator("summary").first().click();
    assert.equal(await content.getByText("Attachments",{exact:true}).count(),0);
    await click(content,"Keep offline");
    await button(content,"Stop keeping offline").waitFor();
    await screenshot(p,"storage-files");
    await click(content,"Stop keeping offline");
    await click(content,"Free up space");
    await click(content,"Cancel");
    await click(content,"Free up space");
    await click(content,"Remove local copy");
    await content.getByText(/1 confirmed.*Online only/).waitFor();
    assert.equal(await button(content,"Free up space").count(),0);
    await back();
  }
  await row("Chat attachments");
  await content.getByLabel("Attachment storage",{exact:true}).waitFor();
  await screenshot(p,"storage-attachments-"+label);
  await back();
  await row("Apps & downloads");
  await button(content,"Clear unused packages").waitFor();
  await content.getByText("Installed files",{exact:true}).waitFor();
  await screenshot(p,"storage-packages-"+label);
  await back();
  await row("Synced app data");
  await content.getByText(/Choose an app to review/).waitFor();
  const sizes=content.locator("button.app .size");
  await sizes.filter({hasText:"16.0 KB"}).waitFor();
  assert.deepEqual(await content.locator("button.app b").allTextContents(),["Sketchbook","Docs","Studio notes","Archive"]);
  assert.deepEqual((await sizes.allTextContents()).map(s=>s.trim()),["16.0 KB","1.0 KB","1.0 KB","0 B"]);
  const search=content.getByLabel("Find an app",{exact:true});
  await search.fill("o");
  assert.deepEqual(await content.locator("button.app b").allTextContents(),["Sketchbook","Docs","Studio notes"]);
  await search.fill("");
  assert.ok(await content.evaluate(el=>el.scrollWidth<=el.clientWidth));
  await screenshot(p,"storage-sizes-"+label);
  await row("Studio notes");
  await content.locator("summary").filter({hasText:"App data"}).click();
  await content.getByLabel("Limit in MiB",{exact:true}).waitFor();
  await screenshot(p,"storage-apps-"+label);
  await click(content,"Delete");
  await click(content,"Confirm deletion");
  await content.getByRole("button",{name:/^Studio notes.*0 B/}).waitFor();
  assert.deepEqual(await content.locator("button.app b").allTextContents(),["Sketchbook","Docs","Archive","Studio notes"]);
  await back();
  if(mobile)await back();
  await click(sections,"Apps");
  await click(content,"Files & drives");
  await content.getByRole("group",{name:"Default Files view"}).waitFor();
  assert.equal(await content.getByText("Storage bins").count(),0);
  await screenshot(p,"files-settings-"+label);
  await p.context().close();
}

async function checkLayout(mobile) {
  const p = await view(mobile);
  const label = mobile ? "phone" : "desktop";
  const top = p.locator(".topbar");
  // Remove and restore the live status card through the ordinary widget picker.
  await launcherAction(p, "Arrange");
  await click(p, "Edit App Status widget");
  await click(p.locator("dialog[open]"), "Remove");
  await click(p, "Done");
  await p.reload();
  await button(p, "Tools group").waitFor();
  assert.equal(await p.locator(".grid .widget").count(), 1);
  await launcherAction(p, "Add widget");
  const picker = p.locator("dialog[open]");
  await picker.getByLabel("Find a widget").fill("App Status");
  await picker.locator(".pick").first().click();
  await click(picker, "Choose position");
  await click(p, "Place at row 1, column 3");
  await p.getByRole("article", { name: "App Status" }).waitFor();
  await top.getByRole("button", { name: /^Notifications/ }).click();
  const alerts = p.getByRole("group", { name: "Needs attention" });
  const firstClaim = alerts.getByRole("button", { name: /Ready to claim/ }).first();
  const device = await firstClaim.locator("strong").innerText();
  await firstClaim.click();
  const claim = p.getByRole("dialog", { name: "Devices ready to claim" });
  await claim.waitFor();
  assert.deepEqual(await claim.locator(".who-name").allInnerTexts(), [device]);
  await p.keyboard.press("Escape");
  await click(p, "Settings");
  const settings = p.getByRole("region", { name: "Settings", exact: true });
  const sections = settings.getByRole("navigation", { name: "Settings sections" });
  await sections.waitFor();
  assert.equal(await button(settings, "Settings menu").count(), 0);
  assert.ok(await sections.locator(".tab").evaluateAll(items => items.every(el => el.scrollWidth <= el.clientWidth)));
  assert.deepEqual(
    await sections.locator(".tab").evaluateAll((tabs) => tabs.slice(0, 2).map((t) => t.ariaLabel)),
    ["This Device", "Fleet"]
  );
  await screenshot(p, "settings-index-" + label);
  if (mobile) {
    assert.equal(await settings.locator(".content").count(), 0);
    await click(sections, "This Device");
  }
  await settings.getByRole("region", { name: "Device name" }).waitFor();
  if (mobile) await click(settings, "Back");
  assert.equal(await sections.locator(".tab[aria-current]").getAttribute("aria-label"), "This Device");
  for (const app of ["Chat", "Performance", "Agents"]) assert.equal(await button(sections, app).count(), 0);
  const search = sections.getByRole("searchbox", {name:"Search Settings"});
  await search.fill("PIN");
  await click(sections, "Security");
  await settings.locator(".content").getByRole("switch",{name:"Show in Recent"}).waitFor();
  if (mobile) await click(settings, "Back");
  else await backToApps(settings);
  assert.equal(await search.inputValue(), "PIN");
  await search.fill("mesh");
  assert.equal(await sections.locator(".tab").count(), 1);
  await button(sections, "Networking").waitFor();
  await search.fill("");
  if (!mobile) {
    await p.setViewportSize({ width: 620, height: 780 });
    await sections.waitFor({state:"hidden"});
    await click(settings, "Settings");
    await sections.waitFor();
  }
  await click(sections, "Apps");
  await settings.locator("section[aria-label]").first().waitFor();
  assert.equal(await sections.count(), 0);
  assert.equal(await settings.locator("header strong").innerText(), "Apps");
  if (!mobile) {
    await p.setViewportSize({ width: 1090, height: 780 });
    await sections.waitFor();
    assert.equal(await sections.locator("[aria-current]").innerText(), "Apps");
  }
  await screenshot(p, "settings-home-" + label);
  const content = settings.locator(".content");
  await button(content.getByRole("region", { name: "Quick launch" }), "Chat").waitFor();
  await button(content.getByRole("region", { name: "Quick launch" }), "Support").waitFor();
  await button(content.getByRole("region", { name: "Home" }), "Devices").waitFor();
  await button(content.getByRole("region", { name: "Tools" }), "Terminal").waitFor();
  for (const name of ["Performance", "Sharing"])
    await button(content.getByRole("region", { name: "Home" }), name).waitFor();
  const header = settings.locator(":scope > header");
  for (const name of ["Settings", "Chat", "Agents", "Performance", "Remote control"]) {
    await click(content, name);
    await content.getByRole("switch", { name: "Show in Recent" }).waitFor();
    assert.deepEqual(await header.locator("h1, .parent, strong").allInnerTexts(),
      ["Settings", "Apps", name === "Settings" ? "Settings App" : name]);
    assert.ok(await header.evaluate(el => el.scrollWidth <= el.clientWidth));
    assert.equal(await button(content, "Apps").count(), 0);
    if (name === "Agents") await content.getByRole("heading", { name: "Setup guides" }).waitFor();
    if (name === "Remote control" && !mobile)
      await content.getByRole("switch", { name: "Auto-Hide Mouse" }).waitFor();
    if (name === "Chat") {
      await content.getByText(/Show my device name alongside/).waitFor();
      const themes = content.getByRole("group", { name: "Chat themes" });
      const preview = content.getByRole("group", { name: "Chat color preview" });
      await click(themes, "Daylight");
      assert.equal(await button(themes, "Daylight").getAttribute("aria-pressed"), "true");
      assert.equal(await preview.locator(".sent").evaluate(el => getComputedStyle(el).color), "rgb(0, 0, 0)");
      await content.getByLabel("Custom sent messages").fill("#123456");
      assert.equal(await themes.locator("[aria-pressed=true]").count(), 0);
      assert.equal(await preview.locator(".sent").evaluate(el => getComputedStyle(el).color), "rgb(255, 255, 255)");
      assert.ok(await themes.evaluate(el => el.scrollWidth <= el.clientWidth));
      await click(content, "Reset colors");
      assert.equal(await button(themes, "Classic").getAttribute("aria-pressed"), "true");
    }
    if (name === "Performance" && !mobile) await content.getByText("Appearance", { exact: true }).waitFor();
    if (name === "Chat") await click(header, "Apps");
    else if (mobile && name === "Agents") await p.goBack();
    else await backToApps(settings);
    await content.locator("section[aria-label]").first().waitFor();
  }
  if (mobile) {
    await p.goBack();
    await sections.waitFor();
    await p.goBack();
  } else await click(settings, "Back");
  await click(top, "This Device");
  await settings.getByRole("region", { name: "Device name" }).waitFor();
  await click(settings, "Back");
  await click(p, "Agents");
  await click(p, "App settings");
  await content.getByRole("heading", { name: "Agents", exact: true }).waitFor();
  await backToApps(settings);
  await click(settings, "Back");
  await p.getByRole("button", { name: "Copy setup prompt" }).waitFor();
  await click(p.locator(".app-title"), "Back");
  for (const name of ["Devices", "Sharing", "Chat", "Files & drives", "Remote control", "Support"]) {
    await click(p.locator(".pages,.dock,dialog[open]"), name);
    await p.locator(".app-title strong").filter({ hasText: name }).waitFor();
    assert.equal(await p.locator("h1").filter({ hasText: name }).count(), 1);
    // Device actions such as a KVM's own Refresh are independent of the window.
    const refresh = p.locator(".topbar, .app-title").getByRole("button", { name: "Refresh", exact: true });
    assert.equal(await refresh.count(), 1, name + " has one header Refresh");
    assert.ok(await button(p.locator(mobile ? ".app-title" : ".topbar"), "Refresh").isVisible());
    if (name === "Remote control") {
      assert.equal(await p.getByText("Auto-Hide Mouse", { exact: true }).count(), 0);
      await button(p.locator(".app-title"), "Add device").waitFor();
    }
    await click(p.locator(".app-title"), "Back");
    await button(p, "Tools group").waitFor();
  }
  assert.equal(await button(p, "Recent").count(), 0);
  assert.equal(await p.getByRole("region", { name: "Recent" }).count(), 0);
  await launcherAction(p, "Add widget");
  await picker.getByLabel("Find a widget").fill("Recent");
  await picker.locator(".pick").filter({ hasText: "Recent" }).first().click();
  await click(picker, "Small");
  await click(picker, "Choose position");
  await click(p, "Place at row 1, column 1");
  const recent = p.getByRole("article", { name: "Recent", exact: true });
  const titles = () => recent.locator(".entry strong").allInnerTexts();
  await recent.waitFor();
  assert.deepEqual(await titles(), ["Support", "Remote control"]);
  await click(recent, "Remote control");
  await p.locator(".app-title strong").filter({ hasText: "Remote control" }).waitFor();
  await click(p.locator(".app-title"), "Back");
  await launcherAction(p, "Arrange");
  await click(p, "Edit Recent widget");
  await click(picker, "Large");
  await click(picker, "Save");
  await click(p, "Done");
  await p.reload();
  await recent.waitFor();
  assert.deepEqual(await titles(), [
    "Remote control",
    "Support",
    "Files & drives",
    "Chat",
    "Sharing",
    "Devices",
  ]);
  await click(recent, "Clear recent history");
  await recent.getByText(/will appear here/).waitFor();
  assert.deepEqual(await titles(), []);
  await launcherAction(p, "Arrange");
  await click(p, "Edit Recent widget");
  await click(picker, "Remove");
  await click(p, "Done");
  assert.equal(await recent.count(), 0);
  await install(p, { format: "ams.app/v1", id: "studio.sheet", name: "Studio notes", view: "checklist" });
  await install(p, { format: "ams.app/v1", id: "studio.todo", name: "Before recording", view: "checklist" });
  const group = button(p, "Tools group");
  const bg = p.getByRole("dialog", { name: "AllMyStuff background" });
  if (!mobile) {
    // A short label must not paint the entire row. Hover the space below
    // the content to also verify that the full cell still accepts input.
    const desktop = p.viewportSize();
    const tile = button(p, "Studio notes");
    for (const width of [319, 495]) {
      await p.setViewportSize({ width, height: 808 });
      await tile.hover();
      const box = await tile.boundingBox();
      await p.mouse.move(box.x + box.width / 2, box.y + box.height - 2);
      const highlight = await tile.evaluate((el) => {
        const face = el.querySelector(".tile-face");
        const rect = face.getBoundingClientRect();
        return {
          color: getComputedStyle(face).backgroundColor,
          top: el.querySelector(".art").getBoundingClientRect().top - rect.top,
          bottom: rect.bottom - el.querySelector("strong").getBoundingClientRect().bottom,
          space: el.getBoundingClientRect().bottom - rect.bottom,
        };
      });
      assert.notEqual(highlight.color, "rgba(0, 0, 0, 0)");
      assert.ok(
        highlight.space > 2 && Math.abs(highlight.top - highlight.bottom) < 1,
        JSON.stringify(highlight)
      );
    }
    await p.setViewportSize(desktop);
  }
  await click(p, "Launcher menu");
  const apps = button(p.getByRole("group", {name:"Launcher controls"}), "Apps");
  await apps.focus();
  await p.keyboard.press("ArrowRight");
  await button(p, "Install app").waitFor();
  assert.ok(await button(p, "Install app").evaluate(b => b === document.activeElement));
  await p.keyboard.press("Escape");
  await button(p, "Install app").waitFor({ state: "hidden" });
  assert.ok(await apps.evaluate(b => b === document.activeElement));
  const layoutsTrigger = button(p.getByRole("group", {name:"Launcher controls"}), "Layouts");
  await layoutsTrigger.focus();
  await p.keyboard.press("ArrowRight");
  const layoutsPanel = p.getByRole("group", { name: "Saved layouts" });
  await layoutsPanel.waitFor();
  assert.ok(await layoutsPanel.locator('button[aria-pressed=true]').evaluate(b => b === document.activeElement));
  await p.keyboard.press("Escape");
  await layoutsPanel.waitFor({ state: "hidden" });
  assert.ok(await layoutsTrigger.evaluate(b => b === document.activeElement));
  await p.keyboard.press("Escape");
  await apps.waitFor({ state: "hidden" });
  async function replaceSlot(from, to) {
    await launcherAction(p, "Arrange");
    await click(p, "Change shortcut 2, " + from);
    await click(p.getByRole("dialog", { name: "Choose quick launch app" }), to);
    await click(p, "Done");
    await p.reload();
    await button(p.locator(".dock"), to).waitFor();
    assert.equal(await button(p.locator(".pages"), to).count(), 0);
  }
  await launcherAction(p, "Arrange");
  await click(p, "Change shortcut 4, Remote control");
  await click(p, "Remove from Quick launch");
  await click(p, "Done");
  await p.reload();
  await button(p.locator(".pages"), "Remote control").waitFor();
  assert.equal(await p.locator(".dock button").count(), 4);
  await launcherAction(p, "Arrange");
  await click(p, "Add shortcut 4");
  await click(p.getByRole("dialog", { name: "Choose quick launch app" }), "Remote control");
  await click(p, "Done");
  await button(p.locator(".dock"), "Remote control").waitFor();
  assert.equal(await p.locator(".dock button").count(), 5);
  await launcherAction(p, "Arrange");
  if (mobile) {
    await button(p, "Studio notes").tap();
    await button(p, "Replace shortcut 2, Support").tap();
  } else {
    await button(p, "Studio notes").dragTo(p.locator(".dock button").nth(1));
  }
  await button(p, "Change shortcut 2, Studio notes").waitFor();
  await click(p, "Done");
  await p.reload();
  await button(p.locator(".dock"), "Studio notes").waitFor();
  await click(p.locator(".dock"), "Studio notes");
  await p.locator(".app-title strong").filter({ hasText: "Studio notes" }).waitFor();
  await p.getByLabel("New item").waitFor();
  await click(p, "Back");
  assert.equal(await button(p.locator(".pages"), "Studio notes").count(), 0);
  await group.click();
  await button(p.locator("dialog[open]"), "Terminal").waitFor();
  await click(p, "Close group");
  await replaceSlot("Studio notes", "Support");
  await button(p.locator(".pages"), "Studio notes").waitFor();
  await group.click();
  assert.deepEqual(await p.locator("dialog[open] .tile").allInnerTexts(), [
    "Services",
    "Terminal",
  ]);
  await click(p.locator("dialog[open]"), "Edit");
  await click(p, "Ungroup");
  await p.reload();
  await button(p, "Terminal").waitFor();
  assert.equal(await group.count(), 0);
  if (mobile) {
    const client = await p.context().newCDPSession(p);
    const point = async (name) => {
      const box = await button(p, name).boundingBox();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    const from = await point("Terminal"),
      to = await point("Performance");
    const touch = (type, ...touchPoints) => client.send("Input.dispatchTouchEvent", { type, touchPoints });
    await touch("touchStart", from);
    await p.locator(".ghost").waitFor();
    await touch("touchMove", to);
    await touch("touchEnd");
    await client.detach();
  } else await button(p, "Terminal").dragTo(button(p, "Performance"));
  const title = p.getByLabel("Group name");
  assert.equal(await title.inputValue(), "Folder");
  await screenshot(p, "new-folder-" + label);
  assert.deepEqual(await p.locator("dialog[open] .inside .tile").allInnerTexts(), ["Performance", "Terminal"]);
  await title.fill("Tools");
  await click(p, "Done");
  await group.waitFor();
  assert.equal(await button(p, "Terminal").count(), 0);
  if (!mobile) {
    await button(p, "Studio notes").dragTo(group);
    await group.getByText("3 apps").waitFor({ state: "attached" });
    await click(p, "Done");
  }
  await checkOrder(p, mobile);
  await launcherAction(p, "Background");
  await click(bg, "Classic");
  await click(p, "Sunset");
  await screenshot(p, "background-" + label);
  await click(p, "Apply to layout");
  await bg.waitFor({ state: "hidden" });
  await p.reload();
  await group.waitFor();
  await p.locator(".workspace-wallpaper > [data-preset=Sunset]").waitFor();
  await screenshot(p, "groups-" + label);
  for (const name of ["Devices", "Sharing"]) {
    await click(p, name);
    await p.locator(".workspace-wallpaper > [data-preset=Sunset]").waitFor();
    if (name !== "Devices")
      assert.equal(
        await p.locator(".tasks").evaluate((el) => getComputedStyle(el).backgroundColor),
        "rgba(0, 0, 0, 0)"
      );
    await click(p.locator(".app-title"), "Back");
  }
  await group.click();
  await screenshot(p, "inside-" + label);
  await click(p.locator("dialog[open]"), "Edit");
  await title.fill("Utilities");
  if (!mobile) await p.getByRole("checkbox", { name: "Studio notes" }).uncheck();
  await p.getByRole("checkbox", { name: "Services" }).check();
  await click(p, "Save");
  await click(p, "Utilities group");
  await click(p, "Services");
  await p.locator(".app-title strong").filter({ hasText: "Services" }).waitFor();
  await click(p, "Back");
  await click(p, "Utilities group");
  await click(p.locator("dialog[open]"), "Edit");
  await click(p, "Ungroup");
  await button(p, "Services").waitFor();
  assert.equal(await p.locator(".tile").count(), 10);
  await launcherAction(p, "New group");
  await title.fill("Studio");
  for (const name of ["Studio notes", "Before recording"]) await p.getByRole("checkbox", { name }).check();
  await click(p, "Create group");
  await button(p, "Studio group").waitFor();
  const file = await p.screenshot();
  await launcherAction(p, "Background");
  await bg
    .locator('input[type=file][accept^="image/"]')
    .setInputFiles({ name: "private-name.png", mimeType: "image/png", buffer: file });
  await bg.locator(".preview img").waitFor();
  await click(p, "Cancel");
  await p.locator(".workspace-wallpaper > [data-preset=Sunset]").waitFor();
  await launcherAction(p, "Background");
  await bg
    .locator('input[type=file][accept^="image/"]')
    .setInputFiles({ name: "private-name.png", mimeType: "image/png", buffer: file });
  await bg.locator(".preview img").waitFor();
  await click(p, "Apply to layout");
  await p.reload();
  await p.locator(".workspace-wallpaper > img").waitFor();
  assert.ok(
    await p.locator(".workspace-wallpaper > img").evaluate(async (el) => {
      await el.decode();
      return el.naturalWidth > 0 && el.src.startsWith("data:image/jpeg;base64,");
    })
  );
  assert.ok(!(await p.evaluate(() => localStorage.getItem("ams.apps.preview.v1").includes("private-name"))));
  await launcherAction(p, "Background");
  await click(bg, "Classic");
  await click(p, "Default");
  await click(p, "Apply to layout");
  await bg.waitFor({ state: "hidden" });
  assert.equal(await p.locator(".workspace-wallpaper > img").count(), 0);
  assert.ok(
    !(await p.evaluate(() => localStorage.getItem("ams.apps.preview.v1").includes(":launcher/photo/")))
  );
  await p.context().close();
  console.log("Verified grouping and backgrounds on " + label);
}

// Use separate stores for the publisher and recipient. Only the node
// boundary is simulated. The installer gets exactly the Chat message.
async function previewState(page) {
  await page.evaluate(async () => {
    // Import the same modules as Vite, including its current HMR timestamp.
    const getModule = (file) =>
      import(
        performance.getEntriesByType("resource").find((e) => e.name.includes("/src/" + file + ".ts"))?.name ||
          "/src/" + file + ".ts"
      );
    const { app } = await getModule("store.svelte");
    const { inbox } = await getModule("chat.svelte");
    if (app.backendConnected) throw Error("This test needs the offline preview");
    const { hostFolders } = await getModule("app-folder-sources.svelte");
    window.preview = { app, inbox, hostFolders };
  });
}
// Exercise the actual toolbar and refresh flow with local stand-ins for the
// browser's network and update checks. Keep the app library and viewer live.
async function refreshViewer(page, header) {
  await page.evaluate(async () => {
    const { app } = window.preview;
    const { registerBrowserBackend } = await import("/src/browser/browser-backend.ts");
    window.preview.reconnects = 0;
    registerBrowserBackend({ network_reconnect: () => window.preview.reconnects++ });
    window.preview.workspace = app.browserWorkspace;
    app.browserWorkspace = {
      refreshDevice() {},
      refreshStorage() {},
      refreshCatalog() {},
      updates: { current: "fixture", check: () => ({ id: "fixture" }) },
    };
  });
  await click(page.locator(header), "Refresh");
  await page.locator(".refresh-panel.done, .refresh-panel.connecting").waitFor();
  const reconnects = await page.evaluate(async () => {
    const { registerBrowserBackend } = await import("/src/browser/browser-backend.ts");
    registerBrowserBackend({});
    window.preview.app.browserWorkspace = window.preview.workspace;
    return window.preview.reconnects;
  });
  assert.equal(reconnects, 1);
}

async function deliveryFixture() {
  const p = await view(false);
  await previewState(p);
  await p.evaluate(async () => {
    const { app, inbox } = window.preview;
    app.localNode.id = app.localId = "studiohost";
    app.localNode.label = "Studio Mac";
    app.exposedSites = { ...app.exposedSites, "tcp:5173": "Studio clock" };
    app.syncLocalSites();
    // A normal folder, never mounted or granted to another fleet. Only
    // the native picker and Files registration cross the desktop boundary.
    app.localNode.features = [...(app.localNode.features ?? []), "files"];
    const { hostFolders } = window.preview;
    hostFolders.desktop = true;
    hostFolders.pick = async () => (window.cancelPicker ? null : "/private/studio/Exports");
    hostFolders.register = async (...args) => {
      window.registered = args;
      return { id: "exports", label: "Exports", path: args[1] };
    };
    const existing = app.shareCapGrants("person:alex", "terminal", "studiohost", "Studio Mac");
    app.durableShares = [
      {
        person: { id: "direct:alex", name: "Alex" },
        nodes: ["alex"],
        grants: existing,
        out_grants: existing,
        in_grants: [],
      },
    ];
    const side = (key, name) => ({ key, name, anchor: key, devices: [{ key, label: name }], fleet: true });
    app.direct = {
      ...app.direct,
      links: [{ id: "studio-test", local: side("studiohost", "Studio"), remote: side("alex", "Alex") }],
    };
    window.edits = [];
    const send = inbox.send.bind(inbox);
    inbox.send = async (...args) => {
      if (window.failChat) throw Error("Chat offline");
      return send(...args);
    };
    app.replaceDeviceShare = async (sender, peer, grants, expected, route) => {
      window.edits.push(JSON.parse(JSON.stringify({ sender, peer, grants, expected, route })));
      if (window.failGrant) return false;
      app.durableShares[0].out_grants = grants;
      return true;
    };
  });
  return p;
}

async function checkChatPictureMenu() {
  const p = await deliveryFixture();
  await p.evaluate(async () => {
    const { inbox } = window.preview;
    const preview = document.createElement("canvas").toDataURL("image/jpeg").split(",")[1];
    inbox.demo.push({
      thread:"fleet:studio-test", id:"picture", seq:1, at:Date.now(), text:"", author:"alex", name:"Alex",
      attachment:{ name:"Sunset.jpg", size:4321, sha256:"a".repeat(64), preview },
    });
    await inbox.refresh();
  });
  await open(p, "Chat");
  const thumb = p.locator(".msg .thumbnail").filter({has:p.getByAltText("Sunset.jpg")});
  if (!(await thumb.isVisible())) await p.locator(".person").filter({hasText:"Alex"}).first().click();
  await thumb.waitFor();
  // Simulate the desktop boundary only. Neither the private preview nor
  // an interrupted, canceled or subsequently deleted save can be revealed.
  await p.evaluate(() => {
    const { app } = window.preview;
    window.__TAURI_INTERNALS__ = { invoke: async (cmd,args) => {
      if (cmd === "save_chat_image") {
        window.saveRequest = args;
        return window.testPath || null;
      }
      if (cmd === "chat_download_exists") return args.path === window.testPath && args.size === 4321;
      if (cmd === "local_file_open") window.reveal = args;
      if (cmd === "chat_action" && args.payload.action === "photo_cache") return {cached:true};
    }};
    app.downloadSharedFile = async (_host, file, mode) => {
      if (mode !== "preview") throw Error("Unexpected download");
      const token = "chat:preview:picture";
      app.sharedDownloads[token] = { ...file, token, state:"fetching", preview:true };
      setTimeout(() => { app.sharedDownloads[token].state = "done"; }, 30);
    };
  });
  const action = name => p.getByRole("menuitem", { name, exact:true });
  const reveal = action(/^Show in (File Explorer|Finder|folder)$/);
  await thumb.click({button:"right"});
  await action("Download").waitFor();
  assert.equal(await reveal.count(), 0);
  await action("Save as…").click();
  await p.waitForFunction(() => window.saveRequest?.saveAs);
  assert.equal(await p.evaluate(() => window.saveRequest.file.name), "Sunset.jpg");
  await thumb.click({button:"right"});
  await action("Download").waitFor();
  assert.equal(await reveal.count(), 0);
  await p.evaluate(() => window.testPath = "/exports/New name.jpg");
  await action("Save as…").click();
  await p.waitForFunction(() => window.preview.app.sharedDownloads["chat:picture"]?.state === "done");
  await thumb.click({button:"right"});
  await reveal.click();
  await p.waitForFunction(() => window.reveal?.reveal);
  assert.equal(await p.evaluate(() => window.reveal.path), "/exports/New name.jpg");
  await p.evaluate(() => window.testPath = null);
  await thumb.click({button:"right"});
  await action("Download").waitFor();
  assert.equal(await reveal.count(), 0);
  await p.context().close();
}

async function checkAppCommands() {
  const p = await deliveryFixture();
  const results = await p.evaluate(async () => {
    const { app, inbox, hostFolders } = window.preview;
    const { AppLibrary } = await import("/src/app-library.svelte.ts");
    const { appCommand } = await import("/src/app-commands.ts");
    const library = new AppLibrary();
    const stop = library.connect(app.fleetNetworkId ?? "", false);
    const run = (op, args = {}) => appCommand(library, { op, ...args });
    async function rejects(op, args) {
      try { await run(op, args); } catch { return; }
      throw Error("Unexpected success: " + op);
    }
    try {
      await new Promise(resolve => setTimeout(resolve, 0));
      await hostFolders.choose("studiohost", () => true);
      const id = "commands.clock", dry = { "dry-run": true };
      const def = { format: "ams.app/v1", id, name: "Clock", visibility: "private", view: "connection",
        client: { kind: "browser", server: true },
        setup: { launch: "client", services: [], apps: [], drives: [{ name: "Files", optional: true }] } };
      const file = { package: JSON.stringify(def) };
      const before = (await run("list")).length;
      const validated = await run("validate", file);
      const unmarked = { package: JSON.stringify({...def, visibility:undefined}) };
      for (const [input, expected] of [[file,"private"],[unmarked,"requestable"],
        [{...unmarked,visibility:"private"},"private"],[{...file,visibility:"public"},"public"]]) {
        const draft = await run("create", { ...input, ...dry });
        if (draft.record.app.visibility !== expected) throw Error("Wrong authoring visibility");
      }
      const inline = { package: JSON.stringify({...def,desktop:"main-if-open"}) };
      for (const [input, expected] of [[file,"window"],[inline,"main-if-open"],
        [{...file,desktop:"main-if-open"},"main-if-open"],[{...inline,desktop:"window"},"window"]]) {
        const draft = await run("create", { ...input, ...dry });
        if (draft.record.app.desktop !== expected) throw Error("Wrong desktop placement");
      }
      if ((await run("validate", unmarked)).record.app.visibility !== undefined)
        throw Error("Reading a legacy file changed its visibility");
      await run("create", { ...file, ...dry });
      if ((await run("list")).length !== before) throw Error("Preview wrote an app");
      await run("create", file);
      await rejects("create", file);
      await rejects("bind", { id, service: "unknown" });
      const { services, folders } = await run("resources");
      const service = services.find(s => s.ref.site === "tcp:5173").key;
      const drive = [folders.find(f => f.ref.id === "exports").key];
      await run("bind", { id, service, drive });
      const inspection = await run("inspect", { id });
      await rejects("update", { id, package: JSON.stringify({ ...def, id: "wrong" }) });
      const update = await run("update", { id, package: JSON.stringify({ ...def, name: "Clock two" }) });
      const fleet = (await run("fleets")).find(r => r.key === "fleet:studio-test").key;
      const send = { id, fleet, mode: "use-mine" };
      const messages = inbox.demo.length;
      const plan = await run("share", { ...send, grant: true, ...dry });
      await rejects("share", { ...send, grant: true });
      await rejects("share", { ...send, mode: "run-their-own", grant: true, yes: true });
      if (window.edits.length || inbox.demo.length !== messages) throw Error("Preview had side effects");
      const copy = await run("share", { ...send, mode: "run-their-own" });
      const body = inbox.demo.at(-1).text;
      if (body.includes("tcp:5173") || body.includes("exports") || window.edits.length) throw Error("Copy leaked references");
      await run("share", send);
      if (window.edits.length) throw Error("Invitation granted access");
      await run("share", { ...send, grant: true, yes: true });
      await rejects("remove", { id });
      await run("remove", { id, ...dry });
      await run("remove", { id, yes: true });
      await rejects("inspect", { id });
      await run("install", file);
      await rejects("update", { id, ...file });
      await rejects("share", { ...send, mode: "run-their-own" });
      await rejects("launch", { id, allow: ["binary.launch"] });
      await run("launch", { id, ...dry });
      const opened = await run("launch", { id });
      library.securityScope = "different";
      await rejects("list");
      return [validated.installed, inspection.record.source, update.record.app.name, update.record.binding.site,
        update.record.attachments.drives[0].id, plan.grants.length, copy.delivery, window.edits.length, opened.launched];
    } finally { stop(); }
  });
  assert.deepEqual(results, [false, "own", "Clock two", "tcp:5173", "exports", 2, "copy", 1, "app"]);
  await p.context().close();
  console.log("App commands passed with offline services and Chat");
}

async function checkAppDelivery() {
  const p = await deliveryFixture();
  const d = p.locator("dialog[open]").last();
  await launcherAction(p, "Create app");
  assert.ok(await d.getByRole("radio", { name: "Browser app", exact: true }).isChecked());
  await click(d, "Go to Review");
  await d.getByRole("alert").filter({ hasText: "name" }).waitFor();
  assert.ok(await d.getByRole("radio", { name: "Requestable", exact: true }).isChecked());
  await d.getByRole("radio", { name: "Private", exact: true }).check();
  await click(d, "Choose app icon");
  await click(d, "Film icon");
  await click(d, "Color ocean");
  await click(d, "Done");
  await d.getByLabel("App name").fill("Studio clock");
  await click(d, "Next");
  await d.getByRole("radio", { name: "Fleet service" }).check();
  await d.locator("select").first().selectOption("host:tcp:5173");
  const support = d.getByRole("group", { name: "Device compatibility" });
  await support.getByText("Local port required").waitFor();
  await d.getByText("Device requirements", { exact: true }).click();
  await d.getByLabel("Requires a computer").check();
  await support.getByText("Computer required").waitFor();
  await d.getByLabel("Requires a computer").uncheck();
  await d.getByLabel("How does it work?").selectOption({ label: "Self-contained page" });
  await support.getByText("Check phone support").waitFor();
  await d.getByLabel("Open in external browser").check();
  await support.getByText("Local port required").waitFor();
  await d.getByLabel("Open in external browser").uncheck();
  await support.getByText("Check phone support").waitFor();
  await click(d, "Next");
  const shortcut = d.getByLabel("Shared folder (optional)");
  await p.evaluate(() => (window.cancelPicker = true));
  await shortcut.selectOption("browse/studiohost");
  assert.equal(await shortcut.inputValue(), "");
  assert.equal(await p.evaluate(() => window.registered), undefined);
  await p.evaluate(() => (window.cancelPicker = false));
  await shortcut.selectOption("browse/studiohost");
  assert.equal(await shortcut.inputValue(), "studiohost:exports");
  assert.deepEqual(await p.evaluate(() => window.registered), ["studiohost", "/private/studio/Exports", ""]);
  assert.equal(await p.evaluate(() => window.edits.length), 0);
  await click(d, "+ Add drive");
  const folderRow = d.getByLabel("Folders to map 1");
  await support.getByText("Computer required").waitFor();
  await d.getByLabel("drive 1 requirement").selectOption({ label: "Optional" });
  await support.getByText("Check phone support").waitFor();
  await folderRow.selectOption("browse/studiohost");
  await d.getByText("This folder is already in the setup.").waitFor();
  assert.equal(await folderRow.inputValue(), "");
  await click(d, "Remove drive 1");
  await click(d, "Next");
  await d.getByText("Open specific items from Chat").click();
  await d.getByLabel("Chat links (optional)").fill("cue");
  await d.getByLabel("App ID for links (optional)").fill("studio.clock");
  await click(d, "Review app");
  await click(d, "Create app");
  // The icon's Share action opens the preselected composer. A delivery
  // change preserves the chat, never approval to edit the host's grants.
  const tile = button(p.locator(".pages"), "Studio clock");
  await tile.click({ button: "right" });
  await p.getByRole("menuitem", {name:"Share app", exact:true}).click();
  await d.getByRole("heading", { name: "Share Studio clock" }).waitFor();
  await d.locator(".favorites button").filter({hasText:"Alex"}).click();
  await d.getByLabel(/Give .* access/).check();
  await d.locator(".mode").filter({hasText:"Run their own"}).click();
  await d.getByText("Independent copy", {exact:true}).waitFor();
  assert.equal(await d.locator(".scopes").count(), 0);
  assert.equal(await d.getByLabel("Choose a chat").inputValue(), "fleet:studio-test");
  assert.ok(await button(d, "Send copy").isEnabled());
  await screenshot(p, "home-copy");
  await d.locator(".mode").filter({hasText:"Use mine"}).click();
  assert.equal(await d.getByLabel(/Give .* access/).isChecked(), false);
  await screenshot(p, "home-share");
  const sendOnly = button(d, "Send invitation only");
  assert.ok(await sendOnly.evaluate(el => el.getBoundingClientRect().bottom <= innerHeight));
  await p.setViewportSize({width:390,height:844});
  await screenshot(p, "home-share-phone");
  assert.ok(await d.evaluate(el => el.scrollWidth <= el.clientWidth));
  await click(d, "Close");
  await p.setViewportSize({width:1090,height:780});
  assert.equal(await p.evaluate(() => window.edits.length), 0);
  await open(p, "Chat");
  await p.locator("button").filter({ hasText: /Alex/ }).first().click();
  await click(p, "Share app in Chat");
  // Make a website app directly in this conversation. The editor keeps the
  // chat, can suggest a name, and never sends just because creation finished.
  await d.getByRole("button", { name: /^Create an app/ }).click();
  await d.getByLabel("Website", { exact: true }).fill("https://studio.example.org/scoreboard");
  await screenshot(p, "chat-create-website");
  await click(d, "Review now");
  await d.getByRole("heading", { name: "studio.example.org", exact: true }).waitFor();
  await click(d, "Create & share");
  await d.getByText(/^To Alex/).first().waitFor();
  await d.getByText("Open the same website", {exact:false}).first().waitFor();
  await d.locator(".app-invite").getByText("https://studio.example.org/scoreboard", {exact:true}).waitFor();
  assert.equal(await d.locator(".mode").count(), 0);
  assert.ok(await button(d, "Send to Chat").isEnabled());
  assert.equal(await p.locator(".msg .app-invite").count(), 0);
  await screenshot(p, "chat-share-website");
  await click(d, "Close");
  await click(p, "Share app in Chat");
  await d.locator(".choice").filter({ hasText: "Studio clock" }).click();
  assert.equal(await d.locator(".mode").filter({hasText:"Use mine"}).getAttribute("aria-pressed"), "true");
  await d.getByLabel("Open at").selectOption("cue");
  await d.getByLabel("Item ID").fill("break");
  assert.equal(await d.locator("textarea").count(), 0);
  assert.equal(await button(d, "Copy invitation").count(), 0);
  const grant = d.getByLabel(/Give .* access/);
  await button(d, "Send invitation only").waitFor();
  assert.equal(await p.evaluate(() => window.edits.length), 0);
  assert.equal(await p.evaluate(() => JSON.stringify(localStorage).includes("/private/studio")), false);
  await grant.check();
  await d.getByLabel("Item ID").fill("pause");
  assert.equal(await grant.isChecked(), false);
  await d.getByLabel("Item ID").fill("break");
  await grant.check();
  await screenshot(p, "delivery-share");
  await p.evaluate(() => (window.failGrant = true));
  await click(d, "Grant & send");
  await d.getByRole("alert").waitFor();
  assert.equal(await p.locator(".msg .app-invite").count(), 0);
  await p.evaluate(() => {
    window.failGrant = false;
    window.failChat = true;
  });
  await grant.check();
  await click(d, "Grant & send");
  await d.getByText(/Chat offline/).waitFor();
  assert.equal(await d.getByText("Already shared").count(), 2);
  await p.evaluate(() => (window.failChat = false));
  await click(d, "Send to Chat");
  await button(p, "Open destination").waitFor();
  const { message, edits } = await p.evaluate(async () => {
    const { inbox } = window.preview;
    return { message: inbox.demo.at(-1)?.text, edits: window.edits };
  });
  assert.equal(edits.length, 2);
  const card = JSON.parse(message.split("\n")[1]);
  assert.equal(card.app.visibility, "private");
  assert.equal(card.app.icon, "film:ocean");
  assert.deepEqual(card.audience, { from: "studiohost", to: "alex" });
  const { grants, route, expected, sender, peer } = edits.at(-1);
  assert.deepEqual([sender, peer, route], ["studiohost", "alex", "studio-test"]);
  assert.deepEqual(expected, [grants[0].id]);
  assert.deepEqual(
    grants.map((g) => g.capability),
    ["studiohost:terminal", "studiohost:site:tcp:5173", "studiohost:folder:exports"]
  );
  assert.doesNotMatch(message, /grant:|expires|subject|terminal|"path"|\/private\/studio/);
  assert.doesNotMatch(JSON.stringify(grants), /\/private\/studio/);
  assert.ok(message.includes("ams://app/studio.clock/cue/break"));
  await click(p, "Open destination");
  await checkBreak(p);
  await click(p, "App controls");
  await click(p, "Share app at this link");
  assert.equal(await d.getByLabel("Item ID").inputValue(), "break");
  await d.getByLabel("Choose a chat").selectOption("fleet:studio-test");
  assert.equal(await d.getByText("Already shared").count(), 2);
  await click(d, "Send to Chat");
  await button(p, "Open destination").waitFor();
  assert.equal(await p.evaluate(() => window.edits.length), 2);
  // The conversation has several entries in its navigation history.
  await p.evaluate(() => window.preview.app.openTask("home"));
  // The arrow is part of the launcher. Connection details live in the menu.
  const badge = tile.locator('[data-app-sharing="out"]');
  await badge.click();
  await p.locator(".app-frame iframe").waitFor();
  await p.evaluate(() => window.preview.app.openTask("home"));
  // A long press hides the arrow. Its touchend still needs to reach the launcher.
  await badge.click({trial:true});
  const touch = await p.context().newCDPSession(p);
  const box = await badge.boundingBox();
  await touch.send("Emulation.setTouchEmulationEnabled", {enabled:true});
  await touch.send("Input.dispatchTouchEvent", {
    type:"touchStart", touchPoints:[{x:box.x+box.width/2, y:box.y+box.height/2}]
  });
  await p.locator(".launcher.arranging").waitFor();
  await touch.send("Input.dispatchTouchEvent", {type:"touchEnd", touchPoints:[]});
  await touch.detach();
  await p.getByRole("menuitem", {name:"Share app", exact:true}).waitFor();
  await p.keyboard.press("Escape");
  await badge.click({button:"right"});
  await p.getByRole("menuitem", {name:"Shared connections", exact:true}).click();
  const overview = p.getByRole("dialog", {name:"App sharing",exact:true});
  await overview.getByText("Shared by me").first().waitFor();
  assert.equal(await overview.getByText("Manage ↗").count(), 2);
  await screenshot(p,"home-shared-by-me");
  await click(overview,"Share…");
  await d.getByRole("heading",{name:"Share Studio clock"}).waitFor();
  await click(d,"Close");
  await tile.click({button:"right"});
  await p.getByRole("menuitem", {name:"Make Widget", exact:true}).click();
  await click(d, "Choose position");
  await p.getByRole("button", {name:/^Place at row /}).filter({visible:true}).first().click();
  const widget = p.locator('[data-home-widget]').filter({hasText:"Studio clock"});
  await widget.locator('[data-app-sharing="out"]').click();
  await p.locator(".app-frame iframe").waitFor();
  await p.evaluate(() => window.preview.app.openTask("home"));
  await p.evaluate(() => { window.preview.app.durableShares[0].out_grants = []; });
  await tile.locator("[data-app-sharing]").waitFor({state:"detached"});
  await p.context().close();

  const r = await view(true),
    rd = r.locator("dialog[open]").last();
  await previewState(r);
  await r.evaluate(
    async ({ grants, message }) => {
      const { app, inbox } = window.preview;
      const contact = app.node("alex");
      app.catalog.nodes = app.catalog.nodes.filter((n) => n.id !== "alex");
      app.localNode.id = app.localId = "alex";
      const side = (key, name) => ({ key, name, anchor: key, devices: [{ key, label: name }], fleet: true });
      app.direct = {
        ...app.direct,
        links: [
          { id: "studio-test", local: side(app.localId, "Alex"), remote: side("studiohost", "Studio") },
        ],
      };
      app.catalog.nodes.push({
        ...contact,
        id: "studiohost",
        label: "Studio Mac",
        online: true,
        sites: [{ id: "tcp:5173", label: "Studio clock", port: 5173, scheme: "http" }],
        relationship: { kind: "shared", person: { id: "direct:studiohost", name: "Studio" }, grants },
      });
      inbox.demo.push({
        thread: "fleet:studio-test",
        id: crypto.randomUUID(),
        seq: 1,
        at: Date.now(),
        text: message,
        author: "studiohost",
        name: "Studio",
      });
      await inbox.refresh();
    },
    { grants: grants.slice(1), message }
  );
  await open(r, "Chat");
  if (!(await button(r, "Review app").isVisible()))
    await r.locator("button").filter({ hasText: "Studio" }).first().click();
  await button(r, "Review app").waitFor();
  await r.locator('.invitation [data-app-icon="film:ocean"]').waitFor();
  await screenshot(r, "delivery-chat");
  await click(r, "Review app");
  await rd.getByText("cue/break", { exact: true }).waitFor();
  await rd.getByText(/You can’t share this app again/).waitFor();
  await rd.locator('[data-app-icon="film:ocean"]').waitFor();
  assert.equal(await rd.getByRole("button", { name: "Allow", exact:true }).count(), 0);
  await r.evaluate(() => {
    window.preview.app.node("studiohost").online = false;
  });
  await rd.getByText("Server host offline").waitFor();
  await r.evaluate(() => {
    window.preview.app.node("studiohost").online = true;
  });
  assert.equal(await rd.getByLabel("Map service when opening").isChecked(),false);
  await rd.getByLabel("Map service when opening").check();
  assert.equal(await rd.getByLabel("Open after installing").count(), 0);
  assert.equal(await rd.getByLabel(/duration/).count(),0);
  await screenshot(r, "delivery-install");
  await rd.locator(".install-pill").click();
  await click(rd, "Open");
  await checkBreak(r);
  await button(r, "Open in browser ↗").waitFor();
  await screenshot(r, "delivery-open");
  assert.equal(await access(r).count(), 0);
  assert.equal(r.context().pages().length, 1);
  const clock = r.frameLocator(".app-frame iframe");
  await click(clock, "Start");
  await click(clock, "Pause");
  await clock.getByRole("link", { name: "Intro" }).click();
  await clock.getByRole("heading", { name: "Intro" }).waitFor();
  assert.equal(
    await r.evaluate(() => localStorage.getItem("ams.apps.preview.v1").includes("cue/break")),
    false
  );
  await click(r, "Back");
  await click(r, "Open destination");
  await checkBreak(r);
  // A change to Settings is not a launch. The very next tap on the card
  // opens the browser directly, preserving the validated Chat fragment.
  await click(r, "App controls");
  assert.equal(await button(r, "Share app at this link").count(), 0);
  assert.equal(await button(r, "Copy link").count(), 0);
  await click(r, "App settings");
  const settings = r.getByRole("region", { name: "Settings", exact: true });
  const external = settings.getByRole("switch", { name: "Open in external browser" });
  assert.equal(await external.isChecked(), false);
  assert.ok(await settings.getByRole("switch", { name: /Map service when opening/ }).isChecked());
  await external.check();
  await r.keyboard.press("Escape");
  await settings.locator("section[aria-label]").first().waitFor();
  await r.keyboard.press("Escape");
  await settings.waitFor({ state: "hidden" });
  assert.equal(r.context().pages().length, 1);
  await click(r, "Back");
  await r.evaluate(() => {
    window.preview.app.siteMappings = [];
  });
  const [tab] = await Promise.all([r.context().waitForEvent("page"), click(r, "Open destination")]);
  await tab.getByRole("heading", { name: "Break" }).waitFor();
  assert.match(tab.url(), /^http:\/\/127\.0\.0\.1:\d+\/#cue\/break$/);
  await tab.close();
  await button(r, "Open destination").waitFor();
  // Feed the real clock response through the browser Sites client. Only
  // the peer transport is simulated. The phone never binds a local port.
  const response = await r.request.get("http://127.0.0.1:" + timer.address().port + "/");
  const body = await response.body();
  const headers = response.headers();
  const head = [
    "HTTP/1.1 " + response.status() + " OK",
    "Content-Type: " + headers["content-type"],
    "Content-Security-Policy: " + headers["content-security-policy"],
    "X-AMS-App: " + headers["x-ams-app"],
    "Content-Length: " + body.length,
    "",
    "",
  ].join("\r\n");
  await r.evaluate(
    async (data) => {
      const { app } = window.preview;
      const { createSitesClient } = await import("/src/browser/browser-sites.ts");
      app.browserWorkspace = {};
      app.siteMappings = [];
      window.preview.pageReads = 0;
      const client = createSitesClient(
        app.localId,
        (peer, channel, frame) => {
          if (frame.kind === "offer") {
            queueMicrotask(() =>
              client.receive(peer, channel, { t: "route", kind: "accept", route_id: frame.route.id })
            );
          } else if (frame.kind === "data") {
            if (!atob(frame.data).startsWith("GET / HTTP/1.1\r\nHost: 127.0.0.1:5173\r\n")) return false;
            window.preview.pageReads++;
            const reply = { t: "site", route: frame.route, conn: 1 };
            queueMicrotask(() => {
              client.receive(peer, channel, { ...reply, kind: "data", data });
              client.receive(peer, channel, { ...reply, kind: "close" });
            });
          }
          return true;
        },
        (peer, port, target) => peer === "studiohost" && port === 5173 && target === "home"
      );
      app.webSites = client;
    },
    Buffer.concat([Buffer.from(head), body]).toString("base64")
  );
  await click(r, "Open destination");
  await checkBreak(r);
  assert.match(await r.locator(".app-frame iframe").getAttribute("src"), /^data:text\/html/);
  assert.equal(await button(r, "Open in browser ↗").count(), 0);
  assert.equal(await r.evaluate(() => window.preview.app.siteMappings.length), 0);
  await click(clock, "Start");
  await button(clock, "Pause").waitFor();
  await screenshot(r, "phone-portless");
  await refreshViewer(r, ".web-bar");
  await button(clock, "Start").waitFor();
  await checkBreak(r);
  assert.equal(await r.evaluate(() => window.preview.pageReads), 2);
  assert.equal(await r.evaluate(() => window.preview.app.siteMappings.length), 0);
  await click(r, "Back");
  await button(r, "Open destination").waitFor();
  await r.evaluate(() => {
    const { app } = window.preview;
    app.webSites = undefined;
    app.browserWorkspace = undefined;
  });
  await r.evaluate(
    async ({ message }) => {
      const { inbox } = window.preview;
      inbox.demo.push({
        ...inbox.demo.at(-1),
        id: crypto.randomUUID(),
        seq: 2,
        at: Date.now(),
        text: message.replace('"host":"studiohost"', '"host":"different"'),
      });
      await inbox.refresh();
      await inbox.select(inbox.active);
    },
    { message }
  );
  await click(r, "Review app");
  await rd.getByText(/This version has different contents/).waitFor();
  assert.equal(await button(rd, "Open destination").count(), 0);
  assert.equal(await rd.locator(".install-pill").count(), 0);
  await click(rd, "Open app settings");
  await settings.getByRole("heading", { name: "Studio clock", exact: true }).waitFor();
  assert.equal(await button(settings, "Edit connections").count(), 0);
  await backToApps(settings);
  await click(settings, "Back");
  await click(r, "Share app in Chat");
  await rd.locator(".choice").filter({ hasText: "Studio clock" }).click();
  await rd.getByText(/This private invitation stays/).waitFor();
  assert.equal(await rd.locator(".choice,textarea").count(), 0);
  assert.equal(
    await r.evaluate(async (text) => {
      try {
        await window.preview.inbox.send({ thread: "own" }, text);
        return false;
      } catch (e) {
        return String(e).includes("Private apps");
      }
    }, message),
    true
  );
  await r.context().close();
}

async function checkBrowserBuilder() {
  const p = await view(true);
  const d = p.locator("dialog[open]").last();
  await launcherAction(p, "Create app");
  await d.getByLabel("Website", { exact: true }).fill("https://studio.example.org");
  assert.ok(await d.evaluate(el => el.scrollWidth <= el.clientWidth));
  await screenshot(p, "create-website-phone");
  await d.getByLabel("Website", { exact: true }).fill("");
  await d.getByLabel("App name").fill("Mix desk");
  await click(d, "Go to Review");
  const website = d.getByLabel("Website", { exact: true });
  await website.waitFor();
  await website.fill("not an address");
  await click(d, "Review now");
  await d.getByRole("alert").filter({ hasText: "HTTPS" }).waitFor();
  await website.fill("https://studio.example.org");
  await d.getByText("Device requirements", { exact: true }).click();
  await d.getByLabel("Required hardware (optional)").fill("USB mixer");
  await d.getByLabel("Requires a computer").check();
  await click(d, "Review now");
  await d.getByText("Why?", { exact: true }).click();
  await d
    .getByRole("group", { name: "Device compatibility" })
    .getByText(/Check for USB mixer/)
    .waitFor();
  assert.equal(await d.getByLabel("Open after creating").count(), 0);
  await d.getByRole("button", { name: /^Connect.*No extras/ }).click();
  await click(d, "+ Add service");
  await click(d, "Go to Launch");
  await click(d, "Go to Review");
  await d.getByRole("alert").filter({ hasText: "unfinished row" }).waitFor();
  await click(d, "Remove service 1");
  await click(d, "Back");
  assert.equal(await website.inputValue(), "https://studio.example.org");
  assert.ok(await d.getByLabel("Requires a computer").isChecked());
  assert.equal(await d.getByLabel("Required hardware (optional)").inputValue(), "USB mixer");
  await click(d, "Review now");
  await click(d, "Create app");
  await open(p, "Mix desk");
  await p.getByText("The author requires a computer for this app.").waitFor();
  assert.equal(await p.locator(".app-frame iframe").count(), 0);
  await p.context().close();
}

// Demo services use a test-only route and simulated grants.
async function checkClientKinds() {
  const p = await view(false);
  const dialog = p.locator("dialog[open]").last();
  for (const [kind, server] of [
    ["Browser", false],
    ["Binary", false],
    ["Binary", true],
    ["Browser", true],
  ]) {
    const title = kind === "Browser" ? "Browser app" : "Desktop program";
    const name = kind + (server ? " clock" : " standalone");
    await launcherAction(p, "Create app");
    await dialog.getByRole("radio", { name: "Public", exact: true }).check();
    await dialog.getByRole("radio", { name: title, exact: true }).check();
    await dialog.getByLabel("App name").fill(name);
    await click(dialog, "Next");
    if (server) {
      await dialog.getByRole("radio", { name: "Fleet service" }).check();
      await dialog.locator("select").first().selectOption({ value: "host:tcp:5173" });
    }
    if (kind === "Browser" && !server)
      await dialog
        .getByRole("group", { name: "Device compatibility" })
        .getByText("Phones and computers")
        .waitFor();
    if (kind === "Browser" && !server)
      await dialog.getByRole("textbox", { name: "Website", exact: true }).fill("https://studio.example.org");
    if (kind === "Binary") await dialog.getByLabel("Program name").fill("Clock");
    await click(dialog, "Go to Launch");
    if (server && kind === "Browser") {
      await dialog.getByText("Open specific items from Chat").click();
      await dialog.getByLabel("Chat links (optional)").fill("cue");
      await dialog.getByLabel("App ID for links (optional)").fill("studio.clock");
    }
    await click(dialog, "Review app");
    if (server && await dialog.getByLabel("Map service when opening").count()) await dialog.getByLabel("Map service when opening").check();
    if (kind === "Binary")
      assert.equal(
        await dialog.getByRole("group", { name: "Launch a local program", exact: true }).count(),
        0
      );
    await dialog.getByLabel("Open after creating").check();
    await click(dialog, "Create & open");
    await p.locator(".app-frame").waitFor();
    if (kind === "Browser") await button(p, "Open in browser ↗").waitFor();
    else assert.equal(await button(p, "Launch program").count(), 0);
    if (kind === "Browser" && !server) {
      await previewState(p);
      const site = p.frameLocator(".app-frame iframe");
      await site.getByRole("heading", { name: "Studio" }).waitFor();
      let reads = 0;
      await p.route("https://studio.example.org/**", (route) =>
        route.fulfill({ contentType: "text/html", body: "<h1>Studio revision " + ++reads + "</h1>" })
      );
      await refreshViewer(p, ".topbar");
      await site.getByRole("heading", { name: "Studio revision 1" }).waitFor();
      assert.equal(reads, 1);
      assert.equal(p.context().pages().length, 1);
    }
    await click(p, "Back");
  }
  await open(p, "Chat");
  await click(p, "Share app in Chat");
  await dialog.locator(".choice").filter({ hasText: "Browser clock" }).click();
  await dialog.locator(".mode").filter({ hasText: "Use mine" }).click();
  const payload = await dialog.locator("textarea").inputValue();
  assert.equal(JSON.parse(payload).app.id, "studio.clock");
  await click(dialog, "Send to Chat");
  await button(p, "Open app").waitFor();
  await p.context().close();
  const phone = await view(true);
  await open(phone, "Chat");
  if (!(await phone.getByLabel("Message", { exact: true }).isVisible()))
    await phone.locator("button").filter({ hasText: "My devices" }).first().click();
  const message = phone.getByLabel("Message", { exact: true });
  await message.fill("ams://app/studio.clock/cue/break");
  await click(phone, "Send message");
  await phone.locator(".app-link").filter({ hasText: "Get app" }).click();
  const fileReview = phone.locator("dialog[open]").last();
  await fileReview
    .locator("textarea")
    .fill(JSON.stringify({ format: "ams.app/v1", name: "Other app", id: "another", view: "checklist" }));
  await click(fileReview, "Review invitation");
  await fileReview.getByRole("alert").waitFor();
  assert.equal(JSON.parse(payload).app.client.liveService, true);
  await previewState(phone);
  await phone.evaluate(() => {
    window.preview.app.browserWorkspace = {};
  });
  await fileReview.locator("textarea").fill(payload);
  await click(fileReview, "Review invitation");
  await fileReview.getByText("cue/break", { exact: true }).waitFor();
  await fileReview.getByText(/needs a live connection to its fleet service/).waitFor();
  assert.equal(await fileReview.getByLabel("Open after installing").count(), 0);
  await phone.evaluate(() => {
    window.preview.app.browserWorkspace = undefined;
  });
  await click(fileReview, "Close");
  await message.fill("AMS app · Browser clock\n" + payload);
  await click(phone, "Send message");
  await click(phone, "Review app");
  const install = phone.locator("dialog[open]").last();
  if (await install.getByLabel("Map service when opening").count()) await install.getByLabel("Map service when opening").check();
  await install.locator(".install-pill").click();
  await click(install, "Open");
  await click(phone, "App controls");
  await phone.getByLabel("Item ID").fill("break");
  await phone.getByText("Send link only", { exact: true }).click();
  await phone.getByLabel("Choose a chat").selectOption({ index: 1 });
  await click(phone, "Send to Chat");
  await phone.locator(".app-link").last().click();
  await checkBreak(phone);
  await button(phone, "Open in browser ↗").waitFor();
  const webBar = phone.locator(".web-bar");
  assert.ok(await button(webBar, "Refresh").isVisible());
  assert.ok(await webBar.evaluate(el => el.scrollWidth <= el.clientWidth));
  assert.equal(phone.context().pages().length, 1);
  await click(phone, "App controls");
  assert.equal(await phone.getByLabel("Item ID").inputValue(), "break");
  await click(phone, "Close controls");
  await click(phone, "Back");
  await phone.locator(".app-link").last().waitFor();
  await phone.context().close();
}

async function checkPreparation() {
  const p = await view(false);
  await previewState(p);
  const host = "studiohost";
  const services = [
    { id: "tcp:5432", port: 5432, label: "Project database", scheme: "tcp" },
    { id: "tcp:9200", port: 9200, label: "Render queue", scheme: "tcp" },
  ];
  const folders = [
    { id: "footage", label: "Footage", path: "" },
    { id: "assets", label: "Assets", path: "" },
  ];
  const companions = [
    { name: "Project notes", id: "project.notes", view: "checklist" },
    { name: "Studio Chat", id: "studio.chat", view: "room" },
  ];
  for (const companion of companions)
    await install(p, { format: "ams.app/v1", visibility: "public", ...companion });
  await p.evaluate(
    ({ services, folders, host }) => {
      const { app } = window.preview;
      app.localNode.id = app.localId = host;
      app.localNode.label = "Studio";
      app.exposedSites = Object.fromEntries(services.map((s) => [s.id, s.label]));
      app.myListening = services.map((s) => ({
        ...s,
        name: s.label,
        title: s.label,
        kind: s.scheme,
        loopback: true,
      }));
      app.syncLocalSites();
      const grants = app.shareCapGrants("person:old", "files", host, "Studio", folders, []);
      app.durableShares = [
        {
          person: { id: "person:old", name: "Other" },
          nodes: ["old"],
          grants,
          out_grants: grants,
          in_grants: [],
        },
      ];
    },
    { services, folders, host }
  );
  const dialog = p.locator("dialog[open]").last();
  await launcherAction(p, "Create app");
  await dialog.getByRole("radio", { name: "Desktop program" }).check();
  await dialog.getByRole("radio", { name: "Public", exact: true }).check();
  await dialog.getByLabel("App name").fill("Resolve Studio");
  await click(dialog, "Next");
  await dialog.getByRole("radio", { name: "Fleet service" }).check();
  await dialog.locator("select").first().selectOption("host:tcp:5432");
  const support = dialog.getByRole("group", { name: "Device compatibility" });
  await support.getByText("Computer required").waitFor();
  const web = dialog.getByLabel("Also offer a web version");
  await web.check();
  await support.getByText("No web interface").waitFor();
  assert.ok(await button(dialog, "Next").isDisabled());
  await web.uncheck();
  await dialog.getByLabel("Program name").fill("DaVinci Resolve");
  await click(dialog, "Next");
  for (const [kind, title, id] of [
    ["service", "Services 1", "studiohost:tcp:9200"],
    ["drive", "Folders to map 1", "studiohost:footage"],
    ["drive", "Folders to map 2", "studiohost:assets"],
    ["app", "Companion apps 1", "project.notes"],
    ["app", "Companion apps 2", "studio.chat"],
  ]) {
    await click(dialog, "+ Add " + kind);
    await dialog.getByLabel(title).selectOption(id);
  }
  for (const [kind, title, id] of [
    ["drive", "Folders to map 2", "studiohost:assets"],
    ["app", "Companion apps 2", "studio.chat"],
  ]) {
    const add = button(dialog, "+ Add " + kind);
    assert.ok(await add.isVisible());
    assert.ok(await add.isDisabled());
    await click(dialog, "Remove " + kind + " 2");
    assert.equal(await dialog.getByLabel(title).count(), 0);
    assert.ok(await add.isEnabled());
    await add.click();
    await dialog.getByLabel(title).selectOption(id);
  }
  await dialog.getByLabel("app 1 requirement").selectOption({ label: "Required" });
  await support.getByText(/2 required drives/).waitFor();
  await click(dialog, "Next");
  await dialog.getByLabel("After setup").selectOption("service");
  await support.getByText("Change launch method").waitFor();
  assert.ok(await button(dialog, "Review app").isDisabled());
  await dialog.getByLabel("After setup").selectOption("manual");
  await click(dialog, "Review app");
  await support.getByText("Why?", { exact: true }).click();
  await support.getByText(/Phones can’t mount Footage and Assets/).waitFor();
  await click(dialog, "Back");
  assert.equal(await dialog.getByLabel("After setup").inputValue(), "manual");
  await click(dialog, "Go to Connect");
  assert.equal(await dialog.getByLabel("Folders to map 1").inputValue(), "studiohost:footage");
  await click(dialog, "Go to Review");
  await click(dialog, "Create & share");
  await dialog.getByRole("heading", { name: "What should they get?" }).waitFor();
  assert.equal(await dialog.getByRole("heading", { name: "Share Resolve Studio" }).count(), 1);
  await dialog.locator(".app-invite").getByText(/Requires .* on your computer/).waitFor();
  assert.equal(await dialog.locator(".app-invite").getByText(/Mapped drive|Optional drive/).count(), 2);
  await screenshot(p, "home-native");
  const invite = JSON.parse(await dialog.locator("textarea").inputValue());
  assert.equal(invite.app.setup.apps[0].optional, false);
  assert.equal(invite.app.setup.apps[1].optional, true);
  assert.equal(invite.attachments.drives.length, 2);
  assert.ok(!JSON.stringify(invite).includes('"path"'));

  // A portable copy owns its connections. Configure all slots together, then
  // reopen the form to check that the saved hosts and folders round-trip.
  await click(dialog, "Close");
  await install(p, { ...invite.app, id: "studio.copy", name: "Resolve copy" }, "Install for fleet");
  await click(p, "Settings");
  const settings = p.getByRole("region", { name: "Settings", exact: true });
  await click(settings.locator("nav"), "Apps");
  const content = settings.locator(".content");
  const copy = content.getByRole("button", { name: /^Resolve copy/ });
  await copy.click();
  await click(content, "Edit connections");
  const choices = [
    ["Primary service", "studiohost:tcp:5432"],
    [invite.app.setup.services[0].name, "studiohost:tcp:9200"],
    [invite.app.setup.drives[0].name, "studiohost:footage"],
    [invite.app.setup.drives[1].name, "studiohost:assets"],
  ];
  for (const [label, id] of choices) await content.getByLabel(label, { exact: true }).selectOption(id);
  await click(content, "Save connections");
  await click(content, "Edit connections");
  for (const [label, id] of choices)
    assert.equal(await content.getByLabel(label, { exact: true }).inputValue(), id);
  await click(content, "Cancel");
  await click(content, "Remove from fleet");
  await click(content, "Cancel");
  await click(content, "Remove from fleet");
  await click(content, "Confirm removal");
  await content.locator("section[aria-label]").first().waitFor();
  assert.equal(await copy.count(), 0);
  await content.getByRole("button", { name: /^Resolve Studio/ }).waitFor();
  await p.context().close();
  const r = await view(false);
  await r.setViewportSize({ width: 390, height: 844 });
  await previewState(r);
  await r.evaluate(
    ({ host, services, folders }) => {
      const { app } = window.preview;
      const grants = [
        ...app.shareCapGrants("person:alex", "sites", host, "Studio", [], services),
        ...app.shareCapGrants("person:alex", "files", host, "Studio", folders, []),
      ];
      app.catalog.nodes.push({
        ...app.node("alex"),
        id: host,
        label: "Studio",
        online: true,
        sites: services,
        relationship: { kind: "shared", person: { id: "direct:" + host, name: "Studio" }, grants },
      });
      window.mounts = [];
      app.mountSharedFolderFrom = async (source, folder) => {
        window.mounts.push(folder.id);
        const id = "route-" + folder.id;
        app.catalog.routes.push({
          id,
          from: source + ":folder:" + folder.id,
          to: app.localId + ":storage-in",
          media: "storage",
        });
        if (folder.id === "footage")
          app.driveRelationships.push({
            mapping: "native-drive",
            source,
            target: app.localId,
            route: id,
            label: folder.label,
            mount: "M:",
            status: "mounted",
          });
        else app.driveMounts[id] = { label: folder.label, mount: "S:" };
        return true;
      };
    },
    { host, services, folders }
  );
  await launcherAction(r, "Install app");
  const review = r.locator("dialog[open]").last();
  await review.locator("textarea").fill(JSON.stringify(invite));
  await click(review, "Review invitation");
  assert.equal(await review.getByLabel("Map services when opening").isChecked(),false);
  assert.equal(await review.getByLabel("Map drives when opening").isChecked(),false);
  await review.getByLabel("Map services when opening").check();
  assert.equal(await review.getByLabel(/Studio Chat · Optional/).isChecked(), false);
  await review.locator(".install-pill").click();
  await click(review, "Open");
  await r.getByText("Map drive",{exact:true}).first().waitFor();
  assert.deepEqual(await r.evaluate(() => window.mounts), []);
  assert.equal(await r.getByText("Ready to launch").count(), 0);
  await click(r, "Connect services and drives");
  await r.getByText("Ready to launch").waitFor();
  await r.getByText(/Open DaVinci Resolve yourself/).waitFor();
  assert.deepEqual(await r.evaluate(() => window.mounts), ["footage", "assets"]);
  assert.equal(await r.evaluate(() => window.preview.app.siteMappings.length), 2);
  await r.getByText(/Connections and apps/).click();
  await click(r, "Install Studio Chat");
  await r.getByText("Installed", { exact: true }).nth(1).waitFor();
  await r.evaluate(() => {
    window.preview.app.node("studiohost").relationship.grants = [];
  });
  await r.getByText("Ready to launch").waitFor({ state: "detached" });
  await click(r, "Back");
  await launcherAction(r, "Share app");
  await review.locator(".choice").filter({ hasText: "Resolve Studio" }).click();
  await review.locator(".mode").filter({ hasText: "Forward invitation" }).waitFor();
  assert.deepEqual(JSON.parse(await review.locator("textarea").inputValue()), invite);
  assert.equal(await review.getByLabel(/Give .* access/).count(), 0);
  await r.context().close();
}

async function checkService(p) {
  await launcherAction(p, "Create app");
  const form = p.getByRole("dialog", { name: "Create app", exact: true });
  await form.getByRole("radio", { name: "Public", exact: true }).check();
  await form.getByRole("radio", { name: "Service connection" }).check();
  await form.getByLabel("App name").fill("Studio service");
  await click(form, "Next");
  const servers = form.locator("select");
  assert.ok((await servers.locator("option").count()) > 1);
  await servers.selectOption({ index: 1 });
  await click(form, "Go to Review");
  await click(form, "Create app");
  await open(p, "Studio service");
  assert.equal(await access(p).count(), 0);
  await click(p, "Back");
  await open(p, "Studio service");
  assert.equal(await button(p, "Review permissions").count(), 0);
  await click(p, "Back");
  for (const expected of ["hosted", "client", "copy"]) {
    await launcherAction(p, "Share app");
    const share = p.getByRole("dialog", { name: "Share app", exact: true });
    await share.locator(".choice").filter({ hasText: "Studio service" }).click();
    if (expected === "copy") await share.locator(".mode").filter({hasText:"Run their own"}).click();
    else await share.getByLabel("Open with").selectOption(expected);
    const invitation = JSON.parse(await share.locator("textarea").inputValue());
    assert.equal(invitation.type, expected);
    assert.equal(!!invitation.binding, expected !== "copy");
    assert.equal(JSON.stringify(invitation).includes("expires"), false);

    await click(p, "Close");
  }
}

async function failNextWrite(page, key) {
  await page.evaluate((target) => {
    const put = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name, value) {
      if (name === target) {
        Storage.prototype.setItem = put;
        throw new DOMException("Test storage full", "QuotaExceededError");
      }
      return put.call(this, name, value);
    };
  }, key);
}

async function checkSeparateFlows(mobile) {
  const p = await view(mobile);
  assert.equal(await button(p, "Install app").count(), 0);
  await click(p, "Launcher menu");
  const menu = p.getByRole("group", { name: "Launcher controls" });
  assert.equal(await button(menu, "Manage apps").count(), 0);
  assert.deepEqual(await menu.getByRole("button").evaluateAll(els => els.map(el => el.innerText.trim())),
    ["Apps", "Arrange", "New group", "Add widget", "Background", "Layouts"]);
  const layouts = button(menu, "Layouts");
  const saved = menu.getByRole("group", { name: "Saved layouts" });
  if (mobile) await layouts.tap();
  else await layouts.hover();
  await saved.waitFor();
  assert.ok(await button(menu, "Arrange").isVisible());
  const box = await saved.boundingBox();
  const parent = await menu.boundingBox();
  if (mobile) {
    assert.ok(box.x >= parent.x && box.x + box.width <= parent.x + parent.width);
    await layouts.tap();
  } else {
    assert.ok(box.x >= 0 && box.x + box.width <= parent.x);
    await button(saved, "Save current layout").hover();
    await button(menu, "Arrange").hover();
  }
  await saved.waitFor({ state: "hidden" });
  const apps = button(menu, "Apps");
  if (mobile) {
    await apps.tap();
    await button(menu, "Install app").waitFor();
    await apps.tap();
    await button(menu, "Install app").waitFor({state:"hidden"});
    await apps.tap();
  } else {
    await apps.hover();
    await button(menu, "Share app").hover();
    await button(menu, "Arrange").hover();
    await button(menu, "Install app").waitFor({state:"hidden"});
    await apps.hover();
  }
  for (const name of ["Install app", "Create app", "Share app"]) await button(menu, name).waitFor();
  assert.ok(await menu.getByRole("button").evaluateAll(els => els.every(el => el.title.length > 15)));
  assert.ok(await button(menu, "Share app").isEnabled());
  await p.keyboard.press("Escape");
  await apps.waitFor();
  await p.keyboard.press("Escape");
  await menu.waitFor({ state: "hidden" });
  const install = p.getByRole("dialog", { name: "Install app", exact: true });
  const create = p.getByRole("dialog", { name: "Create app", exact: true });
  await launcherAction(p, "Install app");
  await install.getByLabel("Open app file").waitFor();
  assert.equal(await install.getByRole("radio").count(), 0);
  assert.equal(await install.getByLabel("App name").count(), 0);
  await install.locator("textarea").fill("incomplete invitation");
  await click(install, "Review invitation");
  await install.getByRole("alert").waitFor();
  await click(install, "Close");

  await launcherAction(p, "Create app");
  await create.getByLabel("App name").fill("Private list");
  assert.equal(await create.locator("input[type=file],textarea,[role=alert]").count(), 0);
  assert.equal(await create.locator('input[name="template"]').count(), 6);
  assert.deepEqual(await create.locator('input[name="visibility"]').evaluateAll(rows=>rows.map(r=>r.ariaLabel)),
    ["Private", "Requestable", "Public"]);
  assert.ok(await create.getByRole("radio",{name:"Requestable",exact:true}).isChecked());
  await create.getByRole("radio",{name:"Private",exact:true}).check();
  assert.ok(await create.getByRole("radio", {name:"Self-contained app",exact:true}).isVisible());
  await click(create, "Choose app icon");
  await click(create, "Music icon");
  await click(create, "Color lagoon");
  await click(create, "Done");
  await create.locator('[data-app-icon="music:lagoon"]:visible').waitFor();
  await create.getByRole("radio", { name: "Chat room" }).check();
  assert.equal(
    await create
      .locator('[aria-current="step"]')
      .innerText()
      .then((t) => t.endsWith("Basics")),
    true
  );
  await click(create, "Next");
  await create.locator('[aria-current="step"]').filter({ hasText: "Setup" }).waitFor();
  const tip = create.getByRole("tooltip");
  const hint = button(create, "About the main window");
  if (mobile) await hint.tap();
  else await create.getByText("Use the main window when open").hover();
  await tip.waitFor();
  assert.match(await tip.innerText(), /desktop/);
  assert.equal(await create.getByLabel("Use the main window when open").isChecked(), false);
  await p.keyboard.press("Escape");
  await tip.waitFor({ state: "hidden" });
  await create.getByText("Use a custom coordinator").click();
  await create.getByLabel("STUN server (optional)").press("Tab");
  await tip.waitFor();
  if (mobile) {
    // The browser can deliver the dialog scroll after Tab has focused help.
    await create.evaluate(async (el) => {
      el.scrollBy(0, el.scrollTop ? -1 : 1);
      await new Promise(requestAnimationFrame);
    });
    assert.ok(await tip.isVisible());
  }
  assert.match(await tip.innerText(), /public network address/);
  await p.keyboard.press("Escape");

  await create.getByLabel("Room signaling server").fill("bad address");
  await click(create, "Review app");
  await create.getByRole("alert").waitFor();
  await create.getByLabel("Room signaling server").fill("wss://rooms.example.org");
  await click(create, "Review app");
  assert.equal(await create.getByRole("group", { name: "Public room connections" }).count(),0);
  await create.locator('[aria-current="step"]').filter({ hasText: "Review" }).waitFor();
  await click(create, "Back");
  assert.equal(await create.getByLabel("Room signaling server").inputValue(), "wss://rooms.example.org");
  await click(create, "Back");
  assert.equal(await create.getByLabel("App name").inputValue(), "Private list");
  await create.locator('[data-app-icon="music:lagoon"]').first().waitFor();
  await create.getByRole("radio", { name: "Shared checklist" }).check();
  await click(create, "Next");
  assert.equal(await create.getByText("Optional name requests").count(), 0);
  await create.getByLabel("Use the main window when open").check();
  await click(create, "Review app");
  assert.equal(await create.getByRole("button", { name: "Allow", exact: true }).count(), 0);
  assert.equal(await create.getByText(/Unsigned|Unverified|invitation|after installing/).count(), 0);
  await click(create, "Back");
  assert.equal(await create.getByLabel("App name").inputValue(), "Private list");
  await click(create, "Review app");
  await create.getByLabel("Open after creating").check();
  await click(create, "Create & open");
  await p.getByLabel("New item").waitFor();
  assert.equal(await access(p).count(), 0);
  const created = await p.evaluate(
    () =>
      JSON.parse(localStorage.getItem("ams.apps.preview.v1")).find(
        (r) => r.value?.app?.name === "Private list"
      ).value
  );
  assert.equal(created.source, "own");
  assert.equal(created.app.desktop, "main-if-open");
  assert.equal(created.app.signal, undefined);
  assert.equal(created.app.view, "checklist");
  await click(p, "Back");
  await launcherAction(p, "Create app");
  assert.equal(await create.getByLabel("App name").inputValue(), "");
  await click(create, "Close");
  await launcherAction(p, "Install app");
  assert.equal(await install.locator("textarea").inputValue(), "");
  await p.context().close();
}

try {
  await checkFolderPreviews(false);
  await checkFolderPreviews(true);
  await checkDesktopStartup();
  await checkStorage(false);
  await checkStorage(true);
  await checkIconGestures(false);
  await checkIconGestures(true);
  const securityPage = await view(false);
  await click(securityPage, "Help & tips");
  const help = securityPage.getByRole("dialog", { name: "AllMyStuff help" });
  const pages = help.getByRole("group", { name: "Help pages" });
  assert.deepEqual(await pages.getByRole("button").allTextContents(), ["Help & tips", "How it works", "What’s Changed"]);
  await click(pages, "What’s Changed");
  await button(help, "This release").waitFor();
  assert.equal(await securityPage.locator("dialog[open]").count(), 1);
  await click(help, "Timeline");
  await help.getByRole("list", { name: "Release timeline" }).waitFor();
  await click(pages, "How it works");
  await help.getByRole("heading", { name: "How your devices connect" }).waitFor();
  await click(help, "Close help");
  await click(securityPage, "Settings");
  const settingsNav = securityPage.getByRole("navigation", { name: "Settings sections" });
  await click(settingsNav, "Updates");
  const changes = securityPage.getByRole("dialog", { name: "What’s changed" });
  for (const action of ["Got it", "Close"]) {
    await click(securityPage, "What’s changed");
    if (action === "Got it") {
      await click(changes, "Timeline");
      const list = changes.getByRole("list", { name: "Release timeline" });
      await list.waitFor();
      const count = await list.locator("details").count();
      await click(changes, "Show older releases");
      assert.ok(await list.locator("details").count() > count);
      const filter = changes.getByLabel("Show releases");
      await filter.selectOption("milestones");
      assert.ok(await list.locator("details").count() > 0);
      assert.equal(await list.locator("li:not(.milestone) details").count(), 0);
      await filter.selectOption("0.1");
      const search = changes.getByRole("searchbox");
      await search.fill("0.1.0");
      await list.getByText("The first public release").click();
      await list.getByRole("button", { name: "View 0.1.0 on GitHub" }).waitFor();
      await search.fill("no such release");
      await click(changes, "Clear filters");
      await click(changes, "This release");
      await list.waitFor({state:"hidden"});
    }
    await click(changes, action);
    await changes.waitFor({ state: "hidden" });
  }
  await click(securityPage, "Back");
  await checkSecurity(securityPage);
  await securityPage.context().close();
  const framePage = await view(true);
  await checkPhoneLabels(framePage);
  await checkFrame(framePage);
  await framePage.context().close();
  await checkArtwork();
  await checkFleetChanges();
  await checkWidgets(true);
  await checkWidgets(false);
  await checkBrowserBuilder();
  await checkPreparation();
  await checkPages(true);
  await checkClientKinds();
  await checkChatPictureMenu();
  await checkAppCommands();
  await checkAppDelivery();
  await checkPages(false);
  await checkSeparateFlows(false);
  await checkSeparateFlows(true);
  await checkLayout(false);
  await checkLayout(true);
  const a = await view(false),
    b = await view(true);
  await launcherAction(a, "Create app");
  await a.getByRole("radio", { name: "Public", exact: true }).check();
  await a.getByRole("radio", { name: "Shared checklist" }).check();
  await a.getByLabel("App name").fill("Studio notes");
  await click(a, "Next");
  await click(a, "Review app");
  await click(a.getByRole("dialog", { name: "Create app" }), "Create app");
  await open(a, "Studio notes");
  assert.equal(await access(a).count(),0);
  await a.getByLabel("New item").fill("Check the lights");
  await click(a, "Add");
  await a.getByText("Check the lights").waitFor();
  await click(a, "Back");
  await screenshot(a, "apps");
  await launcherAction(a, "Share app");
  await a.locator("dialog[open] .choice").first().click();
  await a.locator("dialog[open] .mode").filter({ hasText: "Run their own" }).click();
  const copy = JSON.parse(await a.locator("dialog textarea").inputValue());
  assert.equal(copy.type, "copy");
  assert.ok(!JSON.stringify(copy).includes("Check the lights"));
  await click(a, "Close");
  await screenshot(b, "mobile");
  for (const name of [
    "Chat",
    "Files & drives",
    "Services",
    "Support",
    "Terminal",
    "Performance",
    "Remote control",
  ]) {
    if (["Services", "Terminal"].includes(name)) await click(b, "Tools group");
    await open(b, name);
    await b.locator(".app-title strong").filter({ hasText: name }).waitFor();
    await click(b, "Back");
    await b.locator(".tile").first().waitFor();
  }
  await open(a, "Studio notes");
  await a.getByRole("checkbox", { name: "Check the lights" }).check();
  await click(a, "Back");
  await a.reload();
  await open(a, "Studio notes");
  assert.ok(await a.getByRole("checkbox", { name: "Check the lights" }).isChecked());
  await click(a, "Back");
  await install(b, copy);
  await open(b, "Studio notes");
  await b.getByText("Your fleet’s list is empty.").waitFor();
  await b.goBack();
  await b.locator(".tile").first().waitFor();
  const privateApp = {
    format: "ams.app/v1",
    id: "test.private",
    name: "Studio labels",
    view: "checklist",
    requests: {
      "fleet.name": "Show which fleet this list belongs to.",
      "device.name": "Show this device’s name.",
    },
  };
  await install(a, privateApp);
  await open(a, privateApp.name);
  // Old packages still parse, but their name requests can't expose identity.
  await a.getByLabel("New item").waitFor();
  assert.equal(await a.getByText(/^(Fleet|Device) name/).count(),0);
  assert.equal(await button(a,"Review permissions").count(),0);
  await click(a, "App settings");
  const settings = a.getByRole("region", { name: "Settings", exact: true });
  await backToApps(settings);
  await screenshot(a, "settings");
  assert.equal(await settings.getByRole("button",{name:/^App permissions/}).count(),0);
  await click(settings.locator("header").first(), "Back");
  await click(a, "Back");
  await checkService(a);
  const binding = { host: "offline-host", site: "tcp:3000" };
  for (const type of ["client", "hosted"]) {
    const service = { format: "ams.app/v1", id: "studio." + type, name: "Studio " + type, view: "service" };
    await launcherAction(a, "Install app");
    await a
      .locator("dialog textarea")
      .fill(JSON.stringify({ format: "ams.invite/v1", type, app: service, binding }));
    await click(a, "Review invitation");
    await click(a, type === "client" ? "Install client" : "Add hosted app");
    await click(a, "Done");
    await open(a, service.name);
    await a.getByText("Server unavailable.", { exact: false }).waitFor();
    const draft = a.getByLabel("Draft on this device");
    if (type === "client") {
      await draft.fill("Offline notes");
      await click(a, "Back");
      await open(a, service.name);
      assert.equal(await draft.inputValue(), "Offline notes");
    } else assert.equal(await draft.count(), 0);
    await click(a, "Back");
  }
  const room = {
    format: "ams.app/v1",
    id: "studio.room",
    name: "Studio room",
    view: "room",
    signal: "ws://127.0.0.1:" + coordinator.address().port,
  };
  for (const page of [a, b]) {
    await install(page, room);
    await open(page, room.name);
    assert.equal(await access(page).count(),0);
    await click(page, "Go Online");
  }
  await click(a, "Accept");
  assert.equal(await a.getByLabel("Message", { exact: true }).count(), 0);
  await click(b, "Accept");
  await a.getByLabel("Message", { exact: true }).fill("Are we connected?");
  await click(a, "Send");
  await b.getByText("Peer · Are we connected?").waitFor();
  await click(b, "Leave");
  for (const page of [a,b]) await page.getByText("Private room", {exact:true}).click();
  await click(a, "Create room");
  const code = await a.locator("h2 strong").innerText();
  await b.getByLabel("Room number").fill(code);
  await click(b, "Join");
  await click(a, "Accept");
  await click(b, "Accept");
  await b.getByLabel("Message", { exact: true }).fill("Ready");
  await click(b, "Send");
  await a.getByText("Peer · Ready").waitFor();
  await screenshot(b, "room");
  // Leaving explicitly closes the temporary app connection.
  await click(b, "Leave");
  await b.getByLabel("Message", {exact:true}).waitFor({state:"detached"});
  // Couple two IndexedDB libraries with an in-memory fleet transport. The
  // anonymous session above uses real WebRTC and a loopback coordinator.
  const sync = await a.evaluate(async () => {
    const { createBrowserApps } = await import("/src/browser/browser-apps.ts");
    const instances = {};
    const scope = "test-a";
    const message = { id: "notes", kind: "preference", value: { text: "one" }, deleted: false };
    const read = (peer, network = scope) => instances[peer].commands.app_library_snapshot({ scope: network });
    const edit = (peer, change) => instances[peer].commands.app_library_apply({ scope, mutations: [change] });
    const wait = async (peer, predicate) => {
      for (let tries = 0; tries < 100; tries++) {
        if (predicate(await read(peer))) return;
        await new Promise((resolve) => setTimeout(resolve, 15));
      }
      throw Error("Did not converge");
    };
    for (const me of ["one", "two"]) {
      instances[me] = createBrowserApps(me, (other, channel, payload) =>
        instances[other].receive(me, channel, payload)
      );
      instances[me].reconcile(scope, []);
    }
    const rejectedPrimitive = await edit("one", { ...message, value: "string" }).then(
      () => false,
      () => true
    );
    if (!rejectedPrimitive) throw Error("App records must match the native object format.");
    await edit("one", message);
    instances.one.reconcile(scope, ["two"]);
    instances.two.reconcile(scope, ["one"]);
    await wait("two", (records) => records[0]?.value?.text === "one");
    await edit("two", { ...message, deleted: true, value: null });
    await wait("one", (records) => records[0]?.deleted);
    // Keep edits to the name, another app’s position and the background
    // independent across a partition. Never mix incomplete photo fragments.
    const {
      editGroup,
      readGroups,
      readBackground,
      setBackground,
      preparePhoto,
      moveTile,
      arrange,
      setAutoArrange,
      quickLaunch,
      pinShortcut,
    } = await import("/src/app-layout.ts");
    const write = (peer, mutations) => instances[peer].commands.app_library_apply({ scope, mutations });
    const layout = (records) => new Map(records.filter((r) => !r.deleted).map((r) => [r.id, r.value]));
    const groups = (records) => readGroups(layout(records), ["rooms", "terminal", "performance"]);
    const bg = (records) => readBackground(layout(records));
    await write("one", editGroup(undefined, "Tools", ["terminal", "performance"]));
    await wait("two", (records) => groups(records)[0]?.name === "Tools");
    const original = groups(await read("one"))[0];
    for (const peer of ["one", "two"]) instances[peer].reconcile(scope, []);
    await write("one", editGroup(original, "Work", original.members));
    const cards = [
      { key: "files", title: "Files" },
      { key: original.id, title: "Work" },
    ];
    const first = (records) => arrange(layout(records), cards)[0].title;
    await write("one", moveTile(layout(await read("one")), ["files", original.id], original.id, "files"));
    const shortcuts = (records) =>
      quickLaunch(layout(records), ["rooms", "files", "remote", "support", "terminal"]);
    await write("two", [setAutoArrange(true), ...pinShortcut(shortcuts(await read("two")), 1, "terminal")]);
    await write("two", editGroup(original, "Tools", [...original.members, "rooms"]));
    await write("two", setBackground({ preset: "Iris" }, new Map()));
    instances.one.reconcile(scope, ["two"]);
    instances.two.reconcile(scope, ["one"]);
    for (const peer of ["one", "two"])
      await wait(
        peer,
        (records) =>
          groups(records)[0]?.name === "Work" &&
          groups(records)[0]?.members.length === 3 &&
          shortcuts(records)[1] === "terminal" &&
          bg(records).preset === "Iris"
      );
    await wait("one", (records) => first(records) === "Files");
    await write("one", [setAutoArrange(false)]);
    await wait("two", (records) => first(records) === "Work");
    const canvas = document.createElement("canvas");
    canvas.width = 800;
    canvas.height = 600;
    const ctx = canvas.getContext("2d");
    for (let j = 0; j < 50; j++)
      for (let i = 0; i < 50; i++) {
        ctx.fillStyle = "hsl(" + ((i * j) % 360) + "deg 60% 50%)";
        ctx.fillRect(i * 16, j * 12, 16, 12);
      }
    const file = await new Promise((resolve) => canvas.toBlob(resolve));
    const photo = await preparePhoto(new File([file], "test.png", { type: "image/png" }));
    const edits = setBackground(photo, new Map());
    if (edits.length < 3 || edits.length > 16 || edits.some((e) => JSON.stringify(e).length > 8192))
      throw Error("Invalid photo size");
    const partial = new Map(edits.slice(1).map((m) => [m.id, m.value]));
    if (readBackground(partial).preset !== "Default") throw Error("Applied an incomplete photo.");
    await write("two", edits);
    await wait("one", (records) => bg(records).photo === photo.photo);
    await write("one", setBackground({ preset: "Default" }, layout(await read("one"))));
    await wait(
      "two",
      (records) =>
        bg(records).preset === "Default" && !records.some((r) => r.id.includes("photo/") && !r.deleted)
    );
    // The browser backend notifies local listeners before the write returns.
    // A delayed snapshot must finish before installation can apply a decision.
    const { AppLibrary } = await import("/src/app-library.svelte.ts");
    const { parsePackage } = await import("/src/fleet-apps.ts");
    const { registerBrowserBackend } = await import("/src/browser/browser-backend.ts");
    const library = new AppLibrary();
    registerBrowserBackend({
      ...instances.one.commands,
      app_library_snapshot: async (args) => {
        await new Promise((resolve) => setTimeout(resolve, 25));
        return instances.one.commands.app_library_snapshot(args);
      },
    });
    const disconnect = library.connect(scope, true);
    try {
      await wait("one", () => library.ready);
      const definition = parsePackage(
        JSON.stringify({ format: "ams.app/v1", id: "studio.late", name: "Late", view: "checklist" })
      );
      const id = await library.install(definition);
      if (!library.installed.some((entry) => entry.instance === id))
        throw Error("Missing installation after refresh");
      const { widgetEdits, fleetWidgets } = await import("/src/widget-grid.ts");
      const { change } = await import("/src/app-layout.ts");
      const toMutations = (before, next) =>
        widgetEdits(before, next).map(([key, value]) => change(key, value));
      const pin = {
        id: crypto.randomUUID(),
        pin: { key: "feature:recent", title: "Recent" },
        size: "small",
        page: 0,
        row: 1,
        column: 1,
      };
      await write("two", toMutations(null, [pin]));
      await wait("one", () => library.widgets?.[0]?.id === pin.id);
      // No focus event or polling in AppLibrary. Disconnect, move and resize
      // the SAME widget, then merge with independent changes to the dock.
      for (const name of ["one", "two"]) instances[name].reconcile(scope, [], ["one"]);
      const saved = library.shortcuts;
      await write("one", [...toMutations([pin], [{ ...pin, page: 1 }]), ...pinShortcut(saved, 0, "files")]);
      await write("two", [
        ...toMutations([pin], [{ ...pin, size: "large" }]),
        ...pinShortcut(saved, 4, "agents"),
      ]);
      const join = () => {
        instances.one.reconcile(scope, ["two"], ["one"]);
        instances.two.reconcile(scope, ["one"], ["one"]);
      };
      join();
      await wait(
        "one",
        () =>
          library.widgets?.[0]?.size === "large" &&
          library.widgets[0].page === 1 &&
          library.shortcuts[0] === "files" &&
          library.shortcuts[4] === "agents"
      );
      await wait("two", (rs) => fleetWidgets(rs)?.[0]?.page === 1);
      // Third device is reachable only through the second. Its link is
      // already healthy when the first device returns with offline edits.
      instances.three = createBrowserApps("three", (other, channel, data) =>
        instances[other].receive("three", channel, data)
      );
      instances.one.reconcile(scope, [], ["one"]);
      instances.two.reconcile(scope, ["three"], ["one"]);
      instances.three.reconcile(scope, ["two"], ["one"]);
      await wait("three", (rs) => fleetWidgets(rs)?.[0]?.page === 1);
      await write("one", pinShortcut(library.shortcuts, 2, "performance"));
      instances.two.reconcile(scope, ["one", "three"], ["one"]);
      instances.one.reconcile(scope, ["two"], ["one"]);
      await wait("three", (rs) => layout(rs).get(":launcher/dock/2")?.key === "performance");
      await wait("one", () => library.shortcuts[2] === "performance");
      await write("one", pinShortcut(library.shortcuts, 2, "settings"));
      await wait("three", (rs) => layout(rs).get(":launcher/dock/2")?.key === "settings");
      instances.three.reconcile(scope, []);
      const stale = (await read("two")).filter((r) => r.id.includes(pin.id));
      for (const name of ["one", "two"]) instances[name].reconcile(scope, [], ["one"]);
      await write("one", toMutations([pin], []));
      await write("two", toMutations([pin], [{ ...pin, page: 3 }]));
      join();
      await wait("two", (rs) => fleetWidgets(rs)?.length === 0);
      await wait("one", () => library.widgets?.length === 0);
      const purge = (name) => instances[name].commands.app_library_purge_tombstones({ scope });
      if (
        !(await purge("two").then(
          () => false,
          () => true
        ))
      )
        throw Error("Member purged Home");
      instances.one.receive("two", "allmystuff/apps/v1", {
        kind: "barrier",
        epoch: { counter: 9000, actor: "two" },
      });
      if (!(await read("one")).length) throw Error("Member advanced Home epoch");
      if (!(await purge("one"))) throw Error("Missing tombstones");
      await wait(
        "two",
        (rs) => rs.length > 0 && !rs.some((r) => r.deleted) && rs.some((r) => r.id === definition.app.id)
      );
      instances.one.receive("two", "allmystuff/apps/v1", { kind: "patch", records: stale });
      await new Promise((resolve) => setTimeout(resolve, 60));
      if (fleetWidgets(await read("one"))?.length !== 0) throw Error("Stale snapshot resurrected a widget");
      await write("two", toMutations([], [{ ...pin, id: crypto.randomUUID() }]));
      await wait("one", () => library.widgets?.length === 1);

      // Save a full layout. Choosing it stays local. Changes to the named
      // copy sync independently and deletion falls back to Home.
      await library.saveLayout("Workshop");
      const savedId = library.activeLayout;
      if (!savedId || !library.widgets?.length) throw Error("Missing layout copy");
      const { savedLayouts, projectHome } = await import("/src/saved-layouts.ts");
      await wait("two", rs => savedLayouts(rs)[0]?.id === savedId);
      const before = library.automatic;
      await library.setAutomatic(!before);
      await wait("two", rs => layout(projectHome(rs, savedId)).get(":launcher/auto")?.enabled === !before);
      library.selectLayout("");
      if (library.automatic !== before) throw Error("Home overwritten");
      const { syncChoices, frames } = await import("/src/page-frames.ts");
      const apps = [{ key: "support" }, { key: "security" }];
      const page = { index: 0, frame: "", apps, natural: apps, widgets: library.widgets, pins: library.widgets };
      await library.syncPage(page, [savedId]);
      // Linked pages do not link wallpaper. A picker remains bound to the
      // intended layout across a switch, including every chunk of a photo.
      const editor = library.editBackground(savedId);
      await library.saveBackground({ preset: "Lagoon" });
      await editor.save(photo);
      const split = (rs) => bg(projectHome(rs, "")).preset === "Lagoon" &&
        bg(projectHome(rs, savedId)).photo === photo.photo;
      await wait("two", split);
      if (library.background.preset !== "Lagoon") throw Error("Inactive layout changed Home");
      library.selectLayout(savedId);
      if (library.background.photo !== photo.photo) throw Error("Missing saved wallpaper");
      const travel = library.editBackground();
      library.selectLayout("");
      await travel.save({ preset: "Iris" });
      await wait("two", rs => bg(projectHome(rs, savedId)).preset === "Iris" &&
        !projectHome(rs, savedId).some(r => !r.deleted && r.id.startsWith(":launcher/photo/")));
      if (library.background.preset !== "Lagoon") throw Error("Picker followed a layout switch");
      const frameId = [...frames(layout(await read("one"))).keys()][0];
      if (!frameId) throw Error("Missing frame");
      await wait("two", (rs) => syncChoices(rs, savedId, frameId).some((c) => c.id === "" && c.checked));
      const supportOrder = layout(await read("one")).get(":launcher/position/support").order;
      // A position and the reversible Home visibility preference both follow
      // the linked page. Neither change removes an app definition.
      const savedPlacement = (rs, field) => layout(projectHome(rs, savedId)).get(":launcher/" + field + "/security");
      await library.place("security", { page: 0, row: 1, column: 2 }, frameId, apps);
      await wait("two", rs => savedPlacement(rs, "position")?.cell?.column === 2);
      await library.showOnHome("security", false);
      await wait("two", rs => savedPlacement(rs, "hidden")?.hidden === true);
      await library.showOnHome("security", true);
      await wait("two", rs => !savedPlacement(rs, "hidden"));
      await library.move(["support", "security"], "security", "support", false, apps);
      const order = (rs, id) => layout(projectHome(rs, id)).get(":launcher/position/security")?.order;
      await wait("two", (rs) => order(rs, savedId) < supportOrder && order(rs, "") === order(rs, savedId));
      const resized = library.widgets.map((w) => ({ ...w, size: "large" }));
      await library.saveWidgets(resized);
      await wait("two", (rs) => fleetWidgets(projectHome(rs, savedId))?.[0]?.size === "large");
      await library.syncPage({ ...page, frame: frameId }, []);
      await wait("two", (rs) => !syncChoices(rs, savedId, frameId).some((c) => c.checked));
      await library.move(["security", "support"], "security", "support", false, apps);
      await wait("two", (rs) => order(rs, "") > supportOrder && order(rs, savedId) < supportOrder);
      await library.saveLayout("Desk",savedId);
      await wait("two", rs => savedLayouts(rs)[0]?.name === "Desk");
      library.selectLayout(savedId);
      await edit("two", change(":layouts/" + savedId, null));
      await wait("one", () => !library.activeLayout && library.automatic === before);
      if (!await Promise.resolve().then(() => travel.save(photo)).then(() => false, () => true))
        throw Error("Stale wallpaper editor recreated a deleted layout");

      // Only a verified manager can change the PIN. A regular member
      // can report its own failed unlock and cannot impersonate a peer.
      const { policyId, initialOptions, createPin, failurePrefix } = await import("/src/security.ts");
      const { policy } = await createPin("0405", initialOptions);
      const denied = change => edit("two", change).then(() => false, () => true);
      if (!await denied(change(policyId, policy))) throw Error("Member changed PIN");
      await library.savePolicy(policy, null);
      await wait("two", rs => layout(rs).get(policyId)?.id === policy.id);
      if (!await denied(change(policyId, null))) throw Error("Member cleared PIN");
      const incident = { id: crypto.randomUUID(), source: "two", device: "Tablet", at: Date.now(),
        until: 0, attempts: 1, details: [], evidence: "No images requested", images: [] };
      if (!await denied(change(failurePrefix + "one/1", incident))) throw Error("Spoofed incident");
      await edit("two", change(failurePrefix + "two/1", incident));
      await wait("one", () => library.incidents[0]?.id === incident.id);
      await library.savePolicy(null, library.policy);
      await wait("two", rs => rs.some(r => r.id === policyId && r.deleted));
    } finally {
      disconnect();
      registerBrowserBackend({});
    }
    instances.one.reconcile("test-b", []);
    let rejected = false;
    try {
      await edit("one", message);
    } catch {
      rejected = true;
    }
    return [rejected, (await read("one", "test-b")).length];
  });
  assert.deepEqual(sync, [true, 0]);
  assert.deepEqual(errors, []);
  console.log("Launcher, checklist persistence, mobile navigation, matchmaking and number join passed");
} catch (error) {
  for (const [i, context] of browser.contexts().entries())
    for (const page of context.pages()) {
      await screenshot(page, "failed-" + i);
      console.log((await page.locator("body").innerText()).slice(-650));
    }
  throw error;
} finally {
  await browser.close();
  timer.close();
  coordinator.close();
  await preview?.close();
}

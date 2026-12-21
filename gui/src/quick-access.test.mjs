import test from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import assert from "node:assert/strict";
import { visibleFleets } from "./device-fleets.ts";
import { alwaysOnStatus } from "./always-on.ts";
import { board, boardKey, starterKeys, overviewKey, readBoard, writeBoard, screenLayout, recentKey, recentKeys, readRecent } from "./quick-access.ts";
import { pages, appIds, isHome, windowApp, readWorkspace, saveWorkspace, shortcuts, taskLocation } from "./task-navigation.ts";

function workspaceStorage(mode, feature) {
  const values = new Map();
  if (mode) values.set("allmystuff.uiMode.v1", mode);
  if (feature) values.set("allmystuff.workspaceFeature.v1", feature);
  return {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  };
}

test("0.4.2 resets every previous view to Tasks Home only once", () => {
  for (const mode of [undefined, "normal", "files", "features", "advanced", "devices", "tasks"]) {
    for (const task of ["performance", "drives", "support", "files", "rooms"]) {
      const storage = workspaceStorage(mode, "agents");
      storage.setItem("allmystuff.task.v1", task);
      storage.setItem(recentKey, JSON.stringify(["files"]));
      const first = readWorkspace(storage);
      assert.deepEqual(first, { mode: "tasks", task: "home" });
      saveWorkspace(storage, first.mode, first.task);
      assert.equal(storage.getItem("allmystuff.uiMode.v1"), null);
      assert.equal(storage.getItem("allmystuff.workspaceFeature.v1"), null);
      assert.deepEqual(readRecent(storage), ["files"]);
      assert.deepEqual(readWorkspace(storage), first);
      saveWorkspace(storage, "tasks", task);
      assert.deepEqual(readWorkspace(storage), { mode: "tasks", task });
      saveWorkspace(storage, "devices", task);
      assert.deepEqual(readWorkspace(storage), { mode: "devices", task });
    }
  }
});

test("Tasks and Devices preserve the last page and discard obsolete feature state", () => {
  const storage = workspaceStorage("features", "agents");
  for (const mode of ["tasks", "devices"]) {
    for (const task of ["support", "drives", "performance"]) {
      saveWorkspace(storage, mode, task);
      assert.equal(storage.getItem("allmystuff.workspaceFeature.v1"), null);
      assert.deepEqual(readWorkspace(storage), { mode, task });
    }
  }
  assert.deepEqual(taskLocation("drives"), { page: "files", filter: "Drives", selected: undefined });
  storage.setItem("allmystuff.task.v1", "constructor");
  assert.deepEqual(readWorkspace(storage), { mode: "devices", task: "home" });
});

test("footer panels restore as Tasks without duplicate sidebar tabs or stale settings links", () => {
  const storage = workspaceStorage();
  for (const [id, page, title] of [
    ["this-device", "device", "This Device"], ["private-networking", "networking", "Networking"],
  ]) {
    const shortcut = shortcuts.find(item => item.id === id);
    assert.equal(shortcut.task, page);
    assert.equal(shortcut.settings, undefined);
    assert.equal(pages[page], title);
    assert.equal(appIds.includes(page), false);
    saveWorkspace(storage, "tasks", shortcut.task);
    assert.equal(taskLocation(readWorkspace(storage).task).page, page);
  }
});

test("the forced board reset leaves Recent alone and keeps edits made after the upgrade", () => {
  const storage = workspaceStorage();
  const custom = board("Grid", [{ key: "files", title: "Files" }]);
  const oldKey = "allmystuff.tasks.quickAccess.v1";
  storage.setItem(oldKey, JSON.stringify(custom));
  storage.setItem(recentKey, JSON.stringify(["files"]));
  assert.equal(readBoard(storage), null);
  assert.equal(storage.getItem(oldKey), null);
  assert.deepEqual(readRecent(storage), ["files"]);
  assert.deepEqual(starterKeys.slice(0,3), ["help", "feature:performance", "feature:agents"]);
  assert.equal(starterKeys.length, 6);
  assert.equal(shortcuts.find(s => s.id === "agents").settings, "agents");
  writeBoard(storage, custom);
  assert.deepEqual(readBoard(storage), custom);
});

test("Always On explains lost access on quit separately from opening the app at sign-in", () => {
  const service = { supported: true, installed: true, running: true, enabled: true, scope: "system" };
  assert.equal(alwaysOnStatus(service, true).warning, null);
  const signIn = alwaysOnStatus(service, false);
  assert.equal(signIn.offline, false);
  assert.match(signIn.warning, /sign-in/);
  assert.doesNotMatch(signIn.warning, /unreachable/);
  for (const startup of [true, false, null]) {
    for (const installed of [true, false]) {
      const result = alwaysOnStatus({ ...service, installed, running: installed ? false : null }, startup);
      assert.equal(result.state, installed ? "stopped" : "missing");
      assert.match(result.warning, /unreachable.*quit/);
    }
  }
  const manual = { ...service, enabled: false };
  assert.match(alwaysOnStatus(manual, true).warning, /boot/);
  assert.match(alwaysOnStatus({ ...manual, scope: "user" }, true).warning, /sign-in/);
});

test("the Always On tile shows two failures, a partial setup or a confirmed good state", () => {
  const service = { supported: true, installed: true, running: true, enabled: true };
  for (const [running, startup, expected] of [
    [false, false, "off"], [false, true, "partial"], [true, false, "partial"], [true, true, "ready"],
    [null, false, "partial"], [false, null, "partial"], [null, true, "unknown"], [true, null, "unknown"],
  ]) {
    const status = alwaysOnStatus({ ...service, running }, startup);
    assert.equal(status.severity, expected);
    assert.equal(!!status.warning, expected === "off" || expected === "partial");
  }
  const missing = { supported: true, installed: false };
  assert.equal(alwaysOnStatus(missing, false).severity, "off");
  assert.equal(alwaysOnStatus(missing, true).severity, "partial");
  assert.equal(alwaysOnStatus({ ...service, enabled: false }, true).severity, "partial");
  assert.equal(alwaysOnStatus(null, null).severity, "unknown");
});

test("an unavailable status is not treated as a stopped service or a disabled login item", () => {
  for (const service of [null, { supported: false }, { supported: true, installed: true, running: null }]) {
    assert.equal(alwaysOnStatus(service, null).warning, null);
    assert.equal(alwaysOnStatus(service, true).warning, null);
    assert.match(alwaysOnStatus(service, false).warning, /sign-in/);
  }
  assert.equal(alwaysOnStatus({ supported: true, installed: true, running: true }, null).warning, null);
});

test("the Always On reminder replaces only the default Agents slot without changing stored shortcuts", () => {
  const storage = workspaceStorage();
  const agents = { key: "feature:agents", title: "Agents" };
  assert.equal(shortcuts.find(s => s.id === "always-on").settings, "always_on");
  for (const layout of ["Spotlight", "Grid", "Compact"]) {
    const alwaysOn = { key: "feature:always-on", title: "Always On", pinned: true };
    for (const pin of [agents, { ...agents, pinned: true }, alwaysOn, { key: "files", title: "Files" }]) {
      writeBoard(storage, board(layout, [null, null, pin]));
      const saved = readBoard(storage).slots[2];
      assert.equal(overviewKey(saved, 2, true), pin === agents ? "feature:always-on" : pin.key);
      assert.equal(overviewKey(saved, 2, false), pin.key);
      assert.equal(overviewKey(saved, 0, true), pin.key);
      assert.equal(readBoard(storage).slots[2].key, pin.key);
    }
  }
});

test("Recent keeps six distinct targets in use order independently of pinned slots", () => {
  const previous = ["files", "remote:desktop", "toolbox", "map", "host", "share"];
  const current = recentKeys(["map", ...previous]);
  assert.deepEqual(current, ["map", "files", "remote:desktop", "toolbox", "host", "share"]);
  assert.deepEqual(recentKeys(["use", ...current]), ["use", ...current.slice(0, 5)]);
  assert.notEqual(recentKey, boardKey);
  assert.deepEqual(readRecent({ getItem: key => key === recentKey ? JSON.stringify(current) : null }), current);
});

test("Recent ignores invalid records and tolerates missing or inaccessible storage", () => {
  assert.deepEqual(recentKeys([null, "", 42, { key: "files" }, "map", "map"]), ["map"]);
  for (const value of [null, "invalid", "{}", "null"])
    assert.deepEqual(readRecent({ getItem: () => value }), []);
  assert.deepEqual(readRecent({ getItem() { throw Error("disabled"); } }), []);
});

test("reopening a smaller layout keeps empty, repeated and hidden shortcuts and their own screens", () => {
  const pins = board("Compact", [
    { key: "pc:foo", title: "PC", source: "foo:screen", secret: "omit" },
    { key: "pc:foo", title: "PC", source: "foo:screen:5" },
    null, null, null, { key: "drive:id", title: "Drive" },
  ]);
  const draft = board("Spotlight", pins.slots);
  draft.slots[0].title = "A";
  assert.equal(pins.slots[0].title, "PC");
  let saved;
  writeBoard({ setItem(key, value) { assert.equal(key, boardKey); saved = value; } }, draft);
  assert.doesNotMatch(saved, /secret/);
  const restored = readBoard({ getItem: () => saved });
  assert.deepEqual(restored, draft);
  assert.deepEqual(board("Compact", restored.slots).slots, draft.slots);
});

test("bad preferences never shift a shortcut into another slot", () => {
  for (const value of ["invalid", null, '{"layout":"constructor","slots":[]}'])
    assert.equal(readBoard({ getItem: () => value }), null);
  assert.equal(readBoard({ getItem() { throw Error("disabled"); } }), null);
  const restored = readBoard({ getItem: () => JSON.stringify({layout:"Grid", slots:[{}, {key:"a",title:"A"}]}) });
  assert.equal(restored.slots.length, 6);
  assert.equal(restored.slots[0], null);
  assert.equal(restored.slots[1].key, "a");
});

test("Recent and Connect agree on remembered, pinned and missing monitors", () => {
  // Exercise the Tasks actions with the console and its capability list stubbed.
  const src = ts.createSourceFile("catalog.ts", readFileSync(new URL("./ui/tasks/catalog.ts", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true);
  const functions = src.statements.filter(node => ts.isFunctionDeclaration(node)
    && ["displayChoice", "recentDescription", "connectDisplay"].includes(node.name?.text));
  const script = ts.transpileModule(functions.map(node => node.getText(src)).join("\n"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const node = { id: "desk", online: true };
  const item = { page: "remote", node, live: true, status: "Online" };
  const screens = [
    { media: "camera", id: "desk:camera" },
    { media: "display", id: "desk:screen" },
    { media: "display", id: "desk:screen:2", label: "Left" },
  ];
  const opened = [];
  const api = {};
  vm.runInNewContext(script, {
    exports: api, pages: { remote: "Remote control" }, consoleVideoLayoutKey: id => id,
    app: {
      lastDisplay: () => "desk:screen:2",
      consoleVideoInputs: () => screens,
      consoleAccess: () => ({ remote: true, control: false }),
      openConsole: (...args) => opened.push(args),
    },
  });
  assert.equal(api.recentDescription(item), "Display 2 · Left");
  api.connectDisplay(node);
  api.connectDisplay(node, "desk:screen");
  screens.pop();
  assert.equal(api.recentDescription(item), "Display 1 · Primary");
  api.connectDisplay(node);
  node.online = false;
  api.connectDisplay(node);
  assert.deepEqual(opened, [
    ["desk", "desk:screen:2", true], ["desk", "desk:screen", true], ["desk", "desk:screen", true],
  ]);
});

test("real display arrangement supports negative coordinates and rotation, and falls back for missing or mirrored geometry", () => {
  const main = { screen_bounds: [0, 0, 200, 100] };
  const layout = screenLayout([main, { screen_bounds: [-100, -100, 100, 200] }]);
  assert.equal(layout.aspect, 1.5);
  assert.deepEqual(layout.boxes[0], { left: 1/3, top: 0.5, width: 2/3, height: 0.5 });
  assert.equal(screenLayout([main, {}]), null);
  assert.equal(screenLayout([main, main]), null);
  assert.equal(screenLayout([{ screen_bounds: "oops" }]), null);
  assert.equal(screenLayout([{ screen_bounds: [0, 0, 0, 0] }]), null);
});

test("four displays use the host's two-by-two positions, preserving selection order", () => {
  const screens = [[0, 0], [-1920, -1080], [0, -1080], [-1920, 0]]
    .map(([x, y]) => ({ screen_bounds: [x, y, 1920, 1080] }));
  const layout = screenLayout(screens);
  assert.equal(layout.aspect, 16 / 9);
  assert.deepEqual(layout.boxes.map(b => [b.left, b.top]), [[.5,.5], [0,0], [.5,0], [0,.5]]);
  assert.ok(layout.boxes.every(b => b.width === .5 && b.height === .5));
  assert.equal(screenLayout(screens.map(() => ({}))), null);
});

test("Home handles old Apps links and the new built-ins open in the content area", () => {
  assert.deepEqual(taskLocation("apps", "install", "link"), {page:"home",filter:"install",selected:"link"});
  for (const page of ["home","apps"]) assert.equal(isHome(page), true);
  for (const page of ["devices","sharing","settings"]) {
    assert.equal(appIds.includes(page), true);
    assert.equal(windowApp(page), false);
    assert.equal(isHome(page), false);
  }
  assert.equal(windowApp("rooms"), true);
  const storage = workspaceStorage();
  saveWorkspace(storage, "tasks", "devices");
  assert.deepEqual(readWorkspace(storage), { mode: "tasks", task: "devices" });
  assert.equal(taskLocation(readWorkspace(storage).task).page, "devices");
});

test("public offer review counts visible fleets by owner across meshes, never by name", () => {
  const profiles = [
    { node: "root-12345", label: "Laptop", fleet_name: "Studio" },
    { node: "a", label: "Desktop", owner: "root", fleet_name: "Studio" },
    { node: "b", label: "Tablet", owner: "a" },
    { node: "c", label: "PC", owner: "other", fleet_name: "Studio" },
    { node: "visitor", label: "Unclaimed" },
    { node: "absent", label: "Offline", owner: "elsewhere", fleet_name: "Lab" },
  ];
  const canonical = id => id.split("-")[0];
  const visible = new Set(["root", "a", "b", "visitor"]);
  assert.deepEqual(visibleFleets(visible, profiles, canonical), ["Studio"]);
  visible.add("c");
  assert.deepEqual(visibleFleets(visible, profiles, canonical), ["Studio", "Studio"]);
  assert.deepEqual(visibleFleets(new Set(), profiles, canonical), []);
});

test("browser overview replaces only the unpinned third default", () => {
  const pin = {key:"feature:agents",title:"Agents"};
  assert.equal(overviewKey(pin,2,false,true),"feature:notifications");
  assert.equal(overviewKey({...pin,pinned:true},2,false,true),pin.key);
  assert.equal(overviewKey(pin,3,false,true),pin.key);
  assert.equal(overviewKey({key:"files",title:"Files"},2,false,true),"files");
  assert.equal(overviewKey(pin,2,false),pin.key);
  assert.equal(overviewKey(pin,2,true),"feature:always-on");
});

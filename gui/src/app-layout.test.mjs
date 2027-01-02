import test from "node:test";
import assert from "node:assert/strict";
import {
  arrange,
  moveTile,
  placeIcon,
  iconCell,
  setAutoArrange,
  forgetPosition,
  readGroups,
  launcherGroups,
  editLauncherGroup,
  pageLayout,
  quickLaunch,
  snapshotQuickLaunch,
  gridGroups,
  pinShortcut,
  editGroup,
  memberKey,
  validGroupName,
  readBackground,
  setBackground,
  layoutPrefix,
  photoLimit,
} from "./app-layout.ts";
function update(layout, changes) {
  for (const m of changes) {
    assert.equal(m.kind, "preference");
    assert.ok(
      m.deleted ? m.value === null : !!m.value && typeof m.value === "object" && !Array.isArray(m.value)
    );
    assert.ok(m.id.startsWith(layoutPrefix));
    if (m.deleted) layout.delete(m.id);
    else layout.set(m.id, m.value);
  }
  return layout;
}
const user = memberKey({ app: { id: "studio.test" }, instance: crypto.randomUUID() });
const keys = ["rooms", "sites", "terminal", user];
const tiles = [
  { key: "rooms", title: "Chat" },
  { key: "sites", title: "Services" },
  { key: "terminal", title: "Terminal" },
  { key: user, title: "Audio" },
];
const allKeys = [
  "rooms",
  "files",
  "sites",
  "support",
  "terminal",
  "performance",
  "remote",
  "devices",
  "settings",
  "agents",
  "sharing",
  user,
];
test("new launchers show only Services and Terminal in Tools without a first-run write, and remember removing them", () => {
  const layout = new Map();
  const [group] = launcherGroups(layout, allKeys);
  assert.equal(layout.size, 0);
  assert.equal(group.name, "Tools");
  assert.deepEqual(group.members, ["sites", "terminal"]);
  assert.deepEqual(launcherGroups(layout, ["sites", "terminal"]), [group]);
  assert.deepEqual(launcherGroups(layout, ["sites", "performance"]), []);
  update(layout, moveTile(layout, ["rooms", group.id, user], group.id, "rooms"));
  assert.deepEqual(launcherGroups(layout, allKeys), [group]);
  update(layout, editLauncherGroup(layout, group, "Work", ["sites", "terminal", user]));
  const [changed] = launcherGroups(layout, allKeys);
  assert.deepEqual(changed, { id: group.id, name: "Work", members: ["sites", "terminal", user] });
  update(layout, editLauncherGroup(layout, changed, "Work", []));
  assert.deepEqual(launcherGroups(layout, allKeys), []);
  const fresh = new Map();
  update(fresh, editLauncherGroup(fresh, group, group.name, []));
  assert.deepEqual(launcherGroups(fresh, allKeys), []);
});
test("first custom folder preserves Tools while existing groups and manually positioned apps stay unchanged", () => {
  const layout = new Map();
  update(layout, editLauncherGroup(layout, undefined, "Work", ["rooms", user]));
  assert.deepEqual(
    launcherGroups(layout, allKeys).map((g) => g.name),
    ["Work", "Tools"]
  );
  const old = update(new Map(), editGroup(undefined, "Tools", ["terminal", "performance"]));
  assert.deepEqual(launcherGroups(old, allKeys), readGroups(old, allKeys));
  const custom = update(new Map(), moveTile(new Map(), allKeys, "sites", "rooms"));
  assert.deepEqual(launcherGroups(custom, allKeys), []);
});
test("five-slot defaults, explicit gaps, legacy docks and independent offline changes", () => {
  const defaults = ["settings", "support", "files", "remote", "rooms"];
  const layout = new Map();
  const read = () => quickLaunch(layout, allKeys);
  assert.deepEqual(read(), defaults);
  const old = ["rooms", "files", "remote", "support"];
  assert.deepEqual(quickLaunch(new Map([[layoutPrefix + "quick-launch", { slots: old }]]), allKeys), [
    ...old,
    "",
  ]);
  const a = pinShortcut(defaults, 0, user),
    b = pinShortcut(defaults, 4, "devices");
  assert.deepEqual(quickLaunch(update(new Map(), [...b, ...a]), allKeys), [
    user,
    "support",
    "files",
    "remote",
    "devices",
  ]);
  update(layout, [...a, ...b]);
  assert.deepEqual(read(), [user, "support", "files", "remote", "devices"]);
  update(layout, pinShortcut(read(), 1, "files"));
  assert.deepEqual(read(), [user, "files", "support", "remote", "devices"]);
  const remove = pinShortcut(read(), 3, "");
  assert.ok(remove.some((m) => m.deleted));
  update(layout, remove);
  assert.deepEqual(read(), [user, "files", "support", "", "devices"]);
  assert.deepEqual(
    quickLaunch(
      layout,
      allKeys.filter((k) => k !== user)
    ),
    ["", "files", "support", "", "devices"]
  );
  update(layout, pinShortcut(read(), 3, "rooms"));
  assert.deepEqual(read(), [user, "files", "support", "rooms", "devices"]);
  assert.throws(() => pinShortcut(read(), 5, "remote"));
  const collisions = quickLaunch(
    update(new Map(), [...pinShortcut(defaults, 0, user), ...pinShortcut(defaults, 1, user)]),
    allKeys
  );
  assert.equal(collisions.filter((k) => k === user).length, 1);
});

test("saved layouts freeze Quick launch even if the bar has never been edited", () => {
  const home = new Map();
  const copy = update(new Map(), snapshotQuickLaunch(home, false));
  const current = ["settings", "support", "files", "remote", "rooms"];
  assert.deepEqual(quickLaunch(copy, allKeys, true), current);
  assert.deepEqual(snapshotQuickLaunch(copy, true), []);
  update(copy, pinShortcut(current, 1, "", copy));
  assert.deepEqual(quickLaunch(copy, allKeys, true), ["settings", "", "files", "remote", "rooms"]);
  assert.deepEqual(quickLaunch(home, allKeys), current);
});

test("named layouts from 0.6.2 through 0.6.6 keep their implicit order on copy and first edit", () => {
  const old = new Map();
  const original = ["settings", "files", "devices", "remote", "rooms"];
  assert.deepEqual(quickLaunch(old, allKeys, true), original);
  const copy = update(new Map(), snapshotQuickLaunch(old, true));
  update(old, pinShortcut(original, 3, "agents", old));
  assert.deepEqual(quickLaunch(old, allKeys, true), ["settings", "files", "devices", "agents", "rooms"]);
  assert.deepEqual(quickLaunch(copy, allKeys, true), original);
});

test("customized five-slot docks keep their saved order when the defaults change", () => {
  const layout = new Map([
    [layoutPrefix + "quick-launch", { slots: ["settings", "files", "devices", "remote", "rooms"] }],
    [layoutPrefix + "dock/3", { key: "agents" }],
  ]);
  assert.deepEqual(quickLaunch(layout, allKeys), ["settings", "files", "devices", "agents", "rooms"]);
});

test("existing partially edited 0.6.1 docks retain their implicit slots after another edit", () => {
  const layout = new Map([
    [layoutPrefix + "dock-edited/1", { edited: true }],
    [layoutPrefix + "dock/1", { key: "agents" }],
  ]);
  const read = () => quickLaunch(layout, allKeys);
  assert.deepEqual(read(), ["rooms", "agents", "settings", "remote", "support"]);
  update(layout, pinShortcut(read(), 1, "", layout));
  assert.deepEqual(read(), ["rooms", "", "settings", "remote", "support"]);
});

test("overlapping offline reorders update the moved tile alone and converge", () => {
  const base = new Map();
  const a = moveTile(base, keys, user, "rooms");
  const b = moveTile(base, keys, "sites", "terminal");
  assert.equal(a.length, 1);
  assert.equal(b.length, 1);
  for (const edits of [
    [...a, ...b],
    [...b, ...a],
  ]) {
    const merged = update(new Map(), edits);
    assert.deepEqual(
      arrange(merged, tiles).map((t) => t.key),
      [user, "rooms", "terminal", "sites"]
    );
  }
});

test("shortcut placement leaves the original folder intact and never hides its last visible app", () => {
  const tools = { id: "group", name: "Tools", members: ["files", "sites", "terminal"] };
  assert.deepEqual(gridGroups([tools], ["files"]), [{ ...tools, members: ["sites", "terminal"] }]);
  assert.deepEqual(gridGroups([tools], ["files", "sites"]), [{ ...tools, members: ["terminal"] }]);
  assert.deepEqual(gridGroups([tools], tools.members), []);
  assert.deepEqual(gridGroups([tools], []), [tools]);
});

test("page capacity adapts to width and height, without changing the mixed order", () => {
  const list = Array.from({ length: 28 }, (_, i) => String(i));
  for (const [w, h, cols, size] of [
    [235, 450, 2, 4],
    [661, 323, 6, 6],
    [566, 525, 5, 10],
    [257, 603, 3, 9],
    [256, 757, 3, 15],
    [305, 790, 3, 15],
    [330, 855, 3, 18],
    [390, 541, 4, 12],
    [850, 780, 4, 12],
    [1000, 1000, 6, 24],
  ]) {
    assert.deepEqual(pageLayout(w, h), { columns: cols, size });
  }
  assert.deepEqual(pageLayout(750, 332, 172), { columns: 6, size: 12 });
  assert.deepEqual(pageLayout(844, 320, 161), { columns: 7, size: 14 });
  assert.deepEqual(pageLayout(667, 318, 144), { columns: 6, size: 12 });
  assert.deepEqual(pageLayout(667, 318, 143), { columns: 6, size: 6 });
  assert.deepEqual(pageLayout(568, 263, 112), { columns: 5, size: 5 });
  const ordered = update(new Map(), moveTile(new Map(), list, "20", "2"));
  assert.equal(
    arrange(
      ordered,
      list.map((key) => ({ key, title: key }))
    )[2].key,
    "20"
  );
});

test("a free placement survives automatic order, then an edge drop returns it to the ranked flow", () => {
  const cell = { page: 1, column: 2, row: 3 };
  const layout = update(new Map(), [placeIcon(keys[0], 5, cell)]);
  update(layout, [setAutoArrange(true), setAutoArrange(false)]);
  assert.deepEqual(iconCell(layout, keys[0]), cell);
  for (const [side, index] of [["before", 1], ["after", 2]]) {
    const next = update(new Map(layout), moveTile(layout, keys, keys[0], keys[2], false, tiles, side));
    assert.equal(iconCell(next, keys[0]), undefined);
    assert.equal(arrange(next, tiles)[index].key, keys[0]);
  }
  for (const page of [-1, 0.1, "5", 1025, NaN, Infinity, null]) {
    update(layout, [placeIcon(keys[0], 5, { ...cell, page })]);
    assert.equal(iconCell(layout, keys[0]), undefined);
  }
});

test("automatic order handles new installs and restores manual positions and folders", () => {
  const layout = update(new Map(), moveTile(new Map(), keys, "terminal", "rooms"));
  const names = () => arrange(layout, tiles).map((t) => t.title);
  const manual = ["Terminal", "Chat", "Services", "Audio"];
  assert.deepEqual(names(), manual);
  update(layout, moveTile(layout, ["rooms", "sites"], "sites", "rooms", true));
  assert.deepEqual(
    arrange(layout, tiles.slice(0, 2), true).map((t) => t.key),
    ["sites", "rooms"]
  );
  assert.deepEqual(names(), manual);
  update(layout, setBackground({ preset: "Sunset" }, layout));
  update(layout, [setAutoArrange(true)]);
  assert.deepEqual(names(), ["Audio", "Chat", "Services", "Terminal"]);
  assert.deepEqual(
    arrange(layout, [...tiles, { key: "new", title: "backups" }]).map((t) => t.title),
    ["Audio", "backups", "Chat", "Services", "Terminal"]
  );
  assert.deepEqual(
    arrange(layout, tiles.slice(0, 2), true).map((t) => t.key),
    ["rooms", "sites"]
  );
  assert.deepEqual(moveTile(layout, keys, "terminal", "rooms"), []);
  update(layout, [setAutoArrange(false)]);
  assert.deepEqual(names(), manual);
  assert.deepEqual(readBackground(layout), { preset: "Sunset" });
  assert.deepEqual(
    arrange(layout, tiles.slice(0, 2), true).map((t) => t.key),
    ["sites", "rooms"]
  );
});

test("a folder moves as a unit without changing its original members or their order", () => {
  const layout = update(new Map(), moveTile(new Map(), keys, "sites", "rooms"));
  update(layout, editGroup(undefined, "Tools", ["sites", "terminal"]));
  const [group] = readGroups(layout, keys);
  const cards = [tiles[0], { key: group.id, group, title: group.name }, tiles[3]];
  const order = () => arrange(layout, cards).map((t) => t.key);
  assert.deepEqual(order(), [group.id, "rooms", user]);
  update(layout, moveTile(layout, order(), group.id, user));
  assert.deepEqual(order(), ["rooms", user, group.id]);
  assert.deepEqual(readGroups(layout, keys), [group]);
  update(layout, forgetPosition(layout, group.id));
  assert.ok(!layout.has(layoutPrefix + "position/" + group.id));
});

test("invalid positions, missing destinations and stale installs cannot hide or create tiles", () => {
  const layout = new Map([[layoutPrefix + "auto", { enabled: "yes" }]]);
  for (const rank of [null, "2", -1, 1.5, Number.MAX_VALUE, {}, undefined]) {
    layout.set(layoutPrefix + "position/" + user, { rank });
    assert.deepEqual(arrange(layout, tiles), tiles);
  }
  assert.deepEqual(moveTile(layout, keys, "rooms", "unknown"), []);
  assert.deepEqual(moveTile(layout, keys, user, user), []);
  update(layout, moveTile(layout, keys, user, "rooms"));
  assert.equal(arrange(layout, tiles)[0].key, user);
  const reinstalled = {
    ...tiles[3],
    key: memberKey({ app: { id: "studio.test" }, instance: crypto.randomUUID() }),
  };
  const available = [...tiles.slice(0, 3), reinstalled];
  assert.deepEqual(arrange(layout, available), available);
});

test("a single app can start a folder, gain members and return to one", () => {
  assert.throws(() => editGroup(undefined, "Empty", []));
  const layout = update(new Map(), editGroup(undefined, "Essentials", [user]));
  const [original] = readGroups(layout, keys);
  assert.deepEqual(original.members, [user]);
  update(layout, editGroup(original, original.name, [user, "sites"]));
  update(layout, editGroup(readGroups(layout, keys)[0], original.name, [user]));
  assert.deepEqual(readGroups(layout, keys), [original]);
  update(layout, editGroup(original, original.name, []));
  assert.equal(layout.size, 0);
});
test("mixed groups use launcher order and disappear when no installed members remain", () => {
  const layout = update(new Map(), editGroup(undefined, "  Work  ", [user, "sites"]));
  const [work] = readGroups(layout, keys);
  assert.equal(work.name, "Work");
  assert.deepEqual(work.members, ["sites", user]);
  assert.deepEqual(readGroups(layout, keys.slice(0, 3)), [{ ...work, members: ["sites"] }]);
  const reinstalled = memberKey({ app: { id: "studio.test" }, instance: crypto.randomUUID() });
  assert.deepEqual(readGroups(layout, [...keys.slice(0, 3), reinstalled]), [{ ...work, members: ["sites"] }]);
  update(layout, editGroup(work, "Projects", ["sites", "rooms", user]));
  const [projects] = readGroups(layout, keys);
  assert.equal(projects.name, "Projects");
  assert.deepEqual(projects.members, ["rooms", "sites", user]);
  update(layout, editGroup(projects, projects.name, []));
  assert.equal(layout.size, 0);
});
test("each app has one placement, with independent rename, add and background changes", () => {
  const layout = update(new Map(), editGroup(undefined, "First", ["rooms", "sites"]));
  const [first] = readGroups(layout, keys);
  update(layout, editGroup(first, "One", first.members));
  update(layout, editGroup(first, "First", [...first.members, user]));
  update(layout, setBackground({ preset: "Sunset" }, layout));
  update(layout, editGroup(undefined, "Second", [user, "terminal"]));
  const groups = readGroups(layout, keys);
  assert.deepEqual(
    groups.map((g) => [g.name, g.members]),
    [
      ["One", ["rooms", "sites"]],
      ["Second", ["terminal", user]],
    ]
  );
  update(layout, editGroup(groups[0], "One", ["rooms"]));
  assert.equal(readGroups(layout, keys).length, 2);
  assert.deepEqual(readBackground(layout), { preset: "Sunset" });
});
test("layout records cannot inject styling or hide apps with invalid group metadata", () => {
  assert.throws(() => editGroup(undefined, "Empty", ["rooms", "rooms"]));
  for (const name of [" ", "a".repeat(41), "Chat\u202etxt", "Line\nbreak"])
    assert.equal(validGroupName(name), false);
  const layout = update(new Map(), editGroup(undefined, "Valid", ["rooms", "sites"]));
  const [row] = layout.keys();
  layout.set(row, { name: "\u0000" });
  assert.deepEqual(readGroups(layout, keys), []);
  for (const bad of [
    "url(https://example.org/image.png)",
    { preset: "url(https://example.org/image.png)" },
    "__proto__",
    null,
    [],
    { id: crypto.randomUUID(), count: 999 },
  ]) {
    layout.set(layoutPrefix + "background", bad);
    assert.deepEqual(readBackground(layout), { preset: "Default" });
  }
  for (const photo of ["data:text/html,ok", "/9j/", "A".repeat(photoLimit + 4)])
    assert.throws(() => setBackground({ photo }, layout));
});

test("an unset background uses Tideline and respects saved backgrounds, including the old default", () => {
  const layout = new Map();
  assert.deepEqual(readBackground(layout), { preset: "Tideline" });
  assert.equal(layout.size, 0);
  update(layout, setBackground({ preset: "Sunset" }, layout));
  assert.deepEqual(readBackground(layout), { preset: "Sunset" });
  update(layout, setBackground({ preset: "Default" }, layout));
  assert.deepEqual(readBackground(layout), { preset: "Default" });
});

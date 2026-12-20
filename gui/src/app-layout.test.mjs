import test from "node:test";
import assert from "node:assert/strict";
import {
  arrange,
  moveTile,
  setAutoArrange,
  forgetPosition,
  readGroups,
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
    assert.ok(m.deleted ? m.value === null : !!m.value && typeof m.value === "object" && !Array.isArray(m.value));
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

test("mixed groups use launcher order and disappear when fewer than two installed members remain", () => {
  const layout = update(new Map(), editGroup(undefined, "  Work  ", [user, "sites"]));
  const [work] = readGroups(layout, keys);
  assert.equal(work.name, "Work");
  assert.deepEqual(work.members, ["sites", user]);
  assert.deepEqual(readGroups(layout, keys.slice(0, 3)), []);
  const reinstalled = memberKey({ app: { id: "studio.test" }, instance: crypto.randomUUID() });
  assert.deepEqual(readGroups(layout, [...keys.slice(0, 3), reinstalled]), []);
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
  assert.equal(readGroups(layout, keys).length, 1);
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

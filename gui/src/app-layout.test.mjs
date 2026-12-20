import test from "node:test";
import assert from "node:assert/strict";
import {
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

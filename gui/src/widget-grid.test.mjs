import test from "node:test";
import assert from "node:assert/strict";
import { homePages, placeWidget, readWidgets, importWidgets } from "./widget-grid.ts";
import { board, layouts } from "./quick-access.ts";
const phone = { columns: 4, size: 16 };
const pin = { key: "feature:performance", title: "Performance", pinned: true };
const small = { id: "one", pin, size: "small", page: 0, row: 1, column: 1 };
const large = { ...small, id: "two", size: "large" };
const apps = Array.from({ length: 25 }, (_, i) => "app" + i);

test("an existing board keeps visible sizes, deliberate hidden pins and independent display selections", () => {
  const old = board("Spotlight", [
    pin,
    null,
    { key: "desk", title: "Desk", source: "left", pinned: true },
    { key: "desk", title: "Desk", source: "right", pinned: true },
    { key: "files", title: "Files" },
  ]);
  const widgets = importWidgets(old, layouts.Spotlight);
  assert.deepEqual(
    widgets.map((w) => [w.size, w.page, w.pin.source]),
    [
      ["large", 0, undefined],
      ["small", 0, "left"],
      ["small", 1, "right"],
    ]
  );
  for (const layout of ["Compact", "Grid"]) {
    const visible = importWidgets(board(layout, [pin, pin, pin, pin, pin, pin]), layouts[layout]);
    assert.ok(visible.every((w) => w.size === (layout === "Grid" ? "large" : "small")));
    assert.equal(new Set(visible.map((w) => w.id)).size, 6);
  }
});

test("saved widget data excludes actions and invalid geometry and distinguishes removing all from first use", () => {
  assert.equal(readWidgets(null), null);
  assert.equal(readWidgets("{"), null);
  assert.deepEqual(readWidgets("[]"), []);
  const result = readWidgets(
    JSON.stringify([
      { ...small, pin: { ...pin, action: "untrusted" } },
      small,
      null,
      { ...large, row: -1 },
      { ...large, page: 1e9 },
      { ...large, size: "Huge" },
      { ...large, pin: null },
    ])
  );
  assert.deepEqual(JSON.parse(JSON.stringify(result)), [small]);
});

test("moving a widget to any page reserves the requested corner and preserves all ordered apps", () => {
  const pins = placeWidget([small, large], large, { page: 2, row: 3, column: 3 }, phone);
  const pages = homePages(phone, apps, pins);
  assert.deepEqual(
    pages.map((p) => p.apps.length),
    [14, 11, 0]
  );
  assert.deepEqual(
    pages.flatMap((p) => p.apps),
    apps
  );
  assert.deepEqual([...pages[2].occupied], [10, 11, 14, 15]);
  assert.equal(pages[2].widgets[0].id, "two");
  assert.deepEqual(pages[0].widgets[0], { ...small, width: 2, height: 1 });
  assert.equal(homePages(phone, apps, [small]).length, 2);
});

test("collisions, repeated pins and rotation never overlap widgets or change their stored positions", () => {
  const list = Array.from({ length: 17 }, (_, i) => ({
    ...(i % 2 ? small : large),
    id: String(i),
    row: i % 4,
    column: i % 3,
  }));
  const pins = placeWidget(list, large, small, phone);
  const snapshot = JSON.stringify(pins);
  for (const layout of [
    phone,
    { columns: 6, size: 18 },
    { columns: 3, size: 9 },
    { columns: 7, size: 7 },
    { columns: 2, size: 2 },
    phone,
  ]) {
    const pages = homePages(layout, apps, pins);
    const widgets = pages.flatMap((p) => p.widgets);
    assert.deepEqual(widgets.map((w) => w.id).sort(), pins.map((w) => w.id).sort());
    assert.deepEqual(
      pages.flatMap((p) => p.apps),
      apps
    );
    for (const page of pages) {
      const count = page.widgets.reduce((sum, w) => sum + w.width * w.height, 0);
      assert.equal(page.occupied.size, count);
      assert.ok(page.apps.length + count <= layout.size);
      for (const w of page.widgets) {
        assert.ok(w.column + w.width <= layout.columns);
        assert.ok(w.row + w.height <= layout.size / layout.columns);
      }
    }
    if (layout === phone) assert.deepEqual(widgets[0], { ...large, width: 2, height: 2 });
    if (layout.size === 7) assert.equal(widgets[0].width, 4);
    assert.equal(JSON.stringify(pins), snapshot);
  }
});

test("a small fresh screen reserves room for apps, explicit edits can use the whole page", () => {
  const layout = { columns: 4, size: 8 };
  const pins = [{ ...large, column: 0 }, small, { ...small, id: "three" }];
  assert.equal(homePages(layout, apps, pins, true)[0].apps.length, 4);
  assert.equal(homePages(layout, apps, pins)[0].apps.length, 0);
});

test("a displaced widget leaves other widgets and their pages alone", () => {
  const a = { ...small, column: 0, row: 0 };
  const b = { ...a, id: "b", row: 1 };
  const c = { ...a, id: "c", column: 2 };
  const newcomer = { ...a, id: "new" };
  const [first] = homePages(phone, apps, [newcomer, a, b, c]);
  const at = (w) => first.widgets.find((item) => item.id === w.id);
  for (const w of [newcomer, b, c]) assert.deepEqual(at(w), { ...w, width: 2, height: 1 });
  assert.equal(at(a).row, 2);
});

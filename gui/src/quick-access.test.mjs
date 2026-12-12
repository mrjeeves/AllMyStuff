import test from "node:test";
import assert from "node:assert/strict";
import { board, boardKey, readBoard, writeBoard, screenLayout } from "./quick-access.ts";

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

test("real display arrangement supports negative coordinates and rotation, and falls back for missing or mirrored geometry", () => {
  const main = { screen_bounds: [0, 0, 200, 100] };
  const layout = screenLayout([main, { screen_bounds: [-100, -100, 100, 200] }]);
  assert.equal(layout.aspect, 1.5);
  assert.deepEqual(layout.boxes[0], { left: 1/3, top: 0.5, width: 2/3, height: 0.5 });
  assert.equal(screenLayout([main, {}]), null);
  assert.equal(screenLayout([main, main]), null);
  assert.equal(screenLayout([{ screen_bounds: [0, 0, 0, 0] }]), null);
});

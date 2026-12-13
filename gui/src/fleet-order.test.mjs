import test from "node:test";
import assert from "node:assert/strict";
import { fleetGrid, gridMargin } from "./fleet-grid.ts";
import { inFleetOrder } from "./fleet-order.ts";

test("Tasks keeps the local fleet first and together across interleaved computers and KVMs", () => {
  const mine = { key: "mine", label: "Zoe's fleet" };
  const rows = [
    { id: "A", group: { key: "fleet:ann", label: "Ann's fleet" } },
    { id: "File Server", group: mine },
    { id: "Laptop", group: { ...mine } },
    { id: "KVM-Laptop", group: mine, parent: "Laptop" },
    { id: "Stream", group: { key: "fleet:ben", label: "Ben's fleet" } },
    { id: "Studio", group: { ...mine } },
    { id: "KVM-Studio", group: mine, parent: "Studio" },
    { id: "KVM-Unknown", group: { key: "unknown", label: "Unknown fleet" } },
    { id: "KVM-Spare", group: mine },
  ];
  const sorted = inFleetOrder(rows);
  assert.deepEqual(sorted.map(r => r.id), [
    "File Server", "Laptop", "KVM-Laptop", "Studio", "KVM-Studio", "KVM-Spare", "A", "Stream", "KVM-Unknown",
  ]);
  assert.equal(rows[0].id, "A");
  assert.equal(sorted[0], rows[1]);
});

test("different fleet IDs stay separate even with identical display names", () => {
  const rows = ["fleet:b", "fleet:a", "mine", "fleet:b", "mine"].map(key => ({
    group: { key, label: "Taylor's fleet" },
  }));
  assert.deepEqual(inFleetOrder(rows).map(row => row.group.key), ["mine", "mine", "fleet:a", "fleet:b", "fleet:b"]);
});

test("a fleet spanning the first page stays together after Show more", () => {
  const rows = Array.from({ length: 120 }, (_, i) => ({
    id: i, group: i % 2 ? { key: "mine", label: "My fleet" } : { key: "fleet:a", label: "A" },
  }));
  const sorted = inFleetOrder(rows);
  assert.ok(sorted.slice(0, 50).every(row => row.group.key === "mine"));
  assert.equal(sorted[49].group.key, sorted[50].group.key);
  assert.equal(sorted.findIndex(row => row.group.key !== "mine"), 60);
});

const fleet = (key, ...names) => ({key, label: key, rows: names.map(id => ({id}))});

test("Devices sizes each fleet row from its tallest card, including the final partial row", () => {
  const heights = new Map([["KVM", 154], ["Laptop", 196], ["ROG-A", 156], ["ROG-B", 225]]);
  const options = { width: 600, cardWidth: 235, minHeight: 154, headerHeight: 47, top: 126, heights };
  const groups = [fleet("mine", "KVM", "Laptop", "ROG-A", "PC", "ROG-B"), fleet("other", "Studio")];
  const { placed, sections, height } = fleetGrid(groups, options);
  const [kvm, laptop, a, pc, b] = placed;
  assert.equal(kvm.top, laptop.top);
  assert.equal(laptop.y, laptop.top + 196 / 2);
  assert.ok(a.top > laptop.top + 196);
  assert.equal(a.top, pc.top);
  assert.ok(b.top > a.top + 156);
  assert.ok(b.top + 225 < sections[0].y + sections[0].h);
  assert.ok(sections[0].y + sections[0].h < sections[1].y);
  assert.ok(sections[1].y + sections[1].h < height);

  // Closing a drawer must recover the space without retaining the old row height.
  heights.delete("Laptop");
  const closed = fleetGrid(groups, options);
  assert.equal(closed.placed[2].top, a.top - (196 - 154));
  assert.equal(closed.sections[1].y, sections[1].y - (196 - 154));
});

test("graph columns fit the full frame and keep both margins at fractional font sizes", () => {
  const groups = [fleet("mine", "A", "B", "C", "D")];
  for (const width of [360, 490, 555, 575, 590, 810, 1080]) {
    const cardWidth = 235.4;
    const { sections: [frame], placed } = fleetGrid(groups, {
      width, cardWidth, minHeight: 154, headerHeight: 47, top: gridMargin, heights: new Map(),
    });
    assert.ok(frame.x >= gridMargin && frame.x + frame.w <= width - gridMargin);
    for (const card of placed) {
      assert.ok(card.x - cardWidth / 2 > frame.x);
      assert.ok(card.x + cardWidth / 2 < frame.x + frame.w);
      assert.ok(card.top + 154 < frame.y + frame.h);
    }
  }
});

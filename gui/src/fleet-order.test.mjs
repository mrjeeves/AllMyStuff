import test from "node:test";
import assert from "node:assert/strict";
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

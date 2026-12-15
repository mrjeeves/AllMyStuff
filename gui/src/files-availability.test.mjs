import test from "node:test";
import assert from "node:assert/strict";
import { availabilityLabel, syncLabel } from "./files-availability.ts";

test("working, cached, pending and retained copies remain distinct", () => {
  const states = ["local", "stored", "waiting", "pinned", "online", "unavailable", "unknown"];
  assert.equal(new Set(states.map(state => availabilityLabel({state}))).size, states.length);
  assert.equal(availabilityLabel({state:"folder", known:1, files:2}), "Mixed · 1/2");
});

test("a pin is independent of storage confirmations and pending edits", () => {
  assert.equal(syncLabel({state:"pinned",copies:1},2), "1 of 2 copies");
  assert.equal(syncLabel({state:"stored",copies:0},2), "Unconfirmed");
  assert.equal(syncLabel({state:"online",copies:2},2), "Synced");
  assert.equal(syncLabel({state:"local",copies:2,pending:true},2), "Sync pending");
  assert.equal(syncLabel({state:"changed",copies:2},2), "Review needed");
  assert.equal(syncLabel({state:"local",copies:2,issue:"Conflict"},2), "Needs attention");
});

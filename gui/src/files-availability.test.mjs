import test from "node:test";
import assert from "node:assert/strict";
import { availabilityHint, availabilityLabel, syncLabel } from "./files-availability.ts";

test("desktop badges explain availability here separately from fleet sync", () => {
  assert.match(availabilityHint(), /Checking/);
  assert.match(availabilityHint({state:"local"}), /isn’t pinned/);
  assert.match(availabilityHint({state:"pinned"}), /offline use/);
  assert.match(availabilityHint({state:"stored"}), /storage on this device/);
  assert.match(availabilityHint({state:"online"}), /another device/);
  assert.match(availabilityHint({state:"waiting"}), /hasn’t finished/);
  assert.match(availabilityHint({state:"unknown"}), /confirmed/);
  assert.match(availabilityHint({state:"changed"}), /version history/);
  assert.match(availabilityHint({state:"unavailable"}), /Sync activity/);
});

test("badges describe this folder or transfer including its offline preference", () => {
  assert.match(availabilityHint({state:"folder", files:5, known:2, pinned:true}), /2 of 5 files.*offline/);
  assert.match(availabilityHint({state:"folder", files:0, known:0}), /no files/);
  assert.match(availabilityHint({state:"downloading",transfer:{sent:1,total:4},pinned:true}), /25%.*offline/);
  assert.doesNotMatch(availabilityHint({state:"downloading",transfer:{sent:0,total:0}}), /NaN|%/);
});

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

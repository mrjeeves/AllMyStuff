import test from "node:test";
import assert from "node:assert/strict";
import { availabilityHint, availabilityLabel, fileActivity, syncLabel } from "./files-availability.ts";

test("desktop badges explain availability here separately from fleet sync", () => {
  assert.match(availabilityHint(), /Checking/);
  assert.match(availabilityHint({state:"local"}), /isn’t pinned/);
  assert.match(availabilityHint({state:"pinned"}), /offline use/);
  assert.match(availabilityHint({state:"stored"}), /storage on this device/);
  assert.match(availabilityHint({state:"online"}), /another device/);
  assert.match(availabilityHint({state:"waiting"}), /hasn’t finished/);
  assert.match(availabilityHint({state:"unknown"}), /confirmed/);
  assert.match(availabilityHint({state:"changed"}), /version history/);
  assert.match(availabilityHint({state:"unavailable"}), /Activity/);
});

test("Activity mixes file operations and sync by state and sorts their different clocks", () => {
  const copy = {phase:"transferring", startedAt:4000};
  const operations = [copy, {phase:"failed", startedAt:3000}, {phase:"complete", startedAt:2000}];
  const log = fileActivity(operations, {
    active: [{direction:"Download"}], issues:[{time:2}], waiting:[{time:0}],
    recent: [{time:3}, {time:1}],
  });
  assert.deepEqual(log.active.map(row => row.kind), ["operation", "transfer"]);
  assert.equal(log.active[0].operation, copy);
  assert.equal(log.issues.length, 2);
  assert.equal(log.waiting.length, 1);
  assert.deepEqual(log.recent.map(row => row.time), [3000, 2000, 1000]);
  assert.equal(fileActivity(operations, null).active.length, 1);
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

test("browser listings distinguish metadata, offline access and confirmed copies", () => {
  const current = { state: "online", listing: "current", pinned: false };
  assert.equal(availabilityLabel(current), "Online only");
  assert.equal(syncLabel(current, 1), "Listed");
  assert.match(availabilityHint(current), /listed this version/);
  const cached = { ...current, listing: "saved", state: "unavailable" };
  assert.equal(availabilityLabel(cached), "Offline");
  assert.equal(syncLabel(cached, 1), "Saved list");
  assert.equal(availabilityLabel({ ...cached, state: "folder", files: 3, known: 0 }), "3 files");
  assert.equal(syncLabel({ ...cached, listing: "checking" }, 1), "Checking");
});

import assert from "node:assert/strict";
import test from "node:test";
import { connectionProgress } from "./connection-progress.ts";

function preview(t, state) {
  t.mock.timers.enable({apis:["setTimeout"]});
  let panel;
  const progress = connectionProgress(() => state, value => { panel = value; });
  return { progress, panel: () => panel, wait: ms => t.mock.timers.tick(ms) };
}

test("a fresh browser with no saved connections stays quiet and shows no empty panel", t => {
  const {progress,panel} = preview(t, {meshes:0, ready:0, fleet:null});
  assert.equal(progress.quiet(), true);
  progress.begin();
  assert.equal(panel(), null);
  assert.equal(progress.quiet(), false);
});

test("a fleet and several saved meshes share one panel through sleep and partial recovery", t => {
  const state = { meshes:5, ready:2, fleet:false };
  const {progress,panel,wait} = preview(t,state);
  progress.begin();
  assert.equal(panel().running, 4);
  assert.equal(panel().total, 6);
  assert.equal(panel().detail, "2 of 6 networks connected");
  state.fleet = true;
  progress.update();
  assert.equal(panel().finished, 3);
  wait(1000);
  progress.suspend();
  wait(12000);
  assert.equal(panel(), null);
  assert.equal(progress.quiet(), true);
  progress.begin();
  wait(1000);
  assert.equal(panel().busy, true);
  state.ready = 5;
  progress.update();
  assert.equal(panel().title, "Connected");
  // A second drop while the result is visible cancels the stale dismissal.
  state.ready = 4;
  progress.update();
  wait(1000);
  assert.ok(panel().busy);
  wait(10000);
  assert.equal(panel().busy, false);
  assert.equal(panel().title, "Still connecting");
  assert.match(panel().detail, /^1 network hasn’t responded/);
  wait(3500);
  assert.equal(panel(), null);
  assert.equal(progress.quiet(), false);
});

test("fast joins settle once and no timer from an old restore can dismiss the next one", t => {
  const state = {meshes:0,ready:0,fleet:true};
  const {progress,panel,wait} = preview(t,state);
  progress.begin();
  wait(900);
  assert.equal(panel().title, "Connected");
  progress.begin();
  state.fleet = false;
  progress.update();
  wait(1200);
  assert.ok(panel().busy);
  state.fleet = true;
  progress.update();
  wait(900);
  assert.equal(panel(), null);
  assert.equal(progress.quiet(), false);
  progress.begin();
  progress.manual();
  assert.equal(panel(), null);
  assert.equal(progress.quiet(), false);
});

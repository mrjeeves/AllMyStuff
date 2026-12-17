import assert from "node:assert/strict";
import test from "node:test";
import { setupFor } from "./browser-workspace.ts";

test("install before pairing, then resume an interrupted guide at the first unfinished step", () => {
  assert.equal(setupFor(null, false, true, true).step, "install");
  assert.equal(setupFor({step:"install"}, false, false, true).step, "name");
  assert.equal(setupFor(null, false, false, true).step, "name");
  assert.equal(setupFor({step:"name"}, false, false, false).step, "name");
  for (const step of ["mesh", "connect", "link", "alerts"]) {
    const saved = { step, mesh:"old", code:"must not resume" };
    assert.deepEqual(setupFor(saved, false, false, false), {step:"link"});
    assert.deepEqual(setupFor(saved, true, false, false), {step:"alerts"});
  }
});
test("leave established browsers and explicit skips alone", () => {
  assert.equal(setupFor(null, true, false, false).step, "done");
  assert.equal(setupFor(null, false, false, false).step, "done");
  assert.equal(setupFor({step:"done"}, false, true, true).step, "done");
  assert.equal(setupFor({step:"done"}, true, false, false).step, "done");
});

test("a saved link step never implies consent to claim an ordinary tab", () => {
  for (const step of ["link", "alerts", "install", "name"]) {
    assert.equal(setupFor({step}, false, true, false).step, "install");
    assert.equal(setupFor({step}, false, false, false).step, ["install", "name"].includes(step) ? "name" : "link");
    assert.equal(setupFor({step}, true, true, false).step, "alerts");
  }
});

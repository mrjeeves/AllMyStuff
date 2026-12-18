import assert from "node:assert/strict";
import { test } from "node:test";
import { applicationBackingSize, fitApplicationFrame, scheduleApplicationResize } from "./application-frame.ts";

test("an odd Retina viewport shows the whole even frame at exactly 2×", () => {
  assert.deepEqual(fitApplicationFrame(881, 561, 880, 560, 2), {
    left: 1, top: 1, width: 1760, height: 1120,
  });
});

test("a fractional-density viewport uses one pixel-aligned rectangle", () => {
  assert.deepEqual(fitApplicationFrame(902, 541.5, 1100, 640, 1.25), {
    left: 0, top: 10, width: 1128, height: 656,
  });
});

test("the Event Viewer content area fits without the Mac title bar's height", () => {
  assert.deepEqual(applicationBackingSize(1071, 632, 2), [2142, 1264]);
  assert.deepEqual(fitApplicationFrame(1071, 632, 1070, 632, 2), {
    left: 1, top: 0, width: 2140, height: 1264,
  });
  assert.deepEqual(fitApplicationFrame(1071, 632, 1070, 664, 2), {
    left: 52, top: 0, width: 2037, height: 1264,
  });
});

test("a larger viewport still fits to the available space by aspect ratio", () => {
  assert.deepEqual(fitApplicationFrame(1000, 500, 600, 400, 2), {
    left: 250, top: 0, width: 1500, height: 1000,
  });
});

test("live resize sends immediately and keeps only the newest size while awaiting the host", async () => {
  const sent = [];
  const replies = [];
  const resize = scheduleApplicationResize((...size) => {
    sent.push(size);
    return new Promise(resolve => replies.push(resolve));
  }, 0);
  resize.update(880, 560, 2);
  assert.deepEqual(sent, [[1760, 1120, 2000]]);
  resize.update(881, 561, 2);
  resize.update(1000, 700, 2);
  assert.deepEqual(sent, [[1760, 1120, 2000]]);
  replies.shift()();
  await new Promise(setImmediate);
  assert.deepEqual(sent, [[1760, 1120, 2000], [2000, 1400, 2000]]);

  resize.update(1000, 700, 2);
  replies.shift()();
  await new Promise(setImmediate);
  assert.equal(sent.length, 2);
  resize.update(1600, 1120, 1.25);
  assert.deepEqual(sent.at(-1), [2000, 1400, 1250]);
  resize.stop();
  resize.update(1100, 720, 2);
  assert.equal(sent.length, 3);
});

test("the last fit survives a transient error, but a dead host never polls", async () => {
  const sizes = [];
  const fit = scheduleApplicationResize(async (...size) => {
    sizes.push(size);
    throw new Error("not ready");
  }, 0);
  fit.update(930, 562, 2);
  fit.update(930, 562, 2); // Initial observer notification while awaiting the first reply.
  await new Promise(setImmediate);
  assert.deepEqual(sizes, [[1860, 1124, 2000], [1860, 1124, 2000]]);
  fit.stop();
});

test("a lost reply cannot swallow a return drag or replay a resize after close", async () => {
  const sizes = [];
  let fail;
  const fit = scheduleApplicationResize((...size) => {
    sizes.push(size);
    if (sizes.length === 1) return Promise.resolve();
    return new Promise((_, reject) => { fail = reject; });
  }, 0);
  fit.update(930, 562, 2);
  await new Promise(setImmediate);
  fit.update(942, 562, 2);
  fit.update(1030, 562, 2);
  fit.update(930, 562, 2);
  fail(new Error("lost reply"));
  await new Promise(setImmediate);
  assert.deepEqual(sizes.map(size => size[0]), [1860, 1884, 1860]);
  fit.stop();
  fail(new Error("closed"));
  await new Promise(setImmediate);
  assert.equal(sizes.length, 3);
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { fitApplicationFrame, scheduleApplicationResize } from "./application-frame.ts";

test("an odd Retina viewport shows the whole even frame at exactly 2×", () => {
  assert.deepEqual(fitApplicationFrame(881, 561, 880, 560, 2), {
    left: 1, top: 1, width: 1760, height: 1120,
  });
});

test("a fractional-density viewport uses one pixel-aligned rectangle", () => {
  assert.deepEqual(fitApplicationFrame(902, 541.5, 1100, 640, 1.25), {
    left: 0, top: 10, width: 1127, height: 656,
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
  resize.update(880, 560);
  assert.deepEqual(sent, [[880, 560]]);
  resize.update(881, 561);
  resize.update(1000, 700);
  assert.deepEqual(sent, [[880, 560]]);
  replies.shift()();
  await new Promise(setImmediate);
  assert.deepEqual(sent, [[880, 560], [1000, 700]]);

  resize.update(1000, 700);
  replies.shift()();
  await new Promise(setImmediate);
  assert.equal(sent.length, 2);
  resize.stop();
  resize.update(1100, 720);
  assert.equal(sent.length, 2);
});

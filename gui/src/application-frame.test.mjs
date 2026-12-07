import assert from "node:assert/strict";
import { test } from "node:test";
import { fitApplicationFrame } from "./application-frame.ts";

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

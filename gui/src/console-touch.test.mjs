import assert from "node:assert/strict";
import test from "node:test";
import { makeTouchMouse, setReverseTouchScroll } from "./console-touch.ts";

function fixture(scale = 1) {
  const events = [];
  let active = true;
  const pad = makeTouchMouse({
    active: () => active,
    moveBy: (...d) => events.push(["move", ...d]),
    button: (...b) => events.push(["button", ...b]),
    wheel: (x, y) => events.push(["wheel", x || 0, y || 0]),
    view: () => ({ scale, x: 0, y: 0 }),
    viewCenter: () => ({ x: 100, y: 100 }),
    setView: v => events.push(["view", v]),
  });
  return { pad, events, viewOnly() { active = false; } };
}

const point = (pointerId, clientX, clientY) => ({ pointerId, clientX, clientY });

test("reversing two-finger scroll changes only the vertical wheel", () => {
  function swipe(reverse) {
    setReverseTouchScroll(reverse);
    const { pad, events } = fixture();
    pad.down(point(1, 0, 0));
    pad.move(point(1, 20, 30));
    pad.up(point(1, 20, 30));
    pad.down(point(2, 0, 0));
    pad.down(point(3, 200, 0));
    for (let offset = 7; offset <= 28; offset += 7) {
      pad.move(point(2, offset, offset));
      pad.move(point(3, 200 + offset, offset));
    }
    pad.reset();
    return events;
  }
  assert.deepEqual(swipe(true), [["move", 20, 30], ["wheel", -1, 1]]);
  assert.deepEqual(swipe(false), [["move", 20, 30], ["wheel", -1, -1]]);
});

test("two-finger scrolling stays on the remote even at maximum zoom", () => {
  for (const scale of [1.1, 3, 8]) {
    setReverseTouchScroll(false);
    const { pad, events } = fixture(scale);
    pad.down(point(1, 0, 0));
    pad.down(point(2, 90, 0));
    for (let y = 4; y <= 56; y += 4) {
      pad.move(point(1, 0, y));
      pad.move(point(2, 90, y));
    }
    pad.up(point(1, 0, 56));
    pad.up(point(2, 90, 56));
    assert.deepEqual(events, [["wheel", 0, -1], ["wheel", 0, -1]]);
  }
});

test("a fast vertical swipe with stacked fingers isn't a pinch", () => {
  const { pad, events } = fixture(2);
  pad.down(point(1, 20, 0));
  pad.down(point(2, 20, 100));
  pad.move(point(1, 20, 56));
  pad.move(point(2, 20, 156));
  pad.reset();
  assert.deepEqual(events, [["wheel", 0, -2]]);
});

test("pinching, view-only panning and two-finger right click still work when zoomed", () => {
  for (const mode of ["pinch", "view", "tap"]) {
    const { pad, events, viewOnly } = fixture(2);
    if (mode === "view") viewOnly();
    pad.down(point(1, 0, 0));
    pad.down(point(2, 200, 0));
    if (mode === "pinch") {
      pad.move(point(2, 220, 0));
      pad.move(point(2, 240, 0));
      assert.equal(events[0][1].scale, 2.4);
    } else if (mode === "view") {
      pad.move(point(1, 0, 30));
      pad.move(point(2, 200, 30));
      assert.deepEqual(events.at(-1), ["view", { scale: 2, x: 0, y: 30 }]);
    }
    pad.up(point(1, 0, 0));
    pad.up(point(2, 200, 0));
    if (mode === "tap") assert.deepEqual(events, [["button", 2, true], ["button", 2, false]]);
    else assert.ok(events.every(([kind]) => kind === "view"));
  }
});

test("a held mouse button drags and releases exactly once on loss of control", () => {
  const { pad, events, viewOnly } = fixture();
  pad.press(2, true);
  pad.press(2, false);
  pad.press(0, true);
  pad.down(point(1, 0, 0));
  pad.move(point(1, 15, 9));
  viewOnly();
  pad.reset();
  pad.press(0, false);
  pad.move(point(1, 30, 20));
  pad.up(point(1, 30, 20));
  pad.press(2, true);
  pad.press(2, false);
  assert.deepEqual(events, [
    ["button", 2, true], ["button", 2, false], ["button", 0, true],
    ["move", 15, 9], ["button", 0, false],
  ]);
});

test("buttons work in either order during a glide, including both at once", () => {
  for (const first of [0, 2]) {
    const other = 2 - first;
    const { pad, events } = fixture();
    pad.down(point(1, 20, 40));
    pad.move(point(1, 45, 40));
    pad.press(first, true);
    pad.move(point(1, 50, 45));
    pad.press(other, true);
    pad.press(first, false);
    pad.up(point(1, 50, 45));
    pad.down(point(2, 10, 10));
    pad.move(point(2, 12, 15));
    pad.press(other, false);
    pad.up(point(2, 12, 15));
    assert.deepEqual(events, [
      ["move", 25, 0], ["button", first, true], ["move", 5, 5],
      ["button", other, true], ["button", first, false],
      ["move", 2, 5], ["button", other, false],
    ]);
  }
});

test("explicit holds survive pinching, wheel scrolling and a cancelled steering finger", () => {
  setReverseTouchScroll(false);
  const { pad, events } = fixture();
  pad.press(0, true);
  pad.down(point(1, 0, 0));
  pad.down(point(2, 200, 0));
  pad.move(point(2, 220, 0));
  pad.move(point(2, 240, 0));
  assert.equal(events[1][1].scale, 1.2);
  pad.cancel(point(2, 240, 0));
  pad.move(point(1, 10, 0));
  pad.down(point(3, 210, 0));
  pad.move(point(1, 10, 56));
  pad.press(2, true);
  pad.move(point(3, 210, 56));
  pad.press(2, false);
  pad.up(point(1, 10, 56));
  pad.up(point(3, 210, 56));
  pad.press(0, false);
  assert.deepEqual(events.filter(([kind]) => kind !== "view"), [
    ["button", 0, true], ["move", 10, 0], ["button", 2, true],
    ["wheel", 0, -2], ["button", 2, false], ["button", 0, false],
  ]);
});

test("explicit presses consume pending picture taps and long presses", t => {
  t.mock.timers.enable({apis:["setTimeout"]});
  for (const fingers of [1, 2]) {
    const { pad, events } = fixture();
    pad.down(point(1, 0, 0));
    if (fingers === 2) pad.down(point(2, 20, 20));
    pad.press(0, true);
    pad.press(0, false);
    t.mock.timers.tick(700);
    pad.up(point(1, 0, 0));
    if (fingers === 2) pad.up(point(2, 20, 20));
    assert.deepEqual(events, [["button", 0, true], ["button", 0, false]]);
  }
});

test("a double-tap drag and a held Left share one press until both release", () => {
  for (const first of ["pad", "picture", "reset"]) {
    const { pad, events } = fixture();
    const p = point(1, 5, 20);
    pad.down(p); pad.up(p);
    pad.down(p);
    pad.press(0, true);
    assert.deepEqual(events, [["button", 0, true], ["button", 0, false], ["button", 0, true]]);
    if (first === "reset") pad.reset();
    else {
      if (first === "pad") pad.press(0, false);
      else pad.up(p);
      assert.equal(events.length, 3);
    }
    pad.up(p); pad.press(0, false); pad.reset();
    assert.equal(events.length, 4);
    assert.deepEqual(events.at(-1), ["button", 0, false]);
  }
});

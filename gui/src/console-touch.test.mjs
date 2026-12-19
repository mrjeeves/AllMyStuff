import assert from "node:assert/strict";
import test from "node:test";
import { makeTouchMouse, setReverseTouchScroll, stickVelocity } from "./console-touch.ts";

function fixture() {
  const events = [];
  let active = true;
  const pad = makeTouchMouse({
    active: () => active,
    moveBy: (...d) => events.push(["move", ...d]),
    button: (...b) => events.push(["button", ...b]),
    wheel: (x, y) => events.push(["wheel", x || 0, y || 0]),
    view: () => ({ scale: 1, x: 0, y: 0 }),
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

test("thumb stick has a dead zone, fine control and a capped diagonal speed", () => {
  assert.deepEqual(stickVelocity(.05, .05), {x:0, y:0});
  const slow = stickVelocity(.3, 0).x;
  const fast = stickVelocity(1, 0).x;
  assert.ok(slow > 0 && slow < fast * .1);
  const {x, y} = stickVelocity(2, -2);
  assert.ok(Math.abs(Math.hypot(x,y) - fast) < 1e-6);
  assert.equal(x, -y);
});

test("a held mouse button drags and releases exactly once on loss of control", () => {
  const { pad, events, viewOnly } = fixture();
  pad.press(2, true);
  pad.press(2, false);
  pad.press(0, true);
  pad.steer(15, 9);
  viewOnly();
  pad.reset();
  pad.press(0, false);
  pad.steer(30, 20);
  pad.press(2, true);
  pad.press(2, false);
  assert.deepEqual(events, [
    ["button", 2, true], ["button", 2, false], ["button", 0, true],
    ["move", 15, 9], ["button", 0, false],
  ]);
});

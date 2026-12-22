import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate as settle } from "node:timers/promises";
import { watchInitialPin } from "./window-security.ts";

function start() {
  const reply = Promise.withResolvers();
  const events = new Map();
  const changes = [];
  const listen = name => async fn => {
    events.set(name, fn);
    return () => events.delete(name);
  };
  const stop = watchInitialPin(() => {
    assert.equal(events.size, 2);
    return reply.promise;
  }, listen("apps"), listen("fleet"), scope => changes.push(scope));
  return { reply, events, changes, stop };
}

test("only a confirmed absence of a PIN can open a window early", async () => {
  for (const scope of ["", "my-fleet"]) {
    const { reply, changes, events } = start();
    reply.resolve({ scope, configured: false });
    await settle();
    assert.deepEqual(changes, [scope]);
    events.get("apps")();
    assert.deepEqual(changes, [scope, null]);
    assert.equal(events.size, 0);
  }
});

test("protected, unknown and legacy nodes wait for the full policy", async () => {
  for (const result of [{ scope: "", configured: true }, {}, null, { configured: false }, "legacy"]) {
    const { reply, changes, events } = start();
    if (result === "legacy") reply.reject(Error("Unknown command"));
    else reply.resolve(result);
    await settle();
    assert.ok(changes.every(scope => scope === null));
    assert.equal(events.size, 0);
  }
});

test("fleet changes, PIN changes and a completed library read beat a late startup answer", async () => {
  for (const event of ["apps", "fleet", "handoff"]) {
    const { reply, events, changes, stop } = start();
    await settle();
    if (event === "handoff") stop();
    else events.get(event)();
    reply.resolve({ scope: "previous", configured: false });
    await settle();
    assert.ok(changes.every(scope => scope === null));
    assert.equal(events.size, 0);
  }
});

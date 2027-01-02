import assert from "node:assert/strict";
import { test } from "node:test";
import { eligiblePins, liveCommand, liveHost } from "./app-session.ts";

test("general unlock offers configured PINs and restricted prompts never fall back", () => {
  assert.deepEqual(eligiblePins("any", true, ["manager"]), ["fleet", "manager"]);
  assert.deepEqual(eligiblePins("any", false, ["owner"]), ["owner"]);
  assert.deepEqual(eligiblePins("any", false, []), []);
  assert.deepEqual(eligiblePins("owner", true, ["manager"]), []);
  assert.deepEqual(eligiblePins("manager", true, ["owner"]), []);
  assert.deepEqual(eligiblePins("manager", true, ["manager"]), ["manager"]);
  assert.deepEqual(eligiblePins("fleet", false, ["owner"]), []);
  assert.deepEqual(eligiblePins("unknown", true, ["manager"]), []);
});

test("approval binds one agent session and revocation drops in-flight replies", async t => {
  const scope = crypto.randomUUID();
  const calls = [];
  let available = true;
  let state;
  let sent;
  const delivery = new Promise(resolve => { sent = resolve; });
  const host = liveHost(scope, ["score"], () => available,
    call => { calls.push(call); sent(call); }, next => { state = next; });
  t.after(() => host.close());
  const run = (action, session) => liveCommand(scope, {action, session}, () => true);
  const {session} = await run("connect");
  assert.equal(state, "pending");
  assert.deepEqual(await run("status"), {state:"pending", actions:["score"]});
  await assert.rejects(run("score", session), /approval/);
  await assert.rejects(run("connect"), /already/);
  host.approve();
  await assert.rejects(run("score", "stale"), /expired/);
  await assert.rejects(run("settings", session), /offered/);
  available = false;
  await assert.rejects(run("score", session), /unlock/);
  assert.deepEqual(calls, []);
  available = true;
  const request = assert.rejects(run("score", session), /stopped/);
  const {id} = await delivery;
  await assert.rejects(run("score", session), /finish/);
  host.stop();
  host.answer(id, "42");
  await request;
  assert.equal(state, "off");
  const second = await run("connect");
  assert.notEqual(second.session, session);
  host.approve();
  await assert.rejects(run("score", session), /expired/);
  await run("stop", second.session);
  assert.equal(state, "off");
  assert.equal(calls.length, 1);
});

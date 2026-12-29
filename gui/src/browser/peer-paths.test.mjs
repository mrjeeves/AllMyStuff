import assert from "node:assert/strict";
import test from "node:test";
import { canonicalNodeId } from "../device-presence.ts";
import { peerPaths } from "./peer-paths.ts";

test("browser controls, media and probes skip stale links and stop on first success", async () => {
  const sent = [];
  const session = (name, online) => ({
    online,
    hasPeer(peer) { return peer === "friend" && this.online; },
    sendChannel(peer, channel) { sent.push([name, peer, channel]); return name !== "lost"; },
    async probe() { if (name === "lost") throw Error("closed"); return name; },
  });
  const home = session("home", false), direct = session("direct", false);
  const lost = session("lost", true), shared = session("shared", true);
  const paths = peerPaths(canonicalNodeId, () => home, () => direct, () => [lost,shared]);
  assert.equal(paths.send("friend-AB123", "files", {}),true);
  assert.deepEqual(sent,[["lost","friend","files"],["shared","friend","files"]]);
  assert.equal(await paths.probe("friend"),"shared");
  lost.online = false;
  assert.equal(paths.first("friend"),shared);
  direct.online = true;
  assert.equal(paths.first("friend"),direct);
  home.online = true;
  assert.equal(paths.first("friend"),home);
  assert.equal(paths.send("friend","control",{}),true);
  assert.equal(sent.length,3);
  assert.equal(paths.send("stranger","control",{}),false);
  await assert.rejects(paths.probe("stranger"),/offline/);
});

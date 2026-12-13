import test from "node:test";
import assert from "node:assert/strict";
import { deviceShares } from "./device-shares.ts";

const row = (source, scope, media, recipient = "laptop") => ({
  node: { id: recipient },
  grant: { capability: source + ":" + scope, media, id: source + scope, label: source + ": share " + scope },
});
const canon = id => id.split("-")[0];

test("one share per source, independent of how many devices receive it", () => {
  const grants = [row("desk-12345","screen","display"), row("desk","system-audio","audio"),
    row("desk","control","input"), row("desk","clipboard","clipboard"),
    row("desk","folder:one","storage"), row("desk","folder:two","storage"),
    row("desk","site:443","generic"), row("desk","terminal","generic")];
  const groups = deviceShares([...grants, ...grants.map(g => ({ ...g, node: {id:"phone"} })),
    row("server","folder:one","storage")], "desk", canon);
  assert.deepEqual(groups.map(g => g.source), ["desk","server"]);
  assert.deepEqual(groups[0].items.map(i => i.kind), ["remote","files","files","sites","terminal"]);
  assert.equal(groups[0].items[0].rows.length, 4);
  assert.equal(groups[1].items[0].label, "folder:one");
  assert.deepEqual(deviceShares([], "desk", canon), []);
});

test("legacy unscoped grants retain direction and camera is separate from control", () => {
  const rows = [{node:{id:"remote"}, grant:{media:"storage", id:"unscoped"}}];
  assert.equal(deviceShares(rows, "local", canon)[0].source, "local");
  assert.equal(deviceShares(rows, null, canon)[0].source, "remote");
  const group = deviceShares([row("desk","screen","display"),row("desk","camera:0","video")], null, canon);
  assert.equal(group[0].items.length, 2);
});

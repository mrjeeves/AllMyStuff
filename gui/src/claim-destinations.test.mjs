import { test } from "node:test";
import assert from "node:assert/strict";
import { confirmedDestination, endpoint, managedRequest, nextDestinations, routeKey, visibleDestination, verifySigner } from "./claim-destinations.ts";

const link = id => ({ id, contact: { peer: "peer-"+id, fleet: "id-"+id, name: "Studio" } });
const via = (...ids) => ({ gateway: "owner", route: ids.map(link) });
const page = (id, ...children) => ({ home: link(id).contact, available: ["desktop"], destinations: children.map(link) });

test("offer and ID claims use the exact gateway, links and fleet despite identical names", () => {
  const [a, b] = nextDestinations(via(), page("mine", "a", "b"));
  assert.notEqual(routeKey(a), routeKey(b));
  assert.throws(() => managedRequest(via(), { op: "claim", device: "pc" }));
  const tasks = [{ op:"claim", device:"desktop" }, { op:"claim_by_id", code:"abcdefghijklmnopqrstuvwxyz" }];
  for (const task of tasks) {
    const request = managedRequest(b, task);
    assert.deepEqual(request, { kind: "manage", gateway: "owner", route: ["b"], task: { ...task, destination: "id-b" } });
    assert.equal(request.task.public_once, undefined);
  }
});

test("no private ID travels during a route check or a fleet change", () => {
  const d = via("a");
  assert.deepEqual(managedRequest(d, { op:"claim_options" }).task, { op:"claim_options" });
  assert.throws(() => confirmedDestination(d, page("b")));
  const changed = page("a");
  changed.home.peer = "new";
  assert.throws(() => confirmedDestination(d, changed));
  const unavailable = confirmedDestination(d, { ...page("a"), unavailable:"MFA" });
  assert.equal(unavailable.ready, false);
  assert.equal(unavailable.error, "MFA");
  const renamed = page("a");
  renamed.home.name = "Photography";
  const ok = confirmedDestination(d, renamed);
  assert.equal(ok.ready, true);
  assert.deepEqual(ok.available, ["desktop"]);
  assert.equal(endpoint(ok).name, "Photography");
  assert.equal(routeKey(ok), routeKey(d));
});

test("nested destinations retain their chosen path, reject loops and stop at five links", () => {
  const [d] = nextDestinations(via("a","b"), page("b","a","b","c"));
  assert.deepEqual(d,via("a","b","c"));
  assert.deepEqual(managedRequest(d, {op:"claim",device:"pc"}).route,["a","b","c"]);
  assert.deepEqual(nextDestinations(via("a","b","c","d","e"),page("e","f")),[]);
  assert.notEqual(routeKey(d), routeKey({ ...d, gateway:"other" }));
});

test("graph checks a visible fleet or the actual direct peer and verifies the responding signer", () => {
  const d = via("a","b");
  assert.equal(visibleDestination(d,[{key:"fleet:id:id-b", ids:["peer-x"]}]), true);
  assert.equal(visibleDestination(d,[{key:"fleet:id:id-a", ids:["peer-b"]}]), false);
  assert.equal(visibleDestination(d,[{key:"unknown", ids:["peer-b"]}]), false);
  assert.equal(visibleDestination(d,[{key:"direct:7", ids:["peer-b"]}]), true);
  assert.throws(() => verifySigner(d, page("a").home));
  assert.throws(() => verifySigner(d, {...page("b").home, peer:"peer-a"}));
  assert.doesNotThrow(() => verifySigner(d, page("b").home));
});

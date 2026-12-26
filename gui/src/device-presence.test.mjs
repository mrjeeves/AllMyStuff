import assert from "node:assert/strict";
import test from "node:test";

import {
  advanceDevicePresence,
  appendDirectDevices,
  devicePresenceState,
  directEndpoints,
  friendlyDeviceLabel,
  localGraphNodes,
  PRESENCE_GRACE_MS,
  shortId,
} from "./device-presence.ts";

test("an older Always On roster only identifies its approving endpoint", () => {
  const remote = {anchor:"pc",devices:[{key:"pc"},{key:"private"}]};
  assert.deepEqual(directEndpoints({remote}).remote.devices,[{key:"pc"}]);
  assert.equal(directEndpoints({remote, privateContact:false}).remote,remote);
});

test("An approved direct roster wins over a Local hint during reconnects", () => {
  const remote = { devices:[{key:"me", label:"Self"}, {key:"pc", label:"Workstation"},
    {key:"tablet", label:"Tablet"}] };
  const row = {key:"lan", label:"Local", on:true};
  const hints = [{id:"pc-ABCDE",number:"123456789",label:"123 456 789"}];
  const live = Object.freeze({id:"tablet-ZZZ99",label:"My tablet",online:true,
    kind:"machine",relationship:{kind:"shared"}});
  const nodes = [live];
  appendDirectDevices(nodes, [{remote}], "me-ABCDE");
  appendDirectDevices(nodes, [{remote}], "me-ABCDE");
  const cards = localGraphNodes(nodes,row,hints,()=>false);
  assert.equal(cards.length,2);
  assert.equal(cards[0],live);
  assert.equal(cards[1].label,"Workstation");
  assert.equal(cards[1].localNumber,undefined);
  assert.equal(cards[1].online,false);
  assert.equal(cards[1].relationship.kind,"unclaimed");
  assert.deepEqual(cards[1].networks,["Direct connection","Local"]);
  assert.equal(localGraphNodes(nodes,{...row,on:false},hints,()=>false)[1].label,"Workstation");
  // A new browser projection after disconnect can only show the public hint.
  const next = [];
  appendDirectDevices(next, [], "me");
  assert.equal(localGraphNodes(next,row,hints,()=>false)[0].localNumber,"123456789");
});

test("Local adds display membership without changing a known device's status or powers", () => {
  const row = { key: "lan", label: "Local", on: true };
  const device = Object.freeze({ id: "device-AB12C", label: "Studio", kind: "machine",
    online: false, app: true, networkIds: Object.freeze(["friends"]), networks: ["Friends"] });
  const nodes = [device];
  const hints = [{ id:"device", number:"123456789", label:"123 456 789" }];
  const result = localGraphNodes(nodes, row, hints, () => false);
  assert.deepEqual(result, [{...device, networkIds:["friends","lan"], networks:["Friends","Local"]}]);
  assert.deepEqual(localGraphNodes(nodes, row, [], () => false), nodes);
  assert.equal(localGraphNodes(nodes, {...row, on:false}, hints, () => false), nodes);
  assert.equal(localGraphNodes(nodes, undefined, hints, () => false), nodes);
  assert.deepEqual(localGraphNodes(result, row, hints, () => false), result);
});

test("Local skips hidden peers and ambiguous Connect Numbers, and grants no capabilities", () => {
  const hints = ["masked", "first", "second", "third", "third-AB12C"].map((id,i) => ({
    id, number: i === 0 ? "777111222" : i < 3 ? "123456789" : "987654321", label: "Nearby",
  }));
  const cards = localGraphNodes([], {key:"lan", label:"Local", on:true}, hints, id => id === "masked");
  assert.deepEqual(cards.map(n => n.id), ["third"]);
  assert.equal(cards[0].localNumber, "987654321");
  assert.ok(!cards[0].claimable && !cards[0].app && !cards[0].owner && !cards[0].features);
});

test("a sparse reconnect uses the roster name on first sight and the most recent name afterward", () => {
  const id = "synthetic-device-identity-123";
  const rosterName = "File Server";
  const first = friendlyDeviceLabel(id, undefined, undefined, rosterName, " ");
  assert.equal(first, rosterName);
  const renamed = friendlyDeviceLabel(id, "  Storage Server  ", first, rosterName);
  assert.equal(renamed, "Storage Server");
  assert.equal(friendlyDeviceLabel(id, shortId(id), renamed, rosterName, id), renamed);
  assert.equal(friendlyDeviceLabel(id, " ", id, shortId(id)), undefined);
});

test("a bare public key or a rotated display suffix never replaces a name", () => {
  const id = "deviceidentity012345";
  assert.equal(friendlyDeviceLabel(id + "-ABCDE", id, "Office PC"), "Office PC");
  assert.equal(friendlyDeviceLabel(id, id + "-12345", "Office PC"), "Office PC");
  assert.equal(friendlyDeviceLabel(id + "-ABCDE", id + "-12345", shortId(id)), undefined);
});

test("a link leaving marks the device offline and keeps its graph position through a reconnect", () => {
  const connected = advanceDevicePresence(undefined, true, false, 1000);
  const offline = advanceDevicePresence(connected, false, true, 2500);
  assert.deepEqual(devicePresenceState(offline, 2500), { online: false, recentlyConnected: true });

  const handshaking = advanceDevicePresence(offline, false, false, 5000);
  assert.deepEqual(devicePresenceState(handshaking, 5000), { online: false, recentlyConnected: true });

  const reconnected = advanceDevicePresence(handshaking, true, false, 7500);
  assert.deepEqual(devicePresenceState(reconnected, 7500), { online: true, recentlyConnected: true });
});

test("another connected mesh wins and idle cards stop taking space once the grace expires", () => {
  const connected = advanceDevicePresence(undefined, true, true, 1000);
  assert.deepEqual(devicePresenceState(connected, 1000), { online: true, recentlyConnected: true });
  const transient = advanceDevicePresence(connected, false, false, 1500);
  assert.equal(devicePresenceState(transient, 1500).online, true);
  const deadline = 1000 + PRESENCE_GRACE_MS;
  assert.equal(advanceDevicePresence(transient, false, false, deadline), undefined);
  assert.deepEqual(devicePresenceState(transient, deadline), { online: false, recentlyConnected: false });
});

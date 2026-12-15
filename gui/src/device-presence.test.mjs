import assert from "node:assert/strict";
import test from "node:test";

import {
  advanceDevicePresence,
  devicePresenceState,
  friendlyDeviceLabel,
  PRESENCE_GRACE_MS,
  shortId,
} from "./device-presence.ts";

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

import test from "node:test";
import assert from "node:assert/strict";
import { suggestedPhone, pairingDigits, phoneId, phoneInvite, readInvite, phonePin, claimFor, lifetime } from "./phone-setup.ts";

test("phone instructions follow the setup device, including desktop-mode iPads", () => {
  for (const [userAgent, platform, expected] of [
    ["iPhone OS 18_3 like Mac OS X", "iPhone", "iphone"],
    ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15)", "MacIntel", "iphone"],
    ["Mobile", "MacIntel", "iphone"],
    ["Linux; Android 15; Mobile", "Linux armv8l", "android"],
    ["Windows NT 10.0", "Win32", "android"],
  ]) assert.equal(suggestedPhone({userAgent, platform}), expected);
});

const now = 1800000000000;
const owner = "a".repeat(52);
const qr = "ams:phone:v1:" + owner + ":" + "ab".repeat(16) + ":1800000300000";
test("phone and desktop agree on the one-use private network, including leading zeros", async () => {
  const id = await claimFor(qr, "004278", now);
  assert.equal(id, "lr6q432sma6jdffoy4ysfnudv4");
  assert.notEqual(await claimFor(qr, "004279", now), id);
  assert.notEqual(await claimFor(phoneInvite(owner, now), "004278", now), id);
  assert.match(phonePin(), /^\d{6}$/);
  await assert.rejects(claimFor(qr, "4278", now));
  await assert.rejects(claimFor(qr, "004278", now + lifetime));
});
test("only accept an exact, live PC invite and cap its lifetime", () => {
  assert.deepEqual(readInvite(qr, now), {owner, until: now + lifetime});
  assert.equal(readInvite(qr, now - 1000).until, now - 1000 + lifetime);
  assert.throws(() => phoneInvite("this", now));
  for (const bad of ["https://allmystuff.works/app/", qr + "!", qr.replace(owner,"x"), qr.replace("v1","v2")]) {
    assert.throws(() => readInvite(bad, now));
  }
  assert.throws(() => readInvite(qr, now - lifetime));
});


test("accept pasted and typed private IDs, with or without visual groups", () => {
  const id = "abcdefghijklmnopqrstuvwxyz".slice(0,25) + "4";
  assert.equal(phoneId("ABCD-EFGH-IJKL-MNOP-QRST-UVWX-Y4"), id);
  assert.equal(phoneId("abcd efgh ijkl\nmnop qrst uvwx y4"), id);
  assert.equal(phoneId(id), id);
  for (const bad of [id.slice(0,-1), id+"a", id+"!", "123456", id.replace("l","1"), id.slice(0,-1)+"z"]) {
    assert.equal(phoneId(bad), "");
  }
});

test("pairing entry strips separators before enforcing six digits and preserves zeros", () => {
  assert.equal(pairingDigits("012 345"), "012345");
  assert.equal(pairingDigits("0a9-1!2"), "0912");
  assert.equal(pairingDigits("1234567890123"), "123456");
  assert.equal(pairingDigits("words"), "");
});

import assert from "node:assert/strict";
import test from "node:test";
import { createHash, randomBytes } from "node:crypto";
import { directPrivacy } from "./direct-privacy.ts";

const who = letter => letter.repeat(52);
const owner = who("a"), guest = who("b"), laptop = who("c"), idle = who("d");
const side = (key, ...others) => ({
  key: key[0].repeat(64), anchor:key, name:"Test", fleet:others.length > 0, revision:1,
  devices:[key,...others].map(id => ({key:id, label:id===idle ? "Private PC" : "Computer"}))
});
const link = {id:"1".repeat(32), local:side(owner,laptop,idle), remote:side(guest), dial:true};
const client = me => directPrivacy(me,
  value => createHash("sha256").update("AMS sharing fleet v1\0"+value).digest("hex"),
  () => randomBytes(16).toString("hex"));

test("restoring an older connection cannot resume a sibling's direct session or publish a directory", () => {
  const old = {...link, remote:side(guest,who("e"))};
  const member = client(laptop).prepare(old);
  assert.equal(member.privacy.active,false);
  assert.equal(member.remote.devices.length,1);
  const updated = client(owner).prepare(old);
  assert.equal(updated.privacy.active,true);
  assert.equal(updated.remote.devices.length,1);
  const contact = client(owner).forMember(updated,laptop);
  assert.deepEqual(Object.keys(contact.privacy).sort(),["active","ticket"]);
  assert.equal(contact.privacy.active,false);
  assert.equal(client(owner).forMember(updated,guest),undefined);
});

test("only the authenticated holder can introduce itself, and removal retires its ticket", () => {
  const a=client(owner), b=client(guest);
  const original=a.prepare(link);
  const pass="2".repeat(32);
  original.privacy.issued[laptop]=pass;
  const roster=a.roster(original,guest);
  assert.equal(roster.side.devices.length,1);
  assert.equal(roster.eligible.length,128);
  assert.ok(roster.eligible.includes("1679a4b63bc958b1674a64bd109e2159"));
  for (const secret of [idle,laptop,"Private PC",pass,original.privacy.padding])
    assert.equal(JSON.stringify(roster).includes(secret),false);
  const saved=b.prepare({...link,local:link.remote,remote:link.local,dial:false});
  assert.equal(b.receive(saved,link.local,[]),undefined);
  const current=b.receive(saved,roster.side,roster.eligible);
  assert.equal(b.introduce(current,idle,pass,"Other"),undefined);
  assert.equal(b.introduce({...current,id:"3".repeat(32)},laptop,pass,"Other"),undefined);
  const reached=b.introduce(current,laptop,pass,"Laptop");
  assert.deepEqual(reached.remote.devices.map(d=>d.key),[owner,laptop]);
  assert.equal(b.introduce(reached,laptop,pass,"Replay"),undefined);
  const removed=a.prepare({...original,local:{...side(owner,idle),revision:2}});
  const next=a.roster(removed,guest);
  const latest=b.receive(reached,next.side,next.eligible);
  assert.deepEqual(latest.remote.devices.map(d=>d.key),[owner]);
  assert.equal(b.receive(latest,roster.side,roster.eligible),undefined);
  assert.equal(b.introduce(latest,laptop,pass,"Laptop"),undefined);
  const rejoined=a.prepare({...removed,local:{...link.local,revision:3}});
  assert.notEqual(rejoined.privacy.issued[laptop],pass);
});

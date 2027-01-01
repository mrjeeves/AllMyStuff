import test from "node:test";
import assert from "node:assert/strict";
import {coEditors} from "./co-edit.ts";

function setup() {
  const log=[], updates=[], peers=["phone","idle"];
  const host=coEditors({
    scope:"version-1",
    peers:()=>peers,
    send:async(id,data)=>{log.push([id,data]);return true;},
    deliver:data=>updates.push(data)
  });
  return {log,updates,peers,host};
}
test("Co-Editing sends document data only to active, eligible copies",()=>{
  const {log,updates,peers,host}=setup();
  host.publish("dGVzdA==");
  assert.deepEqual(log,[]);
  host.probe();
  assert.deepEqual(log,[["phone","co1/version-1/?"],["idle","co1/version-1/?"]]);
  log.length=0;
  host.receive("phone","co1/version-2/!");
  host.receive("unknown","co1/version-1/?");
  host.receive("idle","co1/version-1/invalid body");
  host.receive("phone","co1/version-1/"+"a".repeat(3801));
  assert.deepEqual(updates,[]);
  host.receive("phone","co1/version-1/?");
  host.receive("phone","co1/version-1/!");
  host.receive("phone","co1/version-1/YQ==");
  assert.deepEqual(updates,["","YQ=="]);
  host.publish("dGVzdA==");
  assert.deepEqual(log,[["phone","co1/version-1/!"],["phone","co1/version-1/dGVzdA=="]]);
  peers.shift();
  host.receive("phone","co1/version-1/YQ==");
  host.publish("YQ==");
  assert.equal(updates.length,2);
  assert.equal(log.length,2);
});
test("Co-Editing expires stale peers and bounds outgoing traffic",t=>{
  t.mock.timers.enable({apis:["Date"],now:0});
  const {host,log}=setup();
  host.receive("phone","co1/version-1/!");
  for(const data of [0,null,"","?","!","a".repeat(3801)])host.publish(data);
  for(let i=0;i<80;i++)host.publish("AQ==");
  assert.equal(log.length,48);
  t.mock.timers.tick(1001);
  host.publish("AQ==");
  assert.equal(log.length,49);
  t.mock.timers.tick(24000);
  host.publish("AQ==");
  assert.equal(log.length,49);
  host.receive("phone","co1/version-1/!");
  host.reset();
  host.publish("AQ==");
  assert.equal(log.length,49);
});

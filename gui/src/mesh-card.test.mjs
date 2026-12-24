import {test} from "node:test";
import assert from "node:assert/strict";
import {meshCardText,readMeshCard,shareableMesh,sameVenue} from "./mesh-card.ts";

const venue = {
  id:"device-local", label:"Studio",url:"https://private.test/config",
  signaling:["wss://studio.test"], stun:["stun:studio.test:3478"],
  turn:[{url:"turn:studio.test:3478?transport=udp",username:"guest",credential:"secret"}]
};

test("a name-only mesh card contains no venue metadata",()=>{
  const message=meshCardText("test-studio");
  assert.deepEqual(readMeshCard(message),{mesh:"test-studio",venues:[]});
  assert.doesNotMatch(message,/venue|relay|turn/i);
});
test("the built-in Public venue is always a reference, even with TURN inclusion on",()=>{
  const message=meshCardText("test-studio",[{...venue,builtin:true}],true);
  assert.deepEqual(readMeshCard(message).venues,["public"]);
  assert.doesNotMatch(message,/guest|secret|studio.test/);
});
test("custom snapshots leave out source URLs and require separate TURN consent",()=>{
  const message=meshCardText("test-studio",[venue]);
  assert.doesNotMatch(message,/guest|secret|private.test|device-local/);
  assert.deepEqual(readMeshCard(message).venues[0].turn,[]);
  assert.ok(sameVenue(venue,readMeshCard(message).venues[0]));
  const [copy]=readMeshCard(meshCardText("test-studio",[venue],true)).venues;
  assert.ok(sameVenue(venue,{...copy,signaling:["wss://studio.test/"]}));
  assert.ok(!sameVenue(venue,{...copy,stun:[]}));
});
test("system meshes, malformed templates and oversized messages cannot produce cards",()=>{
  for (const key of ["amsclaim-abc","ams-direct-test","ams-mgr-abc","ams-use-test","allmystuff-local-claim-v1",
    "cecsupport-asking","cec-123456789","amsapp-room","ab","name\nnext","a#settings"]) {
    assert.equal(shareableMesh(key),false);
    assert.throws(()=>meshCardText(key));
  }
  for (const url of ["https://test/","wss://user:secret@test","wss://test?key=secret","wss://test/#foo"])
    assert.throws(()=>meshCardText("studio",[{...venue,signaling:[url]}]));
  const valid=meshCardText("studio",[venue]);
  assert.equal(readMeshCard(valid.replace("studio","other")),undefined);
  assert.equal(readMeshCard(valid+"\nreply"),undefined);
  assert.equal(readMeshCard(valid+" ".repeat(8192)),undefined);
});

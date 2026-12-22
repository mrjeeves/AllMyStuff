import test from "node:test";
import assert from "node:assert/strict";
import { matchesResource, readShareKey, resolveShare, shareKey } from "./sharing-target.ts";

const resource = (id, source, direction="out") => ({
  source, direction,
  item:{kind:"sites",rows:[{grant:{id,capability:source+":site:tcp:443"}}]},
});
const fleet = (id,peer) => ({
  id, name:"Studio", members:new Map([[peer,{}]]), partners:[{id:"person:"+peer}],
  outgoing:[{source:"desk",items:[resource("grant-"+id,"desk").item]}],incoming:[],
});

test("Sharing target keys round trip identities and support saved Files links",()=>{
  const target={peer:"alex",source:"laptop",direction:"out",choice:"folder:abc-123"};
  assert.deepEqual(readShareKey(shareKey(target)),target);
  assert.deepEqual(readShareKey("share-fleet:fleet:id:studio"),{fleet:"fleet:id:studio"});
  assert.deepEqual(readShareKey(JSON.stringify(["share","person:alex","With you","g1"])),
    {direction:"inc",partner:"person:alex",grant:"g1"});
  for (const value of ["share-focus:{","share-focus:{}","share-focus:null",shareKey({peer:"alex",direction:"any"}),
    shareKey({peer:["alex"]}),shareKey({grant:"g1"})]) assert.equal(readShareKey(value),undefined);
});

test("A grant never selects a different fleet when a recipient disappears or is ambiguous",()=>{
  const a=fleet("a","alex"), b=fleet("b","bo");
  assert.equal(resolveShare([a,b],{peer:"bo"}),b);
  assert.equal(resolveShare([a,b],{partner:"person:alex"}),a);
  assert.equal(resolveShare([a,b],{fleet:"b",peer:"alex"}),undefined);
  assert.equal(resolveShare([a,b],{partner:"missing",direction:"out",grant:"grant-b"}),undefined);
  b.members.set("alex",{});
  assert.equal(resolveShare([a,b],{peer:"alex"}),undefined);
  assert.equal(resolveShare([a,b],{peer:"alex",direction:"out",grant:"grant-b"}),b);
});

test("Matching a shared resource requires the right side and source even when names or ports repeat",()=>{
  const ref={source:"desk",direction:"out",choice:"site:tcp:443"};
  assert.equal(matchesResource(ref,resource("grant","desk")),true);
  assert.equal(matchesResource(ref,resource("grant","laptop")),false);
  assert.equal(matchesResource(ref,resource("grant","desk","inc")),false);
  assert.equal(matchesResource({...ref,grant:"old"},resource("new","desk")),false);
});

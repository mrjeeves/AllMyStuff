import { test } from "node:test";
import assert from "node:assert/strict";
import { address, chatDirectory, mergeHistory } from "./chat.ts";

const makeLink = (id, me = "me") => ({
  id, local: { devices: [{ key: me }] },
  remote: { name: "Studio", devices: [{key: id+"-pc",label:"Studio PC"}, {key:id+"-mac",label:"Laptop"}] },
});
const book = {
  me: "me", mine: true, name: "My team",
  members: [{ device: "me" }, { device:"studio",label:"Workstation" }, {device:"studio"}],
  links: [makeLink("a"),makeLink("b"),makeLink("former","someone-else")],
  contact: (id,label) => ({id,label:label || id,online:false}), canonical:key=>key,
};

test("same-name fleets stay separate and offline devices stay addressable", () => {
  const rows = chatDirectory(book,[],[]);
  assert.deepEqual(rows.map(r=>r.key),["own","fleet:a","fleet:b"]);
  assert.deepEqual(rows[0].peers.map(p=>p.id),["studio"]);
  assert.equal(rows[1].peers.length,2);
  assert.deepEqual(address(rows[1],"a-pc"),{thread:"fleet:a",target:"a-pc"});
  assert.deepEqual(address(rows[1],null),{thread:"fleet:a",target:null});
  assert.throws(()=>address(rows[1],"b-pc"));
});

test("groups and existing room sessions stay distinct, even for matching names", () => {
  const rooms = [{id:"abc",name:"Studio",members:["me","other"]},{id:"def",name:"Former room",members:["other"]}];
  const latest = [{thread:"group:a:key",group:{title:"Studio", host:"a-pc", members:["me","a-pc","b-pc"]}}];
  const rows = chatDirectory(book,rooms,latest);
  assert.deepEqual(rows.slice(-2).map(r=>r.key),["group:a:key","room:abc"]);
  assert.equal(rows.at(-1).room,rooms[0]);
  assert.throws(()=>address(rows.at(-2),"b-pc"));
});

test("history sorts replays, merges receipts and never duplicates a bubble", () => {
  const a={id:"a",at:2,saved:false}, b={id:"b",at:2}, c={id:"c",at:1};
  assert.deepEqual(mergeHistory([a,b],[c,{...a,saved:true},b]),[c,{...a,saved:true},b]);
});

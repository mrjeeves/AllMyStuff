import { deviceFleetIndex } from "./device-fleets.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { messageParts, reactionCounts, address, chatDirectory, upgradeContacts, mergeHistory, unreadSummary } from "./chat.ts";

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
  assert.equal(rows[0].title,"My devices");
  assert.equal(rows[0].hint,book.name);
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
  const left=chatDirectory(book,[],[{...latest[0],inactive:true}]).at(-1);
  assert.throws(()=>address(left,null),/no longer/);
});

test("history sorts replays, merges receipts and never duplicates a bubble", () => {
  const a={id:"a",at:2,saved:false}, b={id:"b",at:2}, c={id:"c",at:1};
  assert.deepEqual(mergeHistory([a,b],[c,{...a,saved:true},b]),[c,{...a,saved:true},b]);
});

test("shared meshes surface fleets without invitation, even with identical names", () => {
  const visible = [
    {key:"alice",thread:"fleet:mesh:one",name:"Studio"},
    {key:"bob",thread:"fleet:mesh:two",name:"Studio"},
    {key:"alex",thread:"fleet:mesh:one",name:"Studio"},
    {key:"alice",thread:"fleet:mesh:one",name:"Studio"},
    {key:"studio",thread:"fleet:mesh:myself",name:"Home"},
    {key:"a-pc",thread:"fleet:mesh:direct",name:"Studio"},
  ];
  const rows = chatDirectory({...book,visible},[],[]);
  assert.deepEqual(rows.map(t=>t.key),["own","fleet:a","fleet:b","fleet:mesh:one","fleet:mesh:two"]);
  assert.deepEqual(rows[3].peers.map(p=>p.id),["alex","alice"]);
  assert.deepEqual(address(rows[3],"alex"),{thread:"fleet:mesh:one",target:"alex"});
  assert.throws(()=>address(rows[3],"bob"));
});

test("Chat uses the Devices claimant chain for pre-ID fleets without granting a route", () => {
  const nodes = [
    {id:"old", label:"Old PC", fleetName:"Studio", owner:null},
    {id:"member", label:"Laptop", owner:"old"},
    {id:"other", label:"New PC", fleetName:"Studio", fleetId:"a".repeat(64)},
    {id:"unknown", label:"Unclaimed", owner:null},
  ];
  const fleets = deviceFleetIndex({nodes, shares:[], profiles:new Map(), links:book.links,
    local:"me", mine:new Set(["studio"])},book.canonical);
  const ids = [...nodes.map(n=>n.id),"a-pc","me"];
  const legacy = upgradeContacts(ids,fleets,[],book.canonical);
  const rows = chatDirectory({...book,legacy},[],[]).filter(t=>t.unavailable);
  assert.equal(rows.length,2);
  const older = rows.find(t=>t.peers.length===2);
  assert.equal(older.title,fleets.get("old").label);
  assert.throws(()=>address(older,null));
  const visible = [{key:"member",thread:"fleet:mesh:proof",name:"Studio"}];
  const remaining = upgradeContacts(ids,fleets,visible,book.canonical);
  assert.deepEqual(remaining.map(p=>p.key),["other"]);
});

test("legacy visibility and archived chats never manufacture a route", () => {
  const legacy = [{key:"old",thread:"upgrade:old",name:"Older device"}];
  const latest = [{thread:"fleet:mesh:one",author:"alice",name:"Studio"}];
  const rows = chatDirectory({...book,legacy},[],latest);
  assert.equal(rows.at(-1).unavailable,"offline");
  assert.equal(rows.at(-2).unavailable,"upgrade");
  for (const row of rows.slice(-2)) assert.throws(()=>address(row,null));
});

test("one attention summary counts unread messages and distinct chats and opens the newest", () => {
  const threads = [{key:"own"}, {key:"group:a"}, {key:"room:b",room:{id:"b"}}, {key:"own"}];
  const latest = [{thread:"own",at:300,unread:3}, {thread:"group:a",at:500,unread:2}];
  const rooms = {b:[{at:600}]};
  const summary = unreadSummary(threads,latest,{"own":3,"group:a":2,hidden:12},{b:4},rooms);
  assert.equal(summary.label,"9 unread messages in 3 chats");
  assert.equal(summary.newest,"room:b");
  assert.equal(unreadSummary(threads,latest,{"group:a":1},{},rooms).label,"1 unread message in 1 chat");
  assert.equal(unreadSummary(threads,latest,{},{},rooms).chats,0);
  assert.equal(unreadSummary(threads,[],{own:1},{},rooms).label,"1 unread chat");
});

test("Chat removal survives pagination and only affects the matching author and thread", () => {
  const file = {id:"asset", thread:"fleet:b", author:"sender", at:1, attachment:{name:"photo.png"}};
  const event = {id:"remove", thread:"fleet:b", author:"sender", at:2, withdrawn:"asset"};
  assert.equal(mergeHistory([file],[event])[0].removed,true);
  assert.equal(mergeHistory([event],[file])[0].removed,true);
  assert.equal(mergeHistory([file],[{...event,author:"other"}])[0].removed,undefined);
  assert.equal(mergeHistory([file],[{...event,thread:"other"}])[0].removed,undefined);
});

test("Chat links open HTTP(S) only and inline code never becomes a link",()=>{
  const parts=messageParts("**Review** https://example.org/notes. "+String.fromCharCode(96)+"https://example.org/private"+String.fromCharCode(96)+" javascript:alert(1) file:///private https://alice:password@example.org/");
  assert.deepEqual(parts.filter(p=>p.href).map(p=>p.href),["https://example.org/notes"]);
  assert.equal(parts.find(p=>p.format==="bold").value,"Review");
  assert.equal(parts.find(p=>p.format==="code").value,"https://example.org/private");
  assert.equal(messageParts("<img onerror='oops'>")[0].format,"plain");
});

test("reaction pills retain the local selection and aggregate across devices",()=>{
  const m={reactions:[{author:"a",emoji:"❤️"},{author:"b",emoji:"👍"},{author:"c",emoji:"❤️"}]};
  assert.deepEqual(reactionCounts(m,"c"),[{emoji:"❤️",count:2,mine:true},{emoji:"👍",count:1,mine:false}]);
  assert.deepEqual(reactionCounts({},"a"),[]);
});

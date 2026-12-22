import test from "node:test";
import assert from "node:assert/strict";
import { deviceFleetIndex, FleetProfiles, visibleFleets } from "./device-fleets.ts";
import { diffSelection, toggleChoice } from "./sharing-grid.ts";
import { addedAccess } from "./share-access.ts";
import { choices, shareChanges, deviceShares, itemCount, sharingConnections, sharingFleetHints, sharingRecords } from "./device-shares.ts";

const row = (source, scope, media, recipient = "laptop") => ({
  node: { id: recipient },
  grant: { capability: source + ":" + scope, media, id: source + scope, label: source + ": share " + scope },
});
const canon = id => id.split("-")[0];

test("legacy all-sites grants display as Services without changing their scope", () => {
  const grant = row("desk", "sites", "generic");
  const [item] = deviceShares([grant], null, canon)[0].items;
  assert.equal(item.label, "All services");
  assert.equal(item.rows[0].grant.capability, "desk:sites");
});

test("review only new device permissions, including partial upgrades and undo", () => {
  const screen = row("desk","screen","display").grant;
  const input = row("desk","control","input").grant;
  const files = row("desk","folder:terminal","storage").grant;
  const site = row("desk","site:terminal","generic").grant;
  const terminal = row("desk","terminal","generic").grant;
  const first = [screen,terminal];
  const next = [{...screen,label:"Renamed screen"},files,site];
  assert.deepEqual(addedAccess("Desk",first,next),[]);
  assert.deepEqual(addedAccess("Desk",next,first),[{device:"Desk",access:["Terminal"]}]);
  assert.deepEqual(addedAccess("Desk",first,[...first,input]),[{device:"Desk",access:["Keyboard and mouse"]}]);
  assert.deepEqual(addedAccess("Desk",first,[]),[]);
  assert.deepEqual(addedAccess("Desk",[],[screen,input,terminal]),[
    {device:"Desk",access:["Screens","Keyboard and mouse","Terminal"]},
  ]);
});

test("one share per source, independent of how many devices receive it", () => {
  const grants = [row("desk-12345","screen","display"), row("desk","system-audio","audio"),
    row("desk","control","input"), row("desk","clipboard","clipboard"),
    row("desk","folder:one","storage"), row("desk","folder:two","storage"),
    row("desk","site:443","generic"), row("desk","terminal","generic")];
  const groups = deviceShares([...grants, ...grants.map(g => ({ ...g, node: {id:"phone"} })),
    row("server","folder:one","storage")], "desk", canon);
  assert.deepEqual(groups.map(g => g.source), ["desk","server"]);
  assert.deepEqual(groups[0].items.map(i => i.kind), ["remote","files","files","sites","terminal"]);
  assert.equal(groups[0].items[0].rows.length, 4);
  assert.equal(groups[1].items[0].label, "folder:one");
  assert.deepEqual(deviceShares([], "desk", canon), []);
});

test("legacy unscoped grants retain direction and camera is separate from control", () => {
  const rows = [{node:{id:"remote"}, grant:{media:"storage", id:"unscoped"}}];
  assert.equal(deviceShares(rows, "local", canon)[0].source, "local");
  assert.equal(deviceShares(rows, null, canon)[0].source, "remote");
  const group = deviceShares([row("desk","screen","display"),row("desk","camera:0","video")], null, canon);
  assert.equal(group[0].items.length, 2);
});

const pc = (id, extra = {}) => ({ id, label: id, relationship: {kind: "unclaimed"}, ...extra });
const index = (nodes, extras = {}) => deviceFleetIndex({
  local:"local", mine:new Set(), links:[], profiles:new Map(), shares:[], nodes, ...extras,
}, canon);

function legacyFixture() {
  const ids = ["hub", "workstation", "desktop"];
  const grants = ids.map(id => [
    row(id, "terminal", "generic"), row(id, "screen", "display"),
    row(id, "control", "input"), row(id, "system-audio", "audio"), row(id, "clipboard", "clipboard"),
  ].map(r => r.grant));
  const shares = ids.map((id, i) => ({
    person: {id: "person:" + id, name: id},
    in_grants: i === 0 ? grants.flat() : i === 1 ? grants[i].slice(0,1) : grants[i],
    out_grants: [],
  }));
  const nodes = ids.map((id, i) => pc(id + "-12345", {relationship: {kind:"shared", person:shares[i].person}}));
  const partners = shares.map(({person, in_grants}, i) => ({
    person, nodes:[nodes[i]], sharedByYou:[], sharedWithYou:in_grants.map(grant => ({node:nodes[i], grant})),
  }));
  function connections() {
    const fleets = index(nodes, {shares});
    return sharingConnections(partners, [], "local",
      person => fleets.get(canon(person.id.slice(7))) ?? {key:"device:" + person.id, label:person.name},
      key => nodes.find(n => canon(n.id) === canon(key)), canon);
  }
  return { shares, nodes, partners, connections };
}

test("one offline fleet for a three-source bundle and its two device-specific copies", () => {
  const {shares, nodes, partners, connections} = legacyFixture();
  const sent = row("local", "terminal", "generic", nodes[2].id);
  partners[2].sharedByYou.push(sent);
  const original = structuredClone(partners);
  for (const order of [shares, [...shares].reverse()]) {
    const directory = index(nodes, {shares:order});
    for (const id of ["hub","workstation","desktop"]) assert.equal(directory.get(id).key,"fleet:person:hub");
  }
  const groups = connections();
  assert.equal(groups.length, 1);
  const [group] = groups;
  assert.equal(group.devices.length, 3);
  assert.equal(group.incoming.length, 3);
  for (const source of group.incoming) {
    assert.deepEqual(source.items.map(i => i.kind), ["terminal","remote"]);
    assert.equal(source.items.flatMap(i => i.rows).length, 5);
  }
  assert.equal(group.partners.length, 3);
  assert.equal(group.outgoing[0].items[0].rows[0], sent);
  assert.deepEqual(partners, original);
  // A device without a current catalog row still counts, but is not a target.
  partners.pop();
  nodes.pop();
  const [offline] = connections();
  assert.equal(offline.devices.length, 3);
  assert.equal(offline.targets.length, 2);
});

test("a new owner supersedes the old share bundle and every copy follows the source", () => {
  const {nodes, connections} = legacyFixture();
  nodes[2].owner = "newowner";
  nodes[2].fleetOwner = "Different";
  const groups = connections();
  assert.equal(groups.length, 2);
  const moved = groups.find(c => c.id === "fleet:person:newowner");
  assert.deepEqual(moved.devices.map(d => d.id), ["desktop"]);
  assert.deepEqual(moved.incoming.map(d => d.source), ["desktop"]);
  assert.equal(groups.flatMap(c => c.incoming).length, 3);
});

test("a missing manager survives restart, a fresh profile and forgetting replace cached details", () => {
  const rows = new Map();
  let writes = 0;
  const storage = {getItem:k => rows.get(k), setItem:(k,v) => { rows.set(k,v); writes++; }};
  const cache = new FleetProfiles();
  const peers = [{node:"mgr-12345", label:"Manager", owner:"root", fleet_owner:"Sam"}];
  cache.remember("local", peers, canon, storage);
  cache.remember("local", peers, canon, storage);
  assert.equal(writes, 1);
  const child = pc("child", {owner:"mgr"});
  const reload = new FleetProfiles();
  const profiles = reload.remember("local", [], canon, storage);
  assert.deepEqual(index([child], {profiles}).get("child"), {key:"fleet:person:root", label:"Sam's fleet"});
  assert.equal(index([child, pc("mgr",{owner:"other"})], {profiles}).get("child").key, "fleet:person:other");
  assert.equal(new FleetProfiles().remember("another", [], canon, storage).size, 0);
  reload.forget("mgr");
  assert.equal(new FleetProfiles().remember("local", [], canon, storage).size, 0);
  reload.remember("local", peers, canon, storage);
  assert.equal(reload.remember("local", [{node:"mgr",label:"Manager"}], canon, storage).size, 0);
});

test("names, attachments, cycles, outgoing grants and conflicting hints cannot merge unrelated fleets", () => {
  const {shares} = legacyFixture();
  const nodes = [pc("a",{fleetOwner:"Sam"}),pc("b",{fleetOwner:"Sam"}),pc("kvm",{kvm:{attachedTo:"a"}}),
    pc("x",{owner:"y"}),pc("y",{owner:"x"}),pc("outsider",{owner:"local"})];
  const groups = index(nodes, {shares:[...shares, {person:{id:"person:other",name:"Other"},
    in_grants:[row("other","terminal","generic").grant, row("desktop","terminal","generic").grant],
    out_grants:[row("other","screen","display").grant,row("kvm","screen","display").grant]}]});
  assert.notEqual(groups.get("a").key, groups.get("b").key);
  for (const id of ["kvm","x","y","outsider","desktop"]) assert.equal(groups.has(id), false);
});

test("own and direct rosters stay separate from old claims and bundled grants", () => {
  const {nodes,shares} = legacyFixture();
  nodes.push(pc("other",{owner:"desktop"}));
  const links = [{id:"link",remote:{name:"Connected", devices:[{key:"desktop"}]}}];
  const groups = index(nodes, {shares, links, mine:new Set(["workstation"])});
  assert.equal(groups.get("desktop").key, "direct:link");
  assert.equal(groups.has("other"), false);
  assert.equal(groups.has("workstation"), false);
});

test("one fleet selection folds repeated grants on the same source", () => {
  const {partners, connections} = legacyFixture();
  for (const p of partners.slice(1)) {
    p.sharedByYou.push({ ...row("local","terminal","generic"), node:p.nodes[0] });
  }
  const [group] = connections();
  assert.equal(group.outgoing.length,1);
  assert.equal(itemCount(group.outgoing),1);
});

test("a directly connected roster retains its link, one management scope and distinct source devices", () => {
  const {nodes, partners} = legacyFixture();
  const link = {id:"confirmed", remote:{name:"Alex",anchor:"hub",devices:nodes.map(n => ({key:canon(n.id),label:n.label}))}};
  for (const p of partners) {
    p.person.id = "direct:" + canon(p.nodes[0].id);
    p.sharedByYou.push({ ...row("local","terminal","generic"), node:p.nodes[0] });
  }
  const directory = index(nodes, {links:[link]});
  const connections = sharingConnections(partners, [link], "local", p => directory.get(p.id.slice(7)),
    key => nodes.find(n => canon(n.id) === key), canon);
  assert.equal(connections.length, 1);
  assert.equal(connections[0].link, link);
  assert.equal(connections[0].devices.length, 3);
  assert.equal(connections[0].incoming.length, 3);
  assert.equal(connections[0].outgoing.length, 1);
});

test("cache ignores malformed or expired details and stays bounded", () => {
  const day = Math.floor(Date.now() / 86_400_000);
  let saved = JSON.stringify([null, {id:"expired", label:"Old", owner:"root", name:"", day:day-31}]);
  const storage = {getItem:() => saved, setItem:(_,v) => {saved = v;}};
  const cache = new FleetProfiles();
  assert.equal(cache.remember("local", [], canon, storage).size,0);
  const peers = Array.from({length:300}, (_, i) => ({node:String(i),label:"Peer",owner:"root"}));
  assert.equal(cache.remember("local", peers, canon, storage).size,256);
  assert.equal(JSON.parse(saved).length,256);
});

const studio = "a".repeat(64);
const other = "b".repeat(64);

test("a replacement claimant, a KVM with its old claimant and a legacy sibling share one fleet", () => {
  const groups = index([
    pc("storage", {owner:null, fleetId:studio, fleetOwner:"Studio"}),
    pc("desktop", {owner:"storage", fleetId:studio}),
    pc("kvm", {owner:"retired", fleetId:studio}),
    pc("legacy", {owner:"desktop"}),
    pc("another", {owner:"storage", fleetOwner:"Studio", fleetId:other}),
  ]);
  for (const key of ["storage", "desktop", "kvm", "legacy"]) {
    assert.deepEqual(groups.get(key), {key:"fleet:id:" + studio, label:"Studio's fleet"});
  }
  assert.equal(groups.get("another").key, "fleet:id:" + other);
});

test("mixed versions bridge only unambiguous claimants and never infer a trusted roster", () => {
  const member = (id, owner, fleetId = studio) => pc(id, {owner, fleetId, fleetName:"Studio"});
  const links = [{id:"approved",remote:{name:"Studio",devices:[{key:"anchor"}]}}];
  const groups = index([
    member("one","old"), pc("legacy", {owner:"old"}),
    member("two","conflict"), member("three","conflict",other), pc("unclear",{owner:"conflict"}),
    member("four","left"), pc("left",{owner:null}),
    member("mine","old"), member("anchor","old"), member("local","old"),
    member("invalid","other","broken"), member("alsoinvalid","other",[studio]),
  ], {links, mine:new Set(["mine"])});
  assert.equal(groups.get("legacy").key,"fleet:id:" + studio);
  assert.equal(groups.get("unclear").key,"fleet:person:conflict");
  assert.equal(groups.get("anchor").key,"direct:approved");
  for (const key of ["mine","local","left"]) assert.equal(groups.has(key),false);
  for (const key of ["invalid","alsoinvalid"]) assert.equal(groups.get(key).key,"fleet:person:other");
});

test("the cached fleet ID survives restart, follows live renames and clears on unclaim", () => {
  let saved = "[]";
  const storage = {getItem:() => saved, setItem:(_,v) => {saved = v;}};
  const peer = {node:"old", label:"Server", fleet_id:studio, fleet_owner:"Old"};
  new FleetProfiles().remember("local", [peer], canon, storage);
  const reload = new FleetProfiles();
  const profiles = reload.remember("local", [], canon, storage);
  const groups = index([pc("old"), pc("new",{fleetId:studio, fleetOwner:"New"})], {profiles});
  assert.deepEqual(groups.get("old"), {key:"fleet:id:" + studio, label:"New's fleet"});
  assert.equal(index([pc("old",{fleetId:other})], {profiles}).get("old").key, "fleet:id:" + other);
  assert.equal(index([pc("old",{owner:null})], {profiles}).has("old"), false);
  assert.equal(reload.remember("local", [{node:"old", label:"Server"}], canon, storage).size,0);
});

test("sharing moves every incoming copy with the source across same-named fleets", () => {
  const {nodes, connections} = legacyFixture();
  for (const node of nodes) Object.assign(node, {fleetId:studio, fleetOwner:"Studio"});
  assert.equal(connections().length, 1);
  nodes[2].fleetId = other;
  const groups = connections();
  assert.equal(groups.length, 2);
  const moved = groups.find(c => c.id === "fleet:id:" + other);
  assert.deepEqual(moved.devices.map(d => d.id), ["desktop"]);
  assert.deepEqual(moved.incoming.map(d => d.source), ["desktop"]);
  assert.equal(groups.flatMap(c => c.incoming).length, 3);
});

test("public claiming counts visible fleets by ID even when the names match", () => {
  const peers = [
    {node:"one", owner:"a", fleet_id:studio, fleet_owner:"Studio"},
    {node:"kvm", owner:"retired", fleet_id:studio, fleet_owner:"Studio"},
    {node:"two", owner:"a", fleet_id:other, fleet_owner:"Studio"},
  ];
  const visible = new Set(["one","kvm"]);
  assert.deepEqual(visibleFleets(visible, peers, canon), ["Studio"]);
  visible.add("two");
  assert.deepEqual(visibleFleets(visible, peers, canon), ["Studio","Studio"]);
});

test("a stale multi-device partner cannot override the current fleet of a source", () => {
  const {nodes, partners, connections} = legacyFixture();
  for (const node of nodes) node.fleetId = studio;
  nodes[2].fleetId = other;
  const [holder] = partners;
  holder.nodes.push(...partners.pop().nodes);
  holder.sharedByYou.push({...row("local","terminal","generic"), node:nodes[0]});
  const groups = connections();
  assert.equal(groups.length, 2);
  const moved = groups.find(c => c.id === "fleet:id:" + other);
  assert.deepEqual(moved.devices.map(d => d.id), ["desktop"]);
  assert.deepEqual(moved.incoming.map(d => d.source), ["desktop"]);
  assert.equal(moved.outgoing.length, 0);
  assert.equal(groups.find(c => c.id !== moved.id).outgoing[0].source, "local");
});

test("Sharing uses distinct device names across the saved list and available recipients", () => {
  const rows = [
    {key:"direct:one", name:"Alex’s fleet", labels:["Laptop","Office"]},
    {key:"fleet:id:two", name:"  ALEX's Fleet ", labels:["Laptop", "Studio"]},
    {key:"direct:one", name:"Alex’s fleet", labels:["Office"]},
    {key:"direct:three", name:"Casey", labels:["Laptop"]},
    {key:"direct:three", name:"Casey", labels:["Laptop"]},
  ];
  const hints = sharingFleetHints(rows);
  assert.deepEqual([...hints], [["direct:one","Office"],["fleet:id:two","Studio"]]);
  assert.deepEqual(sharingFleetHints(rows.reverse()), hints);
});

test("same-name devices and missing labels get distinct short references even with matching ID tails", () => {
  const rows = ["abc123456","def123456","ghi000000"].map((id, i) =>
    ({key:"fleet:id:" + id, name:"Home", labels:i === 2 ? [] : ["Laptop"]}));
  const hints = sharingFleetHints(rows);
  assert.equal(new Set(hints.values()).size, 3);
  assert.match(hints.get(rows[0].key), /^Laptop #/);
  assert.match(hints.get(rows[2].key), /^#/);
  assert.deepEqual(sharingFleetHints(rows.reverse()), hints);
});

test("offline connections keep their separate recipients when the names match", () => {
  const links = ["Office","Workshop"].map((label, i) => ({
    id:"link" + i, remote:{name:"Studio",anchor:"pc" + i,devices:[{key:"pc" + i,label}]},
  }));
  const connections = sharingConnections([], links.reverse(), "local", assert.fail, () => undefined, canon);
  const hints = sharingFleetHints(connections.map(c =>
    ({key:c.id, name:c.audience, labels:c.devices.map(d => d.label)})));
  assert.deepEqual(connections.map(c => [c.id,hints.get(c.id),c.link.remote.anchor,c.targets.length]), [
    ["direct:link0","Office","pc0",0], ["direct:link1","Workshop","pc1",0],
  ]);
});

test("connected devices combine the old and new outgoing access even when the graph shows only the direct relationship", () => {
  const nodes = [pc("studio"),pc("travel")];
  const link = {id:"verified", remote:{name:"Alex",anchor:"studio",devices:nodes.map(n=>({key:n.id,label:n.label}))}};
  const machine = key => nodes.find(n => n.id === key);
  const grant = {...row("local","terminal","generic").grant,role:"provide"};
  const incoming = row("studio","folder:music","storage").grant;
  const saved = [
    {person:{id:"person:studio",name:"Studio"},nodes:["studio"],out_grants:[grant],in_grants:[incoming]},
    ...nodes.map(n => ({person:{id:"direct:"+n.id,name:"Alex"},nodes:[n.id],
      out_grants:[{...grant,id:"new"}],in_grants:n.id === "studio" ? [{...incoming,id:"other"}] : []})),
  ];
  const original = structuredClone(saved);
  const directory = index(nodes,{links:[link],shares:saved});
  for (const order of [saved,[...saved].reverse()]) {
    const records = sharingRecords([],order,machine);
    const groups = sharingConnections(records,[link],"local",p => directory.get(p.id.slice(7)),machine,canon);
    assert.equal(groups.length,1);
    const [group] = groups;
    assert.equal(itemCount(group.incoming),1);
    assert.equal(group.incoming[0].items[0].rows.length,2);
    assert.equal(group.devices.length,2);
    assert.equal(itemCount(group.outgoing),1);
    assert.equal(group.outgoing[0].items[0].rows.length,2);
  }
  assert.deepEqual(saved,original);
});

test("missing devices, unknown permissions and partial consoles stay visible without offering an unsafe move", () => {
  const person = {id:"person:offline",name:"Offline studio"};
  const saved = [{person,nodes:["offline"],out_grants:[
    {...row("local","screen:old","display").grant,role:"provide"},
    {...row("local","sites","generic").grant,role:"provide"},
  ],in_grants:[]}];
  const machine = () => undefined;
  const [c] = sharingConnections(sharingRecords([],saved,machine),[],"local",
    () => ({key:"old",label:"Studio"}),machine,canon);
  assert.equal(c.targets.length,0);
  assert.equal(c.devices.length,1);
  assert.equal(itemCount(c.outgoing),2);
  assert.equal(c.outgoing[0].items[0].label,"Screen view");
});

test("one old console with several monitor records counts once and retains all original grant IDs", () => {
  const rows = [["screen:0","display","provide"],["screen:1","display","provide"],
    ["control","input","consume"],["system-audio","audio","provide"],["clipboard","clipboard","both"]]
    .map(([scope,media,role]) => ({node:{id:"peer"},grant:{...row("local",scope,media).grant,role}}));
  const groups = deviceShares(rows,"local",canon);
  assert.equal(itemCount(groups),1);
  assert.deepEqual(groups[0].items[0].rows,rows);
});

test("the edit preview matches the categories rewritten on save, even when names collide", () => {
  const before = {caps:["console","files","sites"],folders:[{id:"a",label:"Music"}],sites:[]};
  const after = {...before, caps:[...before.caps,"terminal"], folders:[{id:"b",label:"Music"}]};
  const result = shareChanges(before,after);
  assert.deepEqual(result.edited,new Set(["files","terminal"]));
  assert.deepEqual(result.added,["Music","Terminal"]);
  assert.deepEqual(result.removed,["Music"]);
  assert.equal(shareChanges(before,before).edited.size,0);
  assert.deepEqual(shareChanges(before,{...before,caps:["console","files"]}).edited,new Set(["sites"]));
});

test("an available mesh fleet needs no direct channel or grant to show up", () => {
  const a = pc("anchor"), b = pc("sibling");
  const groups = sharingConnections([],[], "me", () => ({key:"known",label:"Alex’s fleet"}),
    () => undefined, canon, [a,b]);
  assert.equal(groups.length,1);
  assert.equal(groups[0].devices.length,2);
  assert.equal(groups[0].link,undefined);
  assert.equal(groups[0].outgoing.length,0);
});

test("a multi-item edit preserves all unrelated original scopes, including partial screens", () => {
  const original = [["screen:1","display"],["screen:2","display"],["terminal","generic"],["folder:studio","storage"],["site:tcp:80","generic"]]
    .map(([cap,media]) => row("local",cap,media).grant);
  const options = choices(original,"local",canon);
  const draft = {original, options, selected:options.map(o=>o.key)};
  assert.ok(!draft.selected.includes("console"));
  assert.equal(options[0].label,"Screen view");
  const change = toggleChoice(toggleChoice(draft,"terminal"),"site:tcp:80");
  assert.equal(diffSelection(change).changes.length,2);
  assert.deepEqual(diffSelection(change).next, [original[0],original[1],original[3]]);
  assert.deepEqual(diffSelection(draft).changes,[]);
  assert.deepEqual(diffSelection(toggleChoice(draft,options[0].key)).next,original.slice(2));
});

test("dismissed console parts stay together and separate from outgoing and active items", () => {
  const sender = {id:"person:desk",name:"Studio"};
  const machine = () => undefined;
  const saved = [{person:sender,nodes:[],out_grants:[row("me","terminal","generic").grant],
    in_grants:[row("desk","site:10","generic").grant],
    dismissed_grants:[row("desk","screen","display").grant,row("desk","control","input").grant]},
    {person:{id:"person:other",name:"Studio"},nodes:[],out_grants:[],
     in_grants:[row("other","screen","display").grant]}];
  const records = sharingRecords([],saved,machine);
  const rows = sharingConnections(records,[],"me",p=>({key:p.id,label:p.name}),machine,canon);
  const studio = rows.find(c=>c.id===sender.id);
  assert.equal(itemCount(studio.incoming),1);
  assert.equal(itemCount(studio.outgoing),1);
  assert.equal(itemCount(studio.dismissed),1);
  assert.equal(studio.dismissed[0].items[0].label,"Remote Control");
  assert.equal(studio.dismissed[0].items[0].rows.length,2);
  assert.equal(itemCount(rows.find(c=>c.id==="person:other").dismissed),0);
});

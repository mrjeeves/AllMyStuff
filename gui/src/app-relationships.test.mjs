import test from "node:test";
import assert from "node:assert/strict";
import { appRelationships } from "./app-relationships.ts";
import { allRefs, deliveryOptions, sharePackage } from "./fleet-apps.ts";

const primary = { host:"server", site:"tcp:5432" };
const media = { host:"nas", id:"footage" };
const record = {
  source:"own",
  app:{ id:"resolve", client:{ kind:"binary", server:true, program:"Resolve" }, setup:{services:[],drives:[{name:"Media"}]} },
  binding:primary, attachments:{services:[], drives:[media]},
};
const grant = (id, source, scope) => ({ source, items:[{
  kind:scope.startsWith("folder:") ? "files" : "sites", label:scope,
  rows:[{ grant:{id, capability:source + ":" + scope} }],
}] });
const lookup = (fleets, entry=record) => appRelationships(
  [{record:entry, refs:allRefs(entry)}], fleets, (_,name)=>name, id=>id.split("@")[0]
).get(entry.app.id);

test("Home follows actual shared resources in both directions, including a partial revoke", () => {
  const alex = {id:"fleet:a", name:"Alex", incoming:[], outgoing:[
    grant("wrong device","other","site:tcp:5432"), grant("other folder","nas","folder:other"),
  ]};
  const kim = {id:"fleet:b", name:"Kim", incoming:[grant("folder","nas","folder:footage")], outgoing:[]};
  assert.equal(lookup([alex]).kind, undefined);
  assert.equal(lookup([kim]).kind, "inc");
  alex.outgoing.push(grant("database","server@mesh","site:tcp:5432"));
  const result = lookup([alex,kim]);
  assert.equal(result.kind, "both");
  assert.equal(result.caption, "From Kim · To Alex");
  assert.deepEqual(result.out[0].resources.map(r=>r.target), [
    {fleet:"fleet:a",direction:"out",source:"server@mesh",grant:"database"},
  ]);
  kim.incoming = [];
  assert.equal(lookup([alex,kim]).kind,"out");
  alex.outgoing = [];
  assert.equal(lookup([alex,kim]).kind, undefined);
});

test("a broad service grant counts once per fleet, invitations and independent copies do not imply access", () => {
  const fleet = {id:"fleet:1", name:"Rae", incoming:[], outgoing:[grant("all","server","sites")]};
  const connected = {...record, attachments:{...record.attachments, services:[{host:"server", site:"tcp:443"}]}};
  assert.equal(lookup([fleet],connected).out[0].resources.length,1);
  assert.equal(lookup([fleet],sharePackage(connected,"copy")).kind,undefined);
  assert.equal(lookup([],{...record,source:"client"}).kind,undefined);
});

test("only eligible sharing modes are offered for each resource and client", () => {
  const owned = () => true;
  assert.deepEqual(deliveryOptions(record,owned),["client","copy"]);
  assert.deepEqual(deliveryOptions(record,id=>id!=="nas"),["copy"]);
  assert.deepEqual(deliveryOptions({...record,attachments:undefined},owned),["copy"]);
  assert.deepEqual(deliveryOptions({...record,source:"client"},owned),[]);
  assert.deepEqual(deliveryOptions({...record,source:"client",app:{...record.app,visibility:"public"}},owned),["client"]);
  assert.deepEqual(deliveryOptions({...record,app:{...record.app,client:{kind:"browser",server:true}}},owned),["hosted","copy"]);
  assert.deepEqual(deliveryOptions({...record,app:{...record.app,client:{...record.app.client,alternative:true}}},owned),["client","hosted","copy"]);
  const copy = sharePackage(record,"copy");
  assert.deepEqual(allRefs(copy),[]);
  assert.equal(copy.app.client.program,"Resolve");
  assert.equal(copy.app.setup.drives[0].name,"Media");
});

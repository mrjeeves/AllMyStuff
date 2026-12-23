import test from "node:test";
import assert from "node:assert/strict";
import { matchesReview, legacySubject, programScope, setupScope } from "./app-setup.ts";
import { readApp, readInstallation, parsePackage, sharePackage, planSharedUpdate } from "./fleet-apps.ts";

const make = (view = "checklist") =>
  readInstallation({
    source: "own",
    instance: "12345678-90ab-1234-1234-abcdef123456",
    mode: "hubs",
    app: {
      format: "ams.app/v1",
      id: "studio.test",
      name: "Studio",
      view,
      requests: { "device.name": "Label this workspace." },
      ...(view === "room" ? { signal: "wss://room.example.org" } : {}),
    },
    binding: view === "service" ? { host: "myhost", site: "tcp:3000" } : undefined,
  });
test("only the installation just reviewed can save device setup", () => {
  const record = make("service");
  record.app.requests["fleet.name"] = "Label the server.";
  const installed = structuredClone(record);
  installed.app.requests = Object.fromEntries(Object.entries(record.app.requests).reverse());
  const match = (value) => matchesReview(record, value, record.instance);
  assert.ok(match(installed));
  assert.ok(!match({ ...installed, instance: "different" }));
  assert.ok(!match({ ...installed, binding: { ...record.binding, host: "another" } }));
  assert.ok(!match({ ...installed, source: "client" }));
  assert.ok(!match({ ...installed, mode: "mesh" }));
  assert.ok(!match({ ...installed, receivedFrom: "different" }));
  installed.app.requests["fleet.name"] = "Change of purpose.";
  assert.ok(!match(installed));
});

test("a manifest has a closed request vocabulary and cannot supply a permission decision", () => {
  const record = make();
  for (const requests of [
    { "device.name": true },
    { "device.name": "" },
    { files: true },
    { terminal: "reason" },
    { "fleet.members": "List everyone" },
  ])
    assert.throws(() => readApp({ ...record.app, requests }));
  assert.throws(() => parsePackage(JSON.stringify({ ...record.app, instance: record.instance })));
  assert.throws(() => readApp({ ...record.app, grants: { allowed: true } }));
  assert.ok(!JSON.stringify(sharePackage(record, "copy")).includes(record.instance));
});

test("public definitions cannot address local network services or arbitrary protocols", () => {
  const record = make("room");
  for (const signal of [
    "wss://127.0.0.1",
    "wss://192.168.1.10",
    "wss://[::1]",
    "wss://intranet",
    "wss://my.lan",
    "wss://host.example.org:8080",
    "file:///example",
  ])
    assert.throws(() => readApp({ ...record.app, signal }));
  for (const stun of ["stun:127.0.0.1:3478", "stun:host.example.org:22", "turn:example.org:3478"])
    assert.throws(() => readApp({ ...record.app, stun }));
});


const client = () => readInstallation({
  ...make("service"), source:"client", receivedFrom:"host",
  app:{...make().app, view:"connection", version:"1.0.0",
    client:{kind:"binary", program:"Editor", server:true},
    setup:{launch:"client", drives:[{name:"Media",optional:false}], services:[],apps:[]}},
  attachments:{services:[], drives:[{host:"studio",id:"media"}]},
});
test("cosmetic releases retain the trusted selection and local launch behavior",()=>{
  const r=client();
  const newer=planSharedUpdate(r,{...r,app:{...r.app,version:"1.1.0",name:"New",icon:"film:indigo"}});
  for (const key of [programScope,setupScope]) {
    assert.equal(key(r,"here","fleet"),key(newer,"here","fleet"));
    for (const field of ["instance","source","receivedFrom"])
      assert.notEqual(key(r,"here","fleet"),key({...r,[field]:"different"},"here","fleet"));
    assert.notEqual(key(r,"here","fleet"),key(r,"elsewhere","fleet"));
    assert.notEqual(key(r,"here","fleet"),key(r,"here","another"));
  }
  assert.notEqual(legacySubject(r,"here","fleet"),legacySubject(newer,"here","fleet"));
});
test("changed resources and actions cannot inherit automatic launch or mounts",()=>{
  const r=client();
  for(const edit of [
    c=>c.binding.host="elsewhere", c=>c.binding.site="tcp:4000",
    c=>c.attachments.drives[0].id="other", c=>c.app.setup.launch="manual",
    c=>c.app.client.routes=["clips"], c=>c.app.client.program="Different",
  ]){
    const c=structuredClone(r);
    edit(c);
    assert.notEqual(setupScope(r,"here","fleet"),setupScope(c,"here","fleet"));
    if(c.app.client.program!==r.app.client.program)
      assert.notEqual(programScope(r,"here","fleet"),programScope(c,"here","fleet"));
  }
});

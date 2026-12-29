import test from "node:test";
import assert from "node:assert/strict";
import { pageStorage, saveLimit, hash } from "./page-saves.ts";

const app = {instance:crypto.randomUUID(), app:{id:"test.game", page:{html:"<canvas>"}}};
const save = text => JSON.stringify([["table",text]]);
function fleet(t) {
  const data = new Map();
  const previous = Object.getOwnPropertyDescriptor(globalThis,"localStorage");
  Object.defineProperty(globalThis,"localStorage",{configurable:true,value:{
    getItem:key=>data.get(key) ?? null, setItem:(key,value)=>data.set(key,value), removeItem:key=>data.delete(key),
  }});
  globalThis.window = new EventTarget();
  t.after(()=>{
    delete globalThis.window;
    if (previous) Object.defineProperty(globalThis,"localStorage",previous);
    else delete globalThis.localStorage;
  });
  const rows = new Map();
  let counter = 0;
  function device(actor,record=app,scope="home",records=()=>[...rows.values()]) {
    return pageStorage(scope,actor,record,{
      actor, records,
      async commit(changes) {
        assert.ok(changes.length<=512);
        for (const change of changes) {
          assert.ok(Buffer.byteLength(JSON.stringify(change.value))<=8192);
          rows.set(change.id,{...change,stamp:{actor,counter:++counter}});
        }
      },
    });
  }
  return { device, rows, data };
}

test("close first: only the matching, synced installation can offer a recent private room",async t=>{
  const {device,rows}=fleet(t);
  const game={...app,mode:"local",app:{...app.app,version:"1.0",page:{dropIn:true}}};
  const room={session:crypto.randomUUID(),version:"1.0",mode:"local",code:"123456789"};
  const pc=device("pc",game),phone=device("phone",game),local=device("local",game);
  await phone.configure(true);await pc.configure(true);await local.configure(false);
  phone.write(save("solo"));await phone.flush(room);
  await pc.open();
  assert.equal(pc.read(),save("solo"));
  assert.deepEqual(pc.returnRoom(),room);
  assert.equal(local.returnRoom(),undefined);
  const update=device("pc",{...game,app:{...game.app,version:"1.1"}});
  assert.equal(update.returnRoom(),undefined);
  assert.equal(device("pc",{...game,mode:"other"}).returnRoom(),undefined);
  const expired=device("late",game,"home",()=>[...rows.values()].map(r=>
    r.value?.room ? {...r,value:{...r.value,at:Date.now()-3600001}} : r));
  await expired.configure(true);assert.equal(expired.returnRoom(),undefined);
  await pc.flush(null);
  await phone.open();
  assert.equal(phone.returnRoom(),undefined);
  await phone.flush(room);
  await pc.open();assert.deepEqual(pc.returnRoom(),room);
  pc.write(save("independent solo change"));assert.equal(pc.returnRoom(),undefined);
  await pc.flush();await phone.open();assert.equal(phone.returnRoom(),undefined);
});

test("a rejoin offer follows the chosen progress and never brings seat credentials into a save",async t=>{
  const {device,rows}=fleet(t);
  const game={...app,mode:"local",app:{...app.app,version:"1.0",page:{dropIn:true}}};
  const room={session:crypto.randomUUID(),version:"1.0",mode:"local",code:"123456789"};
  const pc=device("pc",game),phone=device("phone",game),tablet=device("tablet",game);
  pc.write(save("home"));
  await pc.flush();
  await phone.open();
  phone.write(save("away"));
  await phone.flush({...room,me:"old seat",keys:["private"]});
  assert.deepEqual([...rows.values()].find(r=>r.value?.room).value.room,room);
  pc.write(save("independent"));
  await pc.flush();
  const choices=await tablet.open();
  assert.equal(choices.length,2);
  assert.equal(tablet.returnRoom(),undefined);
  await tablet.configure(true,choices.find(c=>c.device==="phone").id);
  assert.equal(tablet.read(),save("away"));
  assert.deepEqual(tablet.returnRoom(),room);
  await pc.open();
  assert.deepEqual(pc.returnRoom(),room);
  pc.write("[]");
  await pc.flush(room);
  await tablet.open();
  assert.equal(tablet.returnRoom(),undefined);
});

test("invalid or ineligible room details never prevent a private save from opening",async t=>{
  const {device,rows}=fleet(t);
  const game={...app,mode:"local",app:{...app.app,version:"1.0",page:{dropIn:true}}};
  const room={session:crypto.randomUUID(),version:"1.0",mode:"local",code:"123456789"};
  const phone=device("phone",game);
  phone.write(save("flight"));
  await phone.flush(room);
  const variants=[
    [game,{...room,code:"123"}],
    [game,{...room,session:"other"}],
    [{...game,app:{...game.app,signal:"wss://example.org"}},room],
    [{...game,app:{...game.app,page:{dropIn:false}}},room],
  ];
  for(const [index,[record,invitation]] of variants.entries()){
    const next=device("other"+index,record,"home",()=>[...rows.values()].map(r=>
      r.value?.room ? {...r,value:{...r.value,room:invitation}} : r));
    await next.open();
    assert.equal(next.read(),save("flight"));
    assert.equal(next.returnRoom(),undefined);
  }
});

test("a staged handoff can be cancelled and never overrides divergent progress or an explicit opt-out",async t=>{
  const {device}=fleet(t);
  const pc=device("pc"),phone=device("phone");
  pc.write(save("quest"));await pc.configure(true);
  const digest=hash(pc.read());
  assert.equal(phone.matches(digest),true);
  const undo=phone.prepareMove(digest);
  assert.equal(phone.read(),pc.read());
  assert.equal(phone.status().enabled,true);
  undo();
  assert.equal(phone.read(),"[]");
  assert.equal(phone.status().offer,true);
  phone.write(save("my quest"));
  assert.equal(phone.matches(digest),false);
  assert.throws(()=>phone.prepareMove(digest));
  assert.equal(phone.read(),save("my quest"));
  phone.write("[]");
  await phone.configure(false);
  assert.equal(phone.matches(digest),false);
  assert.throws(()=>phone.prepareMove(digest));
});

test("an eligible app syncs by default, resumes the single save and keeps opt-outs per installation",async t=>{
  const {device,rows,data}=fleet(t);
  const key="ams.page/v1:"+JSON.stringify(["home","pc",app.app.id,app.instance]);
  data.set(key,save("original"));
  const pc=device("pc"),phone=device("phone");
  assert.equal(pc.read(),save("original"));
  assert.equal(pc.status().enabled,true);
  assert.equal(phone.status().enabled,true);
  assert.equal(rows.size,0,"reading status must not publish a save");
  await pc.open();
  await pc.flush();
  const [offer]=phone.status().choices;
  assert.equal(offer.device,"pc");
  assert.deepEqual(await phone.open(),[]);
  assert.equal(phone.read(),save("original"));
  await phone.configure(false);
  pc.write(save("newer"));
  await pc.flush();
  assert.deepEqual(await phone.open(),[]);
  assert.equal(phone.read(),save("original"));
  assert.equal(device("phone",{...app,app:{...app.app,version:"2"}}).status().enabled,false);
  assert.equal(device("phone",{...app,instance:crypto.randomUUID()}).status().choices.length,0);
  assert.equal(device("phone",{...app,app:{...app.app,id:"other"}}).status().choices.length,0);
  assert.equal(device("pc",app,"another",()=>[]).read(),"[]");
  await assert.rejects(device("pc",app,null).configure(true));
  await assert.rejects(device("pc",{...app,instance:undefined}).configure(true));
  await phone.configure(true);
  assert.equal(phone.read(),save("newer"));
  await phone.configure(false);
  phone.write(save("private"));
  await phone.flush();
  assert.equal(device("pc",{...app,app:{...app.app,version:"2"}}).read(),save("newer"));
  assert.equal(device("other").status().choices.length,1);
  assert.equal(device("other").status().choices[0].device,"pc");
});

test("defaults require a fleet, device, installation and self-contained page and respect unreadable preferences",async t=>{
  const {device,rows,data}=fleet(t);
  data.set("ams.page-sync/v1:"+JSON.stringify(["home","pc",app.app.id,app.instance]),"{");
  for(const local of [device("pc"),device(""),device("pc",app,null),
    device("pc",{...app,instance:undefined}),device("pc",{...app,app:{id:app.app.id}})]){
    assert.equal(local.status().enabled,false);
    local.write(save("local"));
    await local.open();
    await local.flush();
  }
  assert.equal(rows.size,0);
});

test("one complete checkpoint survives chunks arriving out of order, shrinking and clearing",async t=>{
  const {device,rows}=fleet(t);
  const pc=device("pc"),phone=device("phone");
  await pc.configure(true);
  await phone.configure(true);
  const full=save("🎴".repeat(Math.floor((saveLimit-save("").length)/4)));
  pc.write(full);
  assert.throws(()=>pc.write(save("🎴".repeat(saveLimit/4))));
  for(const bad of ["x","{}","[1]",'[[1,2]]'])assert.throws(()=>pc.write(bad));
  await pc.flush();
  assert.ok(rows.size>32);
  const [key,part]=[...rows][2];
  rows.delete(key);
  assert.deepEqual(await phone.open(),[]);
  assert.equal(phone.read(),"[]");
  rows.set(key,{...part,value:{data:"INVALID!!"}});
  assert.deepEqual(await phone.open(),[]);
  assert.equal(phone.read(),"[]");
  rows.set(key,part);
  await phone.open();
  assert.equal(phone.read(),full);
  pc.write(save("one"));
  await pc.flush();
  assert.equal([...rows.values()].filter(r=>!r.deleted).length,2);
  assert.equal(phone.read(),full);
  await phone.open();
  assert.equal(phone.read(),save("one"));
  phone.write("[]");
  await phone.flush();
  await pc.open();
  assert.equal(pc.read(),"[]");
  assert.equal(pc.status().conflict,false);
});

test("offline branches do not overwrite each other and a choice converges across devices",async t=>{
  const {device}=fleet(t);
  const pc=device("pc"),phone=device("phone"),tablet=device("tablet");
  pc.write(save("start"));
  await pc.configure(true);
  await phone.configure(true);
  await tablet.configure(true);
  pc.write(save("branch a"));
  await pc.flush();
  phone.write(save("branch b"));
  await phone.flush();
  assert.equal(pc.read(),save("branch a"));
  assert.equal(phone.read(),save("branch b"));
  const choices=await pc.open();
  assert.equal(choices.length,2);
  assert.equal((await tablet.open()).length,2);
  assert.equal((await phone.open()).length,2);
  await assert.rejects(phone.configure(true,"stale"));
  await pc.configure(true,choices.find(c=>c.device==="phone").id);
  assert.equal(pc.read(),save("branch b"));
  assert.deepEqual(await tablet.open(),[]);
  assert.equal(tablet.read(),save("branch b"));
  assert.deepEqual(await phone.open(),[]);
  tablet.write(save("continued"));
  await tablet.flush();
  await pc.open();
  assert.equal(pc.read(),save("continued"));
});

test("a failed commit or an unsent final move survives closing and retries on open",async t=>{
  const {device}=fleet(t);
  const offline=pageStorage("home","pc",app,{actor:"pc",records:()=>[],commit:async()=>{throw Error("offline");}});
  await offline.configure(true);
  offline.write(save("last move"));
  await assert.rejects(offline.flush(),/offline/);
  const reopened=device("pc");
  assert.equal(reopened.status().pending,true);
  await reopened.open();
  assert.equal(reopened.status().pending,false);
  const phone=device("phone");
  await phone.configure(true);
  assert.equal(phone.read(),save("last move"));
});

test("a late third branch invalidates an open choice, even if the selected save still exists",async t=>{
  const {device}=fleet(t);
  const pc=device("pc"),phone=device("phone"),tablet=device("tablet");
  await Promise.all([pc.configure(true),phone.configure(true),tablet.configure(true)]);
  pc.write(save("a"));
  phone.write(save("b"));
  await pc.flush();
  await phone.flush();
  const [local]=await pc.open();
  tablet.write(save("c"));
  await tablet.flush();
  await assert.rejects(pc.configure(true,local.id),/changed/);
  assert.equal((await pc.open()).length,3);
  assert.equal(pc.read(),save("a"));
});

test("a small edit skips unchanged chunks and a clear cannot revive on a late reconnect",async t=>{
  const {device,rows}=fleet(t);
  const phone=device("phone"),pc=device("pc");
  pc.write(save("x".repeat(15000)));
  await pc.configure(true);
  const original=new Set(rows.values());
  pc.write(save("x".repeat(15000)+"!"));
  await pc.flush();
  assert.equal([...rows.values()].filter(r=>!original.has(r)).length,2);
  await phone.configure(true);
  pc.write("[]");
  await pc.flush();
  await phone.open();
  assert.equal(phone.read(),"[]");
  assert.equal(phone.status().conflict,false);
});

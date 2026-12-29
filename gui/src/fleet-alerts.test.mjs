import assert from "node:assert/strict";
import test from "node:test";
import { FleetAlerts, historyKey, noticeKey, updateToken } from "./fleet-alerts.ts";

const roster=["laptop","phone","pc"];
const event={kind:"chat",id:"message-id",sender:"Chris",text:"secret text",thread:"private"};
const token=noticeKey("fleet",event);
function setup(t) {
  const clients={}, sent=[], data=new Map();
  const initial=Object.getOwnPropertyDescriptor(globalThis,"localStorage");
  Object.defineProperty(globalThis,"localStorage",{configurable:true,value:{
    getItem:key=>data.get(key),setItem:(key,value)=>data.set(key,value),
  }});
  t.after(()=>initial ? Object.defineProperty(globalThis,"localStorage",initial) : delete globalThis.localStorage);
  function start(me) {
    const client={applied:[],reports:[]};
    client.sync=new FleetAlerts({
      send(msg){sent.push(msg); clients[msg.peer].sync.receive({...msg,peer:me});},
      apply(changes){client.applied.push(...changes);},
      report(reports){client.reports=reports;},
    });
    clients[me]=client;
    client.sync.bind(me,"fleet",roster,[]);
    return client;
  }
  for(const me of roster) start(me);
  function online(...ids) {
    for(const id of roster) clients[id].sync.bind(id,"fleet",roster,ids.includes(id)?ids:[]);
  }
  return {clients,online,sent,start};
}

test("read and clear follow matching events via a surviving fleet member after restart",t=>{
  const {clients:{laptop,phone,pc},sent,online,start}=setup(t);
  online("phone","pc");
  phone.sync.record([token],"read");
  assert.equal(pc.sync.status(token),"read");
  assert.equal(laptop.sync.status(token),undefined);
  pc.sync.record([token],"clear");
  online();
  const restored=start("phone");
  assert.equal(restored.sync.status(token),"clear");
  laptop.sync.record([token],"read");
  online("phone","laptop");
  assert.equal(laptop.sync.status(token),"clear");
  assert.equal(restored.sync.status(token),"clear");
  assert.doesNotMatch(JSON.stringify(sent), /secret text|private|Chris|message-id/);
  assert.equal(token,historyKey("fleet",{kind:"chat",messageId:event.id,id:99}));
  assert.equal(undefined,historyKey("elsewhere",{kind:"chat",syncScope:"fleet",syncKey:token}));
  assert.notEqual(token,noticeKey("fleet",{...event,kind:"supportChat"}));
  assert.equal(noticeKey("fleet",{kind:"app",event:"request",id:"a",syncId:"n"}),
               noticeKey("fleet",{kind:"app",event:"request",id:"b",syncId:"n"}));
});

test("live concerns clear on disconnect while acknowledgement follows the fleet",t=>{
  const {clients:{phone,pc},online}=setup(t);
  online("phone","pc");
  const concern=[token,"update"];
  pc.sync.setLocal([concern]);
  assert.deepEqual(phone.reports,[{peer:"pc",rows:[concern]}]);
  phone.sync.record([token],"seen");
  assert.equal(pc.sync.status(token),"seen");
  online("phone");
  assert.equal(phone.reports.length,0);
  online("phone","pc");
  assert.deepEqual(phone.reports[0].rows,[concern]);
  pc.sync.record([token],"unseen");
  assert.equal(phone.sync.status(token),"unseen");
  pc.sync.setLocal([]);
  assert.equal(phone.reports[0].rows.length,0);
});

test("a version change retires only the matching cached update and asks that device for current status",t=>{
  const sent=[];
  let reports=[];
  const sync=new FleetAlerts({send:m=>sent.push(m),apply:()=>{},report:r=>reports=r});
  const bind=version=>sync.bind("phone","fleet",roster,roster,new Map([["pc",version]]));
  const receive=rows=>sync.receive({scope:"fleet",peer:"pc",packet:{alerts:1,digest:"",rows,reply:true}});
  const update=target=>[updateToken("pc",target),"update"];
  const other=[token,"security"];
  bind("0.6.18");
  receive([update("0.6.19"),other]);
  sent.length=0;
  bind("0.6.19");
  assert.deepEqual(reports,[{peer:"pc",rows:[other]}]);
  bind("0.6.19");
  sync.refreshUpdates();
  assert.deepEqual(sent.map(m=>m.peer),["pc"]);
  // A newly restarted service may still have a desktop waiting for restart.
  receive([update("0.6.19"),other]);
  assert.equal(reports[0].rows.length,2);
  for (const [version,target] of [["0.6.20","0.6.21"],["0.6.21","0.6.21+1234567890abcdef"]]) {
    receive([update(target)]);
    bind(version);
    assert.deepEqual(reports[0].rows,[update(target)]);
  }
  assert.deepEqual(sent.map(m=>m.peer),["pc","pc","pc"]);
});

test("opening alerts recovers a missed update completion without polling other fleet members",t=>{
  const {clients:{phone,pc},sent,online,start}=setup(t);
  online(...roster);
  pc.sync.setLocal([[updateToken("pc","0.6.20"),"update"]]);
  // The desktop restarted behind a still-connected node. No offline event.
  start("pc");
  assert.ok(phone.reports.some(r=>r.rows.length));
  sent.length=0;
  phone.sync.refreshUpdates();
  assert.deepEqual(sent.filter(m=>!m.packet.reply).map(m=>m.peer),["pc"]);
  assert.ok(phone.reports.every(r=>!r.rows.length));
});

test("wrong fleet, non-members, invalid tokens and arbitrary status text cannot change alerts",t=>{
  const {clients:{phone}}=setup(t);
  const packet={alerts:1,receipts:[[token,"clear",3]]};
  phone.sync.receive({scope:"fleet",peer:"guest",packet});
  phone.sync.receive({scope:"other",peer:"pc",packet});
  phone.sync.receive({scope:"fleet",peer:"pc",packet:{alerts:1,digest:"",reply:true,
    receipts:[[token,"clear",-1],["x","clear",5]],rows:[[token,"anything"]]}});
  assert.equal(phone.sync.status(token),undefined);
  assert.equal(phone.reports.length,0);
  phone.sync.record([token],"read");
  phone.sync.bind("phone","new-fleet",roster,[]);
  assert.equal(phone.sync.status(token),undefined);
});

test("large clears travel in bounded batches; equal histories need only digests",t=>{
  const {clients:{phone,pc},online,sent}=setup(t);
  const keys=Array.from({length:1000},(_,i)=>noticeKey("fleet",{...event,id:String(i)}));
  phone.sync.record(keys,"clear");
  online("phone","pc");
  assert.ok(sent.every(msg=>JSON.stringify(msg.packet).length<70000));
  assert.ok(keys.every(key=>pc.sync.status(key)==="clear"));
  sent.length=0;
  pc.sync.tick();
  assert.equal(sent.length,2);
  assert.ok(sent.every(msg=>!msg.packet.receipts));
});

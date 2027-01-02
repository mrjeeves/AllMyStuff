import assert from "node:assert/strict";
import {test} from "node:test";
import {PermissionRelay, choices} from "./app-permissions.ts";

function fleet() {
  const members=new Map([["origin","Office"],["phone","Phone"],["pc","Studio"]]);
  const rows={}, queue=[], relays={};
  function bind(id,scope="fleet",roster=members,online=[...roster.keys()]) {
    relays[id].bind(scope,id,roster,online);
  }
  function deliver({from,to,scope,packet}){ relays[to].receive(scope,from,packet); }
  function drain(){while(queue.length) deliver(queue.shift());}
  for (const id of members.keys()) {
    relays[id]=new PermissionRelay({
      send:(scope,to,packet)=>queue.push({from:id,scope,to,packet:structuredClone(packet)}),
      update:r=>rows[id]=r,
    });
    bind(id);
  }
  drain();
  return {rows,queue,bind,deliver,drain,...relays};
}

test("simultaneous answers resolve exactly once at the requesting app and retire all sibling prompts",()=>{
  const {rows,queue,deliver,drain,origin,phone,pc}=fleet();
  const answers=[];
  const close=origin.offer("Recorder",{kind:"microphone",use:"live"},answer=>answers.push(answer));
  const late=structuredClone(queue[0]);
  drain();
  assert.equal(rows.phone[0].device,"Office");
  phone.respond(rows.phone[0].ref,"once");
  pc.respond(rows.pc[0].ref,"block");
  const replay=structuredClone(queue[0]);
  assert.throws(()=>phone.respond(rows.phone[0].ref,"block"));
  drain();
  assert.deepEqual(answers,["once"]);
  assert.deepEqual([rows.pc,rows.phone],[[],[]]);
  close();
  deliver(late); deliver(replay);
  assert.equal(rows.phone.length,0);
  assert.deepEqual(answers,["once"]);
});

test("local dismissal only clears the matching instance, even if close arrives first",()=>{
  const {rows,queue,drain,deliver,origin}=fleet();
  const stop=origin.offer("Notes",{kind:"documents"},assert.fail);
  origin.offer("Notes",{kind:"documents"},assert.fail);
  stop();
  while (queue.length) deliver(queue.pop());
  assert.equal(rows.pc.length,1);
  assert.equal(rows.phone.length,1);
  origin.stop();
  drain();
  assert.equal(rows.pc.length+rows.phone.length,0);
});

test("foreign scope, self, nonmembers, revoked access and unrelated choices cannot decide",()=>{
  const {rows,queue,drain,origin,bind}=fleet();
  origin.offer("Weather",{kind:"feed",feed:"weather"},assert.fail);
  const {id}=queue[0].packet;
  drain();
  const answer={appPermission:1,type:"answer",id,choice:"allow"};
  origin.receive("different","pc",answer);
  origin.receive("fleet","origin",answer);
  origin.receive("fleet","visitor",answer);
  origin.receive("fleet","pc",{...answer,choice:"once"});
  bind("origin","fleet",new Map([["origin","Origin"],["phone","Phone"]]));
  origin.receive("fleet","pc",answer);
  bind("phone","");
  assert.equal(rows.phone.length,0);
  assert.equal(queue.length,0);
  bind("origin","other");
  origin.receive("fleet","phone",answer);
  drain();
  assert.equal(rows.phone.length,0);
});

test("all app permissions expose only their exact choices and never forward the app payload",()=>{
  for (const permission of [
    {kind:"feed",feed:"exchange-rates"},{kind:"documents"},{kind:"agent",actions:["toggle","add"]},
    {kind:"copy",requester:"Fleet",version:"1.0.1"},
    ...["camera","microphone"].flatMap(kind=>["live","capture"].map(use=>({kind,use}))),
  ]) {
    for (const [choice] of choices(permission)) {
      const {rows,queue,drain,origin,pc}=fleet();
      let decision;
      origin.offer("App",{...permission,private:"secret"},choice=>decision=choice);
      assert.doesNotMatch(JSON.stringify(queue),/secret/);
      drain();
      assert.deepEqual(rows.pc[0].permission,permission);
      pc.respond(rows.pc[0].ref,choice);
      drain();
      assert.equal(decision,choice);
      assert.deepEqual(rows.phone,[]);
    }
  }
});

test("interrupted replies and closures recover, stale offers expire and a returning device can review a live prompt",t=>{
  t.mock.timers.enable({apis:["Date"],now:1_800_000_000_000});
  const {rows,queue,drain,origin,pc,phone,bind}=fleet();
  const decisions=[];
  bind("origin","fleet",undefined,["pc"]);
  origin.offer("Camera",{kind:"camera",use:"capture"},c=>decisions.push(c));
  drain();
  assert.equal(rows.phone.length,0);
  phone.tick(true);
  drain();
  phone.respond(rows.phone[0].ref,"allow");
  queue.length=0;
  t.mock.timers.tick(5000);
  phone.tick();
  drain();
  assert.deepEqual(decisions,["allow"]);
  const close=origin.offer("Tasks",{kind:"documents"},assert.fail);
  drain();
  close(); queue.length=0;
  assert.equal(rows.pc.length,1);
  origin.tick(); drain();
  assert.equal(rows.pc.length,0);
  origin.offer("Stopped",{kind:"documents"},assert.fail);
  drain();
  t.mock.timers.tick(17000);
  pc.tick();
  assert.equal(rows.pc.length,0);
  t.mock.timers.tick(60000);
  origin.tick(); drain();
  assert.deepEqual(rows.phone,[]);
});

test("malformed offers, oversized actions and forged third-party clears are ignored",()=>{
  const {rows,queue,drain,deliver,origin}=fleet();
  origin.offer("Editor",{kind:"agent",actions:["edit"]},assert.fail);
  const msg=queue[0];
  const alter=packet=>deliver({...msg,packet:{...msg.packet,...packet}});
  for (const permission of [null,{}, {kind:"feed",feed:"unknown"}, {kind:"agent",actions:Array(33).fill("edit")},
    {kind:"microphone",use:"background"}, {kind:"pin"}]) alter({permission});
  assert.equal(rows.phone.length,0);
  drain();
  deliver({...msg,from:"pc",packet:{...msg.packet,type:"close"}});
  assert.equal(rows.phone.length,1);
});

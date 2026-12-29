import { test } from "node:test";
import assert from "node:assert/strict";
import { historyItem, historyLimit, parseLimit, redact, content, defaults, incomingLines, ChatBursts, NoticeGate, notify, onNotice, preferences, incomingSupport } from "./notifications.ts";

const now = 1_800_000_000_000;
const message = { kind: "chat", thread: "fleet:studio", id: "one", sender: "Sam", text: "Still there?" };
const request = { kind: "request", id: "secret-id", sender: "Alex", control: true };
const line = { ...message, at: now, author: "them" };

const optedIn = { ...defaults, enabled:true };

test("App Library uses its own notification preference and redacts previews",()=>{
  const gate=new NoticeGate();
  const event={kind:"app",event:"request",id:"local-ref",sender:"Sky Club",name:"Crew Planner",version:"1.2"};
  assert.equal(preferences('{"chat":false}').apps,true);
  assert.equal(gate.accept({...event,id:"off"},{...defaults,apps:false},""),false);
  assert.ok(gate.accept(event,{...defaults,approvals:false,chat:false},""));
  assert.equal(gate.accept(event,defaults,""),false);
  const item=historyItem(event,77,now,true);
  assert.match(item.body,/Sky Club wants Crew Planner v1.2/);
  assert.equal(item.appRef,event.id);
  assert.deepEqual(redact(item),historyItem(event,77,now,false));
  assert.doesNotMatch(JSON.stringify(content(event,false)),/Sky Club|Crew Planner|local-ref/);
  assert.ok(gate.banner(event,optedIn,now));
  assert.equal(gate.banner({...event,event:"declined"},optedIn,now),false);
  assert.equal(content({...event,event:"updates",count:5},true).title,"5 app updates available");
  assert.equal(content({...event,event:"ready",approved:true},true).title,"App request approved");
});

test("a snapshot, a receipt and older synchronized history stay quiet", () => {
  const incoming = (lines, previous = [], changed = [line.thread]) =>
    incomingLines(lines, previous, new Set(changed), "me", new Set(["me","laptop"]), now);
  assert.deepEqual(incoming([line], [], []), []);
  assert.deepEqual(incoming([line], [line]), []);
  assert.deepEqual(incoming([{...line, at: now - 120001}]), []);
  assert.deepEqual(incoming([{...line, author: "me"}]), []);
  assert.deepEqual(incoming([{...line, author: "laptop"}]), []);
  assert.deepEqual(incoming([line]), [line]);
  const internal = {...line, author: "laptop", thread: "own"};
  assert.deepEqual(incoming([internal], [], ["own"]), [internal]);
});

test("only live incoming Support lines are eligible on each side", () => {
  assert.equal(incomingSupport("technician", true, true), false);
  assert.equal(incomingSupport("client", true, false), true);
  assert.equal(incomingSupport("client", false, true), false);
  assert.equal(incomingSupport("technician", false, true), true);
  assert.equal(incomingSupport("technician", false, false), false);
});

test("defaults, explicit opt-in, disabled categories and corrupt preferences", () => {
  assert.deepEqual(preferences(null), defaults);
  for (const raw of [null,"?",'{"enabled":"true"}','{"chat":false}','{"enabled":false}']) {
    assert.equal(preferences(raw).enabled, false);
  }
  assert.equal(preferences('{"enabled":true}').enabled, true);
  assert.equal(preferences('{"previews":"false"}').previews, true);
  assert.equal(new NoticeGate().accept(message,defaults,""), true);
  assert.equal(new NoticeGate().banner(message,defaults,now), false);
  for (const [event, category] of [[message,"chat"], [{...message,kind:"supportChat"},"supportChat"], [request,"approvals"]]) {
    const opts = preferences(JSON.stringify({ [category]: false }));
    assert.equal(new NoticeGate().accept(event, opts, ""), false);
    assert.equal(new NoticeGate().banner(event, {...defaults,enabled:false}, now), false);
  }
});

test("fleet request alerts respect approvals and never expose a name, code or ticket", () => {
  const event = {kind:"fleetRequest", id:"private-ticket", sender:"private-label", code:"private-code"};
  assert.equal(new NoticeGate().accept(event, {...defaults, approvals:false}, ""), false);
  const gate = new NoticeGate();
  assert.equal(gate.accept(event, defaults, ""), true);
  assert.equal(gate.accept(event, defaults, ""), false);
  const item = historyItem(event, 42, now, true);
  assert.match(item.body, /Sharing/);
  assert.doesNotMatch(JSON.stringify(item), /private-/);
});

test("no repeats after focus changes, and independent threads with the same ID still alert", () => {
  const gate = new NoticeGate();
  assert.equal(gate.accept(message, defaults, message.thread), false);
  assert.equal(gate.accept(message, defaults, ""), false);
  assert.equal(gate.accept({...message, thread:"room:two"}, defaults, message.thread), true);
  assert.equal(gate.accept(request, defaults, ""), true);
  assert.equal(gate.accept(request, defaults, ""), false);
  assert.equal(gate.accept({...request, kind:"approved"}, defaults, ""), true);
});

test("a chat burst cannot crowd out Support decisions", () => {
  const gate = new NoticeGate();
  const send = (id, at) => gate.banner({...message,id,thread:id},optedIn,at);
  for (let i = 0; i < 5; i++) assert.equal(send(String(i),now), true);
  assert.equal(send("six",now), false);
  assert.equal(gate.banner(request, optedIn, now), true);
  assert.equal(send("seven",now+10000), true);
});

test("preview and request payloads are bounded plain text with no consent data", () => {
  assert.deepEqual(content(message, defaults.previews), {title:"Sam",body:"Still there?"});
  assert.deepEqual(content({...message,context:"Studio"}, false), {title:"Sam · Studio",body:"New message"});
  assert.equal(content({...message,text:"hey\n\u202e  there"},true).body, "hey there");
  assert.equal(Array.from(content({...message,text:"👩".repeat(200)},true).body).length,180);
  assert.deepEqual(content({...request, verification_code:"123456"},true),
    {title:"Support request",body:"Alex wants to view and control this device. Review in AllMyStuff."});
  assert.doesNotMatch(content({...request, control:false}, true).body, /control/);
  assert.match(content({...request, kind:"declined"},true).body,/declined/);
});

test("without the main window listener no other webview dispatches alerts", () => {
  const seen = [];
  notify(request);
  const stop = onNotice(e => seen.push(e));
  notify(message);
  stop();
  notify(request);
  assert.deepEqual(seen, [message]);
});

test("positive whole-number limits are user controlled, including large archives", () => {
  assert.equal(historyLimit, 1000);
  assert.equal(parseLimit(" 1250000 "), 1250000);
  assert.equal(parseLimit("1"), 1);
  for (const invalid of [null, "", "-1", "0", "1.1", "23e4", "2MB", "9007199254740992"]) {
    assert.equal(parseLimit(invalid), null);
  }
});

test("local history is independent of banner delivery and excludes request credentials", () => {
  const gate = new NoticeGate();
  const prefs = { ...defaults, enabled:false };
  assert.equal(gate.accept(message, prefs, ""), true);
  assert.equal(gate.banner(message, prefs, now), false);
  const item = historyItem({...request, verification_code:"456789"}, 23, now, true);
  assert.doesNotMatch(JSON.stringify(item), /456789|secret-id/);
  assert.equal(redact(item), item);
  const line = historyItem(message, 24, now, true);
  assert.equal(redact(line).body, "New message");
  assert.equal(redact(line).thread, message.thread);
  assert.equal(line.read, 0);
});

test("exact arrivals survive a racing refresh and an unrelated newer preview", () => {
  const other={...line,id:"late",at:now-50};
  const mine={...line,id:"outgoing",author:"me"};
  const arrivals=[other,line,mine,{...line,id:"seen",seen:true},{...line,id:"gone",removed:true}];
  assert.deepEqual(incomingLines([mine],[line],new Set(),"me",new Set(),now,arrivals),[other,line]);
  assert.deepEqual(incomingLines([line],[],new Set([line.thread]),"me",new Set(),now,[line]),[line]);
});

test("a busy thread has a fixed deadline, separate history and a quiet interval", t=>{
  t.mock.timers.enable({apis:["setTimeout"]});
  const batches=new ChatBursts(), gate=new NoticeGate(), shown=[], history=[];
  let time=now;
  const add=id=>batches.add({...message,id},events=>events.forEach((e,i)=>{
    if(!gate.accept(e,defaults,""))return;
    history.push(e.id);
    if(i===events.length-1 && gate.banner(e,optedIn,time))shown.push(e.id);
  }));
  const tick=ms=>{time+=ms;t.mock.timers.tick(ms)};
  add("1");tick(800);add("2");add("2");tick(100);
  assert.deepEqual(shown,["2"]);
  add("3");tick(1100);add("4");tick(1100);
  assert.deepEqual(history,["1","2","3","4"]);
  assert.deepEqual(shown,["2"]);
  assert.ok(gate.banner({...message,thread:"other"},optedIn,time));
  assert.ok(gate.banner(request,optedIn,time));
  tick(15000);add("5");tick(900);
  assert.deepEqual(shown,["2","5"]);
  add("6");batches.clear();tick(1000);
  assert.equal(history.length,5);
});


import { readAlerts } from "./notifications.ts";
import { ChatActivity, chatIdleMs } from "./chat-activity.ts";

test("a focused chat expires on idle, resumes only on real input and never arms in the background", t=>{
  t.mock.timers.enable({apis:["Date","setTimeout"],now});
  const events=new Map();
  const target={
    addEventListener:(type,fn)=>events.set(type,fn),
    removeEventListener:(type,fn)=>{if(events.get(type)===fn)events.delete(type);},
    hidden:false,hasFocus:()=>true
  };
  globalThis.window=globalThis.document=target;
  t.after(()=>{delete globalThis.window; delete globalThis.document;});
  const activity=new ChatActivity(), states=[];
  const stop=activity.watch(value=>states.push(value));
  const emit=(type,override={})=>events.get(type)?.({type,isTrusted:true,...override});
  assert.equal(activity.current(),false);
  emit("focus");emit("pointermove");emit("keydown",{isTrusted:false});
  assert.equal(activity.current(),false);
  emit("pointerdown");
  t.mock.timers.tick(chatIdleMs-1);emit("wheel");t.mock.timers.tick(1);
  assert.equal(activity.current(),true);
  t.mock.timers.tick(chatIdleMs-1);
  assert.deepEqual(states,[true,false]);
  const gate=new NoticeGate();
  assert.ok(gate.accept(message,defaults,activity.current()?message.thread:""));
  emit("keydown");assert.equal(activity.current(),true);
  emit("blur");emit("focus");assert.equal(activity.current(),false);
  target.hidden=true;emit("touchstart");assert.equal(activity.current(),false);
  target.hidden=false;emit("touchstart");assert.equal(activity.current(),true);
  // Simulate waking before the timer queue is serviced.
  t.mock.timers.setTime(Date.now()+chatIdleMs);
  assert.equal(activity.current(),false);
  emit("pagehide");assert.equal(activity.current(),false);
  stop();assert.equal(events.size,0);
});

test("fleet reads match exact local alerts, even with a new unread or a redacted preview",()=>{
  const first=redact(historyItem(message,1,now,true));
  const second=historyItem({...message,id:"two"},2,now,false);
  const legacy={...first,id:3,messageId:undefined};
  const rows=[first,second,legacy,historyItem(request,4,now,true),
    {...first,id:5,thread:"unrelated"},{...first,id:6,read:1}];
  const counts=new Map([[message.thread,1]]);
  assert.deepEqual(readAlerts(rows,counts,new Set(["one"])),[1]);
  counts.set(message.thread,0);
  assert.deepEqual(readAlerts(rows,counts,new Set(["one","two"])),[1,2,3]);
});

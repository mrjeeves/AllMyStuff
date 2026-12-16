import test from "node:test";
import assert from "node:assert/strict";
import { DeviceHistory, directoryNodes } from "./device-directory.ts";

const canon = id => id.replace(/-\w{5}$/, "");
const pc = { id:"peer-12345", label:"Studio", hostname:"HOST", version:"0.5.4", networks:["Home"],
  online:true, kind:"machine", owner:"secret", claimable:true, features:["files"], sites:[{port:55}],
  summary:{os:"Windows",product:"Model", storage:[{id:"volume"}]} };
const now = 1700000000000;
const kept = new Set();
function fixture() {
  const data = new Map();
  const writes = [];
  const storage = { getItem:key => data.get(key), setItem:(key,v) => {data.set(key,v); writes.push(v);} };
  const history = new DeviceHistory();
  history.open("me", kept, now, storage);
  history.observe([["peer",pc]], kept, now);
  return { storage, writes, history };
}

test("device notes retain names through sparse reconnects, with bounded writes and no authority", () => {
  const {history,storage,writes} = fixture();
  const records = history.records;
  assert.equal(history.observe([["peer", pc]], kept, now+3000), records);
  assert.equal(history.observe([["peer",{id:pc.id,label:"peer",networks:[]}]],kept,now+6000), records);
  assert.equal(writes.length,1);
  assert.deepEqual(JSON.parse(writes[0]),[{id:"peer",label:"Studio",hostname:"HOST",os:"Windows",model:"Model",
    version:"0.5.4",networks:["Home"],seen:now}]);
  assert.equal(history.observe([],kept,now+600000).get("peer").seen,now);
  assert.equal(history.observe([["peer",{...pc,label:"Edit bay"}]],kept,now+600000).get("peer").label,"Edit bay");
  const reload = new DeviceHistory();
  assert.equal(reload.open("other",kept,now+600000,storage).size,0);
  assert.equal(reload.open("me",kept,now+600000,storage).get("peer").label,"Edit bay");
  reload.forget("peer");
  assert.equal(new DeviceHistory().open("me",kept,now+600000,storage).size,0);
});

test("automatic notes age out, manually saved devices survive, and corrupt storage is harmless", () => {
  const {storage,history} = fixture();
  const later = now+31*86400000;
  assert.equal(new DeviceHistory().open("me",kept,later,storage).size,0);
  const saved = new Set(["peer"]);
  assert.equal(new DeviceHistory().open("me",saved,later,storage).size,1);
  const devices = Array.from({length:300},(_,i) => [String(i),pc]);
  const notes = history.observe(devices,saved,later);
  assert.equal(notes.size,256);
  assert.ok(notes.has("peer"));
  assert.equal(new DeviceHistory().open("me",kept,later,{getItem:()=>"{"}).size,0);
});

test("roster, manual saves and a live display ID yield one row without reviving stale devices", () => {
  const {history} = fixture();
  const roster = [{device:"peer",label:"Studio"},{device:"away",label:"Laptop"}];
  const rows = directoryNodes([pc,{...pc,id:"peer",online:false}],roster,["peer","saved"],history.records,canon);
  assert.equal(rows.length,3);
  assert.equal(rows[0],pc);
  assert.equal(rows[1].label,"Laptop");
  assert.ok(rows.slice(1).every(r => !r.online && !r.app && !r.owner && !r.claimable && !r.features));
  assert.deepEqual(directoryNodes([],[],[],history.records,canon),[]);
  assert.equal(directoryNodes([],[],["peer"],history.records,canon)[0].label,"Studio");
});

test("public artwork follows the remembered name through restart until an explicit reset", () => {
  const {history,storage,writes} = fixture();
  const art = {icon:"tower",color:"#ab1234",trim:"#0f0f00"};
  history.updateProfile("peer","Studio","HOST",art);
  history.observe([["peer",pc]],kept,now+100);
  assert.equal(writes.length,2);
  const restarted = new DeviceHistory();
  assert.deepEqual(restarted.open("me",kept,now+200,storage).get("peer").art,art);
  restarted.observe([["peer",{...pc,art:null}]],kept,now+300);
  assert.equal(restarted.records.get("peer").art, undefined);
});

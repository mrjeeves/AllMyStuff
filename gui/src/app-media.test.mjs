import test from "node:test";
import assert from "node:assert/strict";
import { decision, isInput, mediaScope, remember, recording } from "./app-media.ts";

const install = {app:{id:"test.input",page:{html:"one"}},instance:"abc",source:"copy"};
const pin = {id:"apps",url:"https://example.test/store",key:"one"};
test("grants belong to a device, fleet, install, source, input and purpose", t => {
  const values = new Map();
  globalThis.localStorage = {getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
  globalThis.window = new EventTarget();
  t.after(()=>{delete globalThis.localStorage;delete globalThis.window;});
  const scope = mediaScope(install,"f","d",pin);
  const read = (s=scope) => decision(s,"microphone","live");
  assert.equal(read(),"ask");
  remember(scope,"microphone","live","allow");
  remember(scope,"camera","capture","block");
  assert.equal(read(),"allow");
  assert.equal(decision(scope,"camera","capture"),"block");
  assert.equal(decision(scope,"camera","live"),"ask");
  assert.equal(decision(scope,"microphone","capture"),"ask");
  for(const s of [mediaScope(install,"f","phone",pin), mediaScope(install,"other","d",pin),
    mediaScope({...install,instance:"new"},"f","d",pin),mediaScope(install,"f","d",{...pin,key:"other"}),
    mediaScope(install,"f","d"),mediaScope({...install,receivedFrom:"other"},"f","d")])
    assert.equal(read(s),"ask");
  const update = {...install,app:{...install.app,page:{html:"two"}}};
  assert.equal(read(mediaScope(update,"f","d",pin)),"allow");
  assert.notEqual(mediaScope(install,"f","d"),mediaScope(update,"f","d"));
  remember(scope,"microphone","live","ask");
  assert.equal(read(),"ask");
  assert.equal(values.size,1);
  for(const v of ["screen", "display", "__proto__", true, {}, null])assert.equal(isInput(v),false);
});
test("an unavailable preference store never grants or pretends to remember",()=>{
  assert.equal(decision("scope","camera","live"),"ask");
  assert.throws(()=>remember("scope","camera","live","allow"));
});
test("finished recordings preserve sample order, length and rate",async()=>{
  const blob = recording([Int16Array.of(-32768,0),Int16Array.of(32767)],24000);
  const v = new DataView(await blob.arrayBuffer());
  assert.equal(blob.type,"audio/wav");
  assert.equal(v.byteLength,50);
  assert.equal(v.getUint32(24,true),24000);
  assert.equal(v.getUint32(40,true),6);
  assert.equal(v.getInt16(44,true),-32768);
  assert.equal(v.getInt16(48,true),32767);
});

import assert from "node:assert/strict";
import test from "node:test";
import {widgetFile, imageRef, validJPEG, encodeJPEG, decodeJPEG, digest} from "./widget-file.ts";

const app={id:"example.scoreboard",version:"1.0.0",page:{bundle:{sha256:"a".repeat(64)}}};
const record={app,instance:"install",receivedFrom:"publisher"};
const slot=widgetFile("fleet","work",record);
test("A widget's file follows its installation and layout, without a device or app version in the path",()=>{
  assert.match(slot.path,/^Desktop\/Widget snapshots\/widget-example\.scoreboard-[a-f0-9]{32}\.jpg$/);
  assert.deepEqual(widgetFile("fleet","work",{...record,localId:"phone"}),slot);
  for(const changed of [
    widgetFile("fleet","",record),widgetFile("other","work",record),
    widgetFile("fleet","work",{...record,instance:"replacement"}),
    widgetFile("fleet","work",{...record,receivedFrom:"other"})
  ])assert.notEqual(changed.name,slot.name);
  const update=widgetFile("fleet","work",{...record,app:{...app,version:"1.1.0"}});
  assert.equal(update.path,slot.path);
  assert.notEqual(update.revision,slot.revision);
  assert.ok(!widgetFile("a","b",{app:{id:"../../evil\\"}}).name.match(/[\\/]/));
});

test("Fleet references carry bounded metadata only",()=>{
  const ref={pin:"widget",at:Date.now(),sha256:"a".repeat(64),revision:slot.revision};
  assert.deepEqual(imageRef({...ref,path:"../../file",image:"private"}),ref);
  for(const bad of [{at:Infinity},{at:Date.now()+600000},{revision:""},{sha256:"bad"},{pin:""},{pin:"x".repeat(129)}])
    assert.equal(imageRef({...ref,...bad}),undefined);
});

test("Remote widget headers are checked for hash, size, JPEG markers and dimensions",()=>{
  const data=Uint8Array.from([255,216,255,192,0,11,8,0,64,1,224,1,1,17,0,255,217]);
  assert.ok(validJPEG(data,digest(data)));
  assert.deepEqual(decodeJPEG(encodeJPEG(data)),data);
  assert.throws(()=>decodeJPEG("https://example.org/"));
  assert.ok(!validJPEG(data,"a".repeat(64)));
  for(const bad of [data.with(10,225),data.with(8,0),data.with(3,218),data.slice(0,-1),data.with(5,254),new Uint8Array(120001)])
    assert.ok(!validJPEG(bad,digest(bad)));
});

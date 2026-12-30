import test from "node:test";
import assert from "node:assert/strict";
import {packAssets, unpack, hashBlob, checkPath, envelope, splitBundle, MiB} from "./app-bundle.ts";
import {bundleReader,cacheable} from "./bundle-reader.ts";

const file=(path,data)=>({path,file:new Blob([data])});
const page=file("index.html","<p>Hello</p>");
test("bundle launches reuse verified code without sharing mutable state or trusting new imports",async()=>{
  const read=bundleReader();
  const content=await packAssets([page,file("a.txt","hello")],MiB);
  const {ref,archive}=content;
  let reads=0;
  const stream=archive.stream.bind(archive);
  archive.stream=()=>{reads++;return stream();};
  const request={scope:"device/fleet",content,limit:MiB,mode:"cached"};
  const [a,b]=await Promise.all([read(request),read(request)]);
  a.assets.clear();
  assert.equal(await b.assets.get("a.txt").text(),"hello");
  assert.equal((await read(request)).html,"<p>Hello</p>");
  assert.equal(reads,1);
  await assert.rejects(read({...request,limit:1}),/App storage/);
  await read({...request,scope:"other"});
  assert.equal(reads,2);
  const changed=await packAssets([file("index.html","updated")],MiB);
  assert.equal((await read({...request,content:changed})).html,"updated");
  const bad={ref,archive:new Blob(["x",archive.slice(1)])};
  for(const mode of ["verify","download"]){
    await read(request);
    await assert.rejects(read({...request,content:bad,mode}),/checksum/);
  }
  await assert.rejects(read({...request,content:{archive,ref:{...ref,files:1}}}),/asset count/);
  const before=reads;
  await read({...request,mode:"verify"});
  await read(request);
  assert.equal(reads,before+1,"verified installer output is ready for the first launch");
  for(const scope of ["b","c","d"])await read({...request,scope});
  await read(request);
  assert.equal(reads,before+5,"oldest entry evicted");
  assert.equal(cacheable({ref:{...ref,unpacked:33*MiB}}),false);
});
test("bundle round-trips files above the old page limit and excludes assets from the descriptor",async()=>{
  const content=await packAssets([page,file("art/deck.bin",new Uint8Array(3*MiB))],4*MiB);
  assert.equal(content.ref.unpacked,3*MiB+12);
  const header=JSON.stringify({page:{html:"",bundle:content.ref}});
  const wire=envelope(header,content.archive);
  const {body,archive}=await splitBundle(wire);
  assert.equal(body,header);
  assert.ok(body.length<512);
  const {html,assets}=await unpack({ref:content.ref,archive},4*MiB);
  assert.equal(html,"<p>Hello</p>");
  assert.equal(assets.get("art/deck.bin").size,3*MiB);
  await assert.rejects(unpack(content,2*MiB),/App storage/);
  await assert.rejects(unpack({...content,archive:new Blob(["x",archive.slice(1)])},4*MiB),/checksum/);
  assert.equal(await splitBundle(new Blob(["{}"])),undefined);
});

test("check names, uniqueness and actual expansion even when the outer digest is valid",async()=>{
  for(const path of ["../env","a/.git/config","/etc/passwd","C:/file","a//b","x\\y",".env","%2e%2e/name"])
    assert.throws(()=>checkPath(path));
  await assert.rejects(packAssets([page,file("Index.HTML","")],MiB),/Duplicate/);
  await assert.rejects(packAssets([file("styles.css","")],MiB),/index.html/);
  const {archive,ref}=await packAssets([page],MiB);
  const len=new DataView(await archive.slice(0,4).arrayBuffer()).getUint32(0);
  const index=JSON.parse(await archive.slice(4,len+4).text());
  for(const row of [["index.html",1,index[0][2]],["../bad",12,index[0][2]]]){
    const bytes=new TextEncoder().encode(JSON.stringify([row]));
    const head=new DataView(new ArrayBuffer(4));
    head.setUint32(0,bytes.length);
    const forged=new Blob([head.buffer,bytes,archive.slice(len+4)]);
    await assert.rejects(unpack({archive:forged,ref:{...ref,bytes:forged.size,sha256:await hashBlob(forged)}},MiB),/expanded file size|relative asset names/);
  }
});

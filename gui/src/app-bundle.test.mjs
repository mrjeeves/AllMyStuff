import test from "node:test";
import assert from "node:assert/strict";
import {packAssets, unpack, hashBlob, checkPath, envelope, splitBundle, MiB} from "./app-bundle.ts";

const file=(path,data)=>({path,file:new Blob([data])});
const page=file("index.html","<p>Hello</p>");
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

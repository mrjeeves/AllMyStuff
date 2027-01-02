import {test} from "node:test";
import assert from "node:assert/strict";
import {exportLeaf,exportName,saveOnDesktop,batchFiles,documentFile,publishFile} from "./app-export.ts";

test("export suggestions keep the extension without path or device syntax",()=>{
  for(const input of ["/tmp/test","../secret","..","NUL.txt","\u202eexe","..\\Docs","CON","CON .pdf","LPT1","c:temp.txt"]){
    const out=exportLeaf(input);
    assert.notEqual(out,input);
    assert.doesNotMatch(out,/[/:\\\u202e]/);
  }
  assert.equal(exportName("exports/nested/Trip-1798861738874.pdf"),"Trip.pdf");
  assert.equal(exportLeaf("Spring garden · 21.docx"),"Spring garden · 21.docx");
  const long=exportLeaf("🥦".repeat(150)+".docx");
  assert.ok(Buffer.byteLength(long)<=240 && long.endsWith(".docx"));
});

test("desktop sends bounded blocks with the picker token, cancelling on invalidation",async t=>{
  const events=[];
  let active=true,interrupt=false;
  globalThis.window={__TAURI_INTERNALS__:{invoke:async(cmd,args,opts)=>{
    if(cmd==="choose_app_export")return "ticket";
    if(cmd==="append_app_export"){
      assert.equal(opts.headers["x-ams-export"],"ticket");
      events.push(args.length);
      if(interrupt)active=false;
      return;
    }
    assert.equal(cmd,"finish_app_export");
    events.push(args.commit);
    return "selected.pdf";
  }}};
  t.after(()=>delete globalThis.window);
  const run=()=>saveOnDesktop("PDF","test.pdf",new Blob([new Uint8Array(524292)]),()=>active);
  assert.equal(await run(),"selected.pdf");
  assert.deepEqual(events,[524288,4,true]);
  interrupt=true;events.length=0;
  assert.equal(await run(),null);
  assert.deepEqual(events,[524288,false]);
});

test("document identities follow the fleet copy and cannot name an arbitrary replacement",async()=>{
  const data=new Blob(["draft"]);
  const make=(id,key,name,prior)=>documentFile("Docs",id,key,name,data,prior);
  const doc=await make("one","1","../Plan.docx");
  assert.deepEqual(doc.folders,["Docs"]);
  assert.doesNotMatch(doc.name,/[\\/]/);
  const prior={name:doc.name,sha256:"1".repeat(64)};
  assert.equal((await make("one","1","Renamed.docx",prior)).name,doc.name);
  await assert.rejects(make("two","1","Plan.docx",prior));
  await assert.rejects(make("one","2","Plan.docx",prior));
  await assert.rejects(make("one","1","Plan.lnk"));
  await assert.rejects(make("one","1","Plan.docx",{...prior,name:"Existing.docx"}));
  await assert.rejects(make("one","1","Plan.docx",{...prior,sha256:"?"}));
});

test("automatic saves compare versions, reuse a path, and leave outside changes intact",async()=>{
  const entries=new Map(),writes=[];
  const web={index:entries,listed:path=>entries.has(path),publish:async(path,file,expected)=>{
    assert.equal(entries.get(path)?.sha256,expected);
    writes.push(path);
    const sha256=file==="directory"?null:Buffer.from(await crypto.subtle.digest("SHA-256",await file.arrayBuffer())).toString("hex");
    entries.set(path,{kind:file==="directory"?"directory":"file",sha256});
  }};
  const save=async(text,prior,valid=true)=>publishFile(web,await documentFile("Docs","app","abc","Trip.docx",new Blob([text]),prior),()=>valid);
  const first=await save("a");
  assert.deepEqual(await save("a"),first);
  const second=await save("b",first);
  assert.equal(first.name,second.name);
  assert.equal(writes.length,3);
  await assert.rejects(save("c",first),/changed/);
  await assert.rejects(save("c",second,false),/paused/);
  assert.equal(writes.length,3);
});

test("folder exports retain nested names and reject invalid batches before writing",()=>{
  const batch=(...paths)=>batchFiles("Archive","Trip",paths.map(path=>({path,data:new Blob(["entry"])})));
  assert.deepEqual(batch("a/b/c.txt")[0].folders,["Archive","Trip","a","b"]);
  for(const bad of ["..","./a","a/b/../c","a//c","a\\b","NUL.txt","C:/x",".hidden",".","a/"]){
    assert.throws(()=>batch(bad));
  }
  assert.throws(()=>batch("one.txt","ONE.TXT"));
  assert.throws(()=>batch(...Array.from({length:129},(_,i)=>i+".txt")));
});

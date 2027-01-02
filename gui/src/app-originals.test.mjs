import {test} from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {fleetIndex} from "./browser/browser-ledger.ts";
import {importOriginal,locate,openOriginal,original,validSource} from "./app-export.ts";

const ok=()=>true;
const hash=data=>createHash("sha256").update(data).digest("hex");
function host(){
  let counter=0;
  const rows=new Map();
  function set(path,data){
    const file=data!==null;
    rows.set(path,{operation:"op"+ ++counter,version:{counter,actor:"device"},path,
      kind:file?"file":"directory",tombstone:false,sha256:file?hash(data):null,
      size:file?data.length:0,body:data});
  }
  const web={
    get index(){return fleetIndex([...rows.values()])},
    listed:path=>rows.has(path),
    async publish(path,file){
      assert.ok(!rows.has(path),"never replace an original");
      set(path,file==="directory"?null:await file.text());
    },
    read:async head=>new Blob([rows.get(head.path).body])
  };
  return {web,rows,set,search:async(q,cursor)=>web.index.search(q,cursor)};
}

test("one visible original across apps, move, rename, safe replacement and collision",async()=>{
  const {web,rows,set,search}=host();
  const add=(app,data)=>importOriginal(web,search,app,app,"Memo.wav",new Blob([data],{type:"audio/wav"}),ok);
  const a=await add("Recorder","abc");
  assert.equal(a.path,"Desktop/Recorder/Memo.wav");
  const b=await add("Player","abc");
  assert.equal(b.path,a.path);
  assert.equal(rows.size,2);
  assert.throws(()=>original(b,"Recorder"));
  const collision=await add("Recorder","def");
  assert.equal(collision.path,"Desktop/Recorder/Memo (2).wav");
  assert.equal(rows.get(a.path).body,"abc");
  rows.delete(a.path);
  set("Desktop/Music/New name.wav","abc");
  const got=await openOriginal(web,search,b,ok);
  assert.equal(got.path,"Desktop/Music/New name.wav");
  assert.equal(got.blob.type,"audio/wav");
  assert.equal(await got.blob.text(),"abc");
  set(got.path,"xyz");
  await assert.rejects(openOriginal(web,search,b,ok),/unavailable/);
  set(b.path,"abc");
  web.read=async()=>new Blob(["xyz"]);
  await assert.rejects(openOriginal(web,search,b,ok),/unavailable/);
});

test("picking among identical originals keeps the exact file chosen",async()=>{
  const {web,rows,set,search}=host();
  const first="Desktop/Player/Track.wav",selected="Desktop/Studio/Track.wav";
  set(first,"take");
  set(selected,"take");
  const choice={owner:"app",path:selected,sha256:hash("take"),size:4,type:""};
  const ref=await importOriginal(web,search,"Player","app","Track.wav",new Blob(["take"]),ok,choice);
  assert.equal(ref.path,selected);
  assert.equal(rows.size,2);
});

test("validate path, current publisher, size, grant and digest before returning bytes",async()=>{
  const {web,rows,search}=host();
  for(const path of ["Desktop/../a","Desktop/App/.hidden","Desktop/x:y","Desktop/f/CON","D:/Home","Desktop//a"])
    assert.equal(validSource(path),false);
  for(const name of ["Launch.cmd","Target.lnk","Code.exe"])
    await assert.rejects(importOriginal(web,search,"Player","app",name,new Blob(["test"]),ok));
  await assert.rejects(importOriginal(web,search,"Player","app","Sample.wav",new Blob(["test"]),()=>false));
  assert.equal(rows.size,0);
  const file={path:"Desktop/Works/Test.wav",size:4,type:"audio/wav",owner:"x",sha256:hash("abcd")};
  for(const bad of [{path:"Desktop/../secret"},{owner:"y"},{size:Infinity},{sha256:"ab"}])
    assert.throws(()=>original({...file,...bad},"x"));
  let calls=0;
  const found=await locate(file,async(q,cursor)=>{
    assert.equal(q,"sha256:"+file.sha256);
    calls++;
    return cursor?{entries:[{...file,kind:"file"}]}:
      {entries:[{...file,path:"Desktop/Other.wav",kind:"file"}],nextCursor:"next"};
  },ok);
  assert.equal(found,file.path);
  assert.equal(calls,2);
});

test("native reads are bounded, refuse tampering and close the reader on revocation",async t=>{
  const calls=[];
  const bytes=Buffer.alloc(1048577,1);
  const ref={path:"Desktop/Film.mp4",size:bytes.length,sha256:hash(bytes),type:"video/mp4",owner:"app"};
  let offset=0,deny=false,valid=true;
  globalThis.window={__TAURI_INTERNALS__:{invoke:async(cmd,args)=>{
    calls.push([cmd,args.cancel]);
    if(cmd==="open_app_source"){assert.equal(args.path,ref.path);offset=0;return "token"}
    assert.equal(cmd,"read_app_source");
    assert.equal(args.token,"token");
    if(args.cancel)return;
    const chunk=Uint8Array.from(bytes.subarray(offset,offset+1048576));
    offset+=chunk.length;
    if(deny)valid=false;
    return chunk.buffer;
  }}};
  t.after(()=>delete globalThis.window);
  const read=()=>openOriginal(undefined,async()=>({entries:[]}),ref,()=>valid);
  const result=await read();
  assert.equal(result.blob.size,bytes.length);
  assert.equal(calls.length,3);
  bytes[2]=5;
  await assert.rejects(read());
  deny=true;
  await assert.rejects(read());
  assert.equal(calls.at(-1)[1],true);
});

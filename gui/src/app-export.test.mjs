import {test} from "node:test";
import assert from "node:assert/strict";
import {exportLeaf,exportName,saveOnDesktop} from "./app-export.ts";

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

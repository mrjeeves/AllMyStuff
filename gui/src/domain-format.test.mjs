import assert from "node:assert/strict";
import test from "node:test";
import {b64,continuity,digest,libraryURL,signPage,validatePage,verifyPage} from "./domain-format.ts";

const url="https://allmystuff.works/libraries/featured.amslib";
const root={id:"featured",url,title:"Featured apps",page:"root",revision:3,
  expires:new Date(Date.now()+86400000).toISOString()};
async function publisher(){
  const keys=await crypto.subtle.generateKey("Ed25519",true,["sign","verify"]);
  const key=b64(new Uint8Array(await crypto.subtle.exportKey("raw",keys.publicKey)));
  return body=>signPage(body,keys.privateKey,key);
}
test("pin the signed bytes, origin, revision and key",async()=>{
  const sign=await publisher();
  const data=await sign(root),{pin}=await verifyPage(data,url);
  const other=await publisher();
  for(const next of [await other(root),await sign({...root,revision:2}),await sign({...root,title:"Conflict"})]){
    const parsed=await verifyPage(next,url);
    assert.throws(()=>continuity(pin,parsed.pin));
  }
  await assert.rejects(verifyPage(data,"https://example.org/featured.amslib"));
  data[data.length-2]^=1;
  await assert.rejects(verifyPage(data,url),/signature/);
});
test("a signed child must be the exact file referenced by its parent",async()=>{
  const sign=await publisher();
  const body={...root,page:"games",title:"Games"};
  const data=await sign(body);
  const card={id:"games",title:"Games",href:"games.amslib",bytes:data.length,sha256:await digest(data)};
  const page=await verifyPage(await sign({...root,categories:[card]}),url);
  assert.deepEqual((await verifyPage(data,url,page,card)).path,["games"]);
  await assert.rejects(verifyPage(await sign({...body,title:"Tools"}),url,page,card));
  await assert.rejects(verifyPage(data,url,{...page,path:["games"]},card));
});
test("catalogs contain public packages and constrained same-site addresses",()=>{
  for(const href of ["http://example.com/a","https://127.0.0.1/a","https://ams.local/a",
    "https://[::1]/a","https://example.com:444/a","https://u:p@example.com/a",
    "https://a.test/a","https://example.com/a?arg","https://site.com/../a"])
    assert.throws(()=>libraryURL(href));
  for(const ref of ["../a","./%2e%2e/a","//other.site/a","/a#b"])assert.throws(()=>libraryURL(ref,url));
  const app={id:"games.sunwake",version:"2.49.10",name:"Sunwake",tags:[],visibility:"public",
    package:{href:"./game.amsapp",bytes:3049900,sha256:"f".repeat(64)}};
  validatePage({...root,apps:[app]});
  const packageOf=bytes=>({...root,apps:[{...app,package:{...app.package,bytes}}]});
  validatePage(packageOf(2**31+1));
  assert.throws(()=>validatePage(packageOf(8*2**30+1)));
  for(const patch of [{visibility:"requestable"},{visibility:"private"},{id:"..bad"},{css:"*{}"},{name:"a\u202eb"}])
    assert.throws(()=>validatePage({...root,apps:[{...app,...patch}]}));
  assert.throws(()=>validatePage({...root,apps:[app,app]}));
  assert.throws(()=>validatePage({...root,expires:"2020-01-01"}));
});

test("a library icon is signed, bounded, and belongs only to the root",async()=>{
  const sign=await publisher();
  const bytes=await sign({...root,icon:"game:lagoon"});
  const verified=await verifyPage(bytes,url);
  assert.equal(verified.body.icon,"game:lagoon");
  assert.equal("icon" in verified.pin,false);
  const changed=new TextEncoder().encode(new TextDecoder().decode(bytes).replace("game:lagoon","game:orchid"));
  await assert.rejects(verifyPage(changed,url),/signature/);
  assert.throws(()=>validatePage({...root,page:"games",icon:"game:lagoon"}));
  for(const icon of [null,{}, "file:///logo.png","https://example.org/logo.png","data:image/svg+xml,<svg/>",
    "data:image/png;base64,QQ==","game:unknown","data:image/png;base64,"+"A".repeat(66000)])
    assert.throws(()=>validatePage({...root,icon}));
});

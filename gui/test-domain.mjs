// Run from gui with two real releases, oldest first. The publisher, staged
// downloads and demo profiles are local. No requests reach the fleet or site.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createServer} from "vite";
import {chromium} from "playwright-core";
const [previous,current]=process.argv.slice(2);
if(!previous||!current)throw Error("Pass two Sunwake.amsapp releases.");
const server=await createServer({optimizeDeps:{entries:["index.html"]},server:{host:"127.0.0.1",port:0,watch:null,hmr:false}});
await server.listen();
const base=server.resolvedUrls.local[0], url="https://allmystuff.works/libraries/featured.amslib";
const browser=await chromium.launch({channel:"chrome"});
try {
  const {newPublisher,publish}=await server.ssrLoadModule("/src/domain-publisher.ts");
  const key=await newPublisher(),releases=[];
  for(const name of [previous,current]) {
    const recipe={id:"featured",title:"Featured apps",url,expires:new Date(Date.now()+86400000).toISOString(),
      revision:releases.length+1,categories:[{id:"games",title:"Games",apps:[name]}]};
    const {files}=await publish(recipe,key,async file=>new Blob([readFileSync(file)]));
    releases.push(files);
  }
  let index=0,offline=false;
  let hold;
  async function whilePaused(suffix,run){
    let resume;
    hold={suffix,wait:new Promise(done=>{resume=done;})};
    try{await run();}finally{hold=undefined;resume();}
  }
  const errors=[];
  const p=await browser.newPage({viewport:{width:990,height:850},reducedMotion:"reduce"});
  p.setDefaultTimeout(9000);
  p.on("pageerror",e=>{errors.push(e.message);console.error(e.message)});
  await p.route("**/*",async route=>{
    const href=route.request().url();
    if(href.startsWith("https://allmystuff.works/libraries/")){
      if(offline)return route.abort();
      if(hold && href.endsWith(hold.suffix))await hold.wait;
      const file=releases[index].get(href.split("/").pop());
      return route.fulfill({status:file?200:404,headers:{"access-control-allow-origin":"*"},body:file?Buffer.from(await file.arrayBuffer()):""});
    }
    if(!href.startsWith(base))return route.abort();
    if(href.includes("/src/app-library.svelte.ts")){
      const response=await route.fetch();
      const probe="const originalConnect=AppLibrary.prototype.connect;AppLibrary.prototype.connect=function(...args){window.testLibrary=this;return originalConnect.apply(this,args)}";
      return route.fulfill({response,body:await response.text()+"\n"+probe});
    }
    return route.continue();
  });
  const button=(loc,name)=>loc.getByRole("button",{name,exact:true}).first();
  const pane=p.getByRole("region",{name:"App Library",exact:true});
  const domain=p.getByRole("region",{name:"Domain library",exact:true});
  const dialog=p.locator("dialog[open]").last();
  const receipt=()=>p.evaluate(async()=>{
    const {sourceOf}=await import("/src/domain-library.ts");
    const l=window.testLibrary, a=l.installed.filter(r=>r.app.id==="games.sunwake");
    return {ids:a.map(r=>r.instance),site:sourceOf(l,a[0])?.pin.url,version:a[0].app.version};
  });
  try {
    await p.goto(base,{waitUntil:"commit"});
    await p.waitForFunction(()=>window.testLibrary?.ready,null,{timeout:60000});
    await button(p.locator(".pages"),"App Library").click();
    await pane.waitFor();
    const addLibrary=pane.getByRole("button",{name:/Add library/});
    const addCard=addLibrary.filter({hasText:".amslib"});
    await addCard.waitFor();
    assert.equal(await addLibrary.count(),1);
    await addCard.click();
    await domain.getByPlaceholder("https://example.org/apps.amslib").fill(url);
    await button(domain,"Preview").click();
    await button(domain,"Add library").click();
    await pane.getByText("Library added.",{exact:false}).waitFor();
    assert.equal(await p.evaluate(()=>window.testLibrary.installed.some(i=>i.app.id==="games.sunwake")),false);
    await domain.getByText("Games ›").click();
    await button(domain,"Get").click();
    await button(dialog,"Install").click();
    await button(dialog,"Open").waitFor();
    await button(dialog,"Close").click();
    const first=await receipt();assert.equal(first.site,url);assert.equal(first.ids.length,1);
    index=1;
    await p.setViewportSize({width:390,height:844});
    await domain.getByText("‹ Featured apps").click();
    await domain.getByText("‹ App Library").click();
    await addLibrary.waitFor();
    assert.equal(await addCard.count(),0);
    await pane.getByText("Featured apps",{exact:true}).first().click();
    await domain.getByText("Games ›").click();
    await button(domain,"Update").waitFor();
    await domain.getByText("‹ Featured apps").click();
    await domain.getByText("‹ App Library").click();
    offline=true;
    await pane.getByText("Featured apps",{exact:true}).first().click();
    await domain.getByText("Games ›").click();
    await domain.getByText("Offline · Last checked",{exact:false}).waitFor();
    assert(await button(domain,"Update").isDisabled());
    offline=false;
    await domain.getByText("‹ Featured apps").click();
    await domain.getByText("‹ App Library").click();
    await pane.getByText("Featured apps",{exact:true}).first().click();
    await domain.getByText("Games ›").click();
    await button(domain,"Update").click();
    await button(dialog,"Update").click();await button(dialog,"Open").waitFor();
    const result=await receipt();
    assert.deepEqual(result.ids,first.ids);assert.equal(result.site,url);assert.notEqual(result.version,first.version);
    assert.equal(await p.locator('iframe[title="Sunwake"]').count(),0);
    await button(dialog,"Close").click();
    await button(domain,"Remove library").click();
    await button(domain,"Confirm removal").click();
    await p.waitForFunction(()=>window.testLibrary.domains.sites.length===0);
    await addCard.waitFor();
    assert.equal(await addLibrary.count(),1);
    assert.deepEqual(await receipt(),result);
    const cli=await p.evaluate(async url=>{
      const l=window.testLibrary,id="games.sunwake";
      const {domainCommand}=await import("/src/domain-commands.ts");
      const call=args=>domainCommand(l,args,()=>true);
      const confirm=async(action,args)=>{
        const plan=await call({action,...args,"dry-run":true});
        if(!plan.review)throw Error("Expected review.");
        return call({action,review:plan.review,yes:true});
      };
      await l.remove(id);
      const {library}=await confirm("add",{url});
      const {apps}=await call({action:"browse",library,path:"games"});
      if(apps[0].action!=="Get")throw Error("Expected Get.");
      const {request}=await confirm("get",{id,library,path:"games"});
      const before=await call({action:"install",request,"dry-run":true});
      const result=await call({action:"install",request,yes:true});
      await confirm("unfollow",{id});
      const stopped=await call({action:"domains"});
      await confirm("follow",{id});
      await confirm("remove-library",{library});
      const after=await call({action:"domains"});
      await l.remove(id);
      // A side-loaded copy has no trusted receipt. Require a full match and
      // an explicit review before assigning the site as its update source.
      const {fetchRoot,descend,fetchEntry,mayLink}=await import("/src/domain-library.ts");
      const page=(await descend(await fetchRoot(l,url),["games"])).at(-1);
      const raw=await fetchEntry({page,item:page.body.apps[0]});
      const manual=await l.install(raw);
      const current=l.installed.find(r=>r.app.id===id);
      let rejected=0;
      for(const other of [{...current,source:"own"},{...current,receivedFrom:"friend"},
        {...current,app:{...current.app,name:"Lookalike"}}]){
        try{mayLink(other,raw)}catch{rejected++}
      }
      await confirm("link",{id,url:apps[0].web});
      const linked=await call({action:"domains"});
      return [before.version,result.installed,stopped.copies[0].follow,after.sites.length,
        after.copies[0].follow,rejected,manual===linked.copies[0].instance];
    },url);
    assert.deepEqual(cli,[result.version,true,false,0,true,3,true]);
    // Leave the site for an independently supplied copy with the same ID, then
    // return through a signed listing. No new source can inherit a receipt.
    const other=await p.evaluate(async()=>{
      const {reviewSwitch}=await import("/src/library-switch.ts");
      const lib=window.testLibrary, old=lib.installed.find(r=>r.app.id==="games.sunwake");
      const review=reviewSwitch(lib,old,"Studio");
      const next={app:old.app,source:"copy",mode:old.mode,receivedFrom:"studio"};
      await lib.install(next,[],old,undefined,{...review,data:"keep"});
      return {instance:old.instance,receipt:lib.domains.receipts.has(old.app.id)};
    });
    assert.equal(other.receipt,false);
    await addCard.click();
    await domain.getByPlaceholder("https://example.org/apps.amslib").fill(url);
    await button(domain,"Preview").click();
    await domain.getByText("Games ›").click();
    await button(domain,"Add library").click();
    await button(domain,"Remove library").waitFor();
    await domain.getByText("Installed · Received copy",{exact:true}).waitFor();
    await whilePaused(".amsapp",async()=>{
      await button(domain,"Switch").click();
      await domain.locator('[aria-busy="true"] [data-activity="Downloading"]').waitFor();
    });
    const change=p.getByRole("dialog",{name:"Switch app source"});
    await change.getByText(/allmystuff.works · v/).waitFor();
    await button(change,"Switch & keep").click();
    await button(change,"Done").click();
    assert.deepEqual(await receipt(),{ids:[other.instance],version:result.version,site:url});
    await button(domain,"Open").waitFor();
    await whilePaused("featured.amslib",async()=>{
      await p.evaluate(async()=>{
        const {windowRefresh}=await import("/src/window-refresh.ts");
        window.refreshDone=windowRefresh.run();
      });
      await domain.locator('[data-activity="Checking"]').waitFor();
    });
    await p.evaluate(()=>window.refreshDone);
    await domain.getByRole("heading",{name:"Games",exact:true}).waitFor();
    await button(domain,"Open").waitFor();

    // A manually installed build with the same version but different contents
    // needs a switch review. Linking it as if the packages matched would be unsafe.
    const manual=await p.evaluate(async url=>{
      const lib=window.testLibrary;
      await lib.remove("games.sunwake");
      const {fetchRoot,descend,fetchEntry}=await import("/src/domain-library.ts");
      const page=(await descend(await fetchRoot(lib,url),["games"])).at(-1);
      const entry=await fetchEntry({page,item:page.body.apps[0]});
      return lib.install({...entry,app:{...entry.app,description:"Local draft"}});
    },url);
    await button(domain,"Review").click();
    assert(await change.getByRole("radio",{name:/Keep data/}).isChecked());
    await button(change,"Cancel").click();
    assert.deepEqual((await receipt()).ids,[manual]);
    assert.equal((await receipt()).site,undefined);
    await button(domain,"Review").click();
    await change.getByRole("radio",{name:/Clear data/}).check();
    await button(change,"Clear & switch").click();
    await button(change,"Done").click();
    const cleared=await receipt();
    assert.equal(cleared.site,url);
    assert.equal(cleared.version,result.version);
    assert.equal(cleared.ids.length,1);
    assert.notEqual(cleared.ids[0],manual);
    await button(domain,"Open").waitFor();
    assert.deepEqual(errors,[]);
    console.log("Passed: signed root, Games category, install, Back, phone-width update, offline cache, matching receipt, removal, CLI bridge, manual linking, conflicts, progress and fresh storage",first.version,result.version);
  }catch(e){console.error((await p.locator("body").innerText()).slice(-1100));throw e;}
}finally{await browser.close();await server.close();}

import type {AppLibrary} from "./app-library.svelte";
import { encoder, verifyPage, continuity } from "./domain-format";
import { planSharedUpdate, type Installation } from "./fleet-apps";
import { available, listingPath, fetchRoot, fetchEntry, intent, mayLink, pinKey, release, sourceOf, trust, updates, type Offer } from "./domain-library";
import { releaseLinks } from "./domain-publisher";

type Args={id?:string;action?:string;path?:string;library?:string;url?:string;file?:string;review?:string;
  request?:string;yes?:boolean;"stop-checks"?:boolean;"dry-run"?:boolean};
type Ticket={expires:number;scope:string;offer:Offer;entry:Installation;prior?:Installation};
const downloads=new Map<string,Ticket>();
const reviews=new Map<string,{expires:number;scope:string;plan:string;args:Args}>();
const deadline=()=>Date.now()+600000;
export async function domainCommand(library:AppLibrary, input:Args, active:()=>boolean){
  const scope=library.securityScope;
  const check=()=>{if(!active() || scope!==library.securityScope)throw Error("Unlock the same fleet and review again.");};
  for(const map of [downloads,reviews])for(const [key,r] of map)if(r.expires<Date.now()||scope!==r.scope)map.delete(key);
  const dry=!!input["dry-run"], saved=input.review?reviews.get(input.review):undefined;
  if(input.review && (!saved || saved.args.action!==input.action))throw Error("Review expired. Repeat --dry-run.");
  const req=saved?.args??input,action=req.action??"browse";
  function confirm(plan:object){
    check();
    if(dry){
      if(reviews.size>=128)reviews.delete(reviews.keys().next().value!);
      const review=crypto.randomUUID();
      reviews.set(review,{scope,expires:deadline(),plan:JSON.stringify(plan),args:req});
      return {...plan,review};
    }
    if(!input.yes || !saved || saved.plan!==JSON.stringify(plan))throw Error("Review the current source and version with --dry-run, then use --review TOKEN --yes.");
    reviews.delete(input.review!);
    return undefined;
  }
  const sites=library.domains.sites;
  if(action==="domains")return {sites:sites.map(p=>({...p,library:pinKey(p.url)})),
    copies:library.installed.flatMap(i=>{const r=sourceOf(library,i);return r?[{id:i.app.id,...r,library:pinKey(r.pin.url)}]:[]})};
  if(action==="updates"){
    const {offers,failures}=await updates(library);check();
    return {failures,offers:offers.filter(o=>!req.library||pinKey(o.page.pin.url)===req.library)
      .map(({item,page})=>({item,path:page.path,library:pinKey(page.pin.url),url:page.pin.url}))};
  }
  if(action==="install"){
    const token=req.request??"",job=downloads.get(token);
    if(!job || !token.startsWith("domain-"))throw Error("Choose a current domain download.");
    const {offer,entry,prior}=job;
    trust(library,offer.page.pin);
    const candidate=prior?planSharedUpdate(prior,entry):entry;
    library.planInstall(candidate,[],prior);
    const result={id:entry.app.id,version:entry.app.version,source:release(offer),previous:prior?.app.version,
      replacesEdits:!!prior?.customizedFrom,app:entry.app};
    if(dry)return result;
    if(!input.yes || Date.parse(offer.page.body.expires)<=Date.now())throw Error("Review a current release before installing with --yes.");
    const instance=await library.install(candidate,[],prior,release(offer));
    downloads.delete(token);
    return {...result,instance,installed:true};
  }
  const current=library.installed.find(r=>r.app.id===(req.id??(req.url?intent(req.url).id:undefined)));
  const receipt=current&&sourceOf(library,current);
  if(action==="follow"||action==="unfollow"){
    if(!current||!receipt)throw Error("Choose a website installation.");
    const source={...receipt,follow:action==="follow"};
    const plan=confirm({id:current.app.id,source});if(plan)return plan;
    await library.followSite(current,source);return {source};
  }
  const site=sites.find(s=>pinKey(s.url)===req.library);
  if(action==="remove-library"){
    if(!site)throw Error("Choose a saved library.");
    const stop=!!req["stop-checks"];
    const affected=library.installed.filter(r=>sourceOf(library,r)?.pin.url===site.url).map(r=>r.app.id);
    const plan=confirm({site,keepInstalled:true,keepUpdateChecks:!stop,affected});if(plan)return plan;
    await library.rememberSite(site,true,stop);return {removed:site.url};
  }
  const file=req.file?await verifyPage(encoder.encode(req.file)):undefined;
  const pin=file?.pin??site??(receipt && pinKey(receipt.pin.url)===req.library?receipt.pin:undefined);
  if(!req.url&&!pin)throw Error("Choose --url, --file or --library.");
  const target=intent(req.url??pin!.url);
  const root=await fetchRoot(library,target.url,pin);check();
  if(root.cachedAt && action!=="browse")throw Error("Reconnect and refresh the library.");
  if(file)continuity(file.pin,root.pin);
  if(action==="add"){
    if(dry || saved){
      const plan=confirm({pin:root.pin});if(plan)return plan;
    }
    await library.rememberSite(root.pin);return {library:pinKey(root.pin.url),pin:root.pin};
  }
  const requested=req.path?.split("/")??(target.id || target.path.length?target.path:receipt?.path??[]);
  const page=(await listingPath(root,requested,target.id,active)).at(-1)!;check();
  const path=page.path;
  const apps=page.body.apps?.filter(item=>!target.id || item.id===target.id);
  if(target.id && !apps?.length)throw Error("This app is no longer listed.");
  if(action==="browse")return {pin:page.pin,icon:root.body.icon,path,cachedAt:page.cachedAt,collections:page.body.categories,
    apps:apps?.map(item=>({...item,action:available(library,{item,page}),...releaseLinks(page.pin.url,path,item.id)}))};
  const item=apps?.find(a=>a.id===(req.id??target.id));
  if(!item||!["get","link"].includes(action))throw Error("Choose a listed app and category.");
  if(page.cachedAt)throw Error("Reconnect and refresh the library.");
  const offer={item,page},state=available(library,offer);
  if(action==="link"?state!=="Link":state!=="Get"&&state!=="Update")throw Error("No matching install or update from this source.");
  const plan=confirm({state,release:release(offer),id:item.id,instance:current?.instance});
  if(plan)return plan;
  const entry=await fetchEntry(offer);check();
  if(action==="link"&&current){
    mayLink(current,entry);
    await library.followSite(current,release(offer));
    return {linked:item.id};
  }
  if(downloads.size>=16)throw Error("Finish a pending download or wait for it to expire.");
  const request="domain-"+crypto.randomUUID();
  downloads.set(request,{entry,prior:current,offer,scope,expires:deadline()});
  return {request,state:"Ready",item};
}

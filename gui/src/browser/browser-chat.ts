import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { moveText, readMove, validTurnId } from "../game-turns";
import { ChatReadiness } from "./chat-readiness";
import { openChatKeys,type SecureChat } from "./browser-chat-keys";
import { continuation, followups } from "../chat-followups";
import { browserPush, securityPush } from "./browser-push.svelte";
import { attachmentTransfers,digest } from "./chat-transfer";
import type { ChatLine, PendingAttachment } from "../chat";
import { archive, isPublic, type Records, type Change } from "./browser-chat-db";
import type { RouteModule } from "./browser-route-transport";

export type Contact = { thread:string; name:string; owner?:boolean; online:boolean; insteadOf?:string };
export type ChatBook = { mesh_id?:string; space:string; inFleet:boolean; me:string; name:string; device:string; owner:boolean;
  peers:Record<string,Contact> };
type Evaluation = { helpers:string[]; line:ChatLine; recipients:string[]; allowed:boolean; saved:boolean };
type Wire = {type:"changes";changes:Change[]} | {type:"applied";ids:string[]} | { type:"identity"; updated:number; reveal:boolean } |
  { type:"lines"; lines:ChatLine[] } | { type:"saved"; ids:string[] };
type Input = { receipt?:boolean; after?:number;through?:number;arrivals?:string[]; device?:string;operation?:string;tab?:string; id?:string;ids?:string[];kind?:string;value?:string;query?:string;saved?:boolean;around?:string;file?:PendingAttachment;reply?:string;limit?:number|null; action:string; reads?:Record<string,number>; thread?:string; before?:number; reveal?:boolean };
export function nonce() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), v=>v.toString(16).padStart(2,"0")).join("");
}

export function createChat(core: RouteModule, deliver:(peer:string, thread:string, channel:string, payload:unknown)=>boolean,
  report:(error:unknown)=>void, attestChat:(author:string,signature:string)=>string|undefined) {
  const channel = core.browser_chat_channel();
  const changed = (thread?:string,arrivals?:string[]) =>
    window.dispatchEvent(new CustomEvent("allmystuff://chat-update", { detail:{thread,arrivals} }));
  const readiness = new ChatReadiness();
  const active = new Map<string,{timer?: ReturnType<typeof setTimeout>; busy:boolean; again:boolean; attempts:number}>();
  let book:ChatBook;
  let opened:Promise<SecureChat>|undefined;
  let keys:SecureChat|undefined;
  const intake=new Map<string,Promise<void>>();
  const pickups=new Map<string,{request:string;left:number}>();
  function secure(s:ChatBook){
    if(!keys || keys.space!==s.space)throw Error("Chat keys are unavailable.");
    return keys;
  }
  const context=(c:Change)=>c.kind+":"+c.target;
  let previous = "";
  function call<T = Evaluation>(scope:ChatBook, args:unknown):T {
    const value = JSON.parse(core.browser_chat(JSON.stringify({...scope,now:Date.now()}), JSON.stringify(args)));
    if (value?.error) throw Error(value.error);
    return value;
  }
  type Update={change:Change;recipients:string[]};
  function validateChange(scope:ChatBook,change:Change,peer?:string,known?:ChatLine["group"]) {
    return call<Update|null>(scope,{action:"change",change,peer,known});
  }
  // An edit has two signatures. One binds the action to the target.
  // The other lets a sibling forward the revised line without the old text.
  async function revision(db:Records,scope:ChatBook,c:Change,peer?:string){
    if(c.kind!=="edit" && c.kind!=="delete")return true;
    const row=await db.get(c.target);
    if(!row || row.author!==c.line.author || row.thread!==c.line.thread || row.attachment)return false;
    const line={...row,signature:c.revision,text:c.line.text};
    if(c.kind==="delete"){line.text="Message deleted";delete line.card;}
    if(peer)return !!c.revision && secure(scope).verify(scope,peer,line,row.group);
    c.revision=secure(scope).sign(scope,line).signature;
    return true;
  }
  async function local(db:Records,scope:ChatBook,thread:string,kind:string,value:string,target="",wake=new Set<string>()) {
    const group=isPublic(kind)?await db.group(thread):undefined;
    if(group && !await db.participates(thread,scope.me))throw Error("You left this group.");
    const change:Change={kind,target,line:{id:nonce(),thread,seq:0,at:0,author:scope.me,name:scope.name,text:value,group}};
    change.line.at=await db.stamp(change);
    const result=validateChange(scope,change);
    if(!result)throw Error("Invalid Chat action.");
    if(!await revision(db,scope,result.change))throw Error("Only the author can change this message.");
    result.change.line=secure(scope).sign(scope,result.change.line,context(result.change));
    const applied=await db.apply(result.change,result.recipients,scope.me);
    if(applied===null)throw Error("The message cannot be changed.");
    if(applied)for(const id of result.recipients)wake.add(id);
  }
  // Only an established conversation receives a write-only address. Neither
  // the fleet roster nor a bridge identifier travels with it.
  // Bind each short-lived address to the authenticated sender.
  function dropAddress(ticket:string,sender:string){
    const encode=new TextEncoder();
    const expires=Date.now()+72*3600000;
    const tag=hmac(sha256,encode.encode(ticket),encode.encode("ams.drop/v1/"+sender+"/"+expires));
    return expires+"."+btoa(String.fromCharCode(...tag)).replaceAll("+","-").replaceAll("/","_").replace(/=+$/,"");
  }
  const validAddress=(key:string)=>/^[0-9]{13}\.[A-Za-z0-9_-]{43}$/.test(key) && Number(key.slice(0,13))>Date.now();
  type Offer={to:string;manager:string;ticket:string;expires:number};
  const offerKey=(s:ChatBook)=>"ams.chat.offers/v1/"+s.space;
  function offers(s:ChatBook):Offer[]{
    try{
      const rows=JSON.parse(localStorage.getItem(offerKey(s))??"[]");
      return rows.filter((r:Offer)=>r.expires>Date.now() && validAddress(r.ticket)).slice(-128);
    }catch{return [];}
  }
  async function announce(s:ChatBook,peer:string){
    const addresses=browserPush.addressesForChat();
    if(!addresses.length || !valid(s,peer) || !keys?.pins.has(peer))return;
    const thread=s.peers[peer].thread;
    const known=thread==="own" || await archive(s.space,"readonly",async db=>
      !await db.blocked(thread) && (await db.history(thread)).some(l=>l.author===s.me && !l.deleted));
    if(!known || !valid(s,peer))return;
    for(const {manager,ticket} of addresses)if(manager!==peer && keys?.pins.has(manager))
      send(s,peer,{type:"push",action:"offer",request:nonce(),manager,key:dropAddress(ticket,peer)});
  }
  // Authorize a write-only mailbox for this game's fixed audience. The host's
  // personal delivery secret never leaves this device or enters the page app.
  function hostTable(s:ChatBook,line:ChatLine,recipients:string[]){
    const move=readMove(line.text);
    if(!move || line.attachment || line.card || line.reply || line.leave)return;
    if(line.group && move.seats && move.seats.rev!==line.group.policy?.rev)
      throw Error("The group changed. Start a new game.");
    const players=move.seats ? Math.max(...move.seats.order) : 2;
    if((move.number-1)%players!==0 || move.table || line.author!==s.me ||
        (line.group ? !move.seats : !line.thread.startsWith("fleet:")))return;
    const members=[...new Set(line.group?.members ?? [s.me,...recipients])].sort();
    if(members.length<2 || members.length>128)return;
    const routes=browserPush.addressesForChat().filter(r=>!members.includes(r.manager) && keys?.pins.has(r.manager))
      .slice(0,8).map(({manager:gateway,ticket})=>({gateway,
        key:dropAddress(ticket,"turn/"+move.game+"/"+members.join(","))}));
    if(!routes.length)return;
    const text=moveText({...move,table:{owner:s.me,members:line.group ? undefined : members,routes}});
    // Leave space for a full 4 KiB board on every subsequent turn.
    const bytes=(s:string)=>new TextEncoder().encode(s).length;
    if(bytes(text)-bytes(JSON.stringify(move.data))<=4000 && readMove(text))line.text=text;
  }

  function turnMail(line:ChatLine,gateway:string,recipient:string){
    const m=readMove(line.text);
    const table=m?.table;
    const members=line.group?.members ?? table?.members;
    const route=table?.routes.find(r=>r.gateway===gateway);
    if(!m || !table || !route || !members?.includes(table.owner) || !members.includes(line.author) ||
        !members.includes(recipient) || !line.signature || line.attachment || line.card || line.reply ||
        line.withdrawn || line.leave || (m.number===1 && line.author!==table.owner) ||
        (line.group ? !m.seats || m.seats.rev!==line.group.policy?.rev || table.members :
          m.seats || !line.thread.startsWith("fleet:")))return;
    return {game:m.game,owner:table.owner,key:route.key,members:[...members].sort()};
  }
  function sendTurn(s:ChatBook,row:ChatLine,to:string,gateway:string){
    if(!valid(s,gateway) || !keys?.pins.has(gateway) || !keys.pins.has(to) || row.author!==s.me ||
        gateway===to || row.deleted || row.removed || row.edited || Math.abs(row.at-Date.now())>72*3600000)return;
    const grant=turnMail(row,gateway,to);
    if(!grant || !validAddress(grant.key))return;
    const packet=secure(s).seal(to,"ams.turn/v1/"+grant.game,{type:"lines",lines:[row]});
    send(s,gateway,{type:"push",action:"turn-drop",request:row.id,manager:to,key:grant.key,
      value:JSON.stringify({game:grant.game,owner:grant.owner,members:grant.members,packet})});
  }
  // Only remember gateway IDs for retry. A reconnect re-reads the ordinary
  // pending queue, including current blocks and membership, before forwarding.
  const retryKey=(s:ChatBook)=>"ams.turn.retry/"+s.space;
  function retryList(s:ChatBook):string[]{
    try{const list=JSON.parse(localStorage.getItem(retryKey(s))??"[]");return Array.isArray(list)?list.slice(-32):[];}
    catch{return [];}
  }
  function dispatchTurns(s:ChatBook,line:ChatLine,recipients:string[]){
    const table=readMove(line.text)?.table;
    if(!table)return;
    const targets=table.routes.map(r=>r.gateway);
    try{localStorage.setItem(retryKey(s),JSON.stringify([...new Set([...retryList(s),...targets])].slice(-32)));}catch{}
    for(const gateway of targets)for(const to of recipients)sendTurn(s,line,to,gateway);
  }
  async function retryTurns(s:ChatBook,gateway:string){
    if(!retryList(s).includes(gateway))return;
    await archive(s.space,"readonly",async db=>{
      for(const to of Object.keys(s.peers)){
        if(!valid(s,gateway) || !keys?.pins.has(to))continue;
        const pending=await db.page(to,async row=>{
          if(row.author!==s.me || !turnMail(row,gateway,to) || await db.blocked(row.thread) ||
             (row.group && !await db.active(to,s.me,row,home(s,to))))return;
          const result=call(s,{action:"pending",line:row});
          return result.recipients.includes(to)?result.line:undefined;
        });
        for(const row of pending)sendTurn(s,row,to,gateway);
      }
    });
  }
  function resumeTurns(s:ChatBook,peer:string){
    if(s.peers[peer].thread==="own")return;
    send(s,peer,{type:"push",request:nonce(),action:"turn-next"});
    void retryTurns(s,peer).catch(report);
  }
  const deferred=new Set<string>();
  function fallback(s:ChatBook,to:string){
    const id=s.space+"/"+to;
    if(deferred.has(id) || !keys?.pins.has(to) || !offers(s).some(r=>r.to===to && valid(s,r.manager)))return;
    deferred.add(id);
    setTimeout(()=>{deferred.delete(id);void forward(s,to).catch(report);},2000);
  }
  async function forward(s:ChatBook,to:string){
    if(book.space!==s.space || !s.peers[to] || book.peers[to]?.thread!==s.peers[to].thread)return;
    const lines=await archive(s.space,"readonly",db=>db.page(to,async row=>{
      if(row.author!==s.me || !row.signature || row.withdrawn || row.removed || row.deleted ||
         row.group || row.attachment || row.thread!==s.peers[to].thread || await db.blocked(row.thread) ||
         Math.abs(row.at-Date.now())>72*3600000)return;
      const result=call(s,{action:"pending",line:row});
      return result.recipients.includes(to)?result.line:undefined;
    }));
    for(const row of lines){
      const value=JSON.stringify(secure(s).seal(to,"ams.delivery/direct/v1",{type:"lines",lines:[row]}));
      for(const offer of offers(s).filter(o=>o.to===to).slice(-8))
        send(s,offer.manager,{type:"push",request:nonce(),action:"drop",value,manager:to,key:offer.ticket});
    }
  }
  function wakePeers(scope:ChatBook,wake:Set<string>) {
    if(scope.space===book.space)for(const p of wake){flush(p);if(scope.peers[p])fallback(scope,p);}
  }
  function home(scope:ChatBook,peer:string){
    return peer===scope.me || scope.peers[peer]?.thread==="own";
  }
  async function update(scope:ChatBook,input:Input) {
    const {thread,kind,value}=input;
    if(!thread || !kind || kind==="delivered")throw Error("Invalid Chat operation.");
    const wake=new Set<string>();
    await archive(scope.space,"readwrite",async db=>{
      if(!await db.group(thread) && !call(scope,{action:"history",line:{id:nonce(),thread,at:0,name:"",author:scope.me,text:""}}).allowed)throw Error("Conversation unavailable.");
      const ids=kind==="read"?input.ids?.slice(0,120)??[]:[input.id??""];
      for(const id of ids){
        if(id){
          const row=await db.get(id);
          if(!row || row.thread!==thread || row.withdrawn)continue;
          if(kind==="read" && (row.seen || row.author===scope.me || (thread!=="own" && home(scope,row.author))))continue;
        }
        await local(db,scope,thread,kind,value??"1",id,wake);
      }
    });
    if(kind==="block") recheckRoutes();
    changed();wakePeers(scope,wake);
    return true;
  }
  function valid(scope:ChatBook,peer:string) {
    return book?.space===scope.space && !!book.peers[peer]?.online &&
      book.peers[peer].thread===scope.peers[peer]?.thread;
  }
  function send(scope:ChatBook, peer:string, wire:unknown) {
    if(!valid(scope,peer) || !keys?.pins.has(peer))return false;
    return deliver(peer,scope.peers[peer].thread,channel,(network:string)=>secure(scope).seal(peer,network,wire));
  }
  // One outstanding page per peer. New messages, receipts and peer events
  // wake delivery. Match the desktop's bounded backoff, with no idle scan.
  function flush(peer:string) {
    const scope = book;
    if (!valid(scope,peer)) return;
    if (!keys?.pins.has(peer)) {
      void ready(scope,peer).catch(report);
      return;
    }
    const job = active.get(peer) ?? {busy:false, again:false, attempts:0, timer:undefined};
    clearTimeout(job.timer);
    job.attempts=0;
    if (job.busy) { job.again=true; return; }
    active.set(peer,job);
    async function run() {
      if (active.get(peer)!==job) return;
      job.busy=true;
      let more=true;
      try {
        const route=scope.peers[peer].thread;
        if(route.startsWith("fleet:mesh:") && await archive(scope.space,"readonly",db=>db.blocked(route))){
          more=false;
          return;
        }
        const [page,changes] = await archive(scope.space,"readonly",db=>Promise.all([
          db.page(peer,async row=>{
            if(row.group && !await db.active(peer,scope.me,row,home(scope,peer)))return;
            const result=call(scope,{action:"pending",line:row});
            if(row.author===scope.me && (!row.signature || row.removed))
              result.line=secure(scope).sign(scope,result.line);
            const dest=scope.peers[peer].thread;
            if(!result.recipients.includes(peer)){
              // Only a signed origin can have queued an assisted delivery.
              if(dest==="own" || row.thread!==dest || row.group || row.withdrawn || row.deleted ||
                row.removed || row.delivered || !home(scope,row.author))return;
              if(dest.startsWith("fleet:mesh:")){
                const relay=row.signature && attestChat(row.author,row.signature);
                if(!relay)return;
                return {...result.line,relay};
              }
            }
            if(!row.group && row.author===scope.me && dest==="own" && !row.delivered &&
              !row.withdrawn && row.thread!=="own" && !row.deleted && !row.removed){
              const handoff=(await db.targets(row)).filter(id=>id===row.thread || scope.peers[id]?.thread===row.thread).slice(0,128);
              if(handoff.length)return {...result.line,handoff};
            }
            return result.line;
          }),
          db.changePage(peer,async c=>{
            if(!validateChange(scope,c)?.recipients.includes(peer))return false;
            if(c.line.group && !await db.active(peer,scope.me,c.line,home(scope,peer)))return false;
            if(c.line.author===scope.me && !c.line.signature){
              if(!await revision(db,scope,c))return false;
              c.line=secure(scope).sign(scope,c.line,context(c));
            }
            return true;
          }),
        ]));
        more=page.length>0 || changes.length>0;
        if(page.length)send(scope,peer,{type:"lines",lines:page});
        if(changes.length)send(scope,peer,{type:"changes",changes});
      } catch(e) { report(e); }
      finally {
        job.busy=false;
        if (active.get(peer)===job) {
          if (job.again) { job.again=false; flush(peer); }
          else if (more && job.attempts<3) job.timer=setTimeout(run,[2000,5000,15000][job.attempts++]);
          else active.delete(peer);
        }
      }
    }
    void run();
  }
  type Relay=ReturnType<typeof browserPush.mailboxes>[number];
  function pull(scope:ChatBook, route:Relay, ack?:string, left=64) {
    const {host,manager,bridge}=route;
    if (scope.peers[host]?.thread!=="own" || !keys?.pins.has(host) ||
        scope.peers[manager]?.thread==="own") return;
    const request=nonce();
    if(send(scope,manager,{type:"push",action:"pull",request,manager:host,bridge,value:ack})){
      if(left>0)pickups.set(bridge,{request,left});
      else pickups.delete(bridge);
    }
  }
  function collect(scope:ChatBook, peer?:string){
    for(const route of browserPush.mailboxes(peer))pull(scope,route);
  }
  function refreshManagers(){
    browserPush.onlineManagers(new Set(Object.keys(book.peers).filter(id=>book.peers[id].online &&
      book.peers[id].thread!=="own" && !!keys?.pins.has(id))));
  }
  browserPush.onRoutes=()=>{
    if(!book || !keys)return;
    refreshManagers();
    collect(book);
    for(const id of Object.keys(book.peers))void announce(book,id).catch(report);
  };
  async function ready(scope:ChatBook, peer:string, introduce=true) {
    await opened;
    if(!valid(scope,peer))return;
    const crypto=secure(scope);
    if(introduce && (!crypto.pins.has(peer) || scope.peers[peer].thread==="own")){
      readiness.request(peer,()=>{
        if(!valid(scope,peer) || keys!==crypto)return false;
        try {
          deliver(peer,scope.peers[peer].thread,channel,crypto.hello());
          return true;
        } catch(e){report(e);return false}
      });
    }
    if(!crypto.pins.has(peer))return;
    const thread=scope.peers[peer].thread;
    refreshManagers();
    void announce(scope,peer).catch(report);
    for(const row of offers(scope))if(row.manager===peer)fallback(scope,row.to);
    if(thread.startsWith("fleet:mesh:"))await archive(scope.space,"readwrite",db=>db.resolvePair(peer,thread));
    if (thread==="own") {
      browserPush.ready(peer);
      securityPush.ready(peer);
      const identity=await archive(scope.space,"readwrite",async db=>{
        await db.catchUp(peer);
        return db.setting();
      });
      if (scope.owner && identity.updated) send(scope,peer,{type:"identity",updated:identity.updated,reveal:identity.reveal});
    } else {collect(scope,peer);resumeTurns(scope,peer);}
    if (valid(scope,peer)) flush(peer);
  }
  function resume() {
    if(!book)return;
    recheckRoutes();
    // A hidden tab may have missed another tab's IndexedDB commit, too.
    changed();
    for(const [peer,r] of Object.entries(book.peers)){
      if(!r.online)continue;
      if(r.thread==="own")void ready(book,peer).catch(report);
      else {collect(book,peer);resumeTurns(book,peer);flush(peer);}
    }
  }
  let candidate:ChatBook|undefined;
  function recheckRoutes() {
    if(candidate && Object.values(candidate.peers).some(r=>r.insteadOf)) {
      previous="";
      reconcile({...candidate});
    }
  }
  function reconcile(next:ChatBook) {
    const key=JSON.stringify(next);
    if (key===previous && opened) return;
    previous=key;
    candidate=next;
    const replacements=Object.entries(next.peers).filter(([,r])=>r.insteadOf);
    if(!replacements.length) { applyBook(next); return; }
    // Don't let a delayed preference lookup resurrect a departed mesh or
    // let a blocked direct contact reappear on a second transport.
    if(book?.space!==next.space) applyBook({...next,peers:{}});
    void archive(next.space,"readonly",db=>db.preferences()).then(prefs=>{
      if(candidate!==next)return;
      const peers={...next.peers};
      for(const [id,r] of replacements) {
        if(prefs[r.insteadOf!]?.block==="1")
          peers[id]={thread:r.insteadOf!,name:r.name,online:false};
      }
      applyBook({...next,peers});
    }).catch(error=>{
      if(candidate===next){previous="";report(error);}
    });
  }
  function applyBook(next:ChatBook) {
    const prior=book;
    book=next;
    if(!opened || prior?.space!==next.space){
      keys=undefined;
      pickups.clear();
      const current=openChatKeys(next);
      opened=current;
      void current.then(k=>{if(opened===current)keys=k;},e=>{
        if(opened===current){opened=undefined;report(e)}
      });
    }
    refreshManagers();
    readiness.reconcile(peer=>prior?.space===next.space && !!next.peers[peer]?.online &&
      prior.peers[peer]?.thread===next.peers[peer].thread);
    const pending=new Set(active.keys());
    for(const job of active.values()) clearTimeout(job.timer);
    active.clear();
    const linksChanged = !prior || prior.space!==next.space ||
      Object.keys(next.peers).some(p=>next.peers[p].thread!==prior.peers[p]?.thread);
    for (const [peer,r] of Object.entries(next.peers)) {
      if(!r.online) continue;
      const joined=prior?.space!==next.space || !prior.peers[peer]?.online || prior.peers[peer].thread!==r.thread;
      if (joined || !keys) void ready(next,peer).catch(report);
      else if(linksChanged || pending.has(peer)) flush(peer);
    }
    changed();
  }
  async function receive(space:string,peer:string,thread:string,packet:unknown,network:string) {
    const crypto=await opened;
    const scope=book;
    if(!crypto || crypto.space!==space || scope?.space!==space || scope.peers[peer]?.thread!==thread) return;
    if(!packet || typeof packet!=="object" || !("type" in packet)) return;
    if(packet.type==="chat_key_v2" && "public" in packet && "reply" in packet && typeof packet.reply==="boolean"){
      const learned=await crypto.pin(peer,packet);
      if(book.space!==space || book.peers[peer]?.thread!==thread)return;
      if(!packet.reply)deliver(peer,thread,channel,crypto.hello(true));
      if(packet.reply)readiness.finish(peer);
      if(learned)changed();
      if(learned || !packet.reply)await ready(book,peer,false);
      return;
    }
    if(packet.type!=="sealed_v2" || !crypto.pins.has(peer))return;
    let payload=crypto.open(peer,network,packet);
    if (payload?.type==="app_catalog") {
      if (thread!=="own" && typeof payload.data==="string" && new TextEncoder().encode(payload.data).length<=65536)
        window.dispatchEvent(new CustomEvent("allmystuff://chat-library",{detail:{device:peer,thread,data:payload.data}}));
      return;
    }
    if (payload?.type==="game_handoff") {
      if (thread==="own" && typeof payload.data==="string" && /^[\x20-\x7e]{1,4096}$/.test(payload.data))
        window.dispatchEvent(new CustomEvent("allmystuff://game-handoff",{detail:{device:peer,thread,data:payload.data}}));
      return;
    }
    if (payload?.type==="play") {
      if (thread!=="own" && typeof payload.data==="string" && payload.data.length<=768)
        window.dispatchEvent(new CustomEvent("allmystuff://chat-play",{detail:{device:peer,thread,data:payload.data}}));
      return;
    }
    let collected:{route:Relay;token:string;left:number}|undefined;
    let turnAck:(()=>void)|undefined;
    if(payload?.type==="push" && payload.action==="turn-mail"){
      const gateway=peer, token=payload.key, game=payload.request;
      if(!validTurnId(token) || !validTurnId(game) || typeof payload.value!=="string" || payload.value.length>65536)return;
      turnAck=()=>{send(scope,gateway,{type:"push",action:"turn-next",request:nonce(),key:token});};
      try{
        const {origin,packet}=JSON.parse(payload.value);
        if(!crypto.pins.has(origin) || !scope.peers[origin])throw Error();
        payload=crypto.open(origin,"ams.turn/v1/"+game,packet);
        const line=payload?.lines?.[0];
        if(payload?.type!=="lines" || payload.lines.length!==1 || line?.author!==origin || line.handoff?.length ||
            line.relay || turnMail(line,gateway,scope.me)?.game!==game)throw Error();
        peer=origin;
        thread=scope.peers[peer].thread;
      }catch{turnAck();return;}
    }
    if(payload?.type==="push"){
      if(payload.action==="offer"){
        const manager=payload.manager,ticket=payload.key;
        if(typeof manager==="string" && /^[a-z2-7]{52}$/.test(manager) && manager!==peer && scope.peers[manager] &&
            typeof ticket==="string" && validAddress(ticket)){
          const rows=offers(scope).filter(r=>r.to!==peer || r.manager!==manager);
          rows.push({to:peer,manager,ticket,expires:Date.now()+72*3600000});
          try{localStorage.setItem(offerKey(scope),JSON.stringify(rows.slice(-128)));}catch{/* Direct delivery remains active. */}
        }
        return;
      }
      if(thread==="own"){browserPush.receive(peer,channel,payload);securityPush.receive(peer,channel,payload);return;}
      // The gateway can return ciphertext only. Authenticate the original
      // sender independently before applying normal Chat author checks.
      const route=browserPush.mailboxes(peer).find(r=>r.bridge===payload.bridge && r.host===payload.manager);
      const mailboxRequest=route && pickups.get(route.bridge);
      if (!route || payload.action!=="envelope" || payload.manager!==route.host ||
          payload.bridge!==route.bridge || !mailboxRequest ||
          mailboxRequest.request!==payload.request || typeof payload.key!=="string" ||
          !/^[a-f0-9]{32}$/.test(payload.key) || typeof payload.value!=="string" ||
          payload.value.length>65536 || scope.peers[route.host]?.thread!=="own" ||
          !crypto.pins.has(route.host)) return;
      const receipt={route,token:payload.key,left:mailboxRequest.left-1};
      pickups.delete(route.bridge);
      // A damaged or unknown sender cannot wedge the rest of this inbox.
      try{
        const inner=JSON.parse(payload.value);
        const direct=typeof inner?.origin==="string";
        peer=direct ? inner.origin : route.host;
        thread=scope.peers[peer]?.thread;
        if(!thread || !crypto.pins.has(peer))throw Error();
        payload=crypto.open(peer,direct?"ams.delivery/direct/v1":"ams.delivery/v1/"+route.bridge,
          direct?inner.packet:inner);
        if(payload?.type!=="lines" || !Array.isArray(payload.lines) || payload.lines.length!==1 ||
            !payload.lines[0]?.signature || payload.lines[0].withdrawn || payload.lines[0].handoff?.length ||
            (direct && (payload.lines[0].author!==peer || payload.lines[0].group || payload.lines[0].attachment)))throw Error();
        collected=receipt;
      }catch{
        pull(scope,route,receipt.token,receipt.left);
        return;
      }
    }
    const wire=call<Wire>(scope,{action:"wire",wire:payload});
    if(wire.type==="identity") {
      if(thread!=="own" || !scope.peers[peer].owner) return;
      await archive(scope.space,"readwrite",async db=>{
        const old=await db.setting();
        if (wire.updated>old.updated || wire.updated===old.updated && old.reveal && !wire.reveal)
          db.save({writer:peer,reveal:wire.reveal,updated:wire.updated});
      });
      changed();
    } else if(wire.type==="applied"){
      if(await archive(scope.space,"readwrite",db=>db.applied(peer,wire.ids)))flush(peer);
    } else if(wire.type==="changes"){
      const ids:string[]=[],wake=new Set<string>();
      let refresh=false;
      await archive(scope.space,"readwrite",async db=>{
        for(const c of wire.changes){
          const known=c.line.group?await db.group(c.line.thread):undefined;
          if(!crypto.verify(scope,peer,c.line,known,context(c)))continue;
          if(known && (!await db.participates(c.line.thread,scope.me) || !await db.participates(c.line.thread,c.line.author)))continue;
          const result=validateChange(scope,c,peer,known);
          if(!result || !await revision(db,scope,result.change,peer))continue;
          const applied=await db.apply(result.change,result.recipients,peer);
          if(applied===null)continue;
          if(applied){
            refresh=true;
            for(const id of result.recipients)if(id!==peer)wake.add(id);
          }
          ids.push(c.line.id);
        }
      });
      if(ids.length)send(scope,peer,{type:"applied",ids});
      if(refresh) {
        if(wire.changes.some(c=>c.kind==="block"))recheckRoutes();
        changed();
      }
      wakePeers(scope,wake);
    } else if(wire.type==="saved") {
      const wake=new Set<string>();
      const acknowledged=await archive(scope.space,"readwrite",async db=>{
        const rows=await db.acknowledge(peer,wire.ids);
        if(thread!=="own")for(const row of rows) {
          if(!row.group && row.thread===thread && home(scope,row.author) && !row.withdrawn)
            await local(db,scope,row.thread,"delivered",peer,row.id,wake);
        }
        return rows.length;
      });
      if(acknowledged){changed();flush(peer);wakePeers(scope,wake);}
    } else {
      const ids:string[]=[],forward=new Set<string>();
      const added:string[]=[];
      await archive(scope.space,"readwrite",async db=>{
        const prefs=await db.preferences();
        for(const line of wire.lines) {
          const known=line.group ? await db.group(line.thread) : undefined;
          if(!crypto.verify(scope,peer,line,known))continue;
          const policy=line.group?.policy;
          const notice=policy && policy.notice===line.id && policy.issuer===line.author;
          if(known && ((!notice && !await db.participates(line.thread,scope.me)) ||
            (known.policy?.signature===policy?.signature && !await db.participates(line.thread,line.author))))continue;
          const result=call<Evaluation|null>(scope,{action:"receive",line,peer,known});
          if(!result) continue;
          if(thread!=="own" && prefs[result.line.thread]?.block==="1"){ids.push(line.id);continue;}
          if(await db.add(result.line,result.recipients,peer)) {
            added.push(result.line.id);
            for(const other of result.recipients) if(other!==peer && other!==line.author) forward.add(other);
          }
          if(result.helpers.length){
            const saved=await db.get(line.id);
            if(saved && saved.author===peer && saved.thread===line.thread && !saved.group && !saved.withdrawn){
              const targets=new Set(result.helpers);
              if(targets.has(line.thread)){
                if(prefs[line.thread]?.block==="1"){ids.push(line.id);continue;}
                for(const [id,r] of Object.entries(scope.peers))if(r.thread===line.thread)targets.add(id);
              }
              await db.assist(saved,[...targets]);
              for(const id of targets)if(id!==line.thread)forward.add(id);
            }
          }
          ids.push(line.id);
        }
      });
      if(ids.length)send(scope,peer,{type:"saved",ids});
      // A well-formed copy that no longer passes local policy should not
      // obstruct the next one. Only the real Chat receipt settles the outbox.
      turnAck?.();
      if(collected)pull(scope,collected.route,collected.token,collected.left);
      if(scope.space===book.space && added.length)changed(undefined,added);
      wakePeers(scope,forward);
    }
  }
  // Match the node's presentation boundary. Keep signatures and policy
  // material in the archive and off the Svelte presentation path.
  function present(line:ChatLine){
    const {signature,...copy}=line;
    if(line.group?.policy)copy.group={...line.group,policy:{rev:line.group.policy.rev}};
    return copy;
  }
  async function action(input:Input) {
    const scope=book;
    if (!scope) throw Error("Chat is starting");
    await opened;
    if(scope.space!==book.space)throw Error("Your connections changed. Try again.");
    if(input.action==="app_catalog"){
      if(!input.device || !input.thread || input.thread==="own" ||
          scope.peers[input.device]?.thread!==input.thread || typeof input.value!=="string" ||
          !input.value || new TextEncoder().encode(input.value).length>65536) return false;
      return send(scope,input.device,{type:"app_catalog",data:input.value});
    }
    if(input.action==="game_handoff"){
      if(!input.device || input.thread!=="own" || scope.peers[input.device]?.thread!=="own" ||
          typeof input.value!=="string" || !/^[\x20-\x7e]{1,4096}$/.test(input.value)) return false;
      return send(scope,input.device,{type:"game_handoff",data:input.value});
    }
    if(input.action==="play"){
      if(!input.device || !input.thread || input.thread==="own" ||
          scope.peers[input.device]?.thread!==input.thread || typeof input.value!=="string" ||
          !input.value || input.value.length>768) return false;
      return send(scope,input.device,{type:"play",data:input.value});
    }
    if(input.action==="compare_keys" && input.device)return secure(scope).compare(scope,input.device);
    if(input.action==="change")return update(scope,input);
    if(input.action==="read_status") {
      const ids=input.ids??[];
      if(ids.length>256)throw Error("Invalid notification batch");
      return archive(scope.space,"readonly",async db=>{
        const rows=await Promise.all(ids.map(id=>db.get(id)));
        return rows.flatMap(row=>row?.seen || row?.deleted ? [row.id] : []);
      });
    }
    if(input.action==="read_window" && input.thread && input.through) {
      const {thread,through,after=0}=input;
      const excluded=new Set([scope.me]);
      if(thread!=="own")for(const id of Object.keys(scope.peers))if(home(scope,id))excluded.add(id);
      return archive(scope.space,"readonly",async db=>db.readWindow(thread,after,through,excluded));
    }
    if(input.action==="library" && input.thread && input.tab){
      const {thread,tab}=input;
      return archive(scope.space,"readonly",async db=>{
        if(!await db.group(thread) && !call(scope,{action:"history",line:{id:nonce(),thread,at:0,name:"",author:scope.me,text:""}}).allowed)throw Error("Conversation unavailable.");
        return (await db.library(thread,tab,input.before,input.after)).map(present);
      });
    }
    if(input.action==="group" && input.thread){
      const thread=input.thread;
      const peers=await archive(scope.space,"readwrite",async db=>{
        const known=await db.group(thread);
        if(!known || !await db.participates(thread,scope.me))throw Error("Group unavailable.");
        if(input.operation==="transfer" && (!input.device || !await db.participates(thread,input.device)))throw Error("Choose a participating device.");
        const line=secure(scope).manage(scope,{...input,known,nonce:nonce(),now:Date.now(),name:scope.name});
        const {recipients}=call(scope,{action:"pending",line});
        await db.add(line,recipients,scope.me);
        return recipients;
      });
      changed();wakePeers(scope,new Set(peers));
      return true;
    }
    if(input.action==="search")return archive(scope.space,"readonly",db=>db.search(input.query??"",!!input.saved,input.thread,input.before,
      row=>call(scope,{action:"history",line:row}).allowed));
    if(input.action==="attachment_space")return archive(scope.space,"readwrite",db=>db.storage(input.limit));
    if(input.action==="remove"){
      if(!input.id)throw Error("Choose an attachment.");
      const row=await archive(scope.space,"readonly",db=>db.get(input.id!));
      if(!row?.attachment || row.author!==scope.me || row.removed)throw Error("Cannot remove this attachment.");
      const {attachment,...line}=row;
      const result=call(scope,{action:"pending",line:{...line,id:nonce(),withdrawn:row.id,text:"Attachment removed",at:Date.now()}});
      result.line=secure(scope).sign(scope,result.line);
      await archive(scope.space,"readwrite",db=>db.add(result.line,result.recipients,scope.me));
      changed();
      wakePeers(scope,new Set(result.recipients));
      return true;
    }
    if (input.action==="identity") {
      if (!scope.owner || typeof input.reveal!=="boolean") throw Error("Only a fleet owner can change message identity");
      const reveal=input.reveal;
      const updated=await archive(scope.space,"readwrite",async db=>{
        const updated=Math.max(Date.now(),(await db.setting()).updated+1);
        db.save({updated,reveal,writer:scope.me});
        return updated;
      });
      for(const [peer,r] of Object.entries(scope.peers)) if(r.thread==="own")send(scope,peer,{type:"identity",reveal,updated});
      changed();
      return true;
    }
    if (input.action==="send") {
      if(input.thread==="own" && !scope.inFleet) throw Error("Start or join a fleet first.");
      const {file,...args}=input;
      const body=file?.photo?.bytes ?? file?.blob;
      if(file && !body)throw Error("Select the file again.");
      const attachment=body && file ? {
        name:file.name, size:body instanceof ArrayBuffer ? body.byteLength : body.size,
        sha256:await digest(body), preview:file.preview,
      }:undefined;
      const result=await archive(scope.space,"readwrite",async db=>{
        const known=input.thread?.startsWith("group:") ? await db.group(input.thread) : undefined;
        const pair=input.thread?.startsWith("fleet:mesh:") ? input.thread : undefined;
        const archived=!!pair && await db.archived(pair);
        if(pair && await db.blocked(pair))throw Error("Unblock this chat first.");
        const r=call(scope,{...args,archived,attachment,nonce:nonce(),known,device:scope.device,reveal:(await db.setting()).reveal});
        if(scope.space!==book.space)throw Error("Your connections changed. Try again.");
        if(input.reply){
          const original=await db.get(input.reply);
          if(!original || original.thread!==r.line.thread || original.deleted || original.withdrawn)throw Error("Message unavailable.");
        }
        if(known && !await db.participates(r.line.thread,scope.me))throw Error("You left this group.");
        if(known && !known.policy && known.host!==scope.me)throw Error("Ask the group owner to update this group.");
        // A voluntary departure is a signed event independent of policy
        // revision. Do not seal a move for a seat that is no longer active.
        if(known?.policy && readMove(r.line.text)?.seats){
          const active=await Promise.all(known.members.map(id=>db.participates(r.line.thread,id)));
          if(active.includes(false))throw Error("A player left. Update the group before playing.");
        }
        hostTable(scope,r.line,r.recipients);
        r.line=secure(scope).sign(scope,r.line,"",!!r.line.group && !known?.policy,known);
        if(body)await db.saveBody(r.line.id,body,file?.photo?.type);
        const viaFleet=pair && !r.line.group && !r.recipients.some(id=>scope.peers[id]?.thread===pair);
        await db.add(r.line,viaFleet ? [...r.recipients,pair] : r.recipients,scope.me);
        return r;
      });
      changed();
      wakePeers(scope,new Set(result.recipients));
      try{dispatchTurns(scope,result.line,result.recipients);}catch(e){report(e);}
      for(const peer of result.recipients)void announce(scope,peer).catch(report);
      return input.receipt && file ? {thread:result.line.thread,id:result.line.id} : result.line.thread;
    }
    return archive(scope.space,"readonly",async db=>{
      const {reveal}=await db.setting();
      if(input.action==="list") {
        const threads=new Set(["own",...Object.values(scope.peers).map(p=>p.thread)]);
        const visible=Object.entries(scope.peers).flatMap(([key,{thread,name,insteadOf}])=>{
          if(insteadOf) threads.add(insteadOf);
          return thread.startsWith("fleet:mesh:") ? [{key,thread,name,insteadOf}] : [];
        });
        const list=await db.list(input.reads ?? {},scope.me,Object.keys(scope.peers).filter(id=>scope.peers[id].thread==="own" && id!==scope.me));
        for(const l of list)if(l.group?.policy){
          l.group=await db.group(l.thread);
          l.inactive=!await db.participates(l.thread,scope.me);
        }
        const arrivals:Partial<ChatLine>[]=[];
        for(const id of input.arrivals?.slice(-128)??[]){
          const row=await db.get(id);
          if(!row || continuation(row) || row.seen || row.deleted || row.withdrawn || row.removed ||
            !call(scope,{action:"history",line:row}).allowed)continue;
          const {thread,author,name,device,text,at,group}=row;
          arrivals.push({id,thread,author,name,device,text:text.slice(0,400),at,
            group:group?{title:group.title,host:group.host,members:[]}:undefined});
        }
        return {readWindow:true,reveal,visible,arrivals,securePeers:Object.keys(scope.peers).filter(peer=>keys?.pins.has(peer)),preferences:await db.preferences(),lines:list.filter(l=>l.group || threads.has(l.thread) ||
          (l.thread.startsWith("fleet:mesh:") && call(scope,{action:"history",line:l}).allowed)).map(l=>{
            const row=present(l);
            if(!l.group && !threads.has(l.thread) && Object.values(scope.peers).some(p=>p.thread==="own"))
              return {...row,viaFleet:true};
            return row;
          })};
      }
      if(input.action!=="history" || !input.thread) throw Error("Unknown chat operation");
      const rows=await db.history(input.thread,input.before,input.around);
      const lines:ChatLine[]=[];
      for(const row of rows){
        const result=call(scope,{action:"history",line:row,receipts:row.receipts});
        if(!result.allowed)continue;
        const line={...result.line,seq:row.seq,removed:row.removed,bookmarked:row.bookmarked,seen:row.seen,
          deleted:row.deleted,edited:row.edited,reactions:row.reactions,
          replicated:!row.group && row.thread!=="own" && row.receipts.some(id=>scope.peers[id]?.thread==="own"),
          saved:result.saved || (row.delivered && home(scope,row.author))};
        if(row.reply){
          const prev=await db.get(row.reply);
          if(prev && prev.thread===row.thread && !prev.deleted && !prev.withdrawn)
            line.quote={name:prev.name,author:prev.author,text:prev.text.slice(0,180)};
        }
        if (!row.deleted && !row.withdrawn && !row.removed) Object.assign(line,followups(row,await db.replies(row)));
        if(row.group?.policy)line.inactive=!await db.participates(row.thread,scope.me);
        lines.push(present(line));
      }
      return {reveal,lines};
    });
  }
  const files=attachmentTransfers(()=>book,secure,(peer,name,data)=>{
    const r=book?.peers[peer];
    return !!r?.online && deliver(peer,r.thread,name,data);
  });
  return {action,reconcile,resume,channel,files,
    push(peer:string,name:string,data:unknown){
      return name===channel && book?.peers[peer]?.thread==="own" && send(book,peer,data);
    },
    receive(peer:string,thread:string,payload:unknown,network?:string) {
    if(!network || book?.peers[peer]?.thread!==thread)return;
    // Serialize the first encrypted page behind the durable key pin.
    const space=book.space;
    const next=(intake.get(peer)??Promise.resolve()).then(()=>receive(space,peer,thread,payload,network)).catch(report);
    intake.set(peer,next);
    void next.then(()=>{if(intake.get(peer)===next)intake.delete(peer)});
    return next;
  }};
}

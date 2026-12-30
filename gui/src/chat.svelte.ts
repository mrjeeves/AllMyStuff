import { wallpaperPreview } from "./wallpaper-feed";
import { untrack } from "svelte";
import { appCardPreview,readAppCard,privateCard } from "./fleet-apps";
import { turnPreview } from "./game-turns";
import { ChatActivity } from "./chat-activity";
import { app, canonicalNodeId } from "./store.svelte";
import { isAppNode } from "./types";
import { isMobile, isTauri } from "./tauri";
import { sendPhoneFile } from "./chat-upload";
import { shortcutPreview } from "./task-navigation";
import { chatDirectory, upgradeContacts, mergeHistory, unreadTotal, type ChatPrefs, type ResourceCard, type ChatHit, type ChatLine, type PendingAttachment, type Conversation, type MeshContact } from "./chat";
import { continuation } from "./chat-followups";
import { incomingLines, notify } from "./notifications";
import { sharingFleetHints } from "./device-shares";

import { browserCommand } from "./browser/browser-backend";
const connected = () => isTauri() || !!app.browserWorkspace;
type ChatUpdate = { thread?: string; arrivals?: string[] };
type Snapshot = { readWindow?:boolean; arrivals?:ChatLine[]; securePeers?:string[]; preferences?:Record<string,ChatPrefs>; lines:ChatLine[]; reveal:boolean; visible?:MeshContact[] };
async function request<T>(payload:Record<string, unknown>):Promise<T> {
  if (app.browserWorkspace) {
    const handler = browserCommand("chat_action");
    if (!handler) throw Error("Chat is starting");
    return await handler({payload}) as T;
  }
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>("chat_action", {payload});
}

class Inbox {
  // Bind temporary game participants over the existing pinned Chat path.
  // No message, local notification or history entry is produced.
  play(thread:string,device:string,value:string) {
    return request<boolean>({action:"play",thread,device,value});
  }
  handoff(device:string,value:string) {
    return request<boolean>({action:"game_handoff",thread:"own",device,value});
  }
  catalog(thread:string,device:string,value:string) {
    return request<boolean>({action:"app_catalog",thread,device,value});
  }
  securePeers = $state.raw<string[]>([]);
  encryptedChat = $state(false);
  visible = $state.raw<MeshContact[]>([]);
  latest = $state.raw<ChatLine[]>([]);
  reveal = $state(false);
  selected = $state("");
  messages = $state.raw<ChatLine[]>([]);
  error = $state("");
  hasOlder = $state(false);
  unread = $state<Record<string,number>>({});
  drafts = $state<Record<string,string>>({});
  // Session-only like text drafts. A trip to Files & Drives to make
  // room must not discard a pasted screenshot or a partial batch.
  attachments = $state<Record<string,PendingAttachment[]>>({});
  prefs = $state.raw<Record<string,ChatPrefs>>({});
  supportsChanges = $state(false);
  around = $state("");
  loading = $state(false);
  private timers = new Map<string,ReturnType<typeof setTimeout>>();
  private editing = new Set<string>();
  private demo:ChatLine[] = [];
  // Only sampled by event handlers. Making this reactive creates feedback
  // when the Chat view clears its reading marker during effect cleanup.
  reading = "";
  historyReady = $state(false);
  private activity = new ChatActivity();
  private activeSince = $state(0);
  attentive() { return this.activeSince!==0 && this.activity.current(); }
  readWindow = false;
  private committing = new Set<string>();
  private changed = new Map<string, number>();
  private arrivals = new Set<string>();
  private changeSeq = 0;
  private version = 0;
  // Incoming receipts refresh the newest page independently of a user's
  // request for older messages. A conversation change invalidates both.
  private view = 0;
  private earlier = 0;
  private account = $state("");
  private reads:Record<string,number> = {};
  // Earlier builds advanced local cursors before signing and skipped older
  // pages. Repair those gaps only when the person next views that chat.
  private confirmed:Record<string,number> = {};
  private refreshTimer:ReturnType<typeof setTimeout> | undefined;
  me = $derived(canonicalNodeId(app.localId));
  ownDevices = $derived(new Set([this.me,...(app.ownedFleet?.members ?? []).map(m=>canonicalNodeId(m.device))]));
  threads = $derived.by(() => {
    const candidates = app.catalog.nodes.filter(node =>
      node.online && isAppNode(node) && !app.isMyDevice(node.id) && !app.isKvm(node) &&
      !app.isCecOnlyNode(node) && !app.isCecCustomer(node.id)
    ).map(node => node.id);
    const legacy = upgradeContacts(candidates, app.deviceFleets, this.visible, canonicalNodeId);
    const rows = chatDirectory({
      me:this.me, mine:app.inFleet, name:app.fleetName, members:app.ownedFleet?.members ?? [],
      links:app.direct.links, canonical:canonicalNodeId, visible:this.visible, legacy,
      contact:(id,label)=>{
        const n=app.machineByAnyId(id);
        if (app.isKvm(n) || app.isCecCustomer(id) || (n && app.isCecOnlyNode(n))) return null;
        return {id,label:n?.label || label || id.slice(0,9),online:!!n?.online};
      },
    },this.latest);
    const hints=sharingFleetHints(rows.filter(r=>r.kind==="fleet").map(r=>({
      key:r.key,name:r.title,labels:r.peers.map(p=>p.label)
    })));
    for (const row of rows) if (!row.hint) row.hint=hints.get(row.key);
    for(const row of rows){
      const alias=this.prefs[row.key]?.alias;
      if(alias){row.hint=row.title;row.title=alias;}
    }
    return rows;
  });
  active = $derived(this.threads.find(t=>t.key===this.selected));
  total = $derived(unreadTotal(this.threads, this.unread));

  connect() {
    // Removing a focused iframe can fire window blur inside Svelte's render.
    // Clear attention immediately, independent of the block being removed.
    const stopActivity = this.activity.watch(active => untrack(() => {
      this.activeSince = active ? Date.now() : 0;
    }));
    let stop=false, unlisten:(()=>void) | undefined;
    const changed = (update?:ChatUpdate) => {
      if(update?.thread && !update.arrivals) this.changed.set(update.thread, ++this.changeSeq);
      for(const id of update?.arrivals ?? []) {
        this.arrivals.add(id);
        if(this.arrivals.size>128)this.arrivals.delete(this.arrivals.values().next().value!);
      }
      if(!this.refreshTimer) this.refreshTimer=setTimeout(()=>{
        this.refreshTimer=undefined;
        void this.refresh();
      },100);
    };
    if (app.browserWorkspace) {
      const browserUpdate = (event:Event) => {
        const detail=(event as CustomEvent<string|ChatUpdate>).detail;
        changed(typeof detail==="string" ? {thread:detail} : detail);
      };
      window.addEventListener("allmystuff://chat-update",browserUpdate);
      unlisten=()=>window.removeEventListener("allmystuff://chat-update",browserUpdate);
    } else if(isTauri()) void import("@tauri-apps/api/event").then(async ({listen})=>{
      unlisten=await listen<ChatUpdate>("allmystuff://chat-update",({payload})=>changed(payload));
      if(stop) unlisten();
    });
    return ()=>{stopActivity();stop=true; unlisten?.();clearTimeout(this.refreshTimer);};
  }

  private get accountKey() { return "ams.chat.read.v1."+this.me+"."+(app.fleetNetworkId??"solo"); }
  get readyForNavigation() { return this.account===this.accountKey; }

  async refresh() {
    if(isTauri() && (!app.backendConnected || this.me==="this")) return;
    const account=this.accountKey;
    if (this.account!==account) {
      if (this.account) {this.changed.clear();this.arrivals.clear();}
      this.account=account;
      this.reveal=false;
      this.version++;
      this.view++;this.earlier++;
      this.securePeers=[];this.encryptedChat=false;this.visible=[];this.latest=[];this.messages=[];this.selected="";
      for(const timer of this.timers.values())clearTimeout(timer);
      this.loading=false;this.timers.clear();this.editing.clear();this.prefs={};this.around="";
      this.drafts={};this.attachments={};this.unread={};
      try { this.reads=JSON.parse(localStorage.getItem(account)??"{}")??{}; }catch{this.reads={};}
      try { this.confirmed=JSON.parse(localStorage.getItem(account+".confirmed")??"{}")??{}; }catch{this.confirmed={};}
    }
    // Leave events received during this request for the next refresh.
    const changed = new Map(this.changed);
    const arrivals = [...this.arrivals];
    const n=++this.version;
    try {
      const result:Snapshot=connected()?await request<Snapshot>({action:"list",reads:{...this.reads},arrivals:arrivals.length ? arrivals : undefined}):{
        reveal:this.reveal, lines:[...new Map(this.demo.map(m=>[m.thread,m])).values()]
      };
      if(n!==this.version)return;
      for (const [thread, seq] of changed) {
        if (this.changed.get(thread) === seq) this.changed.delete(thread);
      }
      for(const id of arrivals)this.arrivals.delete(id);
      const incoming = incomingLines(result.lines, this.latest, new Set(changed.keys()), this.me, this.ownDevices, Date.now(),result.arrivals);
      this.loading=!!this.selected && !this.selected.startsWith("upgrade:");
      this.supportsChanges=!!result.preferences;
      this.readWindow=!!result.readWindow;
      this.prefs=result.preferences??{};
      for(const [id,settings] of Object.entries(this.prefs)){
        if(settings.draft!==undefined && !this.editing.has(id))this.drafts[id]=settings.draft;
      }
      this.securePeers=result.securePeers??[];
      this.encryptedChat=!!result.securePeers;
      this.visible=result.visible ?? [];
      this.latest=result.lines;
      this.reveal=result.reveal;
      this.error="";
      this.unread=Object.fromEntries(result.lines.map(m=>[m.thread,
        m.seq <= (this.reads[m.thread] ?? 0) ? 0 :
          m.unread ?? Number(m.author !== this.me && (m.thread === "own" || !this.ownDevices.has(m.author)))]));
      for(const [id,p] of Object.entries(this.prefs)){
        if(p.block==="1")this.unread[id]=0;
        else if(p.unread==="1")this.unread[id]=Math.max(1,this.unread[id]??0);
      }
      for (const line of incoming) {
        if(continuation(line) || this.quiet(line.thread) || line.seen || line.withdrawn || line.deleted)continue;
        const latest=line.group && this.latest.find(row=>row.id===line.id && row.thread===line.thread);
        if (!app.appWindow) notify({kind:"chat", id:line.id, thread:line.thread, text:turnPreview(latest?.text ?? line.text,this.ownDevices.has(line.author),latest?.group ?? line.group,this.ownDevices) ?? wallpaperPreview(line.text) ?? appCardPreview(line.text) ?? shortcutPreview(line.text) ?? line.text, at:line.at,
          sender:line.name + (line.device ? " · " + line.device : ""), context:line.group?.title});
      }
      if(this.selected) await this.load();
    }catch(e){if(n===this.version)this.error=String(e);}
  }

  quiet(key:string){
    const p=this.prefs[key];
    return p?.block==="1" || Number(p?.mute)>Date.now();
  }

  async change(thread:string,kind:string,value:string,id?:string,ids?:string[]){
    if(kind==="edit" && privateCard(value))throw Error("Use Share app to send a private invitation.");
    if(isTauri() && !this.encryptedChat)throw Error("Update the AMS node to sync encrypted changes.");
    if(!this.supportsChanges)throw Error("Update the AMS node to use Chat actions.");
    await request({action:"change",thread,kind,value,id,ids});
  }

  async compareKeys(device:string){
    return request<string>({action:"compare_keys",device});
  }
  async library(thread:string,tab:string,before?:number,after?:number){
    return request<ChatLine[]>({action:"library",thread,tab,before,after});
  }
  async groupAction(thread:string,operation:string,device:string,fleet:string,title:string){
    await request({action:"group",thread,operation,device,fleet,title});
    await this.refresh();
  }
  async search(query:string,saved:boolean,thread?:string,before?:number){
    if(!this.supportsChanges)return [];
    return request<ChatHit[]>({action:"search",query,saved,thread,before});
  }
  // Search hits contain only a preview. Resolve one original Chat card without
  // opening the conversation, changing the reader's position or marking it read.
  async originalMessage(hit:ChatHit){
    const result=await request<Snapshot>({action:"history",thread:hit.thread,around:hit.id});
    return result.lines.find(m=>m.id===hit.id && m.thread===hit.thread && m.author===hit.author &&
      m.seq===hit.seq && !m.deleted && !m.removed && !m.withdrawn);
  }

  // Read a match across history pages without selecting its thread or touching
  // read receipts. Nearby hits normally share a single full history response.
  async matchHistory(thread:string, game:string):Promise<ChatLine[]> {
    if (!connected()) return this.demo.filter(m=>m.thread===thread && m.text.includes(game));
    if (!this.supportsChanges) throw Error("Chat history isn’t ready. Reopen the game from Chat.");
    const account=this.account;
    const result:ChatLine[]=[];
    let before:number|undefined;
    let page:ChatLine[]=[];
    while (true) {
      const hits:ChatHit[]=await this.search(game,false,thread,before);
      for (const hit of hits) {
        if (hit.thread!==thread || !hit.text.includes("AMS-turn/1 "+game)) continue;
        if (!page.some(m=>m.id===hit.id))
          page=(await request<Snapshot>({action:"history",thread,around:hit.id})).lines;
        const line=page.find(m=>m.id===hit.id && m.thread===thread && m.author===hit.author && m.seq===hit.seq);
        if (!line || account!==this.account) throw Error("Chat changed. Reopen this game.");
        result.push(line);
      }
      if (hits.length<40) return result;
      const last=hits[hits.length-1].seq;
      if (before!==undefined && last>=before) throw Error("Couldn’t load earlier moves.");
      before=last;
    }
  }

  // Save only settled text. Paths and clipboard bytes stay on the composing device.
  draft(key:string,text:string,now=false) {
    this.drafts[key]=text;
    if(!this.supportsChanges || !key || key==="new")return;
    clearTimeout(this.timers.get(key));
    const account=this.account;
    this.editing.add(key);
    const save=async()=>{
      this.timers.delete(key);
      if(this.account!==account)return;
      try {
        await this.change(key,"draft",text);
        if(account===this.account && !this.timers.has(key) && this.drafts[key]===text)this.editing.delete(key);
      }catch(e){if(account===this.account)this.error=String(e);}
    };
    if(now || !text)void save();
    else this.timers.set(key,setTimeout(save,650));
  }
  flushDrafts(){
    for(const id of [...this.timers.keys()])this.draft(id,this.drafts[id]??"",true);
  }

  // Only local queries use sequence numbers. Replication always uses signed
  // per-message changes so a late or differently ordered arrival stays unread.
  async readStatus(ids:string[]) {
    const result = new Set<string>();
    const account = this.account;
    if(this.readWindow) for(let i=0;i<ids.length;i+=256) {
      const found = await request<string[]>({action:"read_status",ids:ids.slice(i,i+256)});
      if(account!==this.account)return new Set<string>();
      for(const id of found)result.add(id);
    }
    return result;
  }

  read(key:string) {
    const line=this.latest.find(m=>m.thread===key);
    if(!line || !this.attentive() || this.reading!==key || (this.readWindow ? this.confirmed : this.reads)[key]===line.seq ||
        this.messages.some(m=>m.thread!==key))return;
    const token=JSON.stringify([this.account,key]);
    if(this.committing.has(token))return;
    this.committing.add(token);
    void this.commitRead(key,line,this.account).finally(()=>{
      this.committing.delete(token);
      // Another refresh may have finished while the archive was committing.
      if(this.reading===key && this.historyReady && !this.loading &&
          this.latest.find(m=>m.thread===key)?.seq!==line.seq)this.read(key);
    });
  }

  private async commitRead(key:string,line:ChatLine,account:string) {
    const {seq}=line;
    const viewing=()=>account===this.account && this.reading===key && this.attentive() && !app.settingsOpen;
    try {
      if(this.supportsChanges && (line.unread!==0 || (this.readWindow && this.confirmed[key]!==this.reads[key]))) {
        if(this.readWindow) {
          let after=this.confirmed[key]??0;
          while(after<seq && viewing()) {
            const batch=await request<{through:number;ids:string[]}>({action:"read_window",thread:key,after,through:seq});
            if(!viewing() || !(batch.through>after && batch.through<=seq))return;
            if(batch.ids.length)await this.change(key,"read","1",undefined,batch.ids);
            if(account!==this.account)return;
            after=batch.through;
            this.confirmed[key]=after;
          }
          if(after<seq)return;
        } else {
          // The GUI may have upgraded before Always On.
          const ids=this.messages.filter(m=>!m.seen && !m.withdrawn && !m.deleted && m.author!==this.me &&
            (key==="own"||!this.ownDevices.has(m.author))).map(m=>m.id).slice(-120);
          if(ids.length)await this.change(key,"read","1",undefined,ids);
        }
      }
      if(account!==this.account)return;
      this.reads[key]=seq;
      if(this.latest.find(m=>m.thread===key)?.seq===seq && this.prefs[key]?.unread!=="1")this.unread[key]=0;
      if(this.readWindow)this.confirmed[key]=seq;
      try{
        localStorage.setItem(account,JSON.stringify(this.reads));
        if(this.readWindow)localStorage.setItem(account+".confirmed",JSON.stringify(this.confirmed));
      }catch{/* session only */}
    } catch(e) { if(account===this.account)this.error=String(e); }
  }

  async select(row:Conversation){
    if(row.key===this.selected)return;
    this.earlier++;this.loading=false;this.around="";this.selected=row.key;this.messages=[];this.hasOlder=false;this.view++;
    if(row.unavailable!=="upgrade")await this.load();
  }

  async jump(id=""){
    this.around=id;this.messages=[];this.hasOlder=false;
    await this.load();
  }

  async load(older=false){
    if (this.selected.startsWith("upgrade:")) return;
    if(!older)this.historyReady=false;
    if(!older)this.loading=true;
    const key=this.selected,n=older?++this.earlier:++this.view;
    const before=older ? this.messages[0]?.seq : undefined;
    try{
      const lines=connected()?(await request<Snapshot>({action:"history",thread:key,before,around:older?undefined:this.around||undefined})).lines
        :this.demo.filter(m=>m.thread===key);
      if(n!==(older ? this.earlier : this.view)||key!==this.selected)return;
      if(older || !this.messages.length)this.hasOlder=lines.length===60;
      this.messages=mergeHistory(this.messages,lines);
      if(!older)this.historyReady=true;
    }catch(e){this.error=String(e);}
    finally{if(!older && n===this.view)this.loading=false;}
  }

  async send(params:{card?:ResourceCard;reply?:string;thread?:string;fleets?:string[];title?:string},text:string,file?:PendingAttachment,receipt?:(id:string)=>void) {
    if(new TextEncoder().encode(text).length>8192)throw Error("Message too long. Keep it under 8 KiB.");
    let thread=params.thread;
    const card=readAppCard(text);
    if (card && card.app.visibility!=="public"){
      const row=this.threads.find(t=>t.key===thread);
      const target=card.audience;
      if(!target || target.from!==this.me || !row ||
        !(row.key==="own" ? target.to===this.me : row.kind==="fleet" && row.peers.some(p=>p.id===target.to)))
        throw Error("Private apps can only be sent by the creator to the selected fleet.");
    }
    if(isTauri() && !this.encryptedChat)throw Error("Update the AMS node to send encrypted messages.");
    if(file && !connected()) throw Error("Attachments require the desktop app.");
    type Sent = string | {thread:string;id:string};
    const sent = (result:Sent) => {
      if (typeof result==="string") return result;
      receipt?.(result.id);
      return result.thread;
    };
    const payload={...params,text,receipt:!!receipt};
    if(file && isTauri() && isMobile() && !app.browserWorkspace) {
      const account=this.account, scope=app.fleetNetworkId;
      thread=sent(await sendPhoneFile(file, payload, request, ()=>account===this.account && scope===app.fleetNetworkId));
    } else if(connected())thread=sent(await request<Sent>({action:"send",...payload,file}));
    else {
      thread??="group:"+crypto.randomUUID();
      const group=params.title?{title:params.title,host:this.me,members:[this.me,...this.threads
        .filter(t=>t.key==="own"||params.fleets?.includes(t.key)).flatMap(t=>t.peers.map(p=>p.id))]}
        :this.demo.find(l=>l.thread===thread)?.group;
      this.demo.push({thread,id:crypto.randomUUID(),seq:this.demo.length+1,at:Date.now(),text,
        card:params.card,author:this.me,name:app.fleetName,group,device:this.reveal?app.node(app.localId)?.label:null});
    }
    await this.refresh();
    return thread;
  }

  async removeAttachment(id:string) {
    await request({action:"remove",id});
    this.messages=this.messages.map(m=>m.id===id ? {...m,removed:true}:m);
    await this.refresh();
  }

  async identify(reveal: boolean) {
    const account = this.account;
    if (connected()) await request({ action: "identity", reveal });
    if (this.account === account) this.reveal = reveal;
  }
}
export const inbox=new Inbox();

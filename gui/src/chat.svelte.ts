import { app, canonicalNodeId } from "./store.svelte";
import { isAppNode } from "./types";
import { isTauri } from "./tauri";
import { chatDirectory, mergeHistory, unreadSummary, type ChatLine, type PendingAttachment, type Conversation, type MeshContact } from "./chat";
import { incomingLines, notify } from "./notifications";
import { sharingFleetHints } from "./device-shares";

type Snapshot = { lines:ChatLine[]; reveal:boolean; visible?:MeshContact[] };
async function request<T>(payload:Record<string, unknown>):Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>("chat_action", {payload});
}

class Inbox {
  visible = $state.raw<MeshContact[]>([]);
  latest = $state.raw<ChatLine[]>([]);
  reveal = $state(false);
  selected = $state("");
  target = $state<string|null>(null);
  messages = $state.raw<ChatLine[]>([]);
  error = $state("");
  hasOlder = $state(false);
  unread = $state<Record<string,number>>({});
  drafts = $state<Record<string,string>>({});
  // Session-only like text drafts. A trip to Files & Drives to make
  // room must not discard a pasted screenshot or a partial batch.
  attachments = $state<Record<string,PendingAttachment[]>>({});
  private demo:ChatLine[] = [];
  reading = $state("");
  jumpTo = $state("");
  private changed = new Map<string, number>();
  private changeSeq = 0;
  private version = 0;
  private view = 0;
  private account = "";
  private reads:Record<string,number> = {};
  private refreshTimer:ReturnType<typeof setTimeout> | undefined;
  me = $derived(canonicalNodeId(app.localId));
  ownDevices = $derived(new Set([this.me,...(app.ownedFleet?.members ?? []).map(m=>canonicalNodeId(m.device))]));
  threads = $derived.by(() => {
    const seen = new Set([...this.visible.map(p=>p.key),...app.direct.links.flatMap(l=>l.remote.devices.map(p=>p.key))]
      .map(key=>app.receiverFleet(key)?.key).filter(Boolean));
    const legacy: MeshContact[] = [];
    for (const node of app.catalog.nodes) {
      if (!node.online || !isAppNode(node) || !node.fleetId || app.isMyDevice(node.id) ||
          app.isKvm(node) || app.isCecOnlyNode(node) || app.isCecCustomer(node.id)) continue;
      const fleet = app.receiverFleet(node.id);
      if (fleet && !seen.has(fleet.key)) legacy.push({key:node.id, thread:"upgrade:"+fleet.key,name:fleet.label});
    }
    const rows = chatDirectory({
      me:this.me, mine:app.inFleet, name:app.fleetName, members:app.ownedFleet?.members ?? [],
      links:app.direct.links, canonical:canonicalNodeId, visible:this.visible, legacy,
      contact:(id,label)=>{
        const n=app.machineByAnyId(id);
        if (app.isKvm(n) || app.isCecCustomer(id) || (n && app.isCecOnlyNode(n))) return null;
        return {id,label:n?.label || label || id.slice(0,9),online:!!n?.online};
      },
    },app.rooms,this.latest);
    const hints=sharingFleetHints(rows.filter(r=>r.kind==="fleet").map(r=>({
      key:r.key,name:r.title,labels:r.peers.map(p=>p.label)
    })));
    for (const row of rows) if (!row.hint) row.hint=hints.get(row.key);
    return rows;
  });
  active = $derived(this.threads.find(t=>t.key===this.selected));
  attention = $derived(unreadSummary(this.threads, this.latest, this.unread, app.roomUnread, app.roomChat));
  total = $derived(this.attention.messages);

  connect() {
    let stop=false, unlisten:(()=>void) | undefined;
    if(isTauri()) void import("@tauri-apps/api/event").then(async ({listen})=>{
      unlisten=await listen<{thread:string}>("allmystuff://chat-update",({payload})=>{
        if(payload?.thread) this.changed.set(payload.thread, ++this.changeSeq);
        if(!this.refreshTimer) this.refreshTimer=setTimeout(()=>{
          this.refreshTimer=undefined;
          void this.refresh();
        },100);
      });
      if(stop) unlisten();
    });
    return ()=>{stop=true; unlisten?.();clearTimeout(this.refreshTimer);};
  }

  async refresh() {
    if(isTauri() && (!app.backendConnected || this.me==="this")) return;
    const account="ams.chat.read.v1."+this.me+"."+(app.fleetNetworkId??"solo");
    if (this.account!==account) {
      if (this.account) this.changed.clear();
      this.jumpTo="";
      this.account=account;
      this.reveal=false;
      this.version++;
      this.view++;
      this.visible=[];this.latest=[];this.messages=[];this.selected="";this.target=null;
      this.drafts={};this.attachments={};this.unread={};
      try { this.reads=JSON.parse(localStorage.getItem(account)??"{}")??{}; }catch{this.reads={};}
    }
    // Leave events received during this request for the next refresh.
    const changed = new Map(this.changed);
    const n=++this.version;
    try {
      const result:Snapshot=isTauri()?await request<Snapshot>({action:"list",reads:{...this.reads}}):{
        reveal:this.reveal, lines:[...new Map(this.demo.map(m=>[m.thread,m])).values()]
      };
      if(n!==this.version)return;
      for (const [thread, seq] of changed) {
        if (this.changed.get(thread) === seq) this.changed.delete(thread);
      }
      const incoming = incomingLines(result.lines, this.latest, new Set(changed.keys()), this.me, this.ownDevices, Date.now());
      this.visible=result.visible ?? [];
      this.latest=result.lines;
      this.reveal=result.reveal;
      this.error="";
      this.unread=Object.fromEntries(result.lines.map(m=>[m.thread,
        m.seq <= (this.reads[m.thread] ?? 0) ? 0 :
          m.unread ?? Number(m.author !== this.me && (m.thread === "own" || !this.ownDevices.has(m.author)))]));
      for (const line of incoming) {
        notify({kind:"chat", id:line.id, thread:line.thread, text:line.text,
          sender:line.name + (line.device ? " · " + line.device : ""), context:line.group?.title});
      }
      if(this.selected && !this.selected.startsWith("room:")) await this.load();
    }catch(e){if(n===this.version)this.error=String(e);}
  }

  read(key:string) {
    const seq=this.latest.find(m=>m.thread===key)?.seq;
    if(!seq||this.reads[key]===seq)return;
    this.unread[key]=0;
    this.reads[key]=seq;
    try{localStorage.setItem(this.account,JSON.stringify(this.reads));}catch{/* session only */}
  }

  async select(row:Conversation, target:string|null=null){
    this.target=target;
    if(row.key===this.selected)return;
    this.selected=row.key;this.messages=[];this.hasOlder=false;this.view++;
    if(!row.room && row.unavailable!=="upgrade")await this.load();
  }

  async load(older=false){
    if (this.selected.startsWith("upgrade:")) return;
    const key=this.selected,n=++this.view;
    const before=older ? this.messages[0]?.seq : undefined;
    try{
      const lines=isTauri()?(await request<Snapshot>({action:"history",thread:key,before})).lines
        :this.demo.filter(m=>m.thread===key);
      if(n!==this.view||key!==this.selected)return;
      if(older || !this.messages.length)this.hasOlder=lines.length===60;
      this.messages=mergeHistory(this.messages,lines);
    }catch(e){this.error=String(e);}
  }

  async send(params:{thread?:string;target?:string|null;fleets?:string[];title?:string},text:string,file?:PendingAttachment) {
    if(new TextEncoder().encode(text).length>8192)throw Error("Message too long. Keep it under 8 KiB.");
    let thread=params.thread;
    if(file && !isTauri()) throw Error("Attachments require the desktop app.");
    if(isTauri())thread=await request<string>({action:"send",...params,text,file});
    else {
      thread??="group:"+crypto.randomUUID();
      const group=params.title?{title:params.title,host:this.me,members:[this.me,...this.threads
        .filter(t=>t.key==="own"||params.fleets?.includes(t.key)).flatMap(t=>t.peers.map(p=>p.id))]}
        :this.demo.find(l=>l.thread===thread)?.group;
      this.demo.push({thread,id:crypto.randomUUID(),seq:this.demo.length+1,at:Date.now(),text,
        author:this.me,name:app.fleetName,target:params.target,group,device:this.reveal?app.node(app.localId)?.label:null});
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
    if (isTauri()) await request({ action: "identity", reveal });
    if (this.account === account) this.reveal = reveal;
  }
}
export const inbox=new Inbox();

import { videoMime } from "../chat-video";
import type { ChatLine,ChatHit } from "../chat";

export type Change = {revision?:string;kind:string;target:string;line:ChatLine};
export const isPublic=(kind:string)=>kind==="react"||kind==="edit"||kind==="delete";
export type Records=ReturnType<typeof records>;
type Wrapped={key:CryptoKey;iv:Uint8Array<ArrayBuffer>;wrapped:ArrayBuffer};
type Row = ChatLine & { delivered?:boolean; space: string; receipts: string[] };
type Delivery = { space: string; peer: string; id: string; seq: number };
type Preview = { space: string; thread: string; seq: number; line: ChatLine };
type Setting = { updated: number; writer: string; reveal: boolean };

const stores = ["lines", "pending", "latest", "state", "changes", "queue", "files"];
let db: Promise<IDBDatabase> | undefined;
function read<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

// Multi-entry terms keep prefix search local and avoid scanning message bodies.
// Reserve an empty token for bookmarks. Nothing from this index goes on the wire.
function tokens(s:string) {
  return s.normalize("NFD").replace(/\p{Mark}/gu,"").toLowerCase().match(/[\p{L}\p{N}]+/gu)??[];
}
function searchable<T extends ChatLine & {space:string}>(row:T) {
  const keys:string[][]=[];
  if(!row.deleted && !row.withdrawn && !row.removed){
    for(const word of new Set(tokens(row.text+" "+(row.attachment?.name??""))))keys.push([row.space,word.slice(0,64)]);
    // A reserved key cannot collide with user search tokens. Only new
    // follow-ups need this index, so existing client databases stay compatible.
    if(row.reply)keys.push([row.space,":reply:"+row.reply]);
    if(row.bookmarked)keys.push([row.space,""]);
  }
  return {...row,terms:keys};
}

function open() {
  if (!db) {
    const request = indexedDB.open("allmystuff-chat", 3);
    request.onupgradeneeded = ({oldVersion}) => {
      const d = request.result;
      const lines = oldVersion ? request.transaction!.objectStore("lines")
        : d.createObjectStore("lines", { keyPath: "seq", autoIncrement: true });
      lines.createIndex("terms","terms",{multiEntry:true});
      if(oldVersion){
        const existing=lines.openCursor();
        existing.onsuccess=()=>{
          const pos=existing.result;
          if(pos){pos.update(searchable(pos.value));pos.continue();}
        };
      }
      const updates=d.createObjectStore("changes",{keyPath:["space","line.thread","kind","target","actor"]});
      updates.createIndex("target",["space","target"]);
      updates.createIndex("id",["space","id"],{unique:true});
      const q=d.createObjectStore("queue",{autoIncrement:true});
      q.createIndex("entry",["space","peer","id"],{unique:true});
      q.createIndex("peer",["space","peer"]);
      q.createIndex("byId",["space","id"]);
      d.createObjectStore("files",{keyPath:["space","id"]});
      const pending=oldVersion ? request.transaction!.objectStore("pending")
        : d.createObjectStore("pending", { keyPath: ["space","peer","id"] });
      pending.createIndex("message",["space","id"]);
      if(oldVersion>=2)return;
      lines.createIndex("arrival", ["space","thread","seq"]);
      lines.createIndex("sender", ["space","thread","author","seq"]);
      if (oldVersion) return;
      lines.createIndex("space", ["space", "seq"]);
      lines.createIndex("id", ["space", "id"], { unique: true });
      lines.createIndex("thread", ["space", "thread", "at", "id"]);
      pending.createIndex("byPeer", ["space","peer","seq"]);
      d.createObjectStore("latest", { keyPath: ["space","thread"] });
      d.createObjectStore("state");
    };
    db = read(request).then(d => {
      d.onversionchange = () => { d.close(); db = undefined; };
      d.onclose = () => { db = undefined; };
      return d;
    }, e => { db = undefined; throw e; });
  }
  return db;
}

const range = (key: string[]) => IDBKeyRange.bound(key, [...key, []]);

// Keep history, previews, receipts and pending deliveries in the same commit.
// Only IndexedDB requests may be awaited inside a transaction.
export async function archive<T>(space: string, mode: IDBTransactionMode, work: (store: ReturnType<typeof records>) => Promise<T>) {
  const tx = (await open()).transaction(stores, mode);
  const complete = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? Error("Chat storage unavailable"));
  });
  try {
    const value = await work(records(tx, space));
    await complete;
    return value;
  } catch (error) {
    try { tx.abort(); } catch { /* already rolled back */ }
    await complete.catch(() => {});
    throw error;
  }
}

function records(tx: IDBTransaction, space: string) {
  const lines = tx.objectStore("lines"), pending = tx.objectStore("pending");
  const latest = tx.objectStore("latest"), state = tx.objectStore("state");
  const get = (id: string): Promise<Row | undefined> => read(lines.index("id").get([space,id]));
  const preview = (thread: string): Promise<Preview | undefined> => read(latest.get([space,thread]));
  const changes=tx.objectStore("changes"), queue=tx.objectStore("queue"), files=tx.objectStore("files");
  const slot=(c:Change)=>[space,c.line.thread,c.kind,c.target,isPublic(c.kind)?c.line.author:""];
  async function update(row:Row) {
    if(row.seen||row.deleted)state.put(row.author,[space,"hidden",row.thread,row.seq]);
    if((row.delivered || row.deleted) && row.thread.startsWith("fleet:mesh:"))
      pending.delete([space,row.thread,row.id]);
    lines.put(searchable(row));
    const p=await preview(row.thread);
    if(p?.line.id===row.id){
      const {terms,receipts,space:scope,...line}=row as Row & {terms?:string[][]};
      latest.put({...p,line});
    }
  }
  async function removeFile(row:Row) {
    row.removed=true;
    state.delete([space,"attachment-via",row.id]);
    if(row.attachment) delete row.attachment.preview;
    const file=await read(files.get([space,row.id]));
    if(file) {
      files.delete([space,row.id]);
      const used=await read(state.get([space,"used"])) ?? 0;
      state.put(Math.max(0,used-file.size),[space,"used"]);
    }
    await update(row);
  }
  async function modify(row:Row,c:Change) {
    const {text,author}=c.line;
    switch(c.kind) {
      case "read":row.seen=true; break;
      case "bookmark":row.bookmarked=text==="1";break;
      case "edit":row.signature=c.revision;row.text=text;row.edited=true;break;
      case "delete":delete row.card;row.signature=c.revision;row.deleted=true;row.text="Message deleted";delete row.edited;delete row.reactions;break;
      case "react":
        row.reactions=(row.reactions??[]).filter(r=>r.author!==author);
        if(text!=="off"&&!row.deleted) row.reactions.push({author,emoji:text});
        break;
      case "delivered":row.delivered=true;pending.delete([space,text,row.id]);break;
    }
    await update(row);
  }
  async function discard(id:string) {
    const keys=await read(queue.index("byId").getAllKeys([space,id]));
    for(const key of keys)queue.delete(key);
  }
  async function enqueue(c:Change,peer:string) {
    const id=c.line.id;
    if(!await read(queue.index("entry").getKey([space,peer,id]))) queue.add({space,peer,id});
  }
  return {
    get,
    async apply(c:Change,peers:string[],from:string) {
      const {line,kind,target}=c;
      const prior:Change|undefined=await read(changes.get(slot(c)));
      if(prior && (["read","delete","delivered"].includes(kind)||prior.line.at>line.at ||
        (prior.line.at===line.at && prior.line.id>=line.id))) return false;
      if(await read(changes.index("id").getKey([space,line.id]))) return false;
      const row=target ? await get(target) : undefined;
      if(row && row.thread!==line.thread) return null;
      if(isPublic(kind)) {
        if(!row || row.withdrawn || (row.group?.policy?.signature??JSON.stringify(row.group??null))!==(line.group?.policy?.signature??JSON.stringify(line.group??null))) return null;
        if(kind!=="react" && (row.author!==line.author || row.attachment))return null;
        if(row.deleted)return false;
        if(kind==="delete"){
          const key=slot({...c,kind:"edit"});
          const edit:Change|undefined=await read(changes.get(key));
          if(edit){await discard(edit.line.id);changes.delete(key);}
        }
      }
      if(prior)await discard(prior.line.id);
      changes.put({...c,space,actor:isPublic(kind)?line.author:"",id:line.id});
      if(row)await modify(row,c);
      for(const peer of peers)if(peer!==from && peer!==line.author)await enqueue(c,peer);
      return true;
    },
    async stamp(c:Change) {
      const prior:Change|undefined=await read(changes.get(slot(c)));
      return Math.max(Date.now(),(prior?.line.at??0)+1);
    },
    async blocked(thread:string) {
      const setting:Change|undefined=await read(changes.get([space,thread,"block","",""]));
      return setting?.line.text==="1";
    },
    async preferences() {
      const prefs:Record<string,Record<string,string>>=Object.create(null);
      const rows:Change[]=await read(changes.index("target").getAll([space,""]));
      for(const c of rows)(prefs[c.line.thread]??=Object.create(null))[c.kind]=c.line.text;
      return prefs;
    },
    async changePage(peer:string,valid:(c:Change)=>Promise<boolean>) {
      const cursor=queue.index("peer").openCursor(IDBKeyRange.only([space,peer]));
      const out:Change[]=[];
      let pos=await read(cursor),size=0;
      while(pos && out.length<8){
        const row:Change|undefined=await read(changes.index("id").get([space,pos.value.id]));
        if(row){
          const c={kind:row.kind,target:row.target,line:row.line,revision:row.revision};
          if(await valid(c)){
            size+=new TextEncoder().encode(JSON.stringify(c)).length;
            if(out.length && size>60000)break;
            out.push(c);
          }
        }
        pos.continue();pos=await read(cursor);
      }
      return out;
    },
    async applied(peer:string,ids:string[]){
      let any=false;
      for(const id of ids){
        const key=await read(queue.index("entry").getKey([space,peer,id]));
        if(key!=null){queue.delete(key);any=true;}
      }
      return any;
    },
    async archived(thread:string) {
      return !!await preview(thread);
    },
    // Pair keys are outbox addresses only. On a verified route becoming
    // available, materialize normal device deliveries without scanning history.
    async resolvePair(peer:string,thread:string) {
      const requests:Delivery[]=await read(pending.index("byPeer").getAll(range([space,thread])));
      for(const {id,seq} of requests)pending.put({space,peer,id,seq});
    },
    async assist(row:Row,peers:string[]){
      for(const peer of peers)if(!row.receipts.includes(peer) && !row.delivered && !row.deleted)
        pending.put({space,peer,id:row.id,seq:row.seq});
    },
    async targets(row:Row):Promise<string[]> {
      const out:Delivery[]=await read(pending.index("message").getAll([space,row.id]));
      return out.map(i=>i.peer);
    },
    attachmentVia(id:string):Promise<string|undefined>{
      return read(state.get([space,"attachment-via",id]));
    },
    async body(id:string):Promise<Blob|undefined>{
      const file=await read(files.get([space,id]));
      // Some WebKit contexts abort the transaction when cloning a File or
      // Blob. New phone photos keep their bytes and MIME type. Existing
      // attachments and ordinary files still use the original Blob format.
      return file?.body instanceof ArrayBuffer ? new Blob([file.body],{type:file.type}) : file?.body;
    },
    async storage(limit?:number|null) {
      if(limit!==undefined)state.put(limit,[space,"limit"]);
      return {limit:await read(state.get([space,"limit"])),used:await read(state.get([space,"used"]))??0};
    },
    async saveBody(id:string,body:Blob | ArrayBuffer,type?:string) {
      const {limit,used}=await this.storage();
      const size=body instanceof ArrayBuffer ? body.byteLength : body.size;
      if(limit!=null && used+size>limit)throw Error("attachment-space:"+size+":"+Math.max(0,limit-used));
      files.add({space,id,body,type,size});
      state.put(used+size,[space,"used"]);
    },
    async search(query:string,saved:boolean,thread:string|undefined,before:number|undefined,allowed:(l:Row)=>boolean) {
      if(query.length>512)throw Error("Use a shorter search");
      const terms=tokens(query).slice(0,12);
      const hits:ChatHit[]=[];
      if(!saved && !terms.length)return hits;
      const longest=terms.sort((a,b)=>b.length-a.length)[0]?.slice(0,64);
      const key=saved ? IDBKeyRange.only([space,""]) :
        IDBKeyRange.bound([space,longest],[space,longest+"\\uffff"]);
      const matches=await read(lines.index("terms").getAllKeys(key)) as number[];
      for(const seq of [...new Set(matches)].sort((a,b)=>b-a)){
        if(before && seq>=before)continue;
        const row:Row=await read(lines.get(seq));
        if(row.space!==space || (thread && thread!==row.thread) || row.deleted || row.withdrawn || row.removed)continue;
        const words=tokens(row.text+" "+(row.attachment?.name??""));
        if((saved ? row.bookmarked : terms.every(w=>words.some(t=>t.startsWith(w)))) && allowed(row)){
          const {id,thread,name,author,at}=row;
          hits.push({seq,id,thread,name,author,at,text:row.text.slice(0,240)});
          if(hits.length===40)break;
        }
      }
      return hits;
    },
    async library(thread:string,tab:string,before?:number,after?:number) {
      const range = IDBKeyRange.bound([space,thread,after ?? 0],[space,thread,before ?? []],true,true);
      const cursor = lines.index("arrival").openCursor(range, after == null ? "prev" : "next");
      const items:ChatLine[]=[];
      for(let entry=await read(cursor);entry;entry=await read(cursor)){
        const row:Row=entry.value;
        if(!row.deleted && !row.removed && !row.withdrawn && (
          (tab==="Media" && row.attachment && (row.attachment.preview ||
            videoMime(row.attachment.name) || /[.](png|jpe?g|gif|webp|bmp|avif|heic|heif)$/i.test(row.attachment.name))) ||
          (tab==="Files" && row.attachment) || (tab==="Links" && /https?:\/\//i.test(row.text)) ||
          (tab==="Resources" && row.card) || (tab==="Saved" && row.bookmarked)
        )){
          const {space:_space,receipts,terms,...item}=row as Row & {terms?:string[][]};
          items.push(item);
          if(items.length===36)break;
        }
        entry.continue();
      }
      return items;
    },
    async setting(): Promise<Setting> {
      return await read(state.get([space,"identity"])) ?? { updated: 0, writer: "", reveal: false };
    },
    save(setting: Setting) { state.put(setting,[space,"identity"]); },
    chatKey():Promise<Wrapped|undefined>{return read(state.get([space,"chat-v2"]))},
    saveKey(key:Wrapped){state.add(key,[space,"chat-v2"]);return key},
    pins():Promise<[string,string][]>{
      return read(state.getAll(IDBKeyRange.bound([space,"pin-v2"],[space,"pin-v2",[]])));
    },
    async pin(peer:string,value:string){
      const k=[space,"pin-v2",peer];
      const old=await read(state.get(k));
      if(old && old[1]!==value) throw Error("This Chat key has changed. Verify the device.");
      if(!old)state.add([peer,value],k);
    },
    async group(thread: string):Promise<ChatLine["group"]> {
      return (await read(state.get([space,"group-v2",thread]))) ?? (await preview(thread))?.line.group;
    },
    async participates(thread:string,id:string){
      const current:ChatLine["group"]=await read(state.get([space,"group-v2",thread]));
      if(!current)return true;
      return current.members.includes(id) && !(await read(state.get([space,"left-v2",thread,id])));
    },
    async active(peer:string,me:string,line:ChatLine,sibling:boolean){
      const group=line.group, policy=group?.policy;
      if(!group)return true;
      if(!policy)return false;
      const notice=policy.notice===line.id && policy.issuer===line.author;
      if(notice && policy.removed?.includes(peer))return true;
      const current=await this.group(line.thread);
      return await this.participates(line.thread,peer) && (line.leave || await this.participates(line.thread,me))
        && (current?.policy?.rev===policy.rev || (group.members.includes(peer) && (notice || sibling)));
    },
    async list(reads: Record<string,number>, me: string, siblings: string[]): Promise<ChatLine[]> {
      const rows: Preview[] = await read(latest.getAll(range([space])));
      // Count arrivals since the read cursor, even for late messages whose
      // authored time places them before the current preview. No bodies needed.
      return Promise.all(rows.sort((a,b) => b.seq-a.seq).map(async p => {
        const through = Number(reads[p.thread]) || 0;
        const preview = {...p.line, seq:p.seq, unread:0};
        if (p.seq <= through) return preview;
        const after = (...key: string[]) => IDBKeyRange.bound([...key,through],[...key,[]],true);
        const excluded = p.thread === "own" ? [me] : [me,...siblings];
        const [all,...own] = await Promise.all([
          read(lines.index("arrival").count(after(space,p.thread))),
          ...excluded.map(id => read(lines.index("sender").count(after(space,p.thread,id))))
        ]);
        const masked:string[]=await read(state.getAll(IDBKeyRange.bound([space,"hidden",p.thread,through],[space,"hidden",p.thread,[]],true)));
        preview.unread = all - own.reduce((a,b) => a+b,0) - masked.filter(id=>!excluded.includes(id)).length;
        return preview;
      }));
    },
    async readWindow(thread:string, after:number, through:number, excluded:Set<string>) {
      const ids:string[]=[];
      const bounds=IDBKeyRange.bound([space,thread,after],[space,thread,through],true);
      const cursor=lines.index("arrival").openCursor(bounds);
      let pos=await read(cursor);
      while(pos) {
        const row:Row=pos.value;
        if(!row.seen && !row.deleted && !row.withdrawn && !row.removed && !excluded.has(row.author))ids.push(row.id);
        if(ids.length===120)return {ids,through:row.seq};
        pos.continue();
        pos=await read(cursor);
      }
      return {ids,through};
    },
    async replies(original:ChatLine): Promise<ChatLine[]> {
      const rows:Row[]=await read(lines.index("terms").getAll([space,":reply:"+original.id]));
      return rows.filter(r=>r.thread===original.thread).sort((a,b)=>a.at-b.at||a.id.localeCompare(b.id));
    },
    async history(thread: string, before?: number, around?:string): Promise<Row[]> {
      if(around){
        const row=await get(around);
        if(row?.thread===thread){
          const next=await read(lines.index("thread").getAllKeys(IDBKeyRange.bound([space,thread,row.at,row.id],[space,thread,[]],true),25));
          if(next.length===25)before=Number(next[24]);
        }
      }
      const anchor: Row | undefined = before ? await read(lines.get(before)) : undefined;
      const ix = [space,thread];
      const bounds = anchor?.space === space && anchor.thread === thread
        ? IDBKeyRange.bound(ix,[...ix,anchor.at,anchor.id],false,true) : range(ix);
      const cursor = lines.index("thread").openCursor(bounds,"prev");
      const page: Row[] = [];
      let pos = await read(cursor);
      while (pos) {
        page.push(pos.value);
        if (page.length >= 60) break;
        pos.continue();
        pos = await read(cursor);
      }
      return page;
    },
    async add(line: ChatLine, recipients: string[], from: string) {
      if (await get(line.id)) return false;
      const policy=line.group?.policy;
      if(policy){
        const prior=await this.group(line.thread);
        if((prior?.policy?.rev??0)<policy.rev)state.put(line.group,[space,"group-v2",line.thread]);
        if(policy.notice===line.id && policy.issuer===line.author)
          for(const id of policy.removed??[])state.delete([space,"left-v2",line.thread,id]);
        if(line.leave)state.put(policy.rev,[space,"left-v2",line.thread,line.author]);
      }
      const receipts = recipients.filter(p => p===from || p===line.author);
      const seq = Number(await read(lines.add(searchable({...line,space,receipts}))));
      // Keep the authenticated transport peer out of the signed line.
      if(line.attachment && !line.group && line.thread!=="own")
        state.put(from,[space,"attachment-via",line.id]);
      for (const peer of recipients) if (!receipts.includes(peer)) pending.put({space,peer,id:line.id,seq});
      const prior = (await preview(line.thread))?.line;
      const newer = prior && (prior.at > line.at || (prior.at === line.at && prior.id > line.id));
      latest.put({space,thread:line.thread,seq,line:newer ? prior : line});
      if(line.withdrawn){
        state.put(line.author,[space,"hidden",line.thread,seq]);
        state.put(true,[space,"withdrawn",line.thread,line.author,line.withdrawn]);
        const file=await get(line.withdrawn);
        if(file?.attachment && file.thread===line.thread && file.author===line.author)await removeFile(file);
      }else {
        const prior:Change[]=await read(changes.index("target").getAll([space,line.id]));
        const removed=line.attachment && await read(state.get([space,"withdrawn",line.thread,line.author,line.id]));
        if(prior.length || removed){
          const row=(await get(line.id))!;
          for(const c of prior)if(c.line.thread===row.thread)await modify(row,c);
          if(removed)await removeFile(row);
        }
      }
      return true;
    },
    async acknowledge(peer: string, ids: string[]) {
      const changed:Row[] = [];
      for (const id of ids) {
        const key = [space,peer,id];
        if (!(await read(pending.getKey(key)))) continue;
        const row = await get(id);
        if (!row) continue;
        row.receipts.push(peer);
        lines.put(searchable(row));
        pending.delete(key);
        changed.push(row);
      }
      return changed;
    },
    async catchUp(peer: string) {
      const synced=[space,"sync",peer];
      if(!await read(state.get(synced))){
        const all:Change[]=await read(changes.getAll(range([space])));
        for(const c of all)if(!c.line.group && c.line.author!==peer)await enqueue(c,peer);
        state.put(true,synced);
      }
      const key = [space,"through",peer];
      const after = await read(state.get(key)) ?? 0;
      const cursor = lines.index("space").openCursor(IDBKeyRange.bound([space,after],[space,[]],true));
      let pos = await read(cursor), last = after;
      while (pos) {
        const row:Row = pos.value;
        last = row.seq;
        if ((!row.group || (row.group.policy && row.group.members.includes(peer))) && peer!==row.author && !row.receipts.includes(peer))
          pending.put({space,peer,id:row.id,seq:last});
        pos.continue();
        pos = await read(cursor);
      }
      if (last > after) state.put(last,key);
    },
    async page(peer: string, filter: (row:Row) => Promise<ChatLine | undefined>) {
      const cursor = pending.index("byPeer").openCursor(range([space,peer]));
      const page: ChatLine[] = [];
      let pos = await read(cursor), size = 0;
      while (pos) {
        const item: Delivery = pos.value;
        const row: Row = await read(lines.get(item.seq));
        const line = await filter(row);
        if (line) {
          size += new TextEncoder().encode(JSON.stringify(line)).length;
          if (page.length && size > 60_000) break;
          page.push(line);
          if (page.length === 8) break;
        }
        pos.continue();
        pos = await read(cursor);
      }
      return page;
    },
  };
}

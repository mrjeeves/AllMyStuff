import type { RoomState, Action } from "./app-room";
import type { SocialAction } from "./game-social";
import type { Installation } from "./fleet-apps";

import { saveLimit } from "./page-saves";
import databaseScript from "virtual:ams-sandbox-data";

// Keep the frame opaque. It gets a synchronous, app-only storage facade
// and a message port, never the browser's Storage object or AMS APIs.
export function pageDocument(html: string, saved = "[]", loader = "", snapshot = "", handoff = false) {
  const local = loader ? " blob:" : "";
  const initial = JSON.stringify(saved).replaceAll("<", "\\u003c");
  return `<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'; script-src 'unsafe-inline'${local}; style-src 'unsafe-inline'${local}; img-src data:${local}; media-src data:${local}; font-src data:${local}; connect-src 'none'; frame-src 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<script>
(() => {
  const handlers = new Map();
  let port, session, social, rememberRoom=false, startCoEditing=false, controls;
  let widget, widgetAction, widgetRevision=0;
  // Opaque frames cannot register workers. Make a normal feature check
  // safe for games that also support installation as standalone PWAs.
  try { void navigator.serviceWorker; }
  catch { Object.defineProperty(navigator,"serviceWorker",{value:undefined}); }
  const values = new Map(JSON.parse(${initial}));
  let pending, savingForMove, paused, hiddenForMove;
  function save(next) {
    const value = JSON.stringify([...next]);
    if (new TextEncoder().encode(value).length > ${saveLimit}) throw new DOMException("App save exceeds 256 KiB","QuotaExceededError");
    values.clear();
    for (const [k,v] of next) values.set(k,v);
    if (port && !paused) port.postMessage({save:value});
    else pending = value;
  }
  Object.defineProperty(window,"localStorage",{value:Object.freeze({
    get length(){return values.size;},
    key(i){return [...values.keys()][i] ?? null;},
    getItem(k){return values.get(String(k)) ?? null;},
    setItem(k,v){save(new Map(values).set(String(k),String(v)));},
    removeItem(k){const next=new Map(values);if(next.delete(String(k)))save(next);},
    clear(){save(new Map());}
  })});
  const pendingIO=new Map();
  let requestId=0;
  const mediaSessions=new Map();
  function inputRequest(media,input,options) {
    if(!port || paused || pendingIO.size>=64)return Promise.reject(Error("Input unavailable."));
    if(input!=="microphone" && input!=="camera")return Promise.reject(Error("Unknown input."));
    if(media==="live" && typeof options?.onFrame!=="function")return Promise.reject(Error("Provide onFrame."));
    return new Promise((resolve,reject)=>{
      const id=++requestId, request={media,input,id};
      pendingIO.set(id,{request,reject,resolve:value=>{
        if(media==="capture")return resolve(value);
        mediaSessions.set(id,options);
        resolve(Object.freeze({stop:()=>port.postMessage({media:"stop",id})}));
      }});
      port.postMessage(request);
    });
  }
  function file(action,path,options={}) {
    if(paused)return Promise.reject(Error("Game transfer in progress."));
    return new Promise((resolve,reject)=>{
      const id=++requestId;
      const request={file:{...options,action,path},id};
      pendingIO.set(id,{resolve,reject,request});
      if(port)port.postMessage(request);
    });
  }
  const storage=Object.freeze({
    importFile(name,data){
      if(typeof name!=="string" || !(data instanceof Blob))return Promise.reject(TypeError("Choose a file."));
      return file("importFile",name,{data});
    },
    readFile:ref=>file("readFile","",{ref}),
    forgetFile:ref=>file("forgetFile","",{ref}),
    showInFiles:(ref,document)=>file("showInFiles","",{ref,document}),
    chooseFile:()=>file("chooseFile",""),
    saveDocument(key,name,data,previous){
      if(!(typeof data==="string" || data instanceof Blob || data instanceof ArrayBuffer || ArrayBuffer.isView(data)))
        return Promise.reject(TypeError("Write a string, Blob or bytes."));
      return file("saveDocument",name,{key,data:new Blob([data]),previous});
    },
    saveFiles(folder,files){
      if(!Array.isArray(files)||files.length>128)return Promise.reject(TypeError("Choose up to 128 files."));
      return file("saveFiles",folder,{files:files.map(({path,data})=>({path,data:new Blob([data])}))});
    },
    saveAs(name,data){
      if(typeof name!=="string" || !(typeof data==="string" || data instanceof Blob || data instanceof ArrayBuffer || ArrayBuffer.isView(data)))
        return Promise.reject(TypeError("Choose a filename and a string, Blob or bytes."));
      return file("saveAs",name,{data:new Blob([data])});
    },
    write(path,data,offset){
      if(!(typeof data==="string" || data instanceof Blob || data instanceof ArrayBuffer || ArrayBuffer.isView(data)))
        return Promise.reject(TypeError("Write a string, Blob or bytes."));
      return file("write",path,{data:new Blob([data]),offset});
    },
    blob:(path,offset,length)=>file("read",path,{offset,length}),
    read:async(path,offset,length)=>new Uint8Array(await (await file("read",path,{offset,length})).arrayBuffer()),
    readText:async path=>(await file("read",path)).text(),
    stat:path=>file("stat",path),
    list:()=>file("list"),
    remove:path=>file("remove",path),
    estimate:()=>file("estimate")
  });
  ${databaseScript}
  amsDatabase.install(storage);
  let agentActions, agentTools, agentGeneration=0;
  function advertiseActions(){
    if(agentActions)port?.postMessage({agentActions:[...agentActions.keys()],agentTools,agentGeneration});
  }
  // Older library editions already have a header but predate suggestOffsets.
  // Measure only a top bar that reaches an edge. Ignore card and dialog titles.
  addEventListener("load",()=>{
    if(controls || !window.ResizeObserver)return;
    let bar, previous, frame;
    const selector='header,[role="banner"],[data-ams-header]';
    const schedule=()=>{if(!frame)frame=requestAnimationFrame(measure)};
    const resize=new ResizeObserver(schedule);
    const watch=new MutationObserver(changes=>{
      if(controls){stop();return}
      if(bar?.isConnected && !bar.hidden)return;
      if(bar || changes.some(c=>Array.from(c.addedNodes).some(n=>n.matches?.(selector)||n.querySelector?.(selector))))schedule();
    });
    function stop(){
      resize.disconnect();watch.disconnect();removeEventListener("resize",schedule);
    }
    function measure(){
      frame=0;
      if(controls){stop();return}
      const next=Array.from(document.querySelectorAll(selector)).find(el=>{
        if(el.closest("dialog,article,[hidden]"))return false;
        const r=el.getBoundingClientRect();
        return r.top>=-1 && r.top<=48 && r.height>=16 && r.bottom<=innerHeight/2 &&
          (r.left<44 || r.right>innerWidth-44);
      });
      if(bar!==next){resize.disconnect();bar=next;if(bar)resize.observe(bar)}
      const rect=bar?.getBoundingClientRect();
      const bottom=rect && Math.ceil(rect.bottom)+8;
      const auto={left:rect?.left<44?bottom:undefined,right:rect?.right>innerWidth-44?bottom:undefined};
      const key=JSON.stringify(auto);
      if(port && key!==previous){previous=key;port.postMessage({controls:auto})}
    }
    watch.observe(document.body ?? document.documentElement,{childList:true,subtree:true});
    addEventListener("resize",schedule);
    schedule();
    // The host may attach the MessagePort after the first paint.
    if(!port)addEventListener("message",schedule,{once:true});
  },{once:true});
  window.ams = Object.freeze({
    unlock({require="any",reason=""}={}) {
      if (paused || pendingIO.size>=64 || !["any","owner","manager","fleet"].includes(require) || typeof reason!=="string")
        return Promise.resolve(false);
      return new Promise(resolve=>{
        const id=++requestId;
        const request={id,unlock:{require,reason:reason.slice(0,120)}};
        pendingIO.set(id,{request,resolve,reject:()=>resolve(false)});
        port?.postMessage(request);
      });
    },
    agent: Object.freeze({
      register(actions, tools) {
        const selected = Object.entries(actions).filter(([name,fn]) =>
          /^[a-z][a-z0-9_-]{0,39}$/.test(name) && typeof fn==="function" &&
          !["status","connect","stop"].includes(name)
        ).slice(0,32);
        agentActions = new Map(selected);
        agentTools = tools;
        agentGeneration++;
        advertiseActions();
      }
    }),
    widget: Object.freeze({
      publish(card, onAction) {
        widgetAction=typeof onAction==="function" ? onAction : undefined;
        widget={card,interactive:!!widgetAction,revision:++widgetRevision};
        if(port)port.postMessage({widget});
      }
    }),
    controls: Object.freeze({
      suggestOffsets({left,right}={}) {
        if ([left,right].some(v=>v!==undefined && (!Number.isFinite(v) || v<0)))
          throw new TypeError("Use non-negative pixel offsets for left and right.");
        controls={left,right};
        if (port) port.postMessage({controls});
      }
    }),
    launchReason: ${handoff ? '"handoff"' : '"open"'},
    privacy:Object.freeze({
      hideFromWidgets(){
        if(paused || pendingIO.size>=64)return Promise.reject(Error("Privacy request unavailable."));
        return new Promise((resolve,reject)=>{
          const id=++requestId, request={hideFromWidgets:true,id};
          pendingIO.set(id,{resolve,reject,request});
          if(port)port.postMessage(request);
        });
      }
    }),
    media:Object.freeze({
      open:(input,options)=>inputRequest("live",input,options),
      capture:input=>inputRequest("capture",input)
    }),
    feeds: Object.freeze({
      read(feed,input,options) {
        if(paused || pendingIO.size>=64)return Promise.reject(Error("Feed busy."));
        return new Promise((resolve,reject)=>{
          const id=++requestId;
          const request={feed,input,interactive:options?.prompt===true,id};
          const timer=setTimeout(()=>{pendingIO.delete(id);reject(Error("Feed request expired."));},90000);
          pendingIO.set(id,{request,resolve:v=>{clearTimeout(timer);resolve(v);},reject:e=>{clearTimeout(timer);reject(e);}});
          if(port)port.postMessage(request);
        });
      }
    }),
    coedit: Object.freeze({
      saveView(view) {
        const json=JSON.stringify(view);
        if (!port || !json || json.length>4096) throw Error("Invalid navigation state");
        port.postMessage({coedit:"view",json});
      },
      start() {
        if (port) port.postMessage({coedit:true});
        else startCoEditing=true;
      },
      send(data) {
        if (!port || typeof data!=="string" || data.length>3800) throw Error("Invalid co-editing update");
        port.postMessage({coedit:data});
      }
    }),
    rememberRoom() {
      rememberRoom=true;
      port?.postMessage({rememberRoom:true});
    },
    storage,
    social: Object.freeze({
      send(text,to) {
        if (!port || !social?.me) throw Error("Join a live game first.");
        if (typeof text!=="string" || !text.trim() || text.length>500 ||
            (to!==undefined && typeof to!=="string")) throw Error("Check the message and recipient.");
        port.postMessage({social:"chat",text,to});
      },
      setScene(scene) {
        if (!port || !social?.me) return;
        port.postMessage({social:"scene",scene});
      }
    }),
    on(event, fn) {
      if (!["state","message","error","turn","session","social","chat","checkpoint","coedit"].includes(event) || typeof fn !== "function") throw Error("Unknown app event");
      const list = handlers.get(event) || new Set();
      list.add(fn); handlers.set(event,list);
      if (event==="social" && social) {
        const current=social;
        queueMicrotask(()=>{ if (list.has(fn) && social===current) fn(current); });
      }
      if (event==="session" && session) {
        const current=session;
        queueMicrotask(()=>{ if (list.has(fn) && session===current) fn(current); });
      }
      if (port && handlers.get("turn")?.size && (event==="turn" || event==="message"))
        port.postMessage({turns:true,live:!!handlers.get("message")?.size});
      return () => list.delete(fn);
    },
    sendTurn(data, finished=false) {
      if (!port || !handlers.get("turn")?.size) throw Error("Wait for your turn");
      const turn = JSON.stringify(data);
      if (!turn || new TextEncoder().encode(turn).length > 4096) throw Error("Board exceeds 4096 bytes");
      port.postMessage({turn,finished});
    },
    sendTo(player,data) {
      if (!port || typeof player!=="string" || player.length!==36) throw Error("Choose a connected player");
      const wire=JSON.stringify(data);
      if (!wire || new TextEncoder().encode(wire).length>4096) throw Error("Message exceeds 4096 bytes");
      port.postMessage({player,wire});
    },
    send(data) {
      if (!port) throw Error("Wait for the room to connect");
      const wire = JSON.stringify(data);
      if (!wire || new TextEncoder().encode(wire).length > 4096) throw Error("Message exceeds 4096 bytes");
      port.postMessage(wire);
    }
  });
  addEventListener("message", e => {
    if (port || e.source !== parent || e.data !== "ams.page/v1" || !e.ports[0]) return;
    port = e.ports[0];
    if(controls)port.postMessage({controls});
    if(widget)port.postMessage({widget});
    advertiseActions();
    if(startCoEditing)port.postMessage({coedit:true});
    for(const entry of pendingIO.values())port.postMessage(entry.request);
    const ready = () => port.postMessage({ready:true,rememberRoom,turns:!!handlers.get("turn")?.size,live:!!handlers.get("message")?.size});
    // Folder apps load their scripts after the frame port is attached.
    // Wait for the bundle loader before choosing a live or turn session.
    ${loader ? 'window.addEventListener("load",ready,{once:true});' : 'ready();'}
    if (pending) {port.postMessage({save:pending});pending=undefined;}
    port.onmessage = ({ data }) => {
      if(data.widgetRequest){
        if(widget && !paused)port.postMessage({widget});
        return;
      }
      if(data.widgetAction){
        const {revision,team}=data.widgetAction;
        if(!paused && revision===widgetRevision && (team===0 || team===1))widgetAction?.({team});
        return;
      }
      if(data.mediaFrame) {
        const id=data.mediaFrame;
        try { mediaSessions.get(id)?.onFrame(data.packet); }
        finally { port.postMessage({media:"ack",id}); }
        return;
      }
      if(data.mediaEnded) {
        const session=mediaSessions.get(data.mediaEnded);
        mediaSessions.delete(data.mediaEnded);
        session?.onStop?.(data.reason);
        return;
      }
      if(data.event==="resume-play"){
        savingForMove=paused=undefined;
        if(hiddenForMove){
          hiddenForMove=false;
          window.dispatchEvent(new PageTransitionEvent("pageshow",{persisted:true}));
        }
        if(pending!==undefined){port.postMessage({save:pending});pending=undefined;}
        return;
      }
      if (data.agentCall) {
        const {id,action,input,generation}=data.agentCall;
        const handler=agentActions?.get(action);
        Promise.resolve().then(()=>{
          // A queued command for an old audience must never hit a new
          // registration, even if it advertises the same action names.
          if(paused || !handler || generation!==agentGeneration)throw Error();
          return handler(input);
        }).then(result=>{
          const json=JSON.stringify(result??null);
          if(json.length>16384)throw Error();
          port.postMessage({agentResult:id,json});
        }).catch(()=>port.postMessage({agentResult:id,failed:true}));
        return;
      }
      if(data.event==="checkpoint"){
        const id=savingForMove=data.value;
        // A game can finish async saves before the shell seals this frame.
        const hooks=handlers.get("checkpoint");
        // Older games write their last playable position on pagehide.
        // Keep the frame alive for rollback, as on a page-cache transition.
        if(!hooks?.size){
          hiddenForMove=true;
          window.dispatchEvent(new PageTransitionEvent("pagehide",{persisted:true}));
        }
        Promise.all(Array.from(hooks||[],async fn=>fn())).then(()=>{
          if(savingForMove!==id)return;
          paused=true;
          port.postMessage({checkpoint:id,save:JSON.stringify([...values])});
        },()=>{if(savingForMove===id)port.postMessage({checkpoint:id,failed:true});});
        return;
      }
      if(data.reply){
        const wait=pendingIO.get(data.reply);
        pendingIO.delete(data.reply);
        if(wait) data.error ? wait.reject(Error(data.error)) : wait.resolve(data.value);
        return;
      }
      if (data.event==="social") social=data.value;
      if (data.event==="session") session=data.value;
      for (const fn of handlers.get(data.event) || []) fn(data.value);
    };
  });
})();
${snapshot}
</script>` + (loader ? "<script>" + loader + "</script><body></body>" : html);
}

export type RoomRequest = {
  guest?: {thread:string;author:string;code:string};
  lobby?: boolean;
  mode?: string;
  action?: Action | SocialAction | "accept" | "decline" | "leave" | "status" | "send" | "chats" | "turns" | "move"
    | "show" | "rejoin" | "solo" | "invite" | "start" | "nearby" | "browse" | "choose" | "local" | "offline-host" | "offline-join" | "scan";
  fleet?: string;
  yes?: boolean;
  code?: string;
  request?: string;
  data?: unknown;
};

export function roomAction(req: RoomRequest, room: RoomState | undefined) {
  const action = req.action ?? "status";
  if (action === "status") return action;
  if (action === "host" || action === "match" || action === "join") {
    if (room && !room.ended) throw Error("Leave the current room first.");
    if (action === "join" && !/^\d{9}$/.test(req.code ?? "")) throw Error("Enter a nine-digit room number.");
    return action;
  }
  if (!room || room.ended) throw Error("Open a room first.");
  if (action === "accept" || action === "decline") {
    if (!room.review || room.review !== req.request) throw Error("The join request changed. Check room status.");
  } else if (action === "send") {
    const wire = JSON.stringify(req.data);
    if (room.lobby || !room.connected || !wire || new TextEncoder().encode(wire).length > 4096)
      throw Error("Connect a peer and provide at most 4096 bytes of JSON.");
  } else if (action !== "leave") throw Error("Unknown room action.");
  return action;
}

type Control = (request: RoomRequest, preview: boolean) => unknown;
// Each renderer controls only its mounted instance. The main window verifies
// the destination before forwarding a command to the owning renderer.
const rooms = new Map<Installation, Control>();
export function registerRoom(record: Installation, control: Control) {
  rooms.set(record,control);
  return () => { if (rooms.get(record) === control) rooms.delete(record); };
}
export function activeRoom(record: Installation) { return rooms.get(record); }

const inlinePages = new Map<Installation, () => Promise<void>>();
export function registerInlinePage(record:Installation,close:()=>Promise<void>){
  inlinePages.set(record,close);
  return ()=>{if(inlinePages.get(record)===close)inlinePages.delete(record);};
}
export async function closeInlinePage(record:Installation){
  const close=inlinePages.get(record);
  if(!close)return false;
  await close();
  return true;
}

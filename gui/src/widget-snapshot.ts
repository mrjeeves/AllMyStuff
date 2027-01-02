import type { AppLibrary } from "./app-library.svelte";
import { appOptions } from "./app-options.svelte";
import { deviceLock } from "./device-lock.svelte";
import { appKey, offersBrowser, type Installation } from "./fleet-apps";
import { app } from "./store.svelte";
import { isTauri } from "./tauri";
import { webFleetFiles } from "./browser/browser-fleetfiles";
import { publishFile } from "./app-export";
import { readCard, type CardPreview } from "./widget-card";
import { decodeJPEG, digest, encodeJPEG, jpegPrefix, validJPEG, widgetFile, widgetFolder, type ImageRef } from "./widget-file";

// A widget can move between pages or be duplicated. All copies of the same
// installation on this device share one preference. Images follow the layout.
export const canPreview = (record: Installation) => !!record.app.page || offersBrowser(record);
export const snapshotKey = (r: Installation) =>
  JSON.stringify(["widget-snapshot", app.fleetNetworkId, app.localId, r.app.id, r.instance, r.receivedFrom]);
export const snapshotEnabled = (r: Installation) => appOptions.get(snapshotKey(r), "snapshot");
export const layoutImageKey=(record:Installation,layout:string)=>snapshotKey(record)+"/"+layout;
type Snapshot = ImageRef & { image:string; pending?:boolean };
const cache = "ams-widget-snapshots";
let database: Promise<IDBDatabase> | undefined;
function open() {
  return database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(cache, 1);
    request.onupgradeneeded = () => request.result.createObjectStore("images");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function readSnapshot(record: Installation,layout="") {
  const key = layoutImageKey(record,layout);
  try {
    const db = await open();
    const shot = await new Promise<Snapshot | undefined>((resolve, reject) => {
      const request = db.transaction("images").objectStore("images").get(key);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    if (shot?.revision === widgetFile(app.fleetNetworkId??"",layout,record).revision &&
        shot.image.startsWith(jpegPrefix) && snapshotEnabled(record)) return shot;
  } catch { /* Storage is optional. */ }
  return undefined;
}

// The popout can update Home in another window. Never send pixels on the channel.
export function observeSnapshot(key: string, refresh: () => void) {
  if (typeof BroadcastChannel === "undefined") return;
  const channel = new BroadcastChannel(cache);
  channel.onmessage = e => { if (e.data === key || (typeof e.data==="string" && key.startsWith(e.data+"/"))) refresh(); };
  return () => channel.close();
}

export async function setSnapshot(key: string, enabled: boolean) {
  appOptions.set(key, "snapshot", enabled);
  if (!enabled) await clearSnapshot(key);
  if (appOptions.error) throw Error(appOptions.error);
}

export function clearSnapshot(key: string) {
  return saveSnapshot(key).catch(() => {
    throw Error("Couldn’t clear the saved snapshot on this device.");
  });
}

async function saveSnapshot(key: string, shot?: Snapshot, current = () => true, expected?:number) {
  const db = await open();
  if (!current()) return;
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction("images", "readwrite");
    const store = tx.objectStore("images");
    if (shot) {
      const request=store.get(key);
      request.onsuccess=()=>{
        const prior=request.result as Snapshot|undefined;
        if(current() && (expected===undefined ? !prior || prior.at<=shot.at || prior.revision!==shot.revision || prior.pin!==shot.pin : prior?.at===expected))
          store.put(shot,key);
      };
    }else{
      store.delete(key); // Pre-layout cache
      store.delete(IDBKeyRange.bound(key+"/",key+"/\uffff"));
    }
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
  if (expected===undefined && typeof BroadcastChannel !== "undefined") {
    const channel = new BroadcastChannel(cache);
    channel.postMessage(key);
    channel.close();
  }
}

// Home may display several widgets simultaneously. Reuse one in-flight
// ledger refresh for the whole board instead of listing the fleet per tile.
type Web=ReturnType<typeof webFleetFiles>;
let index: {fleet:string;device:string;ledger:typeof app.webLedger;web:Web;ready:Promise<void>}|undefined;
function browserIndex(fleet:string) {
  const ledger=app.webLedger,device=app.localId;
  const hosts=()=>app.webFleetPeers.filter(id=>{
    const peer=app.machineByAnyId(id);
    return peer?.online && !app.isKvm(peer);
  });
  if(!ledger || !hosts().length)throw Error("No Fleetfiles host.");
  if(index && index.ledger===ledger && index.fleet===fleet && index.device===device)return index;
  const web=webFleetFiles(ledger,device,fleet,hosts,()=>{},()=>{},()=>{});
  const entry={web,ledger,fleet,device,ready:web.refresh().finally(()=>{if(index===entry)index=undefined})};
  index=entry;
  return entry;
}

function viewerState(record:Installation,library:AppLibrary){
  const fleet=app.fleetNetworkId??"",layout=library.activeLayout;
  const file=widgetFile(fleet,layout,record);
  const key=layoutImageKey(record,layout);
  const pin=()=>library.widgets?.find(w=>w.pin.key===appKey(record.app.id))?.id;
  const id=pin();
  const valid=()=>!!id && id===pin() && !deviceLock.locked && snapshotEnabled(record) &&
    library.ready && library.installed.includes(record) && layout===library.activeLayout &&
    key===layoutImageKey(record,layout);
  const shared=()=>valid() && !!fleet && fleet===library.securityScope && (isTauri() || !!app.webLedger);
  const reference=()=>library.widgetImages.get(file.id);
  return {fleet,layout,file,key,id,valid,shared,reference};
}
type View=ReturnType<typeof viewerState>;

async function publish(view:View,library:AppLibrary,shot:Snapshot){
  const {file,key,fleet,shared,reference}=view;
  if(!shared() || !shot.pending)return;
  const old=reference();
  if(old && old.pin===shot.pin && old.revision===shot.revision && old.at>shot.at)return;
  const {at,pin,sha256,revision}=shot;
  const valid=()=>shared() && reference()?.sha256===old?.sha256;
  if(old?.sha256!==sha256){
    const bytes=decodeJPEG(shot.image);
    if(!validJPEG(bytes,sha256))return;
    const web=isTauri()?undefined:browserIndex(fleet);
    if(web)await web.ready;
    await publishFile(web?.web,{folders:[widgetFolder],name:file.name,
      blob:new Blob([bytes],{type:"image/jpeg"}),expected:old?.sha256},valid);
  }
  if(!valid())return;
  if(old?.sha256!==sha256 || old.pin!==pin || old.revision!==revision)
    await library.publishWidgetImage(fleet,file.id,{at,pin,sha256,revision});
  await saveSnapshot(key,{...shot,pending:false},shared,at);
}

async function fetchImage(view:View,ref:ImageRef){
  const {file,fleet}=view;
  let bytes:Uint8Array;
  if(isTauri()){
    const {invoke}=await import("@tauri-apps/api/core");
    const body=await invoke<string|null>("read_widget_file",{name:file.name,digest:ref.sha256});
    if(!body)return;
    bytes=decodeJPEG(jpegPrefix+body);
  }else{
    const {web,ready}=browserIndex(fleet);
    await ready;
    const head=web.index.get(file.path);
    if(!head || head.kind!=="file" || head.size>120_000 || head.sha256!==ref.sha256 || !view.shared())return;
    bytes=new Uint8Array(await (await web.read(head)).arrayBuffer());
  }
  return validJPEG(bytes,ref.sha256)?encodeJPEG(bytes):undefined;
}

// Return cached pixels immediately. The reference can precede the body,
// so retry only missing images and unpublished captures while Home is visible.
export function followSnapshot(record:Installation,library:AppLibrary,show:(shot?:Snapshot)=>void){
  const view=viewerState(record,library);
  const ref=view.reference(); // Svelte tracks layout and fleet record changes.
  if(!view.valid()){
    show(undefined);
    return;
  }
  let stopped=false,generation=0,timer:ReturnType<typeof setTimeout>;
  async function refresh(){
    clearTimeout(timer);
    const token=++generation;
    const current=()=>!stopped && token===generation && !document.hidden && view.valid();
    if(!current())return;
    const cached=await readSnapshot(record,view.layout);
    if(!current())return;
    const local=cached?.pin===view.id?cached:undefined;
    show(local);
    if(!view.shared())return;
    const remote=ref?.pin===view.id && ref?.revision===view.file.revision?ref:undefined;
    try{
      if(local?.pending && (!remote || local.at>=remote.at)){
        // Give the capturing popout a chance to finish its write first.
        if(Date.now()-local.at<8000){
          timer=setTimeout(refresh,9000);
          return;
        }
        await publish(view,library,local);
        return;
      }
      if(!remote || remote.sha256===local?.sha256 || (local && local.at>remote.at))return;
      const image=await fetchImage(view,remote);
      if(image && current()){
        const shot={...remote,image};
        // Commit the cache before the next focus or layout change can
        // trigger a second read. Storage failures must not hide the image.
        await saveSnapshot(view.key,shot,current).catch(()=>{});
        if(current())show(shot);
        return;
      }
    }catch{/* Keep displaying the last verified image. */}
    if(current())timer=setTimeout(refresh,20_000);
  }
  const stop=observeSnapshot(view.key,refresh);
  window.addEventListener("focus",refresh);
  document.addEventListener("visibilitychange",refresh);
  void refresh();
  return ()=>{
    stopped=true;clearTimeout(timer);stop?.();
    window.removeEventListener("focus",refresh);
    document.removeEventListener("visibilitychange",refresh);
  };
}

// Only accept pixels from the opaque sandbox. No image URLs, HTML or app API
// calls can cross this one-shot channel. The host bounds and re-encodes them.
function requestImage(target: Window): Promise<string | undefined> {
  return new Promise(resolve => {
    const {port1, port2} = new MessageChannel();
    const timeout = setTimeout(() => { port1.close(); resolve(undefined); }, 1800);
    port1.onmessage = ({data}) => {
      clearTimeout(timeout);
      port1.close();
      if (typeof ImageBitmap === "undefined" || !(data instanceof ImageBitmap)) return resolve(undefined);
      try {
        if (!data.width || !data.height || data.width * data.height > 4096 * 4096) return resolve(undefined);
        const scale = Math.min(1, 480 / Math.max(data.width, data.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(data.width * scale));
        canvas.height = Math.max(1, Math.round(data.height * scale));
        const ctx = canvas.getContext("2d")!;
        ctx.fillStyle = "white";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(data, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/jpeg", .76));
      } catch { resolve(undefined); }
      finally { data.close(); }
    };
    target.postMessage({kind:"ams.widget-snapshot/v1"}, "*", [port2]);
  });
}

function visible(frame: HTMLIFrameElement) {
  if (document.hidden || deviceLock.locked || app.settingsOpen || !frame.isConnected ||
      frame.closest("[hidden],[inert]") || document.querySelector("dialog[open]") ||
      ("popover" in HTMLElement.prototype && document.querySelector(":popover-open:not([data-window-close])"))) return;
  const {x,y,width,height} = frame.getBoundingClientRect();
  if (width < 64 || height < 64 || x < 0 || y < 0 || x+width > innerWidth + 1 || y+height > innerHeight + 1) return;
  if (document.elementFromPoint(x+width/2, y+height/2) !== frame) return;
  return {x, y, width, height};
}

type Viewer = {record: Installation; library: AppLibrary};
// One-way for this document. A media frame or a sensitive page may still
// display private pixels after the microphone or camera has stopped.
const privateFrames = new WeakSet<HTMLIFrameElement>();
const cardCleanup = new WeakMap<HTMLIFrameElement,()=>void>();
export function excludeWidgetFrame(frame:HTMLIFrameElement) {
  privateFrames.add(frame);
  cardCleanup.get(frame)?.();
}

// The small structured view stays on this device alongside the JPEG cache.
// Only an existing, opted-in pin may receive it. The usual snapshot remains
// the portable fallback on devices that have never opened the app.
export function widgetPublisher(frame:HTMLIFrameElement, viewer:Viewer, port:MessagePort, ready:()=>boolean) {
  const valid=()=>!disposed && !privateFrames.has(frame) && ready();
  let disposed=false, live:BroadcastChannel|undefined, generation=0;
  let last=0, timer:ReturnType<typeof setTimeout>|undefined;
  let pending:{card:unknown;interactive:boolean;revision:number}|undefined;
  function stopLive(){
    live?.postMessage("offline");
    live?.close();
    live=undefined;
  }
  cardCleanup.set(frame,()=>{
    disposed=true;
    clearTimeout(timer);
    stopLive();
    cardCleanup.delete(frame);
  });
  async function write(){
    timer=undefined;
    last=Date.now();
    const packet=pending;
    pending=undefined;
    if(!packet || !valid())return;
    const view=viewerState(viewer.record,viewer.library);
    if(!view.valid())return;
    const {revision,interactive}=packet;
    const card=readCard(packet.card);
    if(!card && packet.card!==null)return;
    const token=++generation;
    const current=()=>token===generation && valid() && view.valid();
    stopLive();
    const db=await open();
    if(!current())return;
    let channel:string|undefined;
    if(card?.kind==="score" && interactive===true && typeof BroadcastChannel!=="undefined"){
      channel="ams-widget-"+crypto.randomUUID();
      const bus=live=new BroadcastChannel(channel);
      bus.onmessage=({data})=>{
        if(!current() || bus!==live){bus.postMessage("offline");return;}
        if(data==="ping")bus.postMessage("online");
        else if(data===0 || data===1)port.postMessage({widgetAction:{team:data,revision}});
      };
    }
    const key=view.key+"/card";
    const tx=db.transaction("images","readwrite");
    const store=tx.objectStore("images");
    if(card)store.put({card,channel,at:Date.now(),pin:view.id,revision:view.file.revision},key);
    else store.delete(key);
    tx.oncomplete=()=>{
      if(typeof BroadcastChannel==="undefined")return;
      const bus=new BroadcastChannel(cache);
      bus.postMessage(key);
      bus.close();
    };
  }
  return (packet:typeof pending)=>{
    if(!packet || !Number.isSafeInteger(packet.revision) || !valid() ||
      !viewer.library.widgets?.some(w=>w.pin.key===appKey(viewer.record.app.id)))return;
    pending=packet;
    if(!timer){
      const run=()=>void write().catch(()=>stopLive());
      if(Date.now()-last>=200)run();
      else timer=setTimeout(run,200);
    }
  };
}

export function followCard(record:Installation,library:AppLibrary,show:(preview?:CardPreview)=>void){
  const view=viewerState(record,library);
  if(!view.valid()){show();return;}
  const key=view.key+"/card";
  let stopped=false, generation=0;
  async function read(){
    const token=++generation;
    const current=()=>!stopped && token===generation && view.valid();
    try{
      const db=await open();
      if(!current())return;
      const request=db.transaction("images").objectStore("images").get(key);
      request.onsuccess=()=>{
        if(!current())return;
        const entry=request.result;
        const card=entry?.pin===view.id && entry.revision===view.file.revision && readCard(entry.card);
        if(!card || !Number.isSafeInteger(entry.at)){show();return;}
        const channel=typeof entry.channel==="string" && /^ams-widget-[a-f0-9-]{36}$/.test(entry.channel)
          ? entry.channel : undefined;
        show({card,channel,at:entry.at});
      };
    }catch{ /* Keep the standard widget when storage is unavailable. */ }
  }
  const stop=observeSnapshot(key,read);
  window.addEventListener("focus",read);
  void read();
  return ()=>{stopped=true;stop?.();window.removeEventListener("focus",read);};
}
export function watchWidget(frame: HTMLIFrameElement, initial: Viewer) {
  let viewer = initial;
  let epoch = 0;
  let loads = 0;
  let timer: ReturnType<typeof setTimeout>;
  const native = isTauri() && navigator.platform.startsWith("Win");
  function schedule(delay: number) {
    clearTimeout(timer);
    timer = setTimeout(capture, delay);
  }
  async function capture() {
    const {record, library} = viewer;
    const view=viewerState(record,library);
    const generation = epoch;
    const pinned = () => !privateFrames.has(frame) && library.ready && library.installed.includes(record) &&
      library.widgets?.some(w => w.pin.key === appKey(record.app.id)) && snapshotEnabled(record);
    if (!pinned() || !frame.contentWindow || document.hidden || (record.app.page && loads > 1)) return;
    const rect = visible(frame);
    if (!rect || (native && (app.toasts.length || app.refreshProgress))) {
      schedule(3500);
      return;
    }
    const current = () => generation === epoch && view.valid() && !!pinned() &&
      (!native || (!app.toasts.length && !app.refreshProgress)) &&
      JSON.stringify(visible(frame)) === JSON.stringify(rect);
    try {
      let image: string | undefined;
      if (native) {
        const { invoke } = await import("@tauri-apps/api/core");
        if (!current()) return;
        const data = await invoke<string | null>("widget_snapshot", rect).catch(() => null);
        if (data) image = "data:image/jpeg;base64," + data;
      }
      if (!image && current()) image = await requestImage(frame.contentWindow);
      if (image && image.length <= 160_000 && view.id && current()) {
        const sha256=digest(decodeJPEG(image));
        const shot={image,at:Date.now(),sha256,pin:view.id,revision:view.file.revision,pending:!!view.fleet};
        await saveSnapshot(view.key,shot,current).catch(()=>{});
        if(current())await publish(view,library,shot);
      }
    } catch { /* A preview must never interrupt the running app. */ }
    finally {
      if (generation === epoch && pinned() && !document.hidden) schedule(20_000);
    }
  }
  function start() { epoch++; schedule(1000); }
  // Like the page bridge, never attach to a replacement document in srcdoc.
  function loaded() { loads++; start(); }
  frame.addEventListener("load", loaded);
  document.addEventListener("visibilitychange", start);
  window.addEventListener("focus", start);
  return {
    update(next: Viewer) {
      if (viewer.record !== next.record) start();
      viewer = next;
    },
    destroy() {
      epoch++;
      cardCleanup.get(frame)?.();
      clearTimeout(timer);
      frame.removeEventListener("load", loaded);
      document.removeEventListener("visibilitychange", start);
      window.removeEventListener("focus", start);
    },
  };
}

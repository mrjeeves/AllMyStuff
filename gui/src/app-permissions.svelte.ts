import { untrack } from "svelte";
import type { AppLibrary } from "./app-library.svelte";
import { PermissionRelay, type Answer, type Permission, type Review } from "./app-permissions";
import { app, canonicalNodeId } from "./store.svelte";
import { deviceLock } from "./device-lock.svelte";
import { onBundle, sendBundle } from "./tauri";

type Message = {scope:string;peer:string;packet:{appPermission?:number}};
let relay:PermissionRelay|undefined;
let reviews=$state.raw<Review[]>([]);

export const appPermissions = {
  get requests() { return reviews; },
  respond(ref:string,choice:Answer) {
    if (!relay || deviceLock.locked) throw Error("Unlock AMS to review permissions.");
    relay.respond(ref,choice);
  },
  offer(name:string,permission:Permission,answer:(choice:Answer)=>void,expires?:number) {
    return relay?.offer(name,permission,answer,expires) ?? (()=>{});
  },
  // Tauri delivers the authenticated event to Home and app popouts. Each
  // window owns its own prompts, but only Home receives remote inbox items.
  connect(library:AppLibrary,main:boolean) {
    const desk=new PermissionRelay({
      send:(scope,peer,packet)=>{ void sendBundle(scope,peer,packet).catch(()=>{}); },
      update:rows=>{ reviews=rows; },
    },main);
    relay=desk;
    let closed=false;
    function bind() {
      const scope=app.fleetNetworkId;
      const ready=scope && library.ready && !library.error && library.securityScope===scope &&
        library.policy===deviceLock.policy && !deviceLock.locked;
      const me=canonicalNodeId(app.localId);
      const members=new Map<string,string>();
      for (const member of app.ownedFleet?.members ?? []) {
        if (member.role==="limited") continue;
        const id=canonicalNodeId(member.device);
        members.set(id,member.label || app.machineByAnyId(id)?.label || id.slice(0,12));
      }
      const online=app.onlineFleetIds;
      untrack(()=>desk.bind(ready?scope:"",me,members,online));
    }
    const stop=$effect.root(()=>{ $effect(bind); });
    const off=onBundle<Message>(msg=>{
      if (closed || msg?.packet?.appPermission!==1 || typeof msg.peer!=="string") return;
      bind();
      desk.receive(msg.scope,canonicalNodeId(msg.peer),msg.packet);
    }).catch(()=>undefined);
    const resume=()=>{ if (!closed) { bind(); desk.tick(true); } };
    const hide=()=>desk.stop();
    const visible=()=>{ if (!document.hidden) resume(); };
    const interval=setInterval(()=>desk.tick(),5000);
    void off.then(resume);
    window.addEventListener("online",resume);
    window.addEventListener("pageshow",resume);
    window.addEventListener("pagehide",hide);
    document.addEventListener("visibilitychange",visible);
    return ()=>{
      closed=true;
      stop(); desk.stop(); relay=undefined;
      void off.then(fn=>fn?.());
      clearInterval(interval);
      window.removeEventListener("online",resume);
      window.removeEventListener("pageshow",resume);
      window.removeEventListener("pagehide",hide);
      document.removeEventListener("visibilitychange",visible);
    };
  }
};

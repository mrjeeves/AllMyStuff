import { invoke } from "@tauri-apps/api/core";
import { app, settingsTabs } from "./store.svelte";
import { isTauri, isMobile } from "./tauri";
import { isBuiltIn, isHome } from "./task-navigation";
import { builtInKey } from "./app-options.svelte";
import { appKey, type Installation } from "./fleet-apps";
import { closeInlinePage } from "./page-app";

type NativeWindow = {
  label:string; app?:string|null; visible?:boolean; focused?:boolean;
  minimized?:boolean; maximized?:boolean; fullscreen?:boolean;
};
type WindowRequest = {id?:string; action?:string; tab?:string; yes?:boolean; "dry-run"?:boolean};
export const desktop = () => isTauri() && !isMobile();
// Legacy custom IDs may be bare words. Never resolve one to Home by mistake.
const customId=(id?:string)=>id==="home" || id==="settings" ? "app:"+id : id;
function inlineApp(){
  if(app.settingsOpen)return "builtin:settings";
  const {page,selected}=app.taskLocation;
  return page==="userApp" ? customId(selected) : isBuiltIn(page) ? "builtin:"+page : undefined;
}
export async function windows(){
  const rows = desktop() ? await invoke<NativeWindow[]>("desktop_windows",{action:"list"})
    : [{label:"main",app:"home"}];
  return rows.map(row=>({...row,id:"window:"+row.label,
    app:row.label==="main" ? "home" : customId(row.app??undefined),
    inline:row.label==="main" ? inlineApp() : undefined}));
}
export async function secondaryFor(id:string){
  if(!desktop())return;
  return (await windows()).find(row=>row.app===customId(id) && row.label!=="main")?.label;
}
export async function openPages(records:Installation[]){
  const open = new Set((await windows()).flatMap(row=>[row.inline,row.app]));
  return records.filter(record=>record.app.page && open.has(customId(record.app.id)));
}
export async function forward(label:string, request:object){
  const reply=await invoke<{ok:boolean;result:unknown;error?:string}>("route_window_command",
    {label,request:{...request,expires:Date.now()+5000}});
  if(!reply.ok)throw Error(reply.error || "Check the target window.");
  return reply.result;
}
export async function refreshHere(allWindows:boolean){
  if(app.refreshing)return {refreshing:true,alreadyRunning:true};
  await app.restartNetwork(allWindows);
  return {requested:true,allWindows};
}

export async function windowCommand(req:WindowRequest, installed:Installation[], active:()=>boolean,
  launch:(id:string)=>Promise<unknown>){
  const preview=req["dry-run"]===true, target=req.id;
  const action=req.action ?? (target?"status":"list");
  const rows=await windows();
  if(!active())throw Error("The active desktop changed.");
  if(action==="list" && !target)return rows;
  if(!target)throw Error("Choose an ID from apps library or apps window.");
  const exact=target.startsWith("window:");
  const id=target==="settings" ? "builtin:settings" : target.startsWith("app:") ? customId(target.slice(4))! : target;
  const key=id.startsWith("builtin:") ? id.slice(8) : "";
  const builtIn=isBuiltIn(key) ? key : undefined;
  const record=installed.find(r=>customId(r.app.id)===id);
  if(!exact && !builtIn && !record && id!=="home")throw Error("Unknown app. Check apps library.");
  const row=rows.find(w=>exact ? w.id===target : w.app===id) ?? rows.find(w=>w.inline===id);
  const inline=row?.inline===id;
  const plan={id,action,window:row?.id,inline,open:!!row};
  if(req.tab && !(builtIn==="settings" && action==="open"))throw Error("Choose a Settings tab with window builtin:settings --action open.");
  if(action==="status")return {...plan,state:row};
  if(action==="settings"){
    if(!builtIn && !record)throw Error("Choose an app ID for its settings.");
    const selected=builtIn ? builtInKey(builtIn) : appKey(record!.app.id);
    if(!preview)await app.openSettings("apps",undefined,selected);
    return {id,action,selected,requested:!preview};
  }
  if(action==="open"){
    if(exact)throw Error("Use focus for an existing window.");
    const tab=req.tab==="storage"?"files":req.tab;
    const section=settingsTabs.find(t=>t===tab);
    if(tab && !section)throw Error("Unknown Settings tab. Check apps window --help.");
    if(!preview){
      if(builtIn==="settings" && section)await app.openSettings(section);
      else if(id==="home")await app.openTask("home");
      else if(!row){
        if(builtIn)await app.openTask(builtIn);
        else return launch(record!.app.id);
      }
      if(desktop() && row)await invoke("desktop_windows",{label:row.label,action:"focus"});
    }else if(!row && record)return launch(record.app.id);
    return {...plan,tab:req.tab,requested:!preview};
  }
  if(!row)throw Error("Window is not open. Check apps window.");
  if(!["refresh","focus","minimize","maximize","fullscreen","restore","close"].includes(action))
    throw Error("Unknown window action.");
  if(preview)return plan;
  if(action==="close" && !req.yes)throw Error("Preview close with --dry-run or confirm with --yes.");
  if(action==="refresh"){
    if(row.label!=="main")return {...plan,...await forward(row.label,{op:"refresh"}) as object};
    return {...plan,...await refreshHere(id==="home" || (!app.settingsOpen && isHome(app.taskLocation.page)))};
  }
  if(action==="close" && inline){
    // Closing an inline app must never close the desktop hosting it.
    if(builtIn==="settings")app.settingsOpen=false;
    else if(!record || !await closeInlinePage(record))app.backFromApp();
    return {...plan,requested:true};
  }
  if(!desktop())throw Error("Native window controls need AMS desktop.");
  await invoke("desktop_windows",{label:row.label,action});
  return {...plan,requested:true};
}

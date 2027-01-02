import { invoke } from "@tauri-apps/api/core";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { appOptions, builtInKey, controlScope } from "./app-options.svelte";
import { appKey, type Installation } from "./fleet-apps";
import { appIds } from "./task-navigation";

// Persist a stable installation identity, never an invocation. Deep links,
// rooms and temporary access requests must not be replayed at startup.
export function restartToken(record:Installation, device:string, fleet:string|null) {
  if (!record.instance) return;
  const key = JSON.stringify([controlScope(record,device,fleet),record.receivedFrom]);
  return bytesToHex(sha256(new TextEncoder().encode(key)));
}

export function restartTargets(installed:Installation[], device:string, fleet:string|null) {
  const targets:Record<string,string> = {};
  for (const page of appIds) {
    // Performance has its own native placement and launch path.
    if (page !== "performance" && !appOptions.get(builtInKey(page),"inline",false)) targets[page]="";
  }
  for (const record of installed) {
    const def=record.app;
    if (appOptions.get(appKey(def.id),"inline",def.desktop==="main-if-open")) continue;
    const token=restartToken(record,device,fleet);
    if (token) targets["userApp-"+def.id]=token;
  }
  return targets;
}

export function rememberInstallation(id:string,token:string) {
  return invoke<void>("remember_app_installation",{id,token});
}

// A minimized login can complete all hydration before the first reveal.
// Focus and visibility events can arrive together, so coalesce them. Native
// code consumes the previous session once, even across Home webview reloads.
export function onDesktopShown(eligible:()=>Record<string,string> | undefined) {
  let stopped=false, busy=false, again=false;
  const stop=()=>{
    if (stopped) return;
    stopped=true;
    window.removeEventListener("focus",run);
    document.removeEventListener("visibilitychange",run);
  };
  async function run() {
    if (stopped || document.hidden) return;
    if (busy) { again=true; return; }
    const targets=eligible();
    if (!targets) return;
    busy=true;
    try {
      if (await invoke<boolean>("restore_app_windows",{eligible:targets})) stop();
    } catch (error) {
      console.warn("Couldn’t restore the previous windows",error);
    } finally {
      busy=false;
      if (again) { again=false; void run(); }
    }
  }
  window.addEventListener("focus",run);
  document.addEventListener("visibilitychange",run);
  void run();
  return stop;
}

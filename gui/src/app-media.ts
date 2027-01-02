import type { Installation } from "./fleet-apps";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";

export const inputs = {
  microphone: { name: "Microphone", icon: "mic", result: "recording" },
  camera: { name: "Camera", icon: "camera", result: "photo" },
} as const;
export type Input = keyof typeof inputs;
export type Use = "live" | "capture";
export type Decision = "ask" | "allow" | "block";
export const changed = "ams-media-permission";
export function isInput(value: unknown): value is Input {
  return value === "microphone" || value === "camera";
}

// This key never enters app storage, a synced preference, an export or a room.
// Keep grants through updates from the same known source, never a source switch
// (even a switch retaining the old app's save slot). Bind anonymous copies to content.
function permissionId(record: Installation, fleet: string | null | undefined,
  device: string, pin?: {url:string; key:string; id:string}) {
  const page = record.app.page;
  const origin = pin ? [pin.url, pin.id, pin.key] :
    record.source === "own" || record.receivedFrom ? null : page?.bundle?.sha256 ?? page?.html;
  const identity = [fleet, device, record.app.id, record.instance, record.source,
    record.receivedFrom, record.originalSender, origin];
  return bytesToHex(sha256(new TextEncoder().encode(JSON.stringify(identity))));
}
export function mediaScope(...args: Parameters<typeof permissionId>) {
  return "ams.app-media.v1/" + permissionId(...args);
}
export function agentScope(...args: Parameters<typeof permissionId>) {
  // Start all installations on Allow. v1 held preview-only per-action decisions.
  return "ams.app-agent.v2/" + permissionId(...args);
}
export function documentScope(...args: Parameters<typeof permissionId>) {
  return "ams.app-documents.v1/" + permissionId(...args);
}
export function documentAccess(scope:string):Decision {
  try{
    const v=localStorage.getItem(scope);
    if(v==="allow" || v==="block")return v;
  }catch{}
  return "ask";
}
export function setDocumentAccess(scope:string,choice:Decision) {
  if(choice==="ask")localStorage.removeItem(scope);
  else localStorage.setItem(scope,choice);
  window.dispatchEvent(new CustomEvent(changed,{detail:scope}));
}
const key = (scope:string, input:Input, use:Use) => scope + "/" + input + "/" + use;
export function decision(scope:string, input:Input, use:Use): Decision {
  try {
    const value = localStorage.getItem(key(scope,input,use));
    return value === "allow" || value === "block" ? value : "ask";
  } catch { return "ask"; }
}
export function remember(scope:string, input:Input, use:Use, choice:Decision) {
  const k = key(scope,input,use);
  if (choice === "ask") localStorage.removeItem(k);
  else localStorage.setItem(k,choice);
  window.dispatchEvent(new CustomEvent(changed, {detail:k}));
}

// The call encoder produces 20 ms mono PCM16 buffers. Only the host accumulates
// these in capture mode. The page receives a file only after the user accepts it.
export function recording(chunks: Int16Array[], rate: number) {
  const length = chunks.reduce((n,c) => n + c.byteLength, 0);
  const data = new DataView(new ArrayBuffer(44 + length));
  const ascii = (at:number, s:string) => [...s].forEach((c,i) => data.setUint8(at+i,c.charCodeAt(0)));
  ascii(0,"RIFF");
  data.setUint32(4,length+36,true);
  ascii(8,"WAVEfmt ");
  data.setUint32(16,16,true);
  data.setUint16(20,1,true);
  data.setUint16(22,1,true);
  data.setUint32(24,rate,true);
  data.setUint32(28,rate*2,true);
  data.setUint16(32,2,true);
  data.setUint16(34,16,true);
  ascii(36,"data");
  data.setUint32(40,length,true);
  let offset = 44;
  for (const chunk of chunks) for (const v of chunk) {
    data.setInt16(offset,v,true);
    offset += 2;
  }
  return new Blob([data.buffer],{type:"audio/wav"});
}

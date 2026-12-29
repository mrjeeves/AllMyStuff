import type { SiteAdvert } from "../types";

const control = "allmystuff/control/v1";
const media = "allmystuff/media/v1";
type Send = (peer:string,channel:string,data:unknown) => boolean;
type Frame = { t:string; kind:string; route_id?:string; reason?:string; route?:string; conn?:number; data?:string };
type Target = "home" | "version" | "power" | "launcher";
type Allowed = (peer:string,port:number,target:Target) => boolean;

// A browser has no native port listener. An explicitly published, self-contained
// page can travel over the same bounded GET / as a service preview. Never turn
// a regular service response, a redirect or a frame-restricted site into an app.
const pagePolicy = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";
function appDocument(head:string,status:string,body:string,id:string) {
  const headers = new Headers();
  for(const line of head.split("\r\n").slice(1)){
    const at=line.indexOf(":");
    if(at<=0 || /^\s/.test(line)) throw Error("Invalid app response.");
    headers.append(line.slice(0,at),line.slice(at+1).trim());
  }
  const policy=headers.get("content-security-policy");
  if(status!=="200" || headers.get("x-ams-app")!==id ||
      !/^text\/html(?:\s*;\s*charset=utf-8)?$/i.test(headers.get("content-type")??"") ||
      headers.has("x-frame-options") || headers.has("content-disposition") || headers.has("location") ||
      (policy!==null && policy!==pagePolicy)) {
    throw Error("This service needs a desktop mapping. Use desktop AMS to open it.");
  }
  // A data URL has an opaque origin, even outside the iframe. Do not use
  // srcdoc or a blob belonging to the signed-in workspace.
  const guard='<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="'+pagePolicy+'">';
  return "data:text/html;charset=utf-8,"+encodeURIComponent(guard+body);
}

function response(raw:string, appId?:string) {
  const split = raw.indexOf("\r\n\r\n");
  const head = raw.slice(0,split);
  const status = head.match(/^HTTP\/1\.[01] (\d{3})[^\r\n]*/);
  if (!status || split < 0 || split > 32768) throw new Error("The service didn't return an HTTP response.");
  let body = raw.slice(split+4);
  if (/\r\ntransfer-encoding:\s*chunked/i.test(head)) {
    let decoded = "";
    let offset = 0;
    for (;;) {
      const end = body.indexOf("\r\n",offset);
      const size = parseInt(body.slice(offset,end),16);
      if (end < 0 || !Number.isSafeInteger(size) || size < 0 || end+2+size > body.length)
        throw new Error("Incomplete HTTP response.");
      if (!size) break;
      decoded += body.slice(end+2,end+2+size);
      offset = end+size+4;
    }
    body = decoded;
  } else {
    const length = head.match(/\r\ncontent-length:\s*(\d+)/i);
    if (length && Number(length[1]) !== body.length) throw new Error("Incomplete HTTP response.");
  }
  const text = new TextDecoder().decode(Uint8Array.from(body, c=>c.charCodeAt(0)));
  const page=appId ? appDocument(head,status[1],text,appId) : undefined;
  let preview = "";
  if (/\r\ncontent-type:\s*application\/json/i.test(head) || /^[\s]*[{\[]/.test(text)) {
    try { preview = JSON.stringify(JSON.parse(text),null,2); } catch { preview = text; }
  } else if (/\r\ncontent-type:\s*text\/plain/i.test(head)) preview = text;
  return { status:status[0], preview:preview.slice(0,4096), bytes:body.length, ...(page?{page}:{}) };
}

/** One read-only HTTP request per Sites route. No loopback listener,
 * credentials, redirects, cookies or HTML execution in the AMS origin. */
export function createSitesClient(local:string, send:Send, allowed:Allowed, traffic?:import("./route-traffic").BrowserRouteTraffic) {
  const active = new Map<string,{peer:string; onFrame:(f:Frame)=>void; check:()=>void}>();
  return {
    reconcile() { for (const route of active.values()) route.check(); },
    receive(peer:string,channel:string,payload:unknown) {
      if (!payload || typeof payload !== "object") return;
      const f = payload as Frame;
      const id = channel === control && f.t === "route" ? f.route_id :
        channel === media && f.t === "site" && f.conn === 1 ? f.route : undefined;
      const pending = id && active.get(id);
      if (pending && peer === pending.peer) pending.onFrame(f);
    },
    read(peer:string, site:SiteAdvert, target:Target, signal:AbortSignal, appId?:string) {
      return new Promise<ReturnType<typeof response>>((resolve,reject) => {
        signal.throwIfAborted();
        if(appId && (target!=="home" || site.scheme!=="http")) throw Error("This app requires an HTTP home page.");
        const {port} = site;
        if (!Number.isInteger(port) || port < 1 || port > 65535 || !allowed(peer,port,target))
          throw new Error("The service is offline or no longer shared.");
        const from = peer + ":site:tcp:" + port;
        const to = local.split("-")[0] + ":site-view:" + port + "-" + crypto.randomUUID();
        const route = "route:" + from + "→" + to;
        let seq = 0, started = false, raw = "";
        const path = target === "version" ? "/api/application/version" :
          target === "power" ? "/api/mesh/host-power" : target==="launcher"?"/.well-known/ams-launch.json":"/";
        const wire = (kind:string, fields:object = {}) =>
          send(peer,media,{t:"site",kind,conn:1,route,seq:++seq,...fields});
        const timer = setTimeout(()=>end("The service timed out."),12000);
        function cancel() { end("Request cancelled."); }
        function end(error?:string) {
          if (!active.delete(route)) return;
          traffic?.end(route);
          clearTimeout(timer);
          signal.removeEventListener("abort",cancel);
          if (started) wire("close");
          send(peer,control,{t:"route",kind:"teardown",route_id:route});
          if (error) return reject(new Error(error));
          try { resolve(response(raw,appId)); } catch(e) { reject(e); }
        }
        function check() { if (!allowed(peer,port,target)) end("Service access ended."); }
        active.set(route,{peer,check,onFrame(frame) {
          check();
          if (!active.has(route)) return;
          if (frame.t === "route") {
            if (frame.kind === "teardown" || frame.kind === "reject") return end(frame.reason || "Host declined the service route.");
            if (started || frame.kind !== "accept") return;
            started = true;
            traffic?.start({ id:route, from, to, media:"generic" });
            const get = `GET ${path} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nAccept-Encoding: identity\r\nConnection: close\r\n\r\n`;
            const request = {data:btoa(get)};
            if (!wire("open",{port}) || !wire("data",request)) end("Service disconnected.");
            else traffic?.count(route,"sent",request);
          } else if (started && frame.kind === "data" && typeof frame.data === "string") {
            try {
              if (frame.data.length > 65536) return end("Invalid service frame.");
              raw += atob(frame.data);
              traffic?.count(route,"received",frame);
              if (raw.length > 262144) end("The response exceeds the 256 KiB preview limit.");
            } catch { end("Invalid service response."); }
          } else if (started && frame.kind === "close") end();
        }});
        signal.addEventListener("abort",cancel,{once:true});
        if (!send(peer,control,{t:"route",kind:"offer",route:{id:route,from,to,media:"generic"},video:[],audio:[]}))
          end("The remote service is offline.");
      });
    }
  };
}

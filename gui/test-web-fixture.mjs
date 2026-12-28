import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { once } from "node:events";
import { extname } from "node:path";

export async function serveBundle(t) {
  const server=createServer(async(req,res)=>{
    const path=new URL(req.url,"http://localhost").pathname;
    if(!/^\/(app\/|assets\/|apple-touch-icon.png|favicon.svg)/.test(path))return res.writeHead(404).end();
    const file=new URL("./dist-browser"+(path==="/app/"?"/app/index.html":path),import.meta.url);
    const mime={".js":"text/javascript",".html":"text/html",".wasm":"application/wasm",".css":"text/css",".webmanifest":"application/manifest+json"};
    try{
      const data=await readFile(file);
      res.writeHead(200,{"Content-Type":mime[extname(file.pathname)]??"application/octet-stream"}).end(data);
    }catch{res.writeHead(404).end();}
  });
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  t.after(()=>{server.closeAllConnections();server.close();});
  return "http://127.0.0.1:"+server.address().port+"/app/";
}

export async function syntheticGameAudio(page) {
  await page.evaluate(()=>{
    // A local oscillator exercises the real capture worklet and WebRTC
    // channels without prompting for, or recording, a physical device.
    window.captures=[];
    navigator.mediaDevices.getUserMedia=async()=>{
      const context=new AudioContext();
      const sink=context.createMediaStreamDestination();
      const wave=context.createOscillator();
      wave.connect(sink);
      wave.start();
      window.captures.push(sink.stream.getAudioTracks()[0]);
      await context.resume();
      return sink.stream;
    };
    window.packets=0;
    const start=AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start=function(...args){window.packets++;return start.apply(this,args);};
  });
}

// Minimal in-memory NIP-01 relay for isolated WebRTC tests.
export function relay(host = "nos.lol", scope) {
  const sockets = new Set(), presence = new Map();
  let online = true;
  return {
    seedPresence(event) { presence.set(event.pubkey, event); },
    forgetPresence(room) {
      const before = presence.size;
      for (const [key,event] of presence) {
        if (event.tags.some(([tag,value]) => tag === "r" && value === room)) presence.delete(key);
      }
      return before - presence.size;
    },
    connect(socket) {
      if (!online || new URL(socket.url()).hostname !== host) return socket.close();
      const filters = new Map();
      const deliver = event => {
        for (const [id,filter] of filters) {
          if (filter.kinds && !filter.kinds.includes(event.kind)) continue;
          if (Object.entries(filter).some(([key,values])=> key.startsWith("#") &&
            !event.tags.some(([tag,val])=>tag === key.slice(1) && values.includes(val)))) continue;
          socket.send(JSON.stringify(["EVENT",id,scope ? {...event,mom_scope:scope} : event]));
        }
      };
      const member = {socket,deliver};
      sockets.add(member);
      socket.onClose(()=>sockets.delete(member));
      socket.onMessage(raw=>{
        const [op,data,filter] = JSON.parse(raw);
        if (op === "REQ") {
          filters.set(data,filter);
          if (data.endsWith("presence")) for (const e of presence.values()) deliver(e);
          socket.send(JSON.stringify(["EOSE",data]));
        } else if (op === "EVENT") {
          if (JSON.parse(data.content).kind === "announce") presence.set(data.pubkey,data);
          for (const peer of sockets) if (peer !== member) peer.deliver(data);
        }
      });
    },
    async down() {
      online = false;
      await Promise.all([...sockets].map(s=>s.socket.close()));
    }
  };
}

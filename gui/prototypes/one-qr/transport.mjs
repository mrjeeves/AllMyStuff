import { readInvite } from "../../src/phone-setup.ts";

const prefix = "ams:lab:1:";
const fail = () => { throw Error("Invalid local pairing code. Scan a new code from this PC."); };

function bytes(value) {
  if (typeof value !== "string" || !/^[\w-]{43}$/.test(value)) fail();
  const decoded = atob(value.replaceAll("-","+").replaceAll("_","/")+"=");
  if (btoa(decoded).replaceAll("+","-").replaceAll("/","_").slice(0,-1) !== value) fail();
  return Uint8Array.from(decoded,c=>c.charCodeAt(0));
}

export function makeCode({address, hash, phone}, invite) {
  // Never serialize the PC credential into the phone's QR.
  return prefix + [address,hash,phone,invite].join("|");
}
export function parseCode(text) {
  if (!text.startsWith(prefix) || text.length > 350) fail();
  const parts = text.slice(prefix.length).split("|");
  if (parts.length !== 4) fail();
  const [address, hash, phone, invite] = parts;
  const {owner} = readInvite(invite);
  const [ip, port] = address.split(":");
  const [a,b] = ip.split(".").map(Number);
  const loopback = ip === "127.0.0.1" && ["127.0.0.1","localhost","qr-lab.test"].includes(location.hostname);
  if (!/^\d{1,3}(\.\d{1,3}){3}:\d{4,5}$/.test(address) ||
      ip.split(".").some(s => Number(s) > 255 || String(Number(s)) !== s) ||
      Number(port)<1024 || Number(port)>65535 || String(Number(port)) !== port ||
      !(loopback || a === 10 || a === 172 && b>=16 && b<=31 || a===192 && b===168)) fail();
  bytes(hash); bytes(phone);
  return { address,hash,phone,invite,owner };
}

let writer, connection, remote;
const channels = new Map();
const encoder = new TextEncoder();
export function stop() {
  connection?.close();
  connection = writer = undefined;
}
export function send(frame) {
  if (writer) writer.write(encoder.encode(JSON.stringify(frame)+"\n")).catch(stop);
}
export function expectPeer(id) {
  if (remote || !/^[a-z2-7]{52}$/.test(id)) fail();
  remote = id;
}

export async function connect(info, role, control, lost) {
  if (!globalThis.WebTransport) throw Error("This browser does not support WebTransport.");
  const transport = connection = new WebTransport("https://"+info.address+"/"+role,{
    serverCertificateHashes:[{algorithm:"sha-256",value:bytes(info.hash)}],
  });
  transport.closed.catch(()=>{});
  const timer = setTimeout(()=>transport.close(),20000);
  try {
    await transport.ready;
    const stream = await transport.createBidirectionalStream();
    const reader = stream.readable.getReader();
    writer = stream.writable.getWriter();
    await writer.write(bytes(role === "pc" ? info.desktop : info.phone));
    const {value} = await reader.read();
    if (value?.[0] !== 1) fail();
    void pump(reader,value.subarray(1),control).catch(()=>{}).finally(()=>{
      if (connection === transport) { stop(); lost(); }
    });
  } catch {
    stop();
    throw Error("Couldn’t verify the PC. Allow local network access, check the Wi-Fi connection and scan a fresh code.");
  } finally { clearTimeout(timer); }
}

async function pump(reader, first, control) {
  const decoder = new TextDecoder("utf-8",{fatal:true});
  let buffer = "", block = first;
  while (block) {
    buffer += decoder.decode(block,{stream:true});
    let index;
    while ((index = buffer.indexOf("\n")) !== -1) {
      if (index > 65536) fail();
      const packet = JSON.parse(buffer.slice(0,index));
      buffer = buffer.slice(index+1);
      if (packet.type === "join") control(packet);
      else if (remote && packet.from === remote) channels.get(packet.lane)?.(packet);
    }
    if (buffer.length > 65536) fail();
    block = (await reader.read()).value;
  }
}

// One peer and two successive AMS sessions. The temporary connection carries
// signaling only. Device authentication and ownership run over normal WebRTC.
export async function openBrowserVenue({mesh,deviceId,signal,onMessage,onAdmitted}) {
  const lane = mesh.startsWith("amsclaim-") ? "claim" : "fleet";
  if (!remote || !writer || channels.has(lane)) fail();
  function publish(kind, fields={}) {
    if (!signal.aborted) send({ ...fields, lane, kind, from:deviceId, peer_id:deviceId });
  }
  channels.set(lane, frame=>{
    if (!["announce","offer","answer","candidate"].includes(frame.kind)) return;
    if (frame.kind === "announce" && frame.first) publish("announce");
    onMessage(frame);
  });
  signal.addEventListener("abort",()=>channels.delete(lane),{once:true});
  setTimeout(()=>{if (!signal.aborted) onAdmitted();},0);
  return {
    announce:()=>publish("announce",{first:true}),
    direct:(id,kind,fields)=>{ if (id === remote) publish(kind,fields); }
  };
}

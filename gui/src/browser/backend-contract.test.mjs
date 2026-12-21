import { createClaims, matchingOffer, ownershipChannel } from "./browser-claims.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { browserCommand, registerBrowserBackend } from "./browser-backend.ts";
import { createBrowserControls } from "./browser-controls.ts";
import { recordFrame, recordSignal, trafficCapture } from "./browser-traffic.ts";
import { browserAudio } from "./browser-audio.ts";
import { playReceiver } from "./browser-playback.ts";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");

test("every desktop and node command has one browser disposition", () => {
  const gui = read("../../src-tauri/src/main.rs").split("tauri::generate_handler![")[1]
    .split("])")[0].replace(/\/\/[^\n]*/g, "").split(",")
    .map(s => s.trim().split("::").at(-1)).filter(Boolean);
  const dispatch = read("../../../node/src/node_control.rs").split("pub async fn dispatch(")[1].split("\n}")[0];
  const node = [...dispatch.matchAll(/^\s{8}((?:"[a-z0-9_]+"(?: \| )?)+)\s*=>/gm)]
    .flatMap(match => match[1].split(" | ").map(s => s.slice(1, -1)));
  assert.ok(gui.length > 100 && node.length > 100);
  const listed = read("../../BROWSER.md").split("\n")
    .filter(line => /^\| (Connected|Adapted|Gap|Native) \|/.test(line))
    .flatMap(line => [...line.matchAll(/`([a-z0-9_]+)`/g)].map(m => m[1]));
  assert.deepEqual(listed.sort(), [...new Set([...gui, ...node])].sort());
});

test("dispatch exposes only registered operations", () => {
  registerBrowserBackend({ hello: () => 7 });
  assert.equal(browserCommand("hello")({}), 7);
  assert.equal(browserCommand("constructor"), undefined);
  assert.equal(browserCommand("missing"), undefined);
  registerBrowserBackend({});
});

test("a site response must match a current request and a still-authorized peer", () => {
  const sent = [], replies = [];
  let allowed = false;
  const controls = createBrowserControls({
    peerCommand: cmd => JSON.stringify({ cmd }),
    siteReply: () => JSON.stringify({ services: [], exposed: { "443": "Website" } }),
  }, {
    owns: () => allowed, send: (...args) => !!sent.push(args), sites: event => replies.push(event),
    label: String, notice: assert.fail,
  });
  const request = () => controls.commands.site_remote_list({ node: "host-XX" });
  const reply = peer => controls.receive(peer, "allmystuff/control/v1", { t: "site" });
  request();
  for (const cmd of ["site_remote_set_exposed", "kvm_attach", "restart_node"]) {
    assert.throws(() => controls.commands[cmd]({ node: "host" }), /verified fleet/);
  }
  assert.equal(sent.length, 0);
  allowed = true;
  request();
  request();
  assert.equal(sent.length, 1);
  reply("other");
  allowed = false;
  reply("host");
  controls.reconcile(new Set(["host"]));
  allowed = true;
  reply("host");
  assert.equal(replies.length, 0);
  request();
  reply("host");
  reply("host");
  assert.deepEqual(replies, [{ from: "host", services: [], exposed: { "443": "Website" } }]);
});

test("device support binds status and pre-approval to the selected fleet peer", async () => {
  const fleet = new Set(["pc","laptop"]);
  const sent = [];
  const controls = createBrowserControls({
    peerCommand: (name,args) => JSON.stringify({name,...JSON.parse(args)}),
    supportReply: wire => wire,
  }, {
    owns: peer=>fleet.has(peer), send: (...args)=>!!sent.push(args), notice:assert.fail,
    sites:assert.fail, label:String,
  });
  const call = controls.commands.device_support;
  const reply = (peer, request, number) => controls.receive(peer, "allmystuff/control/v1", {
    t:"app",kind:"device_support_result",request,status:{supportId:number},
  });
  await assert.rejects(call({node:"guest",action:"arm"}), /verified fleet/);
  const status = call({node:"laptop-ABCDE",action:"status"});
  const arm = call({node:"pc",action:"arm"});
  assert.deepEqual(sent.map(([peer,,frame])=>[peer,frame.action]),[["laptop","status"],["pc","arm"]]);
  const first = sent[0][2].request, second = sent[1][2].request;
  reply("pc",first,"wrong");
  reply("laptop",second,"wrong");
  reply("pc",second,"123456789");
  reply("laptop",first,"987654321");
  assert.equal((await status).supportId,"987654321");
  assert.equal((await arm).supportId,"123456789");
  const revoked = call({node:"pc",action:"approve",technician:"tech",sessionId:"s"});
  fleet.delete("pc");
  reply("pc",sent.at(-1)[2].request,"denied");
  await assert.rejects(revoked,/access ended/);
  const disconnected = call({node:"laptop",action:"status"});
  controls.reconcile(new Set());
  await assert.rejects(disconnected,/disconnected/);
});

test("capture counts encoded frames, hides codes and stops at the deadline", t => {
  let now = 0;
  t.mock.method(Date, "now", () => now);
  t.after(() => trafficCapture("stop"));
  const first = trafficCapture("start");
  recordFrame("cec-123456789", { kind: "channel" }, "sent", 23);
  recordSignal("amsclaim-secret", true, "received");
  now = 3000;
  const live = trafficCapture();
  assert.deepEqual(first.meshes, []);
  assert.equal(live.meshes[0].totals.app.sent, 23);
  assert.equal(live.meshes[0].totals.app_frames.sent, 1);
  assert.equal(live.meshes[1].totals.presence.received, 1);
  assert.doesNotMatch(JSON.stringify(live), /secret|123456789/);
  now = 120100;
  recordFrame("cec-123456789", { kind: "channel" }, "sent", 25);
  const final = trafficCapture();
  assert.equal(final.status, "complete");
  assert.equal(final.elapsedMs, 120000);
  assert.equal(final.meshes[0].totals.app.sent, 23);
});

test("audio deinterleaves, drops replays and bounds the queue", t => {
  const starts = [];
  let closed = false;
  globalThis.window = new EventTarget();
  globalThis.AudioContext = class {
    currentTime = 0;
    state = "running";
    createBuffer(count, length) {
      const channels = Array.from({ length: count }, () => Array(length));
      return { duration: 0.1, channels, getChannelData: i => channels[i] };
    }
    createBufferSource() {
      return { connect() {}, start(at) { starts.push([at, this.buffer.channels]); } };
    }
    async close() { closed = true; }
  };
  t.after(() => { delete globalThis.AudioContext; delete globalThis.window; });
  const audio = browserAudio();
  for (const seq of [0, 0, 1, 2, 3, 4]) {
    audio.play({ seq: () => seq, rate: () => 48000, channels: () => 2,
      samples: () => new Int16Array([16384, -16384, 0, -32768]) });
  }
  assert.deepEqual(starts[0], [0.04, [[0.5, 0], [-0.5, -1]]]);
  assert.equal(starts.length, 3);
  audio.close();
  assert.equal(closed, true);
});

function claimFixture() {
  const sent = [], accepted = [];
  let events, closed = 0;
  const claims = createClaims({ id: "me" }, {
    network: code => "amsclaim-" + code,
    message: () => ({ t: "ownership", kind: "claim", owner: "me" }),
    connect(_network, handlers) {
      events = handlers;
      return {
        sendChannel(peer, channel, message) { sent.push({ peer, channel, message }); return true; },
        close() { closed++; },
      };
    },
    progress() {},
    async accept(target) { accepted.push(target.peer); },
  });
  return { claims, sent, accepted, events: () => events, closed: () => closed };
}

test("Local offers never authorize public claims, or vice versa", t => {
  let now = 100;
  t.mock.method(Date, "now", () => now);
  const local = Symbol(), remote = {};
  assert.equal(matchingOffer("local", 200, local, undefined, false), local);
  assert.equal(matchingOffer("mesh", 200, local, undefined, true), undefined);
  assert.equal(matchingOffer("code", 200, local, undefined, true), undefined);
  assert.equal(matchingOffer("local", 200, undefined, remote, true), undefined);
  assert.equal(matchingOffer("mesh", 200, undefined, remote, false), undefined);
  assert.equal(matchingOffer("mesh", 200, undefined, remote, true), remote);
  assert.equal(matchingOffer("code", 200, undefined, remote, false), remote);
  assert.notEqual(matchingOffer("local", 200, Symbol(), undefined, false), local);
  now = 200;
  assert.equal(matchingOffer("local", 200, local, undefined, false), undefined);
  assert.equal(matchingOffer("code", 200, undefined, remote, true), undefined);
});

test("a setup offer is bound to one mesh session scope and one five-minute window", t => {
  let now = 100;
  t.mock.method(Date, "now", () => now);
  const offer = { key: "venue-A/paired", until: 200 };
  const paired = { meshKey: offer.key };
  const matches = (source, current = offer) =>
    matchingOffer(source, current.until, undefined, undefined, false, current);
  assert.equal(matches(paired), offer);
  for (const source of ["code", "local", "mesh", { meshKey: "venue-A/other" }, { meshKey: "venue-B/paired" }]) {
    assert.equal(matches(source), undefined);
  }
  assert.notEqual(matches(paired, { ...offer }), offer);
  const codeLink = {};
  assert.equal(matchingOffer(paired, 200, undefined, codeLink, true), codeLink);
  assert.equal(matchingOffer(paired, 200, undefined, codeLink, false), undefined);
  now = 200;
  assert.equal(matches(paired), undefined);
});

test("a browser code claim admits only the solicited authenticated peer, once", async () => {
  const { claims, sent, accepted, events, closed } = claimFixture();
  const ack = { t: "ownership", kind: "claimed", owner: "me-display" };
  const advertise = { id: "target", app: true, presence: { claimable: true } };
  const result = claims.claim("abcdefghijklmnopqrstuvwxyz");
  try {
    events().onChannel("target", ownershipChannel, ack);
    events().onDevices([{ ...advertise, owner: "other" }, { ...advertise, app: false }, { ...advertise, presence: {} }]);
    assert.equal(sent.length, 0);
    events().onDevices([advertise]);
    events().onDevices([advertise]);
    assert.deepEqual(sent, [{ peer: "target", channel: ownershipChannel, message: { t: "ownership", kind: "claim", owner: "me" } }]);
    assert.throws(() => claims.claim("other"), /already/);
    events().onChannel("impostor", ownershipChannel, ack);
    events().onChannel("target", "other", ack);
    events().onChannel("target", ownershipChannel, { ...ack, owner: "other" });
    assert.deepEqual(accepted, []);
    events().onChannel("target", ownershipChannel, ack);
    events().onChannel("target", ownershipChannel, ack);
    await result;
    assert.deepEqual(accepted, ["target"]);
    assert.equal(closed(), 1);
    assert.equal(claims.busy(), false);
  } finally { claims.cancel(); }
});

test("malformed, cancelled, disconnected and declined claims cannot admit a member", async () => {
  const { claims, events, accepted, closed } = claimFixture();
  assert.throws(() => claims.claim("bad"), /26-character/);
  const pending = claims.claim("abcdefghijklmnopqrstuvwxyz");
  claims.cancel();
  await assert.rejects(pending, /cancelled/);
  assert.equal(closed(), 1);
  events().onDevices([{ id: "late", app: true, presence: { claimable: true } }]);
  await assert.rejects(claims.claim({ peer: "p", send: () => false }), /disconnected/);
  const direct = claims.claim({ peer: "p", send: () => true });
  claims.receive("p", ownershipChannel, { t: "ownership", kind: "declined", reason: "Already owned" });
  await assert.rejects(direct, /Already owned/);
  claims.receive("p", ownershipChannel, { t: "ownership", kind: "claimed", owner: "me" });
  assert.deepEqual(accepted, []);
  assert.equal(claims.busy(), false);
});

import { createLedger, currentFiles, fleetChannel, fleetIndex, validPath } from "./browser-ledger.ts";
import { createSitesClient } from "./browser-sites.ts";
import { createToolboxClient } from "./browser-toolbox.ts";
import { browserClipboard } from "./browser-clipboard.ts";
import { createHash } from "node:crypto";

const controlChannel = "allmystuff/control/v1";
const mediaChannel = "allmystuff/media/v1";

test("Toolbox replies require the original channel, request, identity and current approval", async () => {
  let frame, permission = "support";
  const client = createToolboxClient((_,data)=>data,()=>permission,(_p,_c,data)=>{frame=data;return true;});
  const result = client.call({node:"host",operation:"health"});
  const message = { t:"app",kind:"toolbox_result",request:frame.request,result:"wrong" };
  client.receive("host",controlChannel,message,false);
  client.receive("other",controlChannel,message,true);
  client.receive("host",controlChannel,{...message,result:"ok"},true);
  assert.equal(await result,"ok");
  const expired = client.call({node:"host",operation:"events"});
  permission = null;
  client.reconcile();
  await assert.rejects(expired,/access ended/);
  await assert.rejects(client.call({node:"host"}),/permission/);
});

test("a lost resize reply expires separately from a tool launch", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const requests = [];
  const client = createToolboxClient((_, data) => data, () => "mesh",
    (_peer, _lane, frame) => { requests.push(frame.request); return true; });
  const call = kind => client.call({ node: "host", operation: { kind, tool: "event_viewer" } });
  const reply = index => client.receive("host", controlChannel, {
    t: "app", kind: "toolbox_result", request: requests[index], result: index,
  }, false);
  const launch = call("start");
  const lost = assert.rejects(call("resize_window"), /did not respond/);
  t.mock.timers.tick(1500);
  await lost;
  const latest = call("resize_window");
  reply(1); // A late acknowledgement cannot complete the next resize.
  reply(2);
  reply(0);
  assert.equal(await latest, 2);
  assert.equal(await launch, 0);
});

test("clipboard copy has to be solicited on a live route", async () => {
  let saved = false;
  const clip = browserClipboard(()=>true,()=>{saved=true;});
  const pull = clip.pull("route");
  clip.receive("other",{kind:"text",text:"unsolicited"});
  clip.close("route");
  await assert.rejects(pull,/disconnected/);
  clip.receive("route",{kind:"files",items:[],transfer:1});
  assert.equal(saved,false);
});

test("Fleetfiles badges count visible descendant files once across ledger versions", () => {
  const entry = (path, counter, kind = "file") => ({ path, operation: "op" + counter, version: {actor:"host",counter},
    kind, tombstone: kind === "delete", size: 1 });
  const index = fleetIndex([
    entry("Desktop/Notes",1,"directory"), entry("Desktop/Notes/old.txt",2), entry("Desktop/Notes/old.txt",3,"delete"),
    entry("Desktop/Notes/today.txt",4), entry("Desktop/Notes/today.txt",5), entry("Notes/today.txt",6),
    entry("Desktop/Notes/Plans/next.txt",7), entry("Desktop/Notes/Empty",8,"directory"),
    entry("Desktop/Notes-archive/doc.txt",9),
  ]);
  assert.equal(index.fileCount("Desktop/Notes"),2);
  assert.equal(index.fileCount("Desktop/Notes/Plans"),1);
  assert.equal(index.fileCount("Desktop/Notes/Empty"),0);
});

test("Fleetfiles merges pages, hides the old path after a move and verifies fetched content",async () => {
  const digest = createHash("sha256").update("abc").digest("hex");
  const entry = (path,counter,tombstone=false) => ({path,version:{actor:"desktop",counter},
    kind:tombstone?"delete":"file",tombstone,operation:"op"+counter,size:3,sha256:digest});
  const a=entry("old",1),b=entry("old",2,true),c=entry("folder/current",3);
  const controller = new AbortController();
  const {signal} = controller;
  let data = "abc";
  const ledger = createLedger((peer,ch,m)=>{
    assert.equal(ch,fleetChannel);
    const {operation}=m;
    queueMicrotask(()=>{
      const frame = event=>ledger.receive(peer,ch,{operation,...event});
      if(m.kind==="ledger_page_request") {
        ledger.receive("other",ch,{kind:"ledger_page",operation,entries:[]});
        frame({kind:"ledger_page",entries:m.after?[b,c]:[a],next_cursor:m.after?null:{actor:"desktop",counter:1}});
      } else if(m.kind==="body_request") {
        frame({...c,kind:"file_begin",operation:operation+"-body",cache_only:true});
      } else if(m.kind==="ready") {
        frame({kind:"file_chunk",offset:0,data:btoa(data)});
        frame({kind:"file_commit"});
      }
    });
    return true;
  });
  const entries = await ledger.index("host",signal);
  assert.deepEqual(currentFiles(entries),[c]);
  assert.deepEqual(currentFiles([b,a,c]),[c]);
  assert.equal(validPath("../file"),false);
  assert.equal(await (await ledger.read("host",c,signal)).text(),"abc");
  data = "xyz";
  await assert.rejects(ledger.read("host",c,signal),/verification/);
});

test("Sites reads one approved service and stops on revocation",async()=>{
  const frames = [];
  let permitted=true;
  const client=createSitesClient("browser",(peer,ch,m)=>{frames.push(m);return true;},()=>permitted);
  const read=()=>client.read("peer",{id:"tcp:80",port:80,scheme:"http"},"version",new AbortController().signal);
  const response=read();
  const route=frames[0].route.id;
  assert.match(route,/peer:site:tcp:80→browser:site-view:80-/);
  const accept={t:"route",kind:"accept",route_id:route};
  client.receive("other",controlChannel,accept);
  assert.equal(frames.length,1);
  client.receive("peer",controlChannel,accept);
  assert.equal(frames[1].port,80);
  assert.match(atob(frames[2].data),/^GET \/api\/application\/version HTTP/);
  const event={t:"site",conn:1,route};
  client.receive("peer",mediaChannel,{...event,kind:"data",data:btoa('HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n7\r\n{"v":1}\r\n0\r\n\r\n')});
  client.receive("peer",mediaChannel,{...event,kind:"close"});
  assert.deepEqual(JSON.parse((await response).preview),{v:1});
  const expired=read();
  permitted=false;
  client.reconcile();
  await assert.rejects(expired,/access ended/);
  await assert.rejects(read(),/no longer shared/);
});

test("only opt-in self-contained HTTP pages become sandboxed app documents", async () => {
  const request = async (headers, appId = "studio.clock", status = 200) => {
    const frames = [];
    const client = createSitesClient("browser", (_peer, _ch, m) => { frames.push(m); return true; }, () => true);
    const result = client.read("peer", {id:"tcp:80", port:80, scheme:"http"}, "home", new AbortController().signal, appId);
    const route = frames[0].route.id;
    client.receive("peer", controlChannel, {t:"route",kind:"accept",route_id:route});
    assert.match(atob(frames[2].data), /^GET \/ HTTP/);
    const event = {t:"site", conn:1, route};
    const raw = "HTTP/1.1 "+status+" OK\r\nContent-Type: text/html; charset=utf-8\r\n"+headers+"\r\n\r\n<h1>Clock</h1>";
    client.receive("peer", mediaChannel, {...event,kind:"data",data:btoa(raw)});
    client.receive("peer", mediaChannel, {...event,kind:"close"});
    return result;
  };
  const approved = "X-AMS-App: studio.clock";
  const {page} = await request(approved);
  assert.match(page, /^data:text\/html/);
  assert.match(decodeURIComponent(page), /Content-Security-Policy.*default-src 'none'.*<h1>Clock/);
  assert.equal((await request(approved, null)).page, undefined);
  for (const extra of ["X-Frame-Options: DENY", "Content-Security-Policy: frame-ancestors 'none'", "Location: /", "Content-Disposition: attachment", approved]) {
    await assert.rejects(request(approved+"\r\n"+extra), /desktop mapping/);
  }
  await assert.rejects(request("Server: other"), /desktop mapping/);
  await assert.rejects(request(approved, "other.app"), /desktop mapping/);
  await assert.rejects(request(approved, "studio.clock", 302), /desktop mapping/);
});

test("WebRTC paints only fresh frames and releases the player without closing the peer track", t => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const track = new EventTarget();
  const receiver = { track, async getStats() { return new Map(); } };
  let pending, failures = 0;
  const player = Object.assign(new EventTarget(), {
    play: async () => {}, pause() {}, videoWidth: 640, videoHeight: 360,
    requestVideoFrameCallback(fn) { pending = fn; return 1; },
    cancelVideoFrameCallback() { pending = null; },
  });
  globalThis.MediaStream = class { constructor(tracks) { assert.deepEqual(tracks, [track]); } };
  globalThis.document = { createElement() { return player; }, hidden: false };
  t.after(() => { delete globalThis.MediaStream; delete globalThis.document; });
  const frames = [];
  const start = () => playReceiver(receiver, undefined, f => frames.push(f), () => ++failures);
  const stop = start();
  pending();
  assert.equal(frames[0].image, player);
  assert.equal(frames[0].width, 640);
  t.mock.timers.tick(6000);
  stop();
  assert.equal(pending, null);
  assert.equal(player.srcObject, null);
  track.dispatchEvent(new Event("ended"));
  assert.equal(failures, 0);
  const stopAgain = start();
  document.hidden = true;
  t.mock.timers.tick(5000);
  assert.equal(failures, 0);
  document.hidden = false;
  t.mock.timers.tick(10000);
  assert.equal(failures, 1);
  stopAgain();
});

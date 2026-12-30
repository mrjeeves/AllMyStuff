import test from "node:test";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { once } from "node:events";
import { WebSocket } from "ws";
import { serve } from "../examples/app-rooms/server.mjs";
import {
  acceptsServicePage,
  appLink,
  appCardPreview,
  invitedGameRoom,
  mayShare,
  canMakeMine,
  makeMine,
  replaceDefinition,
  canBundle,
  appIcon,
  audienceMatches,
  privateCard,
  visibilityLabel,
  allRefs,
  launchSuggestion,
  companionState,
  readLink,
  chatInvitation,
  readChatInvitation,
  readAttachedApp,
  compareVersions,
  nextVersion,
  planSharedUpdate,
  readParcel,
  maxPageBytes,
  sameInvitation,
  offersBrowser,
  offersBinary,
  usesServer,
  readApp,
  parsePackage,
  readInstallation,
  sharePackage,
  neighbors,
  modes,
} from "./fleet-apps.ts";

test("requestable apps keep directed sharing, normalize tags and stay out of public bundles",()=>{
  const raw={format:"ams.app/v1",id:"art",name:"Art",view:"page",page:{html:"Draw"},
    visibility:"requestable",tags:[" Art ","art","#Drawing","Video   tools"]};
  const app=readApp(raw);
  assert.deepEqual(app.tags,["Art","Drawing","Video tools"]);
  assert.equal(visibilityLabel(app),"Requestable");
  const creator=readInstallation({app,mode:"hubs",source:"own"});
  assert.equal(canBundle(creator,"public"),false);
  const invite=sharePackage(creator,"copy");
  assert.throws(()=>chatInvitation(invite));
  assert.throws(()=>parsePackage(JSON.stringify(invite)));
  const text=chatInvitation(invite,{from:"one",to:"two"});
  assert.equal(privateCard(text),true);
  const copy=readChatInvitation(text);
  assert.equal(copy.app.visibility,"requestable");
  assert.equal(mayShare(copy),false);
  assert.throws(()=>sharePackage(copy,"copy"));
  for (const tags of [[""],["a,b"],[123],["x".repeat(33)],Array(13).fill("tag"),["bad\u202e"]])
    assert.throws(()=>readApp({...raw,tags}));
  assert.throws(()=>readApp({...raw,visibility:"unlisted"}));
});

test("shared updates keep a copy and its sender, without trusting publisher labels or exporting provenance", () => {
  const raw={format:"ams.app/v1",id:"table",name:"Table",visibility:"public",view:"page",page:{html:"Deal"}};
  const copy=parsePackage(JSON.stringify(raw));
  const previous=readInstallation({...copy,receivedFrom:"author",instance:"ab1f254d-986c-4d71-a513-c91407a68d4f"});
  const incoming=readInstallation({...copy,app:{...copy.app,name:"Table 2",version:"1.1.0"},receivedFrom:"author"});
  const updated=planSharedUpdate(previous,incoming);
  assert.equal(updated.instance,previous.instance);
  assert.equal(updated.app.name,"Table 2");
  assert.equal(updated.source,"copy");
  assert.equal(updated.receivedFrom,"author");
  assert.ok(!JSON.stringify(sharePackage(updated,"copy")).includes("receivedFrom"));
  assert.throws(()=>planSharedUpdate(previous,{...incoming,receivedFrom:"stranger"}),/original sender/);
  assert.throws(()=>planSharedUpdate(previous,{...incoming,receivedFrom:undefined}),/original sender/);
  assert.throws(()=>planSharedUpdate({...previous,source:"own"},incoming),/own/);
  assert.throws(()=>planSharedUpdate(updated,previous),/newer/);
  assert.throws(()=>planSharedUpdate(updated,incoming),/different contents/);
  assert.throws(()=>parsePackage(JSON.stringify({...raw,receivedFrom:"author"})));
  assert.equal(compareVersions("1.10.0","1.9.99"),1);
  assert.equal(compareVersions("1.10.0-rc.10","1.10.0-rc.9"),1);
  assert.equal(compareVersions("1.10.0-rc.10","1.10.0"),-1);
  assert.equal(nextVersion("1.10.0-rc.10"),"1.10.0");
  assert.equal(nextVersion("1.10.0"),"1.10.1");
});

test("drop-in requires built-in multiplayer and survives a game invitation", () => {
  const base={format:"ams.app/v1",id:"flight",name:"Flight",visibility:"public",view:"page"};
  const page={html:"<h1>Play</h1>",multiplayer:true,players:6,dropIn:true};
  const app=readApp({...base,page});
  assert.deepEqual(app.page,page);
  const card=chatInvitation({format:"ams.invite/v1",type:"copy",app,link:appLink(app,"join","123456789")});
  assert.equal(appCardPreview(card),"Game invite · Flight");
  assert.equal(readApp({...base,page:{...page,dropIn:false}}).page.dropIn,undefined);
  assert.throws(()=>readApp({...base,page:{...page,dropIn:"true"}}));
  assert.throws(()=>readApp({...base,page:{html:page.html,dropIn:true}}));
  assert.throws(()=>readApp({...base,page,signal:"wss://example.com/room"}));
});

test("only multiplayer links for this app and validated parcel hints preview as game invites", () => {
  const app=readApp({format:"ams.app/v1",id:"cards",name:"Cards",visibility:"public",view:"page",
    page:{html:"<h1>Play</h1>",multiplayer:true}});
  const invite={format:"ams.invite/v1",type:"copy",app};
  const link=appLink(app,"join","012345678");
  assert.equal(invitedGameRoom(app,link),"012345678");
  assert.equal(invitedGameRoom(app,link.replace("cards","other")),undefined);
  assert.equal(invitedGameRoom({id:"cards",client:{routes:["join"]}},link),undefined);
  assert.equal(appCardPreview(chatInvitation(invite),true),"AMS app · Cards");
  assert.equal(appCardPreview(chatInvitation({...invite,link})),"Game invite · Cards");
  const parcel=room=>"AMS app · Cards\n"+JSON.stringify({format:"ams.package/v1",room,
    app:{id:"cards",name:"Cards",visibility:"public"},size:10000,sha256:"a".repeat(64)});
  assert.equal(appCardPreview(parcel("012345678"),true),"Game invite · Cards");
  assert.equal(appCardPreview(parcel(undefined)),"Cards");
  for(const room of [true,123456789,"123","1234567890","/join/123456789"])
    assert.equal(readParcel(parcel(room)),undefined);
});

test("HTML, metadata and inline cards have independent byte budgets", () => {
  const html="🂡".repeat(maxPageBytes/4);
  const app={format:"ams.app/v1",id:"cards",name:"Cards",visibility:"private",view:"page",page:{html}};
  const audience={from:"studio",to:"friend"};
  const invite={format:"ams.invite/v1",type:"copy",app};
  const body=JSON.stringify({...invite,audience});
  assert.equal(readAttachedApp(body).app.page.html.length,html.length);
  assert.throws(()=>readApp({...app,page:{html:html+"x"}}));
  assert.throws(()=>parsePackage(body),/original Chat/);
  assert.throws(()=>readAttachedApp(" ".repeat(6200)+body),/metadata/);
  assert.throws(()=>chatInvitation(invite,audience),/too large/);
  const preview={format:"ams.package/v1",app:{id:"cards",name:"Cards",visibility:"private"},
    audience,size:Buffer.byteLength(body),sha256:"a".repeat(64)};
  const text="AMS app · Cards\n"+JSON.stringify(preview);
  assert.equal(privateCard(text),true);
  assert.equal(readChatInvitation(text),undefined);
  assert.throws(()=>parsePackage(text));
  assert.equal(audienceMatches(readParcel(text),"studio",new Set(["friend"]),false),true);
  assert.equal(audienceMatches(readParcel(text),"studio",new Set(["outsider"]),false),false);
  assert.equal(audienceMatches(readParcel(text),"studio",new Set(["friend"]),true),false);
  assert.equal(readParcel(text.replace("Cards","Other")),undefined);
});

const app = { format: "ams.app/v1", visibility: "public", id: "studio.notes", name: "Notes", view: "checklist" };
test("the agent skill's private Review recipe imports with its Chat route and no host bindings", () => {
  const skill = readFileSync(new URL("../../skills/allmystuff/references/creating-apps.md", import.meta.url), "utf8");
  const recipe = skill.match(/```json\r?\n(\{[^\x60]*"ams\.app\/v1"[^\x60]*\})\r?\n```/);
  assert.ok(recipe);
  const review = parsePackage(recipe[1]);
  assert.equal(mayShare(review), false);
  assert.equal(review.app.setup.drives[0].optional, false);
  assert.equal(review.app.setup.services[0].optional, true);
  assert.equal(review.binding, undefined);
  assert.equal(review.attachments, undefined);
  const link = appLink(review.app, "cut", "42");
  assert.equal(link, "ams://app/studio.review/cut/42");
  assert.equal(readLink(link, review.app).path, "cut/42");
  const web = JSON.parse(recipe[1]);
  web.client.kind = "browser";
  delete web.client.program;
  assert.ok(offersBrowser(parsePackage(JSON.stringify(web))));
});

test("Resolve Studio installs as a portable recipe with no device bindings or program paths", () => {
  const example = parsePackage(
    readFileSync(new URL("../examples/Resolve-Studio.amsapp", import.meta.url), "utf8")
  );
  assert.equal(example.app.client.program, "DaVinci Resolve");
  assert.equal(example.app.setup.drives.length, 2);
  assert.deepEqual(
    example.app.setup.apps.map((c) => c.optional),
    [false, true]
  );
  assert.equal(example.attachments, undefined);
  assert.equal(example.binding, undefined);
  assert.throws(() => sharePackage(example, "client"));
});

const room = { ...app, view: "room", signal: "wss://rooms.example.org" };
const binding = { host: "device", site: "tcp:3000" };
const parse = (value) => parsePackage(JSON.stringify(value));
const web = { kind: "browser", server: false, url: "https://studio.example.org/start" };
const dual = { kind: "binary", server: true, alternative: true, program: "Clock", routes: ["cue", "show"] };
const connection = (client) => ({ ...app, view: "connection", client });
const folder = { host: "device", id: "f12" };
test("private invitations stay in the intended Chat and never become redistributable copies", () => {
  const definition = { ...app, visibility: "private", icon: "film:indigo" };
  const owner = readInstallation({ app: definition, source: "own", mode: "hubs" });
  const invite = sharePackage(owner, "copy");
  assert.throws(() => chatInvitation(invite));
  assert.throws(() => parse(invite));
  const text = chatInvitation(invite, { from: "studio", to: "alex" });
  const card = readChatInvitation(text);
  assert.ok(privateCard(text));
  assert.equal(appIcon(card.app), "film:indigo");
  assert.ok(audienceMatches(card, "studio", new Set(["alex"]), false));
  assert.ok(!audienceMatches(card, "studio", new Set(["eve"]), false));
  assert.ok(!audienceMatches(card, "alex", new Set(["alex"]), false));
  assert.ok(!audienceMatches(card, "studio", new Set(["alex"]), true));
  assert.throws(() => parsePackage(text));
  assert.equal(readChatInvitation("AMS app · Notes\n" + JSON.stringify(definition)), undefined);
  for (const received of [card, parse(definition), parse({ ...definition, visibility: undefined })]) {
    assert.equal(mayShare(received), false);
    assert.equal(visibilityLabel(received.app), "Private");
    assert.throws(() => sharePackage(received, "copy"));
    assert.ok(!canBundle(received, "private"));
  }
  assert.ok(canBundle(owner, "private"));
  assert.ok(!canBundle(owner, "public"));
  assert.throws(() =>
    readApp({
      ...connection(web),
      id: "web",
      setup: { launch: "client", services: [], drives: [], apps: [{ app: definition, optional: true }] },
    })
  );
});
test("public apps forward their original connection and only accept local artwork", () => {
  const owned = readInstallation({
    app: { ...connection(dual), icon: "music:ocean" },
    source: "own",
    mode: "hubs",
    binding,
  });
  for (const kind of ["client", "hosted", "copy"]) {
    const invite = sharePackage(owned, kind);
    const installed = parse(invite);
    assert.ok(mayShare(installed));
    assert.deepEqual(sharePackage(installed, kind), invite);
    assert.equal(privateCard(chatInvitation(invite)), false);
    assert.throws(() => chatInvitation(invite, { from: "host", to: "alex" }));
    if (kind !== "copy") assert.throws(() => sharePackage(installed, kind === "hosted" ? "client" : "hosted"));
  }
  for (const icon of [
    "https://example.org/icon.png",
    "data:image/svg+xml;base64,PHN2Zy8+",
    "data:image/png;base64,PHN2Zy8+",
    "data:image/png;base64," + "A".repeat(44000),
    "asset:" + "a".repeat(64) + ":1",
    "rooms",
    "film:url(https://example.org)",
    "__proto__:indigo",
    "film:__proto__",
    "film:berry:extra",
    null,
    {},
  ])
    assert.throws(() => readApp({ ...app, icon }));
  assert.throws(() => readApp({ ...app, visibility: "listed" }));
});
const clock = readInstallation({ app: connection(dual), source: "own", mode: "hubs", binding, folder });

test("Make my own creates an independent original and keeps source credit across revisions",()=>{
  const source=readInstallation({...clock,instance:crypto.randomUUID(),app:{...clock.app,
    publisher:"Clock Co",version:"3.7.0",tags:["Time"],visibility:"private",desktop:"main-if-open"}});
  const first=makeMine(source);
  const second=makeMine(source,{visibility:"requestable",name:"My watch",publisher:"Studio",tags:"Blue,Blue,Tools"});
  assert.notEqual(first.app.id,source.app.id);
  assert.notEqual(first.app.id,second.app.id);
  assert.equal(first.app.version,"1.0.0");
  assert.equal(first.app.visibility,"requestable");
  assert.equal(first.app.desktop,"window");
  assert.equal(source.app.desktop,"main-if-open");
  assert.equal(makeMine(source,{desktop:"main-if-open"}).app.desktop,"main-if-open");
  assert.throws(()=>makeMine(source,{desktop:"tab"}));
  assert.equal(makeMine(source,{visibility:"private"}).app.visibility,"private");
  assert.equal(first.app.publisher,"");
  assert.deepEqual(first.app.tags,["Time"]);
  assert.equal(second.app.visibility,"requestable");
  assert.deepEqual(second.app.tags,["Blue","Tools"]);
  assert.equal(second.app.publisher,"Studio");
  for (const field of ["instance","binding","attachments","folder","receivedFrom","customizedFrom"])
    assert.equal(first[field],undefined);
  assert.equal(first.source,"own");
  assert.equal(first.app.basedOn.id,source.app.id);
  assert.equal(first.app.basedOn.publisher,"Clock Co");
  assert.equal(first.app.basedOn.version,"3.7.0");
  const {basedOn,...repacked}=first.app;
  const changed=replaceDefinition(first,{...repacked,version:"1.1.0"});
  assert.deepEqual(changed.app.basedOn,basedOn);
  assert.throws(()=>readApp({...first.app,basedOn:{...basedOn,id:first.app.id}}));
  assert.throws(()=>readApp({...first.app,basedOn:{...basedOn,originalSender:"sender"}}));
  assert.throws(()=>readApp({...first.app,originalSender:"sender"}));
  assert.throws(()=>makeMine(source,{visibility:"open"}));
});

test("Make my own never promotes a restricted copy or a hosted connection",()=>{
  for (const [source,visibility] of [["copy","private"],["copy","requestable"],["hosted","public"],["client","public"]]) {
    const received=readInstallation({...clock,source,app:{...clock.app,visibility},receivedFrom:"sender"});
    assert.equal(canMakeMine(received),false);
    assert.throws(()=>makeMine(received));
  }
  const original=readInstallation({...clock,source:"copy",app:{...clock.app,visibility:"public"},
    receivedFrom:"original_device",customizedFrom:"0.8.0"});
  const result=makeMine(original,{visibility:"public"});
  assert.equal(result.originalSender,"original_device");
  assert.equal(result.app.basedOn.version,"0.8.0");
  assert.equal(result.receivedFrom,undefined);
  const card=chatInvitation(sharePackage(result,"copy"));
  assert.equal(card.includes("original_device"),false);
  assert.deepEqual(readChatInvitation(card).app.basedOn,result.app.basedOn);
});

test("Resolve-style integrations keep installers, bindings and launcher suggestions separate", () => {
  const program = { kind: "binary", program: "DaVinci Resolve", server: true };
  const notes = { ...app, id: "project.notes" };
  const chat = { ...app, id: "studio.chat", view: "room" };
  const setup = {
    launch: "service",
    services: [{ name: "Queue", optional: false }],
    drives: [
      { name: "Footage", optional: false },
      { name: "Assets", optional: true },
    ],
    apps: [
      { app: notes, optional: false },
      { app: chat, optional: true },
    ],
  };
  const attachments = {
    services: [{ host: "studio", site: "tcp:9200" }],
    drives: [
      { host: "studio", id: "media" },
      { host: "other", id: "assets" },
    ],
  };
  const input = { app: { ...connection(program), setup }, mode: "hubs", source: "own", binding, attachments };
  const original = readInstallation(input);
  const shared = readChatInvitation(chatInvitation(sharePackage(original, "client")));
  assert.deepEqual(shared.attachments, attachments);
  assert.equal(shared.app.setup.apps[1].app.signal, undefined);
  assert.deepEqual(allRefs(shared), [binding, ...attachments.services, ...attachments.drives]);
  assert.equal(sameInvitation(original, shared), true);
  const changed = structuredClone(shared);
  changed.attachments.drives[0].host = "changed";
  assert.equal(sameInvitation(original, changed), false);
  const copy = sharePackage(original, "copy");
  assert.equal(parse(copy).attachments, undefined);
  assert.throws(() => parse({ ...copy, attachments }));
  assert.throws(() => readInstallation({ ...input, source: "client", attachments: undefined }));
  assert.throws(() => readInstallation({ ...input, attachments: { ...attachments, services: [binding] } }));
  assert.throws(() => readInstallation({ ...input, attachments: { ...attachments, drives: [folder, folder] } }));
  assert.throws(() =>
    readInstallation({
      ...input,
      attachments: { ...attachments, drives: [folder, { ...folder, id: "../../projects" }] },
    })
  );
  for (const invalid of [
    { launch: "exec" },
    { command: "Resolve" },
    {
      apps: [
        { app: chat, optional: false },
        { app: chat, optional: false },
      ],
    },
    { apps: [{ app: input.app, optional: false }] },
    { apps: [{ app: connection(program), optional: false }] },
    { drives: Array(5).fill(setup.drives[0]) },
    { link: "file:///program" },
    { link: "ams://app/unknown/project" },
  ])
    assert.throws(() => readApp({ ...input.app, setup: { ...setup, ...invalid } }));
  const hint = { app: original.app.id, launch: "client" };
  assert.equal(launchSuggestion(original, hint), "client");
  for (const invalid of [
    { app: "other" },
    { launch: "link" },
    { launch: "execute" },
    { url: "http://127.0.0.1" },
    { args: ["--x"] },
  ])
    assert.throws(() => launchSuggestion(original, { ...hint, ...invalid }));
  const destination = { ...connection({ ...web, routes: ["project"] }), id: "other.client" };
  const withLink = readInstallation({
    ...input,
    app: {
      ...input.app,
      setup: {
        ...setup,
        link: "ams://app/other.client/project/123",
        apps: [{ app: destination, optional: false }],
      },
    },
  });
  assert.equal(launchSuggestion(withLink, { ...hint, launch: "link" }), "link");
  assert.equal(companionState([original], original.app), "conflict");
  assert.equal(companionState([], notes), "missing");
  assert.equal(companionState([parse(notes)], readApp(notes)), "installed");
});

test("four launch combinations and a device-selectable second client round trip", () => {
  for (const client of [
    web,
    { kind: "binary", program: "Clock", server: false },
    { kind: "browser", server: true },
    { ...dual, alternative: undefined },
    dual,
  ]) {
    const entry = parse(connection(client));
    assert.equal(usesServer(entry.app), client.server);
    assert.equal(offersBrowser(entry), client.kind === "browser" || !!client.alternative);
    assert.equal(offersBinary(entry), client.kind === "binary");
    assert.deepEqual(readInstallation(JSON.parse(JSON.stringify(entry))), entry);
    assert.throws(() => sharePackage(entry, "hosted"));
  }
  assert.equal(offersBinary(parse(sharePackage(clock, "hosted"))), false);
  const onlyNative = { ...clock, app: readApp(connection({ ...dual, alternative: undefined })) };
  assert.throws(() => sharePackage(onlyNative, "hosted"));
  assert.throws(() => parse({ ...sharePackage(onlyNative, "client"), type: "hosted" }));
});
test("service delivery and device requirements survive a shared installation", () => {
  for (const base of [dual, { kind: "browser", server: true }]) {
    assert.equal(acceptsServicePage(base), true);
    assert.equal(acceptsServicePage({ ...base, external: true }), false);
    const client = { ...base, liveService: true, desktopOnly: true, hardware: "USB mixer" };
    const record = { ...clock, app: readApp(connection(client)) };
    const received = parse(sharePackage(record, "hosted"));
    assert.deepEqual(received.app.client, record.app.client);
    assert.equal(acceptsServicePage(received.app.client), false);
  }
  assert.equal(acceptsServicePage(web), false);
  for (const client of [
    { ...web, liveService: true },
    { ...dual, liveService: false },
    { ...dual, alternative: undefined, liveService: true },
    { ...dual, alternative: undefined, desktopOnly: true },
    { ...web, desktopOnly: 1 },
    { ...web, hardware: "x".repeat(97) },
    { ...web, hardware: "a\nb" },
  ])
    assert.throws(() => parse(connection(client)));
});
test("an external browser preference travels with a web client only", () => {
  for (const candidate of [web, dual]) {
    const record = parse(connection({ ...candidate, external: true }));
    assert.equal(parse(sharePackage(record, "copy")).app.client.external, true);
    assert.throws(() => parse(connection({ ...candidate, external: "true" })));
  }
  assert.throws(() => parse(connection({ ...dual, alternative: undefined, external: true })));
  assert.ok(!("external" in parse(connection(web)).app.client));
});
test("invites use exact resource references and cannot smuggle grants, paths or commands", () => {
  for (const type of ["hosted", "client", "copy"]) {
    const invite = sharePackage(clock, type);
    const msg = chatInvitation(invite);
    const result = readChatInvitation(msg);
    assert.deepEqual(result, parse(invite));
    assert.deepEqual(result.binding, type === "copy" ? undefined : binding);
    assert.deepEqual(result.folder, type === "copy" ? undefined : folder);
    assert.equal(readChatInvitation(msg.replace("AMS app · Notes", "AMS app · Other")), undefined);
    assert.equal(readChatInvitation(msg + "!"), undefined);
    assert.throws(() => parse({ ...invite, folder: { ...folder, path: "/etc" } }));
    assert.throws(() => parse({ ...invite, folder: { ...folder, id: "../outside" } }));
    assert.throws(() => parse({ ...invite, allowed: true }));
  }
  assert.throws(() => parse({ ...sharePackage(clock, "copy"), folder }));
  const local = { ...clock, app: readApp(connection(web)), binding: undefined };
  assert.deepEqual(parse(sharePackage(local, "client")).folder, folder);
  assert.throws(() => parse({ ...sharePackage(local, "client"), binding }));
  assert.throws(() => parse({ ...sharePackage(clock, "client"), binding: undefined }));
});
test("connection decoder accepts no executable, injected endpoint or privileged website", () => {
  for (const client of [
    { ...dual, path: "C:/app" },
    { ...dual, args: ["open"] },
    { ...dual, url: web.url },
    { ...dual, program: "../script" },
    { ...web, server: "false" },
    { ...web, alternative: true },
    { ...dual, routes: ["cue", "cue"] },
    { ...dual, routes: ["../item"] },
    { ...dual, routes: ["open", ""] },
  ]) {
    assert.throws(() => parse(connection(client)));
  }
  for (const url of [
    "javascript:alert(1)",
    "file:///etc/passwd",
    "http://example.org",
    "https://127.0.0.1",
    "https://[::1]",
    "https://printer.local",
    "https://user@example.org",
    "https://example.org?a=b",
    "https://example.org/#login",
  ]) {
    assert.throws(() => parse(connection({ ...web, url })));
  }
  assert.throws(() => parse({ ...app, client: web }));
});
test("Chat routes bind only to the installed ID and declared name, with one opaque item", () => {
  const link = appLink(clock.app, "cue", "break");
  assert.deepEqual(readLink(link, clock.app), { id: "studio.notes", path: "cue/break" });
  assert.equal(readLink(link, app), undefined);
  assert.equal(readLink(link, { ...clock.app, id: "other" }), undefined);
  assert.equal(appLink(clock.app, "delete", "one"), "");
  for (const suffix of ["?cmd=run", "#fragment", "/extra", "%2Fetc", "\\x", "..", " "])
    assert.equal(readLink(link + suffix, clock.app), undefined);
  assert.equal(appLink(clock.app, "cue", "a".repeat(81)), "");
});

test("a destination is bound to one invitation and never becomes installation data", () => {
  const invite = { ...sharePackage(clock, "client"), link: appLink(clock.app, "cue", "break") };
  const reviewed = readChatInvitation(chatInvitation(invite));
  assert.deepEqual(reviewed, parse(invite));
  assert.equal(reviewed.link, "ams://app/studio.notes/cue/break");
  assert.throws(() => readInstallation(reviewed));
  const { link, ...installed } = reviewed;
  assert.equal(sameInvitation(installed, reviewed), true);
  assert.equal(sameInvitation(clock, reviewed), true);
  assert.equal(sameInvitation(installed, { ...reviewed, link: appLink(clock.app, "cue", "next") }), true);
  for (const change of [
    { binding: { ...binding, host: "new" } },
    { folder: undefined },
    { source: "hosted" },
    { app: { ...clock.app, version: "1.2.3" } },
    { app: { ...clock.app, requests: { "device.name": "Tell me" } } },
  ]) {
    assert.equal(sameInvitation({ ...installed, ...change }, reviewed), false);
  }
  for (const link of [
    null,
    "",
    {},
    123,
    "https://example.org",
    "ams://app/other/cue/break",
    "ams://app/studio.notes/delete/break",
    "ams://app/studio.notes/cue/%2Fact",
    invite.link + "?x=1",
  ]) {
    assert.throws(() => parse({ ...invite, link }));
    assert.equal(readChatInvitation("AMS app · Notes\n" + JSON.stringify({ ...invite, link })), undefined);
  }
  assert.throws(() => parse({ ...invite, grants: [] }));
  assert.throws(() => parse({ ...app, link: invite.link }));
});

test("a user app declares its desktop placement and Home contributions", () => {
  const a = parse({
    ...app,
    desktop: "main-if-open",
    overview: { recent: false, small: "Read", large: "Read notes" },
  });
  assert.equal(a.app.desktop, "main-if-open");
  assert.deepEqual(a.app.overview, { recent: false, attention: true, small: "Read", large: "Read notes" });
  assert.equal(parse(app).app.desktop, "window");
});

test("invitations separate client installation, hosted access and independent copies", () => {
  const record = readInstallation({ app: { ...app, view: "service" }, source: "own", mode: "hubs", binding });
  for (const type of ["client", "hosted"]) {
    const invite = sharePackage(record, type);
    const installed = parse(invite);
    assert.deepEqual(installed.binding, binding);
    assert.equal(installed.source, type);
    assert.throws(() => sharePackage(installed, "copy"));
    assert.throws(() => parse({ ...invite, binding: undefined }));
    assert.throws(() => parse({ ...invite, binding: { ...binding, credential: "never" } }));
    assert.throws(() => parse({ ...invite, binding: { ...binding, site: "tcp:65536" } }));
  }
  const copy = sharePackage(record, "copy");
  assert.equal(parse(copy).binding, undefined);
  assert.throws(() => parse({ ...copy, binding }));
  assert.throws(() => sharePackage(parse(app), "hosted"));
});

test("a package and a replicated record pass the same closed schema", () => {
  for (const bad of [
    { id: "a:b" },
    { view: "script" },
    { name: " " },
    { name: "a\u202etxt" },
    { command: "run" },
    { desktop: "https://example.org" },
    { overview: { recent: "true" } },
    { overview: { script: "x" } },
    { network: { supported: ["ring"] } },
    { version: "latest" },
    { signal: "wss://unrelated.example.org" },
  ]) {
    assert.throws(() => parse({ ...app, ...bad }));
    assert.throws(() => readInstallation({ app: { ...app, ...bad }, source: "own", mode: "hubs" }));
  }
  assert.throws(() => parsePackage(" ".repeat(6145)));
  for (const signal of [
    "http://example.org",
    "ws://example.org",
    "wss://user:pass@host/",
    "wss://host/?token=x",
  ]) {
    assert.throws(() => readApp({ ...room, signal }));
  }
  assert.throws(() => readApp({ ...room, stun: "https://test.example.org" }));
});

test("required or preferred modes must actually be supported", () => {
  assert.equal(parse({ ...room, network: { supported: ["ring"] } }).mode, "ring");
  assert.equal(parse({ ...room, network: { supported: modes, preferred: "full_mesh" } }).mode, "full_mesh");
  for (const network of [
    { supported: [] },
    { supported: ["ring", "ring"] },
    { supported: ["new"] },
    { supported: ["ring"], preferred: "hubs" },
  ])
    assert.throws(() => parse({ ...room, network }));
});

test("room graphs are symmetric with the creator as hub and wraparound ring edges", () => {
  const people = [..."abcdefgh"];
  for (const mode of modes)
    for (const id of people) {
      const adjacent = neighbors(people, id, mode);
      assert.ok(!adjacent.includes(id));
      for (const other of adjacent) assert.ok(neighbors(people, other, mode).includes(id));
    }
  assert.deepEqual(neighbors(people, "b", "hubs"), ["a"]);
  assert.deepEqual(neighbors(people, "a", "ring"), ["b", "c", "g", "h"]);
  assert.equal(neighbors(people, "d", "full_mesh").length, 7);
  assert.deepEqual(neighbors(people, "stranger", "ring"), []);
});

async function fixture(t, timeout) {
  const server = serve(0, timeout);
  await once(server, "listening");
  t.after(() => {
    for (const ws of server.clients) ws.terminate();
    server.close();
  });
  return async (type, extra = {}) => {
    const ws = new WebSocket("ws://127.0.0.1:" + server.address().port, "ams-room-v1");
    const queue = [],
      pending = [];
    ws.on("message", (raw) => {
      const msg = JSON.parse(raw);
      if (pending.length) pending.shift()(msg);
      else queue.push(msg);
    });
    const closed = once(ws, "close");
    await once(ws, "open");
    const send = (data) => ws.send(JSON.stringify(data));
    send({ type, app: "studio.room", mode: "hubs", ...extra });
    return {
      ws,
      send,
      closed,
      read: () => (queue.length ? Promise.resolve(queue.shift()) : new Promise((r) => pending.push(r))),
    };
  };
}

test("numbers are scoped by app and mode, declining keeps the host available", { timeout: 5000 }, async (t) => {
  const client = await fixture(t);
  const host = await client("host"),
    { code } = await host.read();
  assert.match(code, /^\d{9}$/);
  for (const mismatch of [{ app: "other" }, { mode: "ring" }]) {
    const wrong = await client("join", { code, ...mismatch });
    assert.equal((await wrong.closed)[0], 1008);
  }
  const guest = await client("join", { code });
  const review = await host.read();
  assert.equal(review.type, "review");
  host.send({ type: "decline", id: review.id });
  assert.equal((await host.read()).type, "cancelled");
  await guest.closed;
  const next = await client("join", { code });
  assert.notEqual((await next.read()).id, review.id);
  next.send({ type: "accept", id: review.id });
  assert.equal((await next.closed)[0], 1008);
});

test("a match cannot relay signaling before both participants accept", { timeout: 5000 }, async (t) => {
  const client = await fixture(t);
  const a = await client("match");
  assert.equal((await a.read()).type, "waiting");
  const b = await client("match");
  const { id } = await a.read();
  assert.equal((await b.read()).id, id);
  a.send({ type: "accept", id });
  a.send({ type: "signal", kind: "offer", to: "unknown", sdp: "unapproved" });
  assert.equal((await a.closed)[0], 1008);
  await b.closed;
});

test("unmatched clients expire", { timeout: 5000 }, async (t) => {
  const client = await fixture(t, 150);
  const a = await client("match");
  assert.equal((await a.read()).type, "waiting");
  await a.closed;
});

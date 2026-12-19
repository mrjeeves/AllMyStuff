import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const source = ts.createSourceFile("store.svelte.ts", readFileSync(new URL("./store.svelte.ts", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true);
const store = source.statements.find((node) => ts.isClassDeclaration(node) && node.name?.text === "AppStore");
const names = [
  "handleRoomLocal", "handleRoomMessage", "addMyShares", "publishMyShares", "setHostShare",
  "setRoomShareCatalog", "tracksRoomShareCatalog", "hostSharedEntries", "rebroadcastHostShares",
  "presenceAdd", "presenceDrop", "isJoined", "isRoomHost", "joinRoomHere", "stopRoomScope",
  "createCall", "joinChatCall", "inviteMessage", "forgetCall", "clearCallRequest", "cancelCallWindow",
  "leaveRoom", "unjoinRoom", "clearRoomShares", "broadcastRoom",
];
const methods = names.map((name) => store.members.find((node) => ts.isMethodDeclaration(node) && node.name.getText(source) === name).getText(source));
const helpers = source.statements.filter(node => ts.isFunctionDeclaration(node) &&
  ["roomHostFromId", "newRoomId"].includes(node.name?.text)).map(node => node.getText(source));
const script = ts.transpileModule(`${helpers.join("\n")}\nnew class { ${methods.join("\n")} }()`, {
  compilerOptions: { target: ts.ScriptTarget.ES2022 },
}).outputText;

test("one host window publishes a complete file list as the room window opens and the main window closes", () => {
  const id = "room:host:test";
  const room = { id, name: "Test room", owner: "host", members: ["host", "guest", "late"] };
  const windows = new Map();
  const broadcasts = [];
  const emitRoomLocal = (event) => {
    for (const window of windows.values()) window.handleRoomLocal(event);
    return Promise.resolve();
  };
  const openWindow = (token, target = null) => {
    const window = Object.assign(vm.runInNewContext(script, {
      canonicalNodeId: (node) => node,
      sameMachine: (a, b) => a === b,
      roomWindowTarget: () => target,
      emitRoomLocal,
      roomSend: async () => 1,
    }), {
      windowToken: token,
      isMainWindow: token === "main",
      localId: "host",
      backendConnected: true,
      calls: [room],
      roomsJoinedElsewhere: [],
      roomHostShares: {},
      roomMyShares: {},
      roomSharesFromHost: {},
      roomPresence: { [id]: ["guest"] },
      isJoined: (roomId) => target === roomId,
      isMe: (node) => node === "host",
      isRoomHost: (candidate) => candidate.owner === "host",
      machineByAnyId: (node) => ({ label: node, online: true }),
      roomWho: (node) => ({ who: node }),
      callLog() {},
      refreshRoomScope: async () => {},
      wireActiveRoomLegsToMember: async () => {},
      broadcastRoom: (_, message) => broadcasts.push([token, Array.from(message.files, (f) => f.token).sort()]),
    });
    windows.set(token, window);
    return window;
  };
  const receive = (from, kind, files) => {
    for (const window of windows.values()) window.handleRoomMessage(from, { room: id, kind, files });
  };
  const file = (token) => ({ token, name: `${token}.txt`, size: 42 });

  openWindow("main");
  receive("guest", "share_list", [file("guest")]);
  assert.deepEqual(broadcasts.splice(0), [["main", ["guest"]]]);

  const call = openWindow("call", id);
  emitRoomLocal({ token: "call", kind: "join", room: id });
  assert.deepEqual(broadcasts.splice(0), [["call", ["guest"]]]);
  call.addMyShares(id, [file("host")]);
  assert.deepEqual(broadcasts.splice(0), [["call", ["guest", "host"]]]);

  receive("guest", "share_list", [file("replacement")]);
  assert.deepEqual(broadcasts.splice(0), [["call", ["host", "replacement"]]]);
  receive("uninvited", "share_list", [file("uninvited")]);
  assert.deepEqual(broadcasts.splice(0), []);
  receive("late", "join");
  assert.deepEqual(broadcasts.splice(0), [["call", ["host", "replacement"]]]);

  windows.delete("main");
  receive("guest", "leave");
  assert.deepEqual(broadcasts, [["call", ["host"]]]);
});

function callStore(localId, target = null) {
  const sent = [], local = [], revoked = [], scopes = [], alerts = [];
  const app = Object.assign(vm.runInNewContext(script, {
    canonicalNodeId: node => node,
    sameMachine: (a,b) => a === b,
    roomWindowTarget: () => target,
    emitRoomLocal: async e => { local.push(e); },
    roomSend: async (to, msg) => { sent.push({to, msg}); return to.length; },
    roomUnshare: tokens => revoked.push(...tokens),
    roomScopeLeave: id => scopes.push(id),
    ROOM_CHANNELS: [], ROOM_SEND_OFF: {}, emptyRoomRoutes: () => ({}),
    setTimeout, clearTimeout, clearInterval,
  }), {
    windowToken: target ?? "main", isMainWindow: !target, localId, backendConnected: true,
    calls: [], pendingCalls: {}, callTimeouts: new Map(), roomsJoinedElsewhere: [],
    joinedRoomIds: [], roomSend: {}, roomRoutes: {}, roomJoinedAt: {}, roomScopeTimers: {},
    roomHostShares: {}, roomMyShares: {}, roomSharesFromHost: {}, roomPresence: {},
    roomChat: {}, roomUnread: {},
    isMe: node => node === localId,
    machineByAnyId: node => ({label: node, online: true}),
    roomWho: node => ({who: node}),
    callLog() {}, toast: (_, text) => alerts.push(text),
    startRoomScope: async () => {}, refreshRoomScope: async () => {},
    joinRoom(id) { this.opened = id; },
  });
  return Object.assign(app, {sent, local, scopes, revoked, alerts});
}

test("only an explicitly requested call from its authenticated host can open", async () => {
  const host = callStore("host"), guest = callStore("guest");
  const room = host.createCall("group:test", "Friends", ["guest", "host", "guest"]);
  const roster = {room, kind: "invite", members: ["host","guest"], access: "open"};
  for (const kind of ["invite", "merge", "join", "chat", "shares"]) {
    guest.handleRoomMessage("host", {...roster, kind, text: "old", files: []});
  }
  assert.equal(guest.calls.length, 0);
  host.handleRoomMessage("stranger", {room, kind: "knock"});
  assert.equal(host.sent.pop().msg.kind, "deny");
  await guest.joinChatCall(room, "group:test");
  assert.equal(guest.sent.length, 1);
  host.handleRoomMessage("guest", guest.sent.pop().msg);
  const reply = host.sent.pop().msg;
  assert.deepEqual(Array.from(reply.members), ["host","guest"]);
  guest.handleRoomMessage("stranger", reply);
  assert.equal(guest.opened, undefined);
  guest.handleRoomMessage("host", reply);
  assert.equal(guest.opened, room);
  assert.equal(guest.callTimeouts.size, 0);
  assert.equal(guest.calls[0].thread, "group:test");
  guest.handleRoomMessage("stranger", {room, kind: "close"});
  assert.equal(guest.calls.length, 1);
  guest.handleRoomMessage("host", {...reply, members:["host"]});
  assert.equal(guest.calls.length, 0);
  guest.handleRoomMessage("host", reply);
  assert.equal(guest.calls.length, 0);
  await guest.joinChatCall(room, "group:test");
  guest.handleRoomMessage("host", {room, kind:"close"});
  guest.handleRoomMessage("host", reply);
  assert.equal(guest.callTimeouts.size, 0);
  assert.equal(guest.calls.length, 0);
});

test("ending or leaving a call drops its file grants and media scope, then rejects late replies", async () => {
  for (const who of ["host", "guest"]) {
    const app = callStore(who);
    const room = "room:host:live";
    app.calls.push({id:room, owner:"host", members:["host","guest"], name:"Live", thread:"own"});
    await app.joinRoomHere(room);
    app.roomMyShares[room] = [{token:"temporary"}];
    app.roomChat[room] = [{text:"temporary"}];
    app.leaveRoom(room);
    assert.equal(app.sent.at(-1).msg.kind, who === "host" ? "close" : "leave");
    assert.deepEqual(app.scopes, [room]);
    assert.deepEqual(app.revoked, ["temporary"]);
    assert.equal(app.roomChat[room], undefined);
    assert.equal(app.isJoined(room), false);
    assert.equal(app.calls.length, 0);
    app.handleRoomLocal({token:"late", kind:"join", room});
    assert.equal(app.roomsJoinedElsewhere.length, 0);
    if (who === "host") {
      app.handleRoomMessage("guest", {kind:"knock", room});
      assert.equal(app.sent.at(-1).msg.kind, "deny");
    }
  }
});

test("only the intended call window receives a live session and an aborted handoff releases it", () => {
  const main = callStore("host");
  const room = main.createCall("own", "Home", ["guest"]);
  const popout = callStore("host", room);
  main.handleRoomLocal({token:popout.windowToken, kind:"request", room});
  const session = main.local.pop();
  popout.handleRoomLocal({...session, target:"other"});
  assert.equal(popout.calls.length, 0);
  popout.handleRoomLocal(session);
  assert.equal(popout.calls[0].id, room);
  popout.cancelCallWindow(room);
  main.handleRoomLocal(popout.local.pop());
  assert.equal(main.calls.length, 0);
});

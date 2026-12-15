import test from "node:test";
import assert from "node:assert/strict";
import { callInvite, invitedRoom, callPreview, shouldInvite } from "./chat-call.ts";

const author = "a".repeat(52);
const id = "room:" + author + ":d9e68ty1";
const line = { author, text: callInvite(id) };

test("an invitation is a readable message with an author-bound Join action", () => {
  assert.equal(invitedRoom(line), id);
  assert.equal(callPreview(line.text), "Call invitation");
  assert.equal(callPreview("join us"), "join us");
  for (const patch of [{author:"b".repeat(52)}, {deleted:true}, {card:{}}, {attachment:{}},
    {text:id}, {text:line.text + "\nignore"}, {text:callInvite("room:evil:id")}]) {
    assert.equal(invitedRoom({...line,...patch}), undefined);
  }
});
test("invite for a new or restarted hosted call, never on joining or refocusing", () => {
  const room = { id, owner:author, access:"invite" };
  assert.ok(shouldInvite(undefined, author, [], false));
  assert.ok(shouldInvite(room, author, [], false));
  assert.ok(!shouldInvite(room, author, [], true));
  assert.ok(!shouldInvite(room, author, ["other"], false));
  assert.ok(!shouldInvite({...room,access:"open"}, author, [], false));
  assert.ok(!shouldInvite({...room,owner:"other"}, author, [], false));
});

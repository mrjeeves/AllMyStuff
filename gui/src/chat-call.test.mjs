import test from "node:test";
import assert from "node:assert/strict";
import { callInvite, invitedRoom, callPreview, retireSavedRooms } from "./chat-call.ts";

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

test("an upgrade retires every old room directory and leaves Chat and identity data alone", () => {
  const values = new Map([
    ["allmystuff.rooms.v1", '[{"id":"room:host:old"}]'],
    ["allmystuff.rooms.v1.phone", "corrupt"],
    ["allmystuff.rooms.v1.laptop", "[]"],
    ["allmystuff.rooms.v10", "unrelated"],
    ["allmystuff.chat", "keep messages"],
    ["allmystuff.identity", "keep identity"],
  ]);
  const storage = {
    get length() { return values.size; },
    key(index) { return Array.from(values.keys())[index]; },
    removeItem(key) { values.delete(key); },
  };
  retireSavedRooms(storage);
  retireSavedRooms(storage);
  assert.deepEqual([...values.values()], ["unrelated", "keep messages", "keep identity"]);
  assert.doesNotThrow(() => retireSavedRooms({get length() { throw new Error("storage unavailable"); }}));
});

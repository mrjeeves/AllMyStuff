import assert from "node:assert/strict";
import { test } from "node:test";
import { chatColorStyle, chatInk, readChatColors } from "./chat-colors.ts";

test("Chat keeps valid overrides and falls back to Classic independently per color", () => {
  const saved = { sent: "#Ab12cD", received: null, background: "#123456;display:none", extra: "#eeeeee" };
  assert.deepEqual(readChatColors(saved), { sent: "#ab12cd" });
  assert.deepEqual(readChatColors(null), {});
  assert.doesNotMatch(chatColorStyle(saved), /display:none/);
  assert.match(chatColorStyle(saved), /--chat-received:var\(--surface-2\)/);
  assert.match(chatColorStyle({}), /--chat-sent:linear-gradient/);
});

test("Chat selects the higher contrast ink for custom and nearly mid-grey colors", () => {
  assert.equal(chatInk("#757575"), "white");
  assert.equal(chatInk("#767676"), "black");
  assert.equal(chatInk("#0000ff"), "white");
  assert.equal(chatInk("#00ff00"), "black");
});

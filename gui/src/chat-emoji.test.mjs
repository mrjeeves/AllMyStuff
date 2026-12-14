import { test } from "node:test";
import assert from "node:assert/strict";
import catalog from "@emoji-mart/data" with { type: "json" };
import { chatLines, largeEmojiCount, searchEmoji } from "./chat-emoji.ts";

test("only one through five emoji per authored line get the large treatment", () => {
  for (let n = 1; n <= 6; n++) {
    assert.equal(largeEmojiCount("👍".repeat(n)), n < 6 ? n : 0);
  }
  assert.equal(largeEmojiCount("  😍  🥳\t🤩  "), 3);
  assert.equal(largeEmojiCount("❤️ 👍🏽 🇵🇷 👨‍👩‍👧‍👦 1️⃣"), 5);
  assert.equal(largeEmojiCount("❤️ 👍🏽 🇵🇷 👨‍👩‍👧‍👦 1️⃣ 🤝"), 0);
  for (const emoji of ["🏳️‍🌈", "👩🏽‍💻", "🧑🏿‍🤝‍🧑🏻", "🇺🇸", "❤️‍🔥", "❤", "©️", "#️⃣"]) {
    assert.equal(largeEmojiCount(emoji), 1, emoji);
  }
});

test("words, punctuation, text symbols and ordinary numbers stay at text size", () => {
  for (const s of [""," ","Hi 👋","🤔?","🔥 100","12345","#","*","©","™","😄\n😄","❤︎"]) {
    assert.equal(largeEmojiCount(s), 0, s);
  }
});

test("multiline messages preserve their text and only enlarge qualifying lines", () => {
  const source = "Congratulations 🎈\r\n🎉 🎉\n\n👏🏽👏🏽👏🏽👏🏽👏🏽👏🏽\r🚀";
  const lines = chatLines(source);
  assert.deepEqual(lines.map(x => x.count), [0,2,0,0,1]);
  assert.equal(lines.map(x => x.line).join("\n"),source.replace(/\r\n?/g,"\n"));
});

test("the first picker result prioritizes an exact name or shortcode over keywords", () => {
  const first = term => searchEmoji(catalog.emojis,term)[0].skins[0].native;
  assert.equal(first("Rocket"), "🚀");
  assert.equal(first(":heart:"), "❤️");
  assert.equal(first("thumbs up"), "👍");
  assert.equal(first("🔥"), "🔥");
});

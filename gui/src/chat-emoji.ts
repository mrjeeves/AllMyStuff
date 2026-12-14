import emojiRegex from "emoji-regex";
import type { Emoji } from "@emoji-mart/data";

// Enter picks the first result, so a search for "rocket" should find 🚀
// before an astronaut whose keywords also contain "rocket".
export function searchEmoji(emojis: Record<string, Emoji>, query: string) {
  const term = query.trim().toLowerCase().replace(/^:|:$/g, "");
  const words = term.split(/\s+/);
  const exact: Emoji[] = [], names: Emoji[] = [], related: Emoji[] = [];
  for (const e of Object.values(emojis)) {
    const name = e.name.toLowerCase();
    if (e.id === term || name === term || e.skins[0].native === term) exact.push(e);
    else if (name.includes(term)) names.push(e);
    else {
      const keywords = [name, e.id, ...e.keywords].join(" ").toLowerCase();
      if (words.every(word => keywords.includes(word))) related.push(e);
    }
  }
  return [...exact, ...names, ...related];
}

// Match the whole sequence at the cursor. Counting code points would split
// families, flags, keycaps and skin tones. Do not join sequences across spaces.
const emoji = new RegExp(emojiRegex().source, "y");
const spacing = /[^\S\r\n]+/y;

export function largeEmojiCount(line: string): number {
  let count = 0;
  for (let cursor = 0; cursor < line.length;) {
    spacing.lastIndex = cursor;
    if (spacing.test(line)) {
      cursor = spacing.lastIndex;
      continue;
    }
    emoji.lastIndex = cursor;
    const match = emoji.exec(line);
    if (!match || ++count > 5) return 0;
    // Common text symbols only opt in with an emoji presentation selector.
    if (/^[©®™]$/.test(match[0])) return 0;
    cursor = emoji.lastIndex;
  }
  return count;
}

export function chatLines(text: string) {
  // Only split authored line breaks, never soft wraps caused by resizing.
  return text.split(/\r\n?|\n/).map(line => ({ line, count: largeEmojiCount(line) }));
}

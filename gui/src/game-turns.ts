import type { ChatLine } from "./chat";
import type { Installation } from "./fleet-apps";

// A game position is a small public checkpoint in a signed fleet conversation.
// It is never an app package, a copy of localStorage or a live room packet.
export type Move = {
  game: string; id: string; previous: string; number: number; done: boolean;
  app: string; version: string; name: string; data: unknown;
};
export type GameHead = { move: Move; line: ChatLine; mine: boolean; conflict: boolean };
export const turnId = () => crypto.randomUUID().replaceAll("-", "");
export const validTurnId = (id: unknown): id is string => typeof id === "string" && /^[a-f0-9]{32}$/.test(id);
const bytes = (s: string) => new TextEncoder().encode(s).length;
const prefix = "Game move · ";
const marker = "\nAMS-turn/1 ";

export function board(wire: unknown) {
  if (typeof wire !== "string" || wire.length > 4096 || bytes(wire) > 4096)
    throw Error("Keep the shared board within 4 KiB.");
  return JSON.parse(wire);
}

export function moveText(m: Move) {
  const {game,name,done,...body} = m;
  // Native notifications and quotes may contain only the first 180 characters.
  return prefix + name + marker + game + "\n" + JSON.stringify({done,...body});
}

export function readMove(text: string): Move | undefined {
  if (!text.startsWith(prefix) || text.length > 8192) return;
  const split = text.indexOf(marker);
  const start = split + marker.length;
  const game = text.slice(start,start+32);
  const name = text.slice(prefix.length,split);
  if (split < 0 || !validTurnId(game) || text[start+32] !== "\n" ||
      !name.trim() || name.length > 48 || /[\x00-\x1f]/.test(name)) return;
  try {
    const {id,previous,number,done,app,version,data} = JSON.parse(text.slice(start+33));
    if (!validTurnId(id) || !Number.isSafeInteger(number) || number < 1 ||
        (number === 1 ? previous !== "" || id !== game : !validTurnId(previous) || id === game || id === previous) ||
        typeof done !== "boolean" || typeof app !== "string" || app.length > 80 ||
        !/^[a-z][a-z0-9_-]*(?:\.[a-z0-9_-]+)*$/.test(app) || typeof version !== "string" ||
        version.length > 40 || !/^\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?$/i.test(version) ||
        data === undefined || bytes(JSON.stringify(data)) > 4096) return;
    return {game,name,id,previous,number,done,app,version,data};
  } catch { return; }
}

export function turnPreview(text: string, mine = false) {
  if (!text.startsWith(prefix) || !text.includes(marker)) return;
  const move = readMove(text);
  // Search results and quotes may contain just the beginning of the envelope.
  const title = text.split("\n",1)[0].slice(0,60);
  const partial = !move && /\nAMS-turn\/1 [a-f0-9]{32}\n\{"done":(true|false),/.exec(text);
  if (!move && !partial) return title;
  const done = move ? move.done : partial && partial[1] === "true";
  return (done ? "Game over" : mine ? "Waiting for a move" : "Your turn") + " · " +
    (move?.name ?? title.slice(prefix.length));
}

export function matchesGame(record: Installation, move: Move) {
  return !!record.app.page?.multiplayer && record.app.id === move.app && record.app.version === move.version;
}

// Sequence and ancestry, never wall clocks or device-local row numbers, order moves.
// A visible page may start halfway through a game. Before playing, require the
// complete chain from the local archive and fail closed on competing offline moves.
export function gamesInChat(lines: ChatLine[], own: Set<string>, complete = false) {
  const groups = new Map<string, GameHead[]>();
  for (const line of lines) {
    if (line.group || !line.thread.startsWith("fleet:") || line.deleted || line.edited ||
        line.withdrawn || line.removed || line.attachment || line.card) continue;
    const move = readMove(line.text);
    if (!move) continue;
    const key = line.thread + "/" + move.game;
    const group = groups.get(key) ?? [];
    group.push({move, line, mine:own.has(line.author), conflict:false});
    groups.set(key,group);
  }
  const cards = new Map<string,GameHead>();
  const hidden = new Map<string,string>();
  for (const group of groups.values()) {
    group.sort((a,b) => a.move.number - b.move.number || a.move.id.localeCompare(b.move.id));
    const head = group[group.length-1];
    let prev: GameHead | undefined;
    const ids = new Set<string>();
    for (const row of group) {
      if (row !== head) hidden.set(row.line.id,head.line.id);
      const m = row.move;
      if (prev && m.id === prev.move.id && row.line.text === prev.line.text && row.mine === prev.mine) continue;
      if (ids.has(m.id) || (complete && !prev && m.number !== 1)) head.conflict = true;
      ids.add(m.id);
      if (prev) {
        const distance = m.number - prev.move.number;
        if (!distance || prev.move.done || m.app !== prev.move.app || m.version !== prev.move.version ||
            m.name !== prev.move.name || (distance % 2 === 0) !== (row.mine === prev.mine) ||
            (distance === 1 ? m.previous !== prev.move.id : complete)) head.conflict = true;
      }
      prev = row;
    }
    cards.set(head.line.id,head);
  }
  return {cards,hidden};
}

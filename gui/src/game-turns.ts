import type { ChatLine } from "./chat";
import type { Installation } from "./fleet-apps";

// A game position is a small public checkpoint in a signed fleet conversation.
// It is never an app package, a copy of localStorage or a live room packet.
// Seat numbers index the signed group's sorted member list. Multiple devices
// in one fleet share a seat. A relay can only carry this game's sealed turns.
export type Seats = {rev:number; order:number[]};
export type Table = {owner:string; members?:string[]; routes:{gateway:string; key:string}[]};
export type Move = {
  seats?:Seats; table?:Table;
  game: string; id: string; previous: string; number: number; done: boolean;
  app: string; version: string; name: string; data: unknown;
};
export type GameHead = { move: Move; line: ChatLine; mine: boolean; conflict: boolean; player:number; players:number; next:number; yourTurn:boolean };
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
  const {game,name,done,seats,...body} = m;
  // Native notifications and quotes may contain only the first 180 characters.
  return prefix + name + marker + game + "\n" + JSON.stringify({done,seats,...body});
}

const device=(s:unknown)=>typeof s==="string" && /^[a-z2-7]{52}$/.test(s);
function validTable(t:Table) {
  return device(t?.owner) && Array.isArray(t.routes) && t.routes.length>0 && t.routes.length<=8 &&
    t.routes.every(r=>device(r?.gateway) && typeof r.key==="string" && /^[0-9]{13}\.[A-Za-z0-9_-]{43}$/.test(r.key)) &&
    (!t.members || (Array.isArray(t.members) && t.members.length<=128 && t.members.every(device) &&
      t.members.includes(t.owner) && new Set(t.members).size===t.members.length));
}

export function groupSeats(group:ChatLine["group"],own:Set<string>,fleets:string[][]):Seats {
  if(!group?.policy?.rev)throw Error("Update this group in Chat before playing.");
  const seats=new Map<string,number>();
  let count=1;
  const order=[...group.members].sort().map(id=>{
    if(own.has(id))return 1;
    const index=fleets.findIndex(ids=>ids.includes(id));
    const key=index<0 ? "device/"+id : "fleet/"+index;
    if(!seats.has(key))seats.set(key,++count);
    return seats.get(key)!;
  });
  if(!order.includes(1) || count<2)throw Error("Choose a group with another fleet.");
  return {rev:group.policy.rev,order};
}

export function readMove(text: string): Move | undefined {
  if (!text.startsWith(prefix) || text.length > 8192 || bytes(text)>8192) return;
  const split = text.indexOf(marker);
  const start = split + marker.length;
  const game = text.slice(start,start+32);
  const name = text.slice(prefix.length,split);
  if (split < 0 || !validTurnId(game) || text[start+32] !== "\n" ||
      !name.trim() || name.length > 48 || /[\x00-\x1f]/.test(name)) return;
  try {
    const {id,previous,number,done,app,version,data,seats,table} = JSON.parse(text.slice(start+33));
    if (!validTurnId(id) || !Number.isSafeInteger(number) || number < 1 ||
        (number === 1 ? previous !== "" || id !== game : !validTurnId(previous) || id === game || id === previous) ||
        typeof done !== "boolean" || typeof app !== "string" || app.length > 80 ||
        !/^[a-z][a-z0-9_-]*(?:\.[a-z0-9_-]+)*$/.test(app) || typeof version !== "string" ||
        version.length > 40 || !/^\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?$/i.test(version) ||
        data === undefined || bytes(JSON.stringify(data)) > 4096) return;
    if(seats!==undefined) {
      if(!Number.isSafeInteger(seats?.rev) || seats.rev<1 || !Array.isArray(seats.order) ||
         seats.order.length>128)return;
      const count=new Set(seats.order).size;
      if(count<2 || count>8 ||
         !seats.order.every((n:unknown)=>typeof n==="number" && Number.isInteger(n) && n>=1 && n<=count))return;
    }
    if(table!==undefined && !validTable(table))return;
    return {game,name,id,previous,number,done,app,version,data,...(seats && {seats}),...(table && {table})};
  } catch { return; }
}

export function turnPreview(text: string, mine = false, group?:ChatLine['group'], own?:Set<string>) {
  if (!text.startsWith(prefix) || !text.includes(marker)) return;
  const move = readMove(text);
  // Search results and quotes may contain just the beginning of the envelope.
  const title = text.split("\n",1)[0].slice(0,60);
  const partial = !move && /\nAMS-turn\/1 [a-f0-9]{32}\n\{"done":(true|false),/.exec(text);
  if (!move && !partial) return title;
  const done = move ? move.done : partial && partial[1] === "true";
  if(!done && move?.seats){
    const {order}=move.seats;
    const next=move.number%Math.max(...order)+1;
    const mine=group?.policy?.rev===move.seats.rev && [...group.members].sort().some((id,i)=>order[i]===next && own?.has(id));
    return (mine?"Your turn":"Player "+next+"’s turn")+" · "+move.name;
  }
  if(!move && !done && text.includes('"seats":'))return title;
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
    if ((line.group ? !line.thread.startsWith("group:") : !line.thread.startsWith("fleet:")) || line.deleted || line.edited ||
        line.withdrawn || line.removed || line.attachment || line.card) continue;
    const move = readMove(line.text);
    if (!move || !!line.group!==!!move.seats || line.leave || line.reply) continue;
    const key = line.thread + "/" + move.game;
    const group = groups.get(key) ?? [];
    const mine=own.has(line.author);
    const players=move.seats ? Math.max(...move.seats.order) : 2;
    const seat=(move.number-1)%players+1;
    const next=move.number%players+1;
    let player=mine ? seat : next, conflict=false;
    if(move.seats && line.group){
      const members=[...line.group.members].sort();
      const {rev,order}=move.seats;
      const local=new Set(order.filter((_,i)=>own.has(members[i])));
      player=[...local][0] ?? 0;
      conflict=order.length!==members.length || rev!==line.group.policy?.rev || local.size!==1 ||
        order[members.indexOf(line.author)]!==seat || order.some((v,i)=>(v===player)!==own.has(members[i]));
    }
    if(move.table && (line.group ? !!move.table.members : !move.table.members))conflict=true;
    if(move.table && seat===1 && move.number===1 && move.table.owner!==line.author)conflict=true;
    group.push({move,line,mine,conflict,player,players,next,yourTurn:!move.done && player===next});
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
      if(row.conflict || JSON.stringify(m.seats)!==JSON.stringify(head.move.seats) ||
         (m.seats && JSON.stringify(row.line.group?.members)!==JSON.stringify(head.line.group?.members)))head.conflict=true;
      if (prev && m.id === prev.move.id && row.line.text === prev.line.text && row.mine === prev.mine) continue;
      if (ids.has(m.id) || (complete && !prev && m.number !== 1)) head.conflict = true;
      ids.add(m.id);
      if (prev) {
        const distance = m.number - prev.move.number;
        // A renewed route is valid only when signed by the hosting seat.
        if (distance===1 && JSON.stringify(m.table)!==JSON.stringify(prev.move.table) &&
            ((m.number-1)%row.players!==0 || (m.table && m.table.owner!==row.line.author)))head.conflict=true;
        if (!distance || prev.move.done || m.app !== prev.move.app || m.version !== prev.move.version ||
            m.name !== prev.move.name || (!m.seats && (distance % 2 === 0) !== (row.mine === prev.mine)) ||
            (distance === 1 ? m.previous !== prev.move.id : complete)) head.conflict = true;
      }
      prev = row;
    }
    cards.set(head.line.id,head);
  }
  return {cards,hidden};
}

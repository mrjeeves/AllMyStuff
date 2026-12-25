import { inbox } from "./chat.svelte";
import { address } from "./chat";
import { app } from "./store.svelte";
import { deviceLock } from "./device-lock.svelte";
import { appKey, type Installation } from "./fleet-apps";
import { appOptions } from "./app-options.svelte";
import { board, gamesInChat, matchesGame, moveText, readMove, turnId, validTurnId, type GameHead, type Move } from "./game-turns";

export function opponents() {
  return inbox.threads.filter(t=>t.kind==="fleet" && t.key.startsWith("fleet:") && !t.inactive &&
    (!t.unavailable || t.viaFleet) && inbox.prefs[t.key]?.block!=="1");
}

function scope(record: Installation) {
  return JSON.stringify([app.fleetNetworkId, inbox.me, record.instance, record.app.id, record.app.version]);
}

type Target = {scope:string; thread:string; game:string; start:boolean; expires:number};
const handoff = "ams.turn.open";
// The desktop can launch the game in a different window. Pass a short-lived,
// single-use reference only. A pasted app link can never choose a conversation.
export function playTurns(record: Installation, thread: string, game?: string) {
  if (!record.app.page?.multiplayer || deviceLock.locked || (game!==undefined && !validTurnId(game)) ||
      !opponents().some(t=>t.key===thread)) throw Error("Choose an available fleet in Chat.");
  const ticket = "turn-"+turnId();
  const target:Target = {scope:scope(record),thread,game:game ?? turnId(),start:!game,expires:Date.now()+60000};
  localStorage.setItem(handoff,JSON.stringify({ticket,target}));
  app.openTask("userApp",ticket,record.app.id,appOptions.get(appKey(record.app.id),"inline",record.app.desktop==="main-if-open"));
  return target.game;
}

export class TurnSession {
  target?: Target;
  current = $state.raw<GameHead>();
  draft = $state.raw<Move>();
  request = $state("");
  ready = $state(false);
  busy = $state(false);
  error = $state("");
  private revision = 0;
  private closed = false;
  private subscribed = false;
  private record: Installation;
  private post: (event:string,value:unknown)=>void;
  private installed: ()=>boolean;

  constructor(record: Installation, ticket: string, post: (event:string,value:unknown)=>void, installed:()=>boolean) {
    this.record=record;
    this.post=post;
    this.installed=installed;
    try {
      const item=JSON.parse(localStorage.getItem(handoff) ?? "null");
      if (item?.ticket!==ticket) throw Error();
      localStorage.removeItem(handoff);
      const target:Target=item.target;
      if (!validTurnId(target.game) || target.scope!==scope(record) || target.expires<Date.now()) throw Error();
      this.target=target;
    } catch { this.error="Reopen the game from Chat."; }
  }

  get friend() { return opponents().find(t=>t.key===this.target?.thread); }
  get mine() { return this.ready && !this.current?.mine && !this.current?.move.done; }
  get status() {
    return this.error || (this.busy ? "Sending…" : !this.ready ? "Checking moves…" :
      this.current?.move.done ? "Game over" : this.mine ? "Your turn" : "Waiting for a move");
  }
  get info() {
    return {game:this.target?.game,thread:this.target?.thread,number:this.current?.move.number ?? 0,
      yourTurn:this.mine,finished:!!this.current?.move.done,request:this.draft ? this.request : undefined,
      position:this.current?.move.data,proposal:this.draft?.data,endsGame:this.draft?.done};
  }
  private check() {
    if (this.closed || !this.installed() || deviceLock.locked || !this.target || this.target.scope!==scope(this.record) || !this.friend)
      throw Error("Reopen the game in its original Chat.");
    return this.target;
  }
  private async latest() {
    const {thread,game,start}=this.check();
    const lines=await inbox.matchHistory(thread,game);
    this.check();
    const {cards}=gamesInChat(lines,inbox.ownDevices,true);
    const head=[...cards.values()].find(h=>h.move.game===game);
    if (head?.conflict) throw Error("Missing or conflicting moves. Check Chat before playing.");
    if ((!head && (!start || this.current)) || (head && !matchesGame(this.record,head.move)) ||
        (this.current && head && (head.move.number<this.current.move.number ||
          (head.move.number===this.current.move.number && head.move.id!==this.current.move.id))))
      throw Error("Game changed. Reopen the card in Chat.");
    return head;
  }
  subscribe() { this.subscribed=true; this.emit(); }
  private emit() {
    if (!this.ready || this.closed || !this.subscribed) return;
    const m=this.current?.move;
    this.post("turn",{game:this.target!.game,number:m?.number ?? 0,data:m?.data ?? null,
      yourTurn:this.mine,finished:m?.done ?? false,
      player:!m || (m.number%2===1)===this.current?.mine ? 1 : 2});
  }
  private apply(head?:GameHead) {
    const changed=!this.ready || head?.move.id!==this.current?.move.id;
    this.ready=true;
    this.error="";
    this.current=head;
    if (changed) { this.draft=undefined; this.emit(); }
  }
  async refresh() {
    if (this.busy || !this.target || this.closed) return;
    const n=++this.revision;
    try {
      const head=await this.latest();
      if (n===this.revision) this.apply(head);
    } catch (e) {
      if (n===this.revision) { this.ready=false; this.error=String(e); }
    }
  }
  stage(wire:unknown, done:unknown) {
    const {game}=this.check();
    if (!this.mine || this.busy || !this.subscribed || typeof done!=="boolean") throw Error("Wait for your turn.");
    const prev=this.current?.move;
    const {id:app,name,version}=this.record.app;
    const next={game,app,name:prev?.name ?? name,version,id:prev ? turnId() : game,previous:prev?.id ?? "",
      number:(prev?.number ?? 0)+1,done,data:board(wire)};
    if (!readMove(moveText(next))) throw Error("Invalid move.");
    this.draft=next;
    this.request=turnId();
  }
  async send(request:string) {
    const draft=this.draft;
    if (this.busy || !this.mine || !draft || this.request!==request) throw Error("Review the current move.");
    this.busy=true;
    ++this.revision;
    try {
      const head=await this.latest();
      if ((head?.move.id ?? "")!==draft.previous || head?.mine || head?.move.done) {
        this.apply(head);
        throw Error("The board changed. Check the latest move.");
      }
      this.check();
      await inbox.send(address(this.friend!),moveText(draft));
      this.draft=undefined;
    } finally {
      this.busy=false;
      await this.refresh();
    }
  }
  close() { this.closed=true; ++this.revision; }
}

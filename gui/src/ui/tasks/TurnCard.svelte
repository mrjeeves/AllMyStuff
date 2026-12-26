<script lang="ts">
  import type { AppLibrary } from "../../app-library.svelte";
  import { matchesGame, type GameHead } from "../../game-turns";
  import { nextName, opponents, playTurns } from "../../turn-session.svelte";
  import { appIcon } from "../../fleet-apps";
  import { app } from "../../store.svelte";
  import Icon from "./Icon.svelte";
  import AppIcon from "./AppIcon.svelte";
  let {game,library}:{game:GameHead;library:AppLibrary}=$props();
  const move=$derived(game.move);
  const record=$derived(library.ready && library.installed.find(r=>matchesGame(r,move)));
  const friend=$derived(opponents().find(t=>t.key===game.line.thread));
  const playable=$derived(game.yourTurn && !game.conflict);
  function open() {
    if (!friend || !record || !library.installed.includes(record)) return;
    try { playTurns(record,friend.key,move.game); }
    catch (e) { app.toast("warn",String(e)); }
  }
</script>

<section class="turn-card" aria-label="Turn-based game">
  <div class="heading">
    <AppIcon id={record ? appIcon(record.app) : "game:lagoon"} size={44}/>
    <div>
      <strong>{record ? record.app.name : move.name}</strong>
      <small>{#if move.seats}{game.players} players · {/if}Move {move.number} · {game.mine ? "Your fleet" : game.line.name}</small>
    </div>
  </div>
  {#if game.conflict}
    <small>Moves disagree. Check the game on your other device.</small>
  {:else if !record}
    <small>Ask for a copy of {move.name} v{move.version} to play.</small>
  {:else if !friend}
    <small>Reconnect this chat to play.</small>
  {:else}
    <div class="actions">
      <span>{move.done ? "Game over" : !game.yourTurn ? "Waiting for "+(nextName(game) || friend.title) : "Ready to play"}</span>
      <button class="btn small" class:primary={playable} onclick={open}>
        {playable ? "Your turn" : "View board"}<Icon name="next" size={15}/>
      </button>
    </div>
  {/if}
</section>

<style>
  .turn-card {display:grid;box-sizing:border-box;gap:.75rem;width:19rem;max-width:100%;padding:.9rem;
    border:1px solid color-mix(in srgb,#28d9c6 34%,var(--line));border-radius:1.1rem;background:linear-gradient(130deg,#28d9c61f,transparent 75%),var(--surface);
    text-align:left;white-space:normal;color:var(--ink);overflow-wrap:anywhere}
  .heading,.actions {display:flex;gap:.75rem;min-width:0;align-items:center}
  .heading div {min-width:0}
  strong,small {display:block;line-height:1.4}
  small,.actions span {font-size:.82rem;color:var(--ink-soft)}
  .actions {border-top:1px solid var(--line);padding-top:.72rem;justify-content:space-between;flex-wrap:wrap}
  .actions span {flex:1;min-width:5rem}
  button {min-height:40px;gap:.4rem;justify-content:center}
</style>

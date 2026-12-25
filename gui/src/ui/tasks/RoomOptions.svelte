<script lang="ts">
  import { isTauri } from "../../tauri";
  import type { Installation } from "../../fleet-apps";
  import { appRecipients, privateAudience } from "../../app-sharing";
  import { playerTag } from "../../room-players";
  import type { RoomRoute, RoomState } from "../../app-room";
  import Icon from "./Icon.svelte";
  import InviteCode from "./InviteCode.svelte";
  import { opponents } from "../../turn-session.svelte";

  let {record, match, host, join, code = $bindable(""), room, choose, stop, invite, invitation, turns, live=true}: {
    record: Installation;
    invitation?: string;
    match: (route: RoomRoute) => void;
    host: () => void;
    join: (code: string) => void;
    code?: string;
    room?: RoomState;
    choose: (id: string) => void;
    stop: () => void;
    invite?: (thread: string) => void;
    turns?: (thread: string) => void;
    live?: boolean;
  } = $props();
  const search = $derived(room?.search);
  let showAll = $state(false);
  let scanner = $state<InviteCode>();
  const chats = $derived(!invite || !search ? [] : appRecipients().filter(row =>
    row.key !== "own" && (record.app.visibility === "public" || privateAudience(row))));
  const sources = {local:"Local network", nearby:"Possibly nearby", online:"Online"};
  const recent = $derived.by(() => {
    try {
      const scope = JSON.stringify([record.app.id,record.app.version,record.mode]);
      const last = JSON.parse(sessionStorage.getItem("ams.room.last." + scope) ?? "null");
      const age = Date.now() - last?.at;
      if (age >= 0 && age < 3600000 && /^\d{9}$/.test(last.code)) return last.code as string;
    } catch { /* Optional shortcut. */ }
    return "";
  });
  function scan(text:string) {
    const digits = text.slice(-9);
    if (!/^\d{9}$/.test(digits) || text !== "ams://app/" + record.app.id + "/join/" + digits)
      throw Error("Scan a room invitation for this app.");
    join(digits);
  }
</script>

<div class="options">
  {#if search}
    <div class="searching" role="status">
      <span class="pulse"></span>
      <div>
        <strong>{search.players.length ? "Available to play" : room?.status}</strong>
        {#if search.me}<small>You’re {search.me}</small>{/if}
      </div>
      <button class="btn small" onclick={stop}>Go offline</button>
    </div>
    {#if search.players.length}
      <div class="choices">
        {#each search.players as player (player.id)}
          {@const tag = playerTag(player.id)}
          <button class="choice" onclick={()=>choose(player.id)}>
            <span class="face" style:--color={tag.hue}>
              <Icon name="game" size={21}/>
            </span>
            <span>{tag.name}<small>{sources[player.source]}</small></span>
            <b>Play</b>
          </button>
        {/each}
      </div>
    {:else}
      <p>Ask a friend to tap Go Online in this app.</p>
    {/if}
    {#if invite && chats.length}
      <div class="heading">Invite from Chat</div>
      {#each chats.slice(0,3) as chat (chat.key)}
        <button class="choice" onclick={()=>invite?.(chat.key)}>
          <span class="face"><Icon name="rooms"/></span>
          <span>{chat.title}</span><b>Invite</b>
        </button>
      {/each}
      {#if chats.length > 3}<button class="btn small" onclick={()=>invite?.("")}>All chats</button>{/if}
    {/if}
  {:else if live && invitation && !showAll}
    <div class="invite">
      <strong>{record.app.name}</strong>
      <label>Room <input aria-label="Room number" readonly value={invitation}/></label>
      <button class="btn primary online" onclick={()=>join(invitation)}><Icon name="game" size={22}/>Request to join</button>
      <p>Both players confirm before connecting.</p>
      <button class="btn small" onclick={()=>showAll=true}>Other ways to play</button>
    </div>
  {:else}
    {#if live}
      <button class="btn primary online" onclick={()=>match(record.app.signal ? false : "browse")}>
        <Icon name="game" size={22}/> Go Online
      </button>
      <p>{record.app.signal ? "Find a match on this app’s server." : "Find players nearby and online."} Both players choose to play.</p>
    {/if}
    {#if turns}
      <details open={!live}>
        <summary><Icon name="rooms"/>Play by turns</summary>
        <p>Play at different times. Both fleets can see the board in Chat. You’ll both need this game.</p>
        <div class="choices">
          {#each opponents() as friend (friend.key)}
            <button class="choice" onclick={()=>turns?.(friend.key)}>
              <span class="face"><Icon name="game"/></span><span>{friend.title}</span><b>Play</b>
            </button>
          {:else}
            <p>Connect a friend’s fleet in Chat first.</p>
          {/each}
        </div>
      </details>
    {/if}
    {#if live}
    <details open={!!code} ontoggle={e=>{if (!e.currentTarget.open) scanner?.stop();}}>
      <summary><Icon name="users"/>Private room</summary>
      <form onsubmit={e=>{e.preventDefault();join(code);}}>
        <input aria-label="Room number" placeholder="Room number" maxlength="9" inputmode="numeric"
          required pattern={"[0-9]{9}"} bind:value={code} />
        <button class="btn" disabled={!/^\d{9}$/.test(code)}>Join</button>
      </form>
      <div class="tools">
        <button class="btn" onclick={host}><Icon name="add" size={16}/>{record.app.page ? "Host" : "Create room"}</button>
        <InviteCode bind:this={scanner} scan="Scan room QR code" accept={scan}/>
      </div>
    </details>
    <details>
      <summary><Icon name="scan"/>Play offline</summary>
      {#if isTauri()}
        <button class="btn" onclick={()=>match(true)}><Icon name="wifi"/>Local network only</button>
      {/if}
      <p>On the same network, scan the host’s QR code. Then let the host scan your reply.</p>
      <div class="tools">
        <button class="btn" onclick={()=>match("qr-host")}>Create offline QR</button>
        <button class="btn" onclick={()=>match("qr-join")}>Join offline</button>
      </div>
    </details>
    {/if}
  {/if}
  {#if live && recent && (!invitation || showAll)}<button class="btn" onclick={()=>join(recent)}>Reconnect · {recent}</button>{/if}
</div>

<style>
  .options {display:grid;grid-template-columns:minmax(0,1fr);gap:.5rem;width:100%;min-width:0}
  .invite {display:grid;gap:.6rem;justify-items:center;overflow-wrap:anywhere;text-align:center}
  .invite label {color:var(--ink-soft);font-size:.9rem}
  .invite input {width:11ch;font-variant-numeric:tabular-nums;letter-spacing:.05em;border:0;background:none;padding:0}
  .online {width:100%;min-height:48px;justify-content:center;font-size:1.05rem}
  p,small,.heading {color:var(--ink-soft);font-size:.85rem;line-height:1.4}
  p {margin:0 0 .45rem}
  .online + p {text-align:center;text-wrap:balance}
  details {border-top:1px solid var(--line);text-align:left}
  summary {cursor:pointer;list-style:none;display:flex;align-items:center;gap:.7rem;min-height:44px;font-weight:600}
  summary::-webkit-details-marker {display:none}
  summary::after {content:"";width:.48rem;height:.48rem;border-right:2px solid;border-bottom:2px solid;
    transform:rotate(-45deg);color:var(--ink-soft);margin:0 .45rem 0 auto}
  details[open] summary::after {transform:rotate(45deg)}
  details > button, form {margin-bottom:.6rem}
  form,.tools,.searching,.choice {display:flex;gap:.6rem;align-items:center}
  .tools {flex-wrap:wrap;padding-bottom:.35rem}
  input {flex:1;min-width:0;font:inherit;color:inherit;padding:.65em;background:#08081255;
    border:1px solid var(--line-strong);border-radius:.8rem}
  .searching {padding:.1rem 0 .4rem}
  .searching div {flex:1}
  .pulse {width:9px;height:9px;border-radius:50%;background:#5ce5b0;box-shadow:0 0 0 5px #5ce5b01f;margin:0 .3rem}
  .choices {max-height:16rem;overflow:auto;display:grid;gap:.4rem}
  .choice {cursor:pointer;width:100%;border:1px solid var(--line);border-radius:.9rem;
    padding:.6rem .7rem;background:#8888cc0e;color:inherit;text-align:left;font:inherit;font-weight:600}
  .choice:hover,.choice:focus-visible {background:#8888cc22;border-color:var(--line-strong)}
  .choice span:nth-child(2) {overflow-wrap:anywhere}
  .choice b {margin-left:auto;color:var(--accent,#ff83cc);font-size:.91rem}
  .face {display:grid;place-items:center;height:2.35rem;flex:0 0 2.35rem;border-radius:50%;
    color:hsl(var(--color,260) 96% 84%);background:hsl(var(--color,260) 65% 61% / .2)}
  small {display:block;font-weight:400}
  .heading {font-weight:600;margin-top:.45rem}
</style>

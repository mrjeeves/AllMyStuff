<script lang="ts">
  import { onDestroy } from "svelte";
  import { modeNames, type Installation } from "../../fleet-apps";
  import { isTauri } from "../../tauri";
  import InviteCode from "./InviteCode.svelte";
  import RoomOptions from "./RoomOptions.svelte";
  import type { connectRoom, Action, RoomState, RoomRoute } from "../../app-room";
  import type { AppSurface } from "../../app-host";
  let { record, startRoom }: { record: Installation; startRoom: Extract<AppSurface, { kind: "room" }>["start"] } =
    $props();
  let session: ReturnType<typeof connectRoom> | undefined;
  let room = $state.raw<RoomState>(),
    code = $state(""),
    text = $state(""),
    error = $state("");
  let active = $state.raw<Installation>();
  const config = $derived(active ?? record);
  function start(action: Action, nearby: RoomRoute = false) {
    error = "";
    active = record;
    try {
      session = startRoom(action, code, (s) => {
        room = s;
        if (s.ended) active = undefined;
      }, nearby);
    } catch (err) {
      active = undefined;
      error = String(err);
    }
  }
  onDestroy(() => session?.leave());
</script>

<p>Public · {modeNames[config.mode]} · {config.app.signal ?? "MyOwnMesh"} {config.app.stun ?? ""}</p>
<p>
  Text only. The relay and peers can see network addresses. Participants are unverified. The host admits new
  peers. Leaving closes your connections and clears the conversation.
</p>
{#if room}<p role="status">{room.status}</p>{/if}
{#if error}<p role="alert">{error}</p>{/if}
{#if !room || room.ended}
  <div>
    <button class="btn" onclick={() => start("host")}>Create room</button>
    {#if isTauri()}<button class="btn" onclick={() => start("match", true)}>Find nearby</button>{/if}
    <button class="btn" onclick={() => start("match")}>Find a match</button>
  </div>
  <form
    onsubmit={(e) => {
      e.preventDefault();
      start("join");
    }}
  >
    <input
      aria-label="Room number"
      inputmode="numeric"
      placeholder="Room number"
      maxlength="9"
      pattern={"[0-9]{9}"}
      required
      bind:value={code}
    />
    <button class="btn" disabled={!/^\d{9}$/.test(code)}>Join</button>
  </form>
  <RoomOptions {record} join={n=>{code=n;start("join");}} match={route=>start("match",route)}/>
{:else}
  {#if room.qr}
    <InviteCode expanded value={room.qr.show} scan={room.qr.scan} accept={text=>session?.scan(text)}/>
  {/if}
  {#if room.code}<InviteCode value={"ams://app/"+record.app.id+"/join/"+room.code}/>{/if}
  {#if room.code}<h2>Room number <strong>{room.code}</strong></h2>{/if}
  {#if room.review}
    <p>Allow this peer to join the conversation and establish a direct connection?</p>
    <div>
      <button class="btn primary" onclick={() => session?.answer(true)}>Accept</button>
      <button class="btn" onclick={() => session?.answer(false)}>Decline</button>
    </div>
  {/if}
  {#if room.members}
    <p>{room.members} in room · {room.connected} direct links</p>
    <section aria-live="polite">
      {#each room.lines as line}<p>{line}</p>{/each}
    </section>
    <form
      onsubmit={(e) => {
        e.preventDefault();
        if (text.trim() && room?.connected) {
          session?.send(text.trim());
          text = "";
        }
      }}
    >
      <input aria-label="Message" placeholder="Write to everyone" bind:value={text} maxlength="500" />
      <button class="btn primary" disabled={!room.connected || !text.trim()}>Send</button>
    </form>
  {/if}
  <button
    class="btn"
    onclick={() => {
      session?.leave();
      text = "";
      code = "";
    }}>Leave</button
  >
{/if}

<style>
  div,
  form {
    display: flex;
    align-items: center;
    gap: 0.6em;
    flex-wrap: wrap;
    margin: 1em 0;
  }
  input {
    flex: 1;
    min-width: 0;
    color: var(--ink);
    background: var(--surface);
    border: 1px solid var(--line-strong);
    border-radius: 0.6em;
    padding: 0.7em;
    font: inherit;
  }
  section {
    max-height: 32dvh;
    overflow: auto;
  }
  p {
    color: var(--ink-soft);
  }
</style>

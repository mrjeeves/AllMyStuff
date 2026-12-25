<script lang="ts">
  import type { ServerSet } from "../../venues";

  let { signaling = $bindable(), stun = $bindable(), turn = $bindable(), single = false }: ServerSet & { single?: boolean } = $props();
</script>

<!-- Signaling -->
<div class="sub">
  <div class="grp-head">
    <h4>{single ? "Nostr Venue" : "Nostr Venues"}</h4>
    {#if !single}
    <button class="btn small" onclick={() => (signaling = [...signaling, ""])}>＋ Add</button>
    {/if}
  </div>
  {#each signaling as _, i}
    <div class="row">
      <input class="field mono" aria-label="Signaling relay" placeholder="wss://…" bind:value={signaling[i]} />
      {#if !single}<button class="x" title="Remove" onclick={() => (signaling = signaling.filter((_, j) => j !== i))}>✕</button>{/if}
    </div>
  {/each}
  {#if signaling.length === 0}<p class="empty">Enter a signaling address to save.</p>{/if}
</div>

<!-- STUN -->
<div class="sub">
  <div class="grp-head">
    <h4>STUN servers</h4>
    <button class="btn small" onclick={() => (stun = [...stun, ""])}>＋ Add</button>
  </div>
  {#each stun as _, i}
    <div class="row">
      <input class="field mono" aria-label="STUN server" placeholder="stun:host:3478" bind:value={stun[i]} />
      <button class="x" title="Remove" onclick={() => (stun = stun.filter((_, j) => j !== i))}>✕</button>
    </div>
  {/each}
  {#if stun.length === 0}<p class="empty">None.</p>{/if}
</div>

<!-- TURN -->
<div class="sub">
  <div class="grp-head">
    <h4>TURN servers</h4>
    <button class="btn small" onclick={() => (turn = [...turn, { url: "", username: "", credential: "" }])}>＋ Add</button>
  </div>
  {#each turn as _, i}
    <div class="turn">
      <div class="row">
        <input class="field mono" aria-label="TURN server" placeholder="turn:host:3478" bind:value={turn[i].url} />
        <button class="x" title="Remove" onclick={() => (turn = turn.filter((_, j) => j !== i))}>✕</button>
      </div>
      <div class="row creds">
        <input class="field" aria-label="TURN username" placeholder="username" bind:value={turn[i].username} />
        <input class="field" aria-label="TURN credential" type="password" autocomplete="new-password" placeholder="credential" bind:value={turn[i].credential} />
      </div>
    </div>
  {/each}
  {#if turn.length === 0}<p class="empty">None. Peers behind symmetric NAT or CGNAT may fail to connect.</p>{/if}
</div>

<style>
  .grp-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 0.4rem;
  }
  h4 {
    margin: 0;
    font-size: 0.88rem;
  }
  .sub {
    border-top: 1px solid var(--line);
    padding: 0.6rem 0 0;
    margin-top: 0.6rem;
  }
  .row {
    display: flex;
    gap: 0.35rem;
    margin-bottom: 0.35rem;
    align-items: center;
  }
  .creds {
    padding-left: 0.2rem;
  }
  .field {
    background:var(--bg);
    color:var(--ink);
    flex: 1;
    min-width: 0;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-sm);
    padding: 0.4rem 0.55rem;
    font-size: 0.82rem;
    font-family: inherit;
  }
  .field.mono {
    font-family: var(--mono);
  }
  .field:focus {
    outline: none;
    border-color: var(--accent);
    box-shadow: 0 0 0 3px var(--accent-soft);
  }
  .turn {
    border: 1px solid var(--line);
    border-radius: var(--r-sm);
    padding: 0.4rem;
    margin-bottom: 0.4rem;
    background: var(--surface-2);
  }
  .x {
    border: none;
    background: var(--surface-2);
    color: var(--ink-soft);
    width: 1.8rem;
    height: 1.8rem;
    border-radius: var(--r-sm);
    flex-shrink: 0;
  }
  .x:hover {
    background: var(--danger-soft);
    color: var(--danger);
  }
  .empty {
    font-size: 0.74rem;
    color: var(--ink-soft);
    margin: 0.1rem 0;
  }
</style>

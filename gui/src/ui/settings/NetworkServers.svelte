<script lang="ts">
  import { app } from "../../store.svelte";
  import { publicVenue, type ServerSet } from "../../venues";
  import ServerFields from "./ServerFields.svelte";

  let { configId }: { configId: string } = $props();
  const config = $derived(app.networkConfig(configId));
  const chosen = $derived(config ? app.venuesForNetwork(config.network_id, config.id) : []);
  let draft = $state<ServerSet | null>(null);
  let busy = $state(false);
  let saved = $state(false);

  function edit() {
    if (!config) return;
    saved = false;
    draft = {
      signaling: [...(config.signaling?.servers ?? [])],
      stun: (config.stun_servers ?? []).flatMap(s => s.urls),
      turn: (config.turn_servers ?? []).flatMap(t => t.urls.map(url => ({
        url, username: t.username ?? "", credential: t.credential ?? "",
      }))),
    };
  }

  async function pick(id: string) {
    busy = true;
    saved = false;
    try { await app.setNetworkVenues(configId, [id]); }
    finally { busy = false; }
  }

  async function save() {
    if (!draft || busy) return;
    busy = true;
    try {
      if (await app.updateNetworkServers(configId, draft)) {
        draft = null;
        saved = true;
      }
    } finally { busy = false; }
  }
</script>

{#if config}
  <div class="servers">
    <h4>Venue</h4>
    <p>Changing the venue reconnects this mesh.</p>
    <div class="choices">
      {#each app.venues as v (v.id)}
        <button class="btn small" aria-pressed={chosen.some(c => c.id === v.id)}
          disabled={busy || !!draft} onclick={() => pick(v.id)}>{v.label}</button>
      {/each}
    </div>
    <button class="disclose" disabled={busy} aria-expanded={!!draft} onclick={() => draft ? draft = null : edit()}>
      <span aria-hidden="true">{draft ? "▾" : "▸"}</span> Edit servers directly
    </button>
    {#if draft}
      <ServerFields bind:signaling={draft.signaling} bind:stun={draft.stun} bind:turn={draft.turn} />
      <div class="choices">
        <button class="btn small" disabled={busy} onclick={() => draft = publicVenue()}>Reset to MyOwnMesh defaults</button>
        <button class="btn primary small" disabled={busy} onclick={save}>{busy ? "Saving…" : "Save & reconnect"}</button>
      </div>
    {:else if saved}
      <p role="status">Saved. Reconnecting this mesh.</p>
    {/if}
  </div>
{:else}
  <button class="btn small" onclick={() => app.loadNetworkConfigs()}>Reload server settings</button>
{/if}

<style>
  .servers { border-top:1px solid var(--line); padding-top:.7rem; }
  h4,p { margin:0; font-size:.85rem; }
  p { color:var(--ink-soft); margin:.25rem 0; font-size:.8rem; }
  .choices { display:flex; gap:.4rem; flex-wrap:wrap; margin:.55rem 0; }
  .choices button { white-space:normal; overflow-wrap:anywhere; }
  .choices [aria-pressed=true] { background:var(--c-venue-soft); border-color:var(--c-venue); color:var(--c-venue-ink); }
  .disclose { color:var(--ink); font-size:.82rem; font-weight:600; border:none; background:none; padding:.25rem 0; }
  .disclose:hover { color:var(--accent-ink); }
</style>

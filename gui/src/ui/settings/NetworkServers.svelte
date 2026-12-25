<script lang="ts">
  import { app } from "../../store.svelte";
  import { publicVenue, type ServerSet } from "../../venues";
  import { defaultPublicFallback, publicRelays } from "../../relay-policy";
  import FleetVenueReview from "./FleetVenueReview.svelte";
  import ServerFields from "./ServerFields.svelte";

  let { configId }: { configId: string } = $props();
  const config = $derived(app.networkConfig(configId) ?? app.disabledNets.find(c => c.id === configId));
  const fleet = $derived(app.isFleetMesh(config));
  const row = $derived(app.meshRows.find(m => m.configId === configId));
  const chosen = $derived(row ? app.meshVenuesForRow(row) : []);
  const current = $derived(chosen.map(v => v.id));
  let selection = $state<string[] | null>(null);
  const selected = $derived(selection ?? current);
  const changed = $derived(selection !== null &&
    (selected.length !== current.length || selected.some(id => !current.includes(id))));
  let draft = $state<ServerSet | null>(null);
  // A custom Venue must not silently opt a mesh into public discovery.
  const fallback = $derived(draft?.publicFallback ?? defaultPublicFallback(draft?.signaling ?? []));
  const common = $derived.by(() => {
    if (!draft || !fallback) return undefined;
    try { return publicRelays(draft.signaling, true, config?.signaling?.denylist, false)[0]; }
    catch { return undefined; }
  });
  let busy = $state(false);
  let saved = $state(false);

  const removed = $derived(chosen.filter(v => !selected.includes(v.id)));
  const changeKey = $derived.by(() => JSON.stringify([configId, config?.signaling, selected, draft,
    app.venues.filter(v => selected.includes(v.id))]));
  let reviewing = $state("");
  const confirming = $derived(fleet && reviewing === changeKey);

  async function submit() {
    if (fleet && !confirming) {
      reviewing = changeKey;
      return;
    }
    reviewing = "";
    if (draft) await save();
    else await saveVenues(selected);
  }

  function edit() {
    if (!config) return;
    saved = false;
    draft = {
      signaling: [...(config.signaling?.servers ?? [])],
      publicFallback: config.signaling?.public_fallback,
      stun: (config.stun_servers ?? []).flatMap(s => s.urls),
      turn: (config.turn_servers ?? []).flatMap(t => t.urls.map(url => ({
        url, username: t.username ?? "", credential: t.credential ?? "",
      }))),
    };
  }

  function pick(id: string) {
    reviewing = "";
    saved = false;
    const next = selected.includes(id) ? selected.filter(v => v !== id) : [...selected, id];
    selection = next.length === current.length && next.every(v => current.includes(v)) ? null : next;
  }

  async function saveVenues(ids: string[]) {
    if (busy || !ids.length) return;
    busy = true;
    saved = false;
    try {
      if (await app.setNetworkVenues(configId, ids)) {
        selection = null;
        saved = true;
      }
    } finally { busy = false; }
  }

  async function save() {
    if (!draft || busy) return;
    busy = true;
    try {
      if (await app.updateNetworkServers(configId, { ...draft, publicFallback: fallback })) {
        draft = null;
        saved = true;
      }
    } finally { busy = false; }
  }
</script>

{#if config}
  <div class="servers" class:fleet>
    {#if fleet}
      <h4>Choose one or more venues</h4>
      <p>These venues apply to every device in your fleet.</p>
      {#if !current.length}<p>This fleet uses custom servers. Saving a selection replaces them.</p>{/if}
    {:else}
      <h4>Choose one or more venues</h4>
      <p>New venues join the Sync Lock group. Paused venues stay off.</p>
    {/if}
    <div class="choices">
      {#each app.venues as v (v.id)}
        <button class="btn small" aria-pressed={selected.includes(v.id)}
          disabled={busy || !!draft || confirming} onclick={() => pick(v.id)}>
          {#if selected.includes(v.id)}<span aria-hidden="true">✓</span>{/if}
          {v.label}{!fleet && !app.isVenueActive(v.id) ? " (off)" : ""}
        </button>
      {/each}
    </div>
    {#if confirming}
      <FleetVenueReview {removed} added={app.venues.filter(v => selected.includes(v.id) && !current.includes(v.id))}
        replacing={!!draft || !current.length} cancel={() => reviewing = ""} proceed={submit} />
    {:else if changed}
      {#if !selected.length}
        <p role="status">Keep at least one venue selected.</p>
      {/if}
      <div class="choices">
        <button class="btn primary small" disabled={busy || !selected.length} onclick={submit}>
          {busy ? "Saving…" : "Save & reconnect"}
        </button>
        <button class="btn small" disabled={busy} onclick={() => selection = null}>Cancel</button>
      </div>
    {:else if fleet && !draft}
      <p>Add more venues in <button class="link" disabled={busy}
        onclick={() => { app.settingsOpen = false; app.openTask("networking"); }}>Networking</button>.</p>
    {/if}
    <button class="disclose" disabled={busy || changed || confirming} aria-expanded={!!draft} onclick={() => draft ? draft = null : edit()}>
      <span aria-hidden="true">{draft ? "▾" : "▸"}</span> Edit servers directly
    </button>
    {#if draft && !confirming}
      <ServerFields bind:signaling={draft.signaling} bind:stun={draft.stun} bind:turn={draft.turn} />
      <label><input type="checkbox" checked={fallback}
        onchange={event => { if (draft) draft.publicFallback = event.currentTarget.checked; }} />
        Use public Nostr Venues if all selected Venues go offline
      </label>
      <p>Public relays can see device identifiers and connection details. They help devices find each other. They do not carry your files or screen.</p>
      {#if common}
        <p>If only one device loses access, keep a common Venue active on both devices. This sends signaling to that relay even while the others work.</p>
        <button class="btn small" type="button" onclick={() => {
          if (draft && common) draft.signaling = [...draft.signaling, common];
        }}>Add {common} as an active Venue</button>
      {/if}
      <div class="choices">
        <button class="btn small" disabled={busy} onclick={() => draft = publicVenue()}>Reset to MyOwnMesh defaults</button>
        <button class="btn primary small" disabled={busy || !draft.signaling.some(s => s.trim())} onclick={submit}>{busy ? "Saving…" : "Save & reconnect"}</button>
      </div>
    {:else if saved}
      <p role="status">{fleet ? "Saved. Reconnecting your fleet." : "Saved. Reconnecting this mesh."}</p>
    {/if}
  </div>
{:else}
  <button class="btn small" onclick={() => app.loadNetworkConfigs()}>Reload server settings</button>
{/if}

<style>
  .servers { border-top:1px solid var(--line); padding-top:.7rem; }
  .servers.fleet { border:0; padding:0; }
  .link { font:inherit; color:var(--accent-ink); background:none; border:0; padding:0; cursor:pointer; }
  .link:hover { text-decoration:underline; }
  h4,p { margin:0; font-size:.85rem; }
  p { color:var(--ink-soft); margin:.25rem 0; font-size:.8rem; }
  .choices { display:flex; gap:.4rem; flex-wrap:wrap; margin:.55rem 0; }
  .choices button { white-space:normal; overflow-wrap:anywhere; }
  .choices [aria-pressed=true] { background:var(--c-venue-soft); border-color:var(--c-venue); color:var(--c-venue-ink); }
  .disclose { color:var(--ink); font-size:.82rem; font-weight:600; border:none; background:none; padding:.25rem 0; }
  .disclose:hover { color:var(--accent-ink); }
</style>

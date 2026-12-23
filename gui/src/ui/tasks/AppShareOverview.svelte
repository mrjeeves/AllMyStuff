<script lang="ts">
  import { tick } from "svelte";
  import { app } from "../../store.svelte";
  import { directions, type AppDirection, type AppSharing } from "../../app-relationships";
  import { mayShare, appIcon, appKey } from "../../fleet-apps";
  import type { AppTile } from "./catalog";
  import Icon from "./Icon.svelte";
  import AppBadge from "./AppBadge.svelte";
  import AppIcon from "./AppIcon.svelte";

  let { tiles, share }: { tiles: AppTile[]; share: (id: string) => void } = $props();
  let dialog: HTMLDialogElement;
  let selected = $state("");
  let filter = $state<AppDirection>();
  const entries = $derived(tiles.flatMap(t => t.sharing ? [t.sharing] : []));
  const focus = $derived(entries.find(e => e.record.app.id === selected));

  export async function show(id = "", kind?: AppDirection) {
    selected = id;
    filter = kind;
    await tick();
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
  }
</script>

<dialog aria-label="App sharing" bind:this={dialog} closedby="any">
  <header>
    {#if focus}
      <span class="art"><AppIcon id={appIcon(focus.record.app)} size={48} />
        {#if focus.kind}<AppBadge kind={focus.kind} corner size={21} />{/if}
      </span>
      <div><h2>{focus.record.app.name}</h2><small>{focus.kind ? directions[focus.kind] : "No shared connections"}</small></div>
    {:else}
      <h2>App sharing</h2>
    {/if}
    <button class="btn small" aria-label="Close" onclick={() => dialog.close()}><Icon name="close" size={16}/></button>
  </header>
  {#if focus}
    {@render relationships(focus)}
    {#if mayShare(focus.record)}
      <button class="btn primary" onclick={() => { dialog.close(); share(selected); }}>
        <Icon name="sharing" />Share…
      </button>
    {:else}
      <p>Only the creator can invite another fleet to this private app.</p>
    {/if}
    <button class="info" onclick={() => { dialog.close(); app.openAppSettings(appKey(selected)); }}>View app info</button>
  {:else}
    <div class="filters">
      <button aria-pressed={!filter} onclick={() => filter = undefined}>All</button>
      {#each Object.entries(directions) as [kind,label]}
        <button aria-pressed={filter === kind} onclick={() => filter = kind as AppDirection}>{label}</button>
      {/each}
    </div>
    {#each entries.filter(e => !filter || e.kind === filter) as entry}
      <button class="row" onclick={() => show(entry.record.app.id)}>
        <span class="art"><AppIcon id={appIcon(entry.record.app)} size={36}/>
          {#if entry.kind}<AppBadge kind={entry.kind} corner size={17}/>{/if}
        </span>
        <span><strong>{entry.record.app.name}</strong><small>{entry.caption || "No shared connections"}</small></span>
        <Icon name="next" />
      </button>
    {:else}
      <p>{filter ? "No apps in this category." : "Create or install an app to see its connections here."}</p>
    {/each}
  {/if}
</dialog>

{#snippet relationships(entry: AppSharing)}
  {#each (["inc", "out"] as const) as side}
    {#if entry[side].length}
      <section>
        <strong><AppBadge kind={side} size={19}/>{directions[side]}</strong>
        {#each entry[side] as party}
          {#each party.resources as link}
            <button class="row" onclick={() => { dialog.close(); app.reviewShare(link.target); }}>
              <span><strong>{party.name}</strong><small>{link.label} · {app.machineByAnyId(link.target.source!)?.label || link.target.source?.slice(0,10)}</small></span>
              <b>{side === "out" ? "Manage" : "Review"} ↗</b>
            </button>
          {/each}
        {/each}
      </section>
    {/if}
  {/each}
  <p>These are shared services and folders used by this app. Other apps may use them too.</p>
{/snippet}

<style>
  dialog { margin:auto; width:min(28rem,94vw); max-height:90dvh; overflow:auto; background:var(--surface);
    color:var(--ink); border:1px solid var(--line-strong); border-radius:1.3rem; padding:1.3rem; overflow-wrap:anywhere; }
  dialog::backdrop { background:#07061699; backdrop-filter:blur(6px); }
  header, .row, section > strong, .filters { display:flex; gap:.9rem; align-items:center; }
  header { margin-bottom:1.25rem; }
  header button { margin-left:auto; }
  h2 { font-size:1.2rem; margin:0; }
  .art { position:relative; display:flex; flex:none; }
  small, p { display:block; color:var(--ink-soft); line-height:1.4; font-size:.88em; margin-top:.25em; }
  section { margin-top:.8rem; background:var(--bg); border-radius:1rem; padding:.85rem; border:1px solid var(--line); }
  button { color:inherit; background:none; border:0; font:inherit; cursor:pointer; }
  .filters { flex-wrap:wrap; gap:.4rem; margin-bottom:.7em; }
  .filters button { border:1px solid var(--line); border-radius:2em; padding:.45em .7em; font-size:.85em; }
  .filters button[aria-pressed=true], .row:hover { background:var(--accent-soft); }
  .row { padding:.7em .25em; border-radius:.6rem; width:100%; text-align:left; }
  .row > span:not(.art) { flex:1; min-width:0; }
  .row b, .info { color:var(--accent-ink); font-size:.88em; }
  .info,.primary { width:100%; justify-content:center; }
  .info { padding:1em 0 0; }
</style>

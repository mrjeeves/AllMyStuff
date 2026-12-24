<script lang="ts">
  import { tick } from "svelte";
  import { app } from "../../store.svelte";
  import { builtInKey } from "../../app-options.svelte";
  import { appKey, mayShare, type Installation } from "../../fleet-apps";
  import type { AppLibrary } from "../../app-library.svelte";
  import type { AppGroup } from "../../app-layout";
  import type { AppTile } from "./catalog";
  import AppIcon from "./AppIcon.svelte";
  import Icon from "./Icon.svelte";

  let { library, tiles, fleet, shareApp, editApp, open, page = false }: {
    library: AppLibrary; tiles: AppTile[]; fleet: boolean; page?: boolean;
    shareApp:(id:string) => void;
    editApp:(id:string) => void;
    open:(action:"Create app"|"Install app") => void;
  } = $props();
  import {bytesLabel} from "../../app-bundle";
  import {storageReport,quotaMiB,setQuota} from "../../bundle-cache";
  let limit=$state(quotaMiB());
  let usage=$state("");
  async function space(action="") {
    try {
      if(action==="set") setQuota(limit);
      const summary=await storageReport(action==="clean");
      usage=bytesLabel(summary.used)+" used on this device · "+bytesLabel(summary.reclaimable)+" unused in this fleet";
    } catch(e){usage=String(e);}
  }
  let dialog: HTMLDialogElement;
  let query = $state("");
  let filter = $state("All");
  let busy = $state(false);
  let error = $state("");
  let notice = $state("");
  let expanded = $state("");
  type Target = { key: string; title: string; group?: AppGroup };
  let target = $state.raw<Target>();
  let uninstall = $state.raw<Installation>();
  const location = (key: string) => library.hidden.has(key) ? "Hidden" : library.shortcuts.includes(key) ? "Quick launch" : "On Home";
  const source = (r?: Installation) => !r ? "Built-in" : r.source === "own" ? "Yours" : "Received";
  const matches = $derived(tiles.filter(t => {
    const r = t.sharing?.record;
    if (filter !== "All" && filter !== source(r) && !(filter === "Hidden" && library.hidden.has(t.key))) return false;
    return [t.title, r?.app.id, r?.app.publisher].some(s => s?.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  }).sort((a,b) => Number(!a.sharing) - Number(!b.sharing) || a.title.localeCompare(b.title)));

  export async function show(card: Target, remove?: Installation) {
    if (busy) return;
    target = card;
    uninstall = remove;
    error = notice = "";
    await tick();
    if (!dialog?.isConnected) return;
    dialog.showModal();
  }

  async function apply(change: () => Promise<unknown>, message: string) {
    if (busy) return;
    busy = true;
    error = notice = "";
    try {
      await change();
      expanded = "";
      if (dialog.open) dialog.close();
      if (page) notice = message;
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      busy = false;
    }
  }
  function confirm(card: Target) {
    const record = uninstall;
    if (record) {
      if (!library.installed.includes(record)) { error = "This app changed. Review it again."; return; }
      return apply(() => library.remove(record.app.id), card.title + " removed.");
    }
    if (card.group) return apply(() => library.saveGroup(card.group!, card.title, []), "Group removed.");
    return apply(() => library.showOnHome(card.key, false), card.title + " removed from Home.");
  }
</script>

{#if page}
  <section class="library" aria-label="App Library">
    <div class="tools">
      <label class="search"><Icon name="search" size={18}/>
        <input type="search" aria-label="Search App Library" placeholder="Search apps" bind:value={query}/>
      </label>
      <button class="btn" disabled={!library.ready} onclick={()=>open("Install app")}><Icon name="download" size={17}/>Install app</button>
      <button class="btn primary" disabled={!library.ready} onclick={()=>open("Create app")}><Icon name="add" size={17}/>Create app</button>
    </div>
    <details class="space" ontoggle={e=>{if(e.currentTarget.open)void space();}}>
      <summary>App storage</summary>
      <p aria-live="polite">{usage}</p>
      <label>Device limit in MiB <input type="number" min="1" step="1" bind:value={limit}/></label>
      <button class="btn small" onclick={()=>space("set")}>Save limit</button>
      <button class="btn small" onclick={()=>space("clean")}>Clear unused packages</button>
      <p>Applies to compressed storage and each expanded app. Clearing unused versions keeps installed apps and saves.</p>
    </details>
    <div class="filters" role="group" aria-label="Filter apps">
      {#each ["All","Yours","Received","Built-in","Hidden"] as tab}
        <button aria-pressed={filter===tab} onclick={()=>{filter=tab; expanded=notice="";}}>{tab}</button>
      {/each}
    </div>
    {#if notice}<p role="status">{notice}</p>{/if}
    {#if error && !target}<p role="alert">{error}</p>{/if}
    <div class="list">
      {#each matches as tile (tile.key)}
        {@const record = tile.sharing?.record}
        {@const hidden = library.hidden.has(tile.key)}
        <div class="entry" class:expanded={expanded===tile.key}>
          <button class="launch" aria-label={tile.title} disabled={busy} onclick={tile.run}>
            <AppIcon id={tile.icon} size={44}/>
            <span><strong>{tile.title}</strong>
              <small>{source(record)}{record ? " · v"+record.app.version : ""} · <span class:hidden>{location(tile.key)}</span></small>
            </span>
          </button>
          <div class="actions">
            {#if hidden}
              <button class="btn small" disabled={busy} aria-label={"Add " + tile.title + " to Home"}
                onclick={() => apply(() => library.showOnHome(tile.key, true), tile.title + " added to Home.")}>Add to Home</button>
            {:else if record && mayShare(record)}
              <button class="btn small share" disabled={busy} aria-label={"Share " + tile.title} onclick={()=>shareApp(record.app.id)}>
                <Icon name="sharing" size={16}/><span>Share</span>
              </button>
            {/if}
            <button class="btn small manage" aria-label={"Manage "+tile.title} aria-expanded={expanded===tile.key}
              onclick={()=>{expanded = expanded===tile.key ? "" : tile.key; notice=error="";}}>•••</button>
          </div>
          {#if expanded===tile.key}
            <div class="more">
              {#if record}
                <small>{record.app.visibility==="public" ? "Public" : "Private"} · {record.app.id}</small>
                {#if record.source==="own" || record.source==="copy"}
                  <button class="btn small" onclick={()=>editApp(record.app.id)}><Icon name="edit" size={16}/>Edit app</button>
                {/if}
                {#if hidden && mayShare(record)}<button class="btn small" onclick={()=>shareApp(record.app.id)}>Share app</button>{/if}
              {/if}
              <button class="btn small" onclick={()=>app.openAppSettings(record ? appKey(record.app.id) : builtInKey(tile.key))}>
                <Icon name="settings" size={16}/>App settings
              </button>
              {#if !hidden}
                <button class="btn small" disabled={busy} onclick={()=>show(tile)}><Icon name="exclude" size={16}/>Remove from Home</button>
              {/if}
              {#if record}
                <button class="btn small danger" disabled={busy} onclick={()=>show(tile,record)}>
                  <Icon name="trash" size={16}/>{fleet ? "Remove from fleet" : "Uninstall app"}
                </button>
              {/if}
            </div>
          {/if}
        </div>
      {:else}
        <p>{!library.ready ? "Loading apps…" : query ? "No matching apps" : filter==="Hidden" ? "No apps are hidden from Home." : "No apps in this category yet."}</p>
      {/each}
    </div>
  </section>
{/if}

<dialog bind:this={dialog} aria-labelledby="library-title" oncancel={e=>{if(busy)e.preventDefault()}}
  onclose={()=>{target=undefined;uninstall=undefined;error="";}}>
  {#if target}
    {@const card = target}
    <h2 id="library-title">{card.group ? "Ungroup" : "Remove"} “{card.title}”{card.group ? "?" : uninstall ? fleet ? " from the fleet?" : " from this device?" : " from Home?"}</h2>
    {#if uninstall}
      <p>{fleet ? "This uninstalls the app on every device in your fleet." : "This uninstalls the app from this device."}
        Reinstalling starts a new installation. Existing service grants remain in Sharing.</p>
      {#if uninstall.source==="own"}<p>Keep a copy of your original before removing it. Copies already sent to others stay with them.</p>{/if}
    {:else}
      <p>{card.group ? "The apps will appear separately on Home." : "The app stays installed. You can open it or restore its icon in App Library."}
        {library.shortcuts.includes(card.key) ? "This also clears its Quick launch slot." : ""}
        {fleet ? "Changes sync across devices using this layout or a linked page." : "This changes the current layout."}</p>
    {/if}
    {#if error}<p role="alert">{error}</p>{/if}
    <div class="actions">
      <button class="btn" disabled={busy} onclick={()=>dialog.close()}>Cancel</button>
      <button class="btn" class:danger={!!uninstall} class:primary={!uninstall} disabled={busy} onclick={()=>confirm(card)}>
        {card.group ? "Ungroup" : uninstall ? "Confirm removal" : "Remove from Home"}
      </button>
    </div>
  {/if}
</dialog>

<style>
  .space {margin:.6rem 0;font-size:.86rem;color:var(--ink-soft)}
  .space summary {cursor:pointer;width:fit-content}
  .space input {width:6.4rem}
  .space p,.space button {margin:.4rem .3rem .2rem 0}
  .library {max-width:57rem;margin:auto;padding:clamp(.8rem,3cqw,1.65rem);container-type:inline-size;}
  .tools,.search,.actions,.filters,.more,.launch,.entry {display:flex;align-items:center;gap:.6rem;}
  .tools,.more,.entry {flex-wrap:wrap;}
  .tools .btn,.actions .btn,.more .btn {display:inline-flex;align-items:center;gap:.42rem;min-height:2.3rem;}
  .search {flex:1 1 14rem;min-width:0;background:var(--bg);border:1px solid var(--line-strong);border-radius:2rem;padding:0 .95rem;color:var(--ink-soft);}
  .search:focus-within {border-color:var(--accent-ink);}
  input {flex:1;min-width:0;color:var(--ink);padding:.75rem 0;border:0;outline:none;background:none;font:inherit;}
  .filters {gap:.2rem;margin:1rem 0;flex-wrap:wrap;}
  .filters button {font:inherit;font-weight:600;font-size:.89em;color:var(--ink-soft);border:0;border-radius:2rem;padding:.55em .86em;background:transparent;}
  .filters button[aria-pressed=true] {color:var(--accent-ink);background:color-mix(in srgb,var(--accent-ink) 15%,transparent);}
  .list {background:var(--surface);border:1px solid var(--line);border-radius:1.25rem;overflow:hidden;}
  .list>p {text-align:center;padding:2rem 1rem;color:var(--ink-soft);}
  .entry {justify-content:space-between;padding:.78rem 1rem;}
  .entry+.entry {border-top:1px solid var(--line);}
  .expanded {background:var(--surface-2);}
  .launch {gap:.85rem;min-width:0;flex:1;background:none;border:0;text-align:start;color:inherit;font:inherit;padding:0;}
  .launch>span {min-width:0;overflow-wrap:anywhere;}
  .launch strong,.launch small {display:block;}
  small {margin-top:.25rem;color:var(--ink-soft);}
  .launch:hover strong,.hidden {color:var(--accent-ink);}
  .manage {letter-spacing:.1em;}
  .more {width:100%;padding:.45rem 0 .25rem;}
  .more small {width:100%;overflow-wrap:anywhere;}
  .danger {color:#ff9cae;border-color:#b45669;}
  dialog {margin:auto;width:min(30rem,94vw);padding:1.25rem;color:var(--ink);background:var(--surface);border:1px solid var(--line-strong);border-radius:1.35rem;}
  dialog::backdrop {background:#060514ac;backdrop-filter:blur(7px);}
  h2 {margin:0;font-size:1.25rem;overflow-wrap:anywhere;}
  dialog .actions {justify-content:flex-end;flex-wrap:wrap;}
  @container (max-width:34rem) {
    .tools .btn {flex:1;justify-content:center;}
    .search {flex-basis:100%;}
    .entry {padding:.75rem;gap:.35rem;}
    .actions {gap:.32rem;}
    .launch {gap:.6rem;}
    .share span {display:none;}
    .filters {font-size:.92em;}
  }
</style>

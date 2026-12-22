<script lang="ts">
  import { tick } from "svelte";
  import { app, canonicalNodeId } from "../store.svelte";
  import { displayName, type MeshNode } from "../types";
  import { deviceArt } from "../device-appearance.svelte";
  import { systemLabel } from "../device-map";
  import type { Fleet } from "../sharing-overview";
  import DeviceCardFace from "./DeviceCardFace.svelte";
  import Icon from "./tasks/Icon.svelte";

  let { sources, connections, value, disabled, available, choose }: {
    sources: MeshNode[];
    connections: Fleet[];
    value: string | null;
    disabled: boolean;
    available?: (id: string) => boolean;
    choose: (id: string) => void;
  } = $props();

  const group = $props.id();
  let query = $state("");
  let list: HTMLDivElement;

  // Catalog routes are active connections. Count both endpoints, including
  // terminal and drive endpoints that don't advertise a permanent capability.
  const activity = $derived.by(() => {
    const counts = new Map<string, number>();
    for (const route of app.catalog.routes) {
      const ends = [route.from,route.to].map(id =>
        canonicalNodeId(app.capabilityForDisplay(id)?.node ?? id.split(":",1)[0]));
      for (const id of new Set(ends)) counts.set(id,(counts.get(id) ?? 0)+1);
    }
    return counts;
  });
  // Use the same resource counts as the fleet list. One console may have
  // several grants, and a pending edit mustn't move the card under the pointer.
  const shared = $derived.by(() => {
    const counts = new Map<string, number>();
    for (const fleet of connections) {
      for (const {source,items} of fleet.outgoing) {
        const key = canonicalNodeId(source);
        counts.set(key,(counts.get(key) ?? 0)+items.length);
      }
    }
    return counts;
  });
  const cards = $derived(sources.map(node => {
    const key = canonicalNodeId(node.id);
    const self = app.isMe(node.id);
    const online = self || node.online;
    const name = displayName(node);
    const os = systemLabel(node.summary?.os);
    const subtitle = self ? "This device" : os || "Device";
    const role = app.fleetRoleOf(node.id) ?? "member";
    return {node,self,online,name,role,subtitle,active:activity.get(key) ?? 0,shares:shared.get(key) ?? 0,
      search:[name,os,subtitle,role,online ? "online" : "offline"].join(" ").toLowerCase()};
  }).sort((a,b) => Number(b.online)-Number(a.online) || b.active-a.active || b.shares-a.shares
    || Number(b.self)-Number(a.self) || a.name.localeCompare(b.name) || a.node.id.localeCompare(b.node.id)));

  const words = $derived(query.toLowerCase().trim().split(/\s+/));
  const matches = $derived(cards.filter(c => words.every(word => c.search.includes(word))));
  const selected = $derived(cards.find(c => c.node.id === value));
  // A map link can open the editor on a source below the first six.
  // Scroll inside this picker only. Filtering never selects a different sender.
  $effect(() => {
    void query;
    list.scrollTop = 0;
  });
  $effect(() => {
    void value;
    if (query) return;
    void tick().then(() => {
      if (!list?.isConnected) return;
      const card = list.querySelector<HTMLElement>(".checked");
      if (card && (card.offsetTop < list.scrollTop || card.offsetTop+card.offsetHeight > list.scrollTop+list.clientHeight)) {
        list.scrollTop = card.offsetTop;
      }
    });
  });
</script>

<div class="share-sources">
  <div class="source-toolbar">
    <strong id={group}>Share from</strong>
    <span class="results" role="status">{query ? matches.length+" of " : ""}{cards.length} {cards.length===1?"device":"devices"}</span>
    <label class="source-search">
      <Icon name="search" size={15}/>
      <input type="search" aria-label="Find a source device" placeholder="Find device" {disabled} bind:value={query}
        onkeydown={e=>{if (e.key==="Escape" && query) {e.stopPropagation();query="";}}}/>
    </label>
  </div>
  <div class="source-list" role="radiogroup" aria-labelledby={group} bind:this={list}>
    {#each matches as card (card.node.id)}
      {@const node = card.node}
      {@const art = deviceArt(node)}
      {@const checked = node.id === value}
      {@const unavailable = available && !available(node.id)}
      {@const detail = [card.subtitle,unavailable ? "Unavailable" : card.online ? "Online" : "Offline",card.role,
        card.active+" active "+(card.active===1?"connection":"connections"),card.shares+(card.shares===1?" share":" shares")].join(" · ")}
      <label class="source-card" class:checked class:offline={!card.online}
        style:--card-color={art.color ?? "#585779"} title={card.name+" · "+detail}>
        <input type="radio" name={group} value={node.id} {checked} aria-label={card.name}
          aria-describedby={group+"-"+node.id} disabled={disabled || unavailable}
          onchange={()=>choose(node.id)}/>
        <DeviceCardFace label={card.name} {art} online={card.online} needsTurn={node.needsTurn}
          subtitle={unavailable && card.online ? "Unavailable" : card.subtitle} role={card.role} hint={node.summary?.cpu}>
          {#if card.shares}<span class="shared"><Icon name="sharing" size={13}/>{card.shares}</span>{/if}
        </DeviceCardFace>
        <span class="sr" id={group+"-"+node.id}>{detail}</span>
      </label>
    {:else}
      <span class="empty">No matching devices</span>
    {/each}
  </div>
  {#if selected && !matches.includes(selected)}
    <div class="selection">Editing <strong>{selected.name}</strong></div>
  {/if}
</div>

<style>
  .share-sources { container:share-sources / inline-size; margin-block:14px; color:var(--ink); }
  .source-toolbar,.source-search,.shared { display:flex; align-items:center; gap:7px; }
  .source-toolbar { margin-bottom:8px; font-size:.95em; flex-wrap:wrap; }
  .results,.shared,.selection,.empty { color:var(--ink-soft); font-size:.87em; }
  .source-search { margin-left:auto; width:min(47%,15rem); padding:0 9px; height:32px;
    border-radius:10px; border:1px solid #39374e; background:#0d0d19; color:var(--ink-soft); }
  .source-search:focus-within { border-color:var(--accent); box-shadow:0 0 0 1px var(--accent); }
  .source-search input { width:100%; min-width:0; font:inherit; color:var(--ink); padding:0; border:0; outline:none; background:none; }
  .source-list { --card-h:5.1rem; --gap:7px; position:relative; display:grid; grid-template-columns:repeat(3,minmax(0,1fr));
    gap:var(--gap); grid-auto-rows:var(--card-h); max-height:calc(2 * var(--card-h) + var(--gap));
    overflow-y:auto; scrollbar-width:thin; scrollbar-color:#59516e transparent; }
  .source-card { --ui-font-unit:.9rem; box-sizing:border-box; position:relative; display:flex; flex-direction:column;
    gap:4px; justify-content:center; min-width:0; padding:5px 10px; border:1px solid #38364d; border-radius:12px;
    background:linear-gradient(115deg,color-mix(in srgb,var(--card-color) 14%,#181727),#191827 82%); }
  .source-card input { position:absolute; inset:0; width:100%; height:100%; margin:0; cursor:pointer; opacity:0; }
  .source-card input:disabled { cursor:default; }
  .offline { background:#141320; color:var(--ink-soft); }
  .source-card:not(.checked):has(input:enabled):hover { border-color:#9682b2; }
  .source-card.checked { background:linear-gradient(110deg,#391e38,#24192e); border-color:var(--accent); box-shadow:inset 0 0 0 1px var(--accent); }
  .source-card:has(:focus-visible) { outline:2px solid var(--ink); outline-offset:-4px; }
  .shared { margin-left:auto; gap:4px; color:#d6b7ef; font-size:.95em; }
  .sr { position:absolute; width:1px; height:1px; clip-path:inset(50%); overflow:hidden; }
  .selection { margin-top:7px; overflow-wrap:anywhere; }
  .selection strong { color:var(--ink); }
  .empty { grid-column:1/-1; align-self:center; text-align:center; }
  @container share-sources (max-width:570px) {
    .source-list { grid-template-columns:repeat(2,minmax(0,1fr)); max-height:calc(3 * var(--card-h) + 2 * var(--gap)); }
    .source-card { padding:6px 8px; }
  }
  @container share-sources (max-width:365px) {
    .results { font-size:.8em; }
    .source-search { width:42%; }
    .source-card :global(.node-meta) { gap:5px; }
    .shared { gap:2px; font-size:.9em; }
  }
  @media (pointer:coarse) { .source-search input { font-size:16px; } }
</style>

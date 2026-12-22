<script lang="ts">
  import { SvelteSet } from "svelte/reactivity";
  import { app } from "../../store.svelte";
  import { deviceArt } from "../../device-appearance.svelte";
  import { displayName } from "../../types";
  import { shareHosts, type Direction, type Fleet, type Overview, type ShareRow } from "../../sharing-overview";
  import DeviceArt from "../DeviceArt.svelte";
  import Icon from "./Icon.svelte";

  let { views, overview = false, dismissed, locked, manage, inspect, open, hide }: {
    views: Overview[];
    overview?: boolean;
    dismissed: boolean;
    locked: boolean;
    manage: (row: ShareRow) => void;
    inspect: (c: Fleet) => void;
    open: (row: ShareRow) => (() => void) | undefined;
    hide: (row: ShareRow) => void;
  } = $props();

  const expanded = new SvelteSet<string>();
  const lanes = $derived((["out","inc"] as const).map(side => ({
    side, hosts: shareHosts(views,side,expanded), count: views.reduce((sum,v) => sum + v[side].length,0),
  })));
  const byFleet = $derived(new Map(views.map(v => [v.fleet.id,v])));
  function toggle(key: string) {
    if (expanded.has(key)) expanded.delete(key);
    else expanded.add(key);
  }

  let board: HTMLDivElement;
  let highlight = $state<HTMLElement>();
  type Line = { path: string; arrow: string; x: number; y: number; port: HTMLElement; hub: HTMLElement; color: string };
  let lines = $state.raw<Line[]>([]);

  // The row button also serves as the keyboard target for its wider SVG hit area.
  function follow(path: SVGPathElement, port: HTMLElement) {
    const button = () => port.querySelector<HTMLButtonElement>(".open-share");
    path.onpointerenter = () => highlight = port;
    path.onpointerleave = () => highlight = undefined;
    path.onclick = () => button()?.click();
    return { update(next: HTMLElement) { port = next; } };
  }

  // Derive endpoints from the rendered rows. Wrapped labels, device grouping
  // and the narrow layout all change the geometry without changing a grant.
  $effect(() => {
    const colors = byFleet;
    void lanes; // Re-observe after "Show more" adds or removes ports.
    highlight = undefined;
    const hubs = [...board.querySelectorAll<HTMLElement>("[data-hub]")];
    const ports = [...board.querySelectorAll<HTMLElement>("[data-port]")];
    const observer = new ResizeObserver(() => {
      const base = board.getBoundingClientRect();
      if (!base.width) return;
      const next: Line[] = [];
      const stacked = getComputedStyle(board).getPropertyValue("--stacked").trim() === "1";
      for (const hub of hubs) {
        const box = hub.getBoundingClientRect();
        for (const side of ["out","inc"] as Direction[]) {
          const matching = ports.filter(p => p.dataset.port === hub.dataset.hub && p.dataset.side === side);
          matching.forEach((port,i) => {
            const row = port.getBoundingClientRect();
            const left = row.left < box.left;
            const out = side === "out";
            const span = stacked ? box.height * .34 : Math.max(0,box.height-26);
            const offset = stacked ? box.height * (out ? -.22 : .22) : 0;
            const center = box.top + box.height/2 + offset - base.top;
            const slot = center + (i - (matching.length-1)/2) * Math.min(18,span/Math.max(1,matching.length-1));
            const edge = (left ? row.right : row.left) - base.left;
            const junction = (left ? box.left : box.right) - base.left;
            const mid = row.top + row.height/2 - base.top;
            const x = out ? edge : junction, end = out ? junction : edge;
            const y = out ? mid : slot, z = out ? slot : mid;
            const dx = (end-x)*.46, sign = end > x ? 1 : -1;
            const color = overview ? colors.get(hub.dataset.hub!)!.color : out ? "var(--pink)" : "var(--sea)";
            next.push({port,hub,color,x,y,
              path: `M${x} ${y} C${x+dx} ${y} ${end-dx} ${z} ${end-6*sign} ${z}`,
              arrow: `M${end-8*sign} ${z-4} l${8*sign} 4 ${-8*sign} 4Z`,
            });
          });
        }
      }
      lines = next;
    });
    for (const el of [board,...hubs,...ports,...board.querySelectorAll(".share-host")]) observer.observe(el);
    return () => observer.disconnect();
  });
</script>

<div class="share-map" class:overview bind:this={board} role="group"
  aria-label={overview ? "All fleet shares" : "Sharing map for " + views[0].fleet.name}>
  <svg class="wires" aria-hidden="true">
    {#each lines as line}
      {@const lit = highlight === line.port || highlight === line.hub}
      <g style:color={line.color} class:lit class:faint={highlight && !lit}>
        <path d={line.path} fill="none" stroke="currentColor" stroke-width={lit ? 3 : 1.8}/>
        <circle cx={line.x} cy={line.y} r="3" fill="currentColor"/>
        <path d={line.arrow} fill="currentColor"/>
        <path class="wire-hit" d={line.path} use:follow={line.port} fill="none" stroke="transparent" stroke-width="11"/>
      </g>
    {/each}
  </svg>
  {#each lanes as lane (lane.side)}
    {@const outgoing = lane.side === "out"}
    <div class="lane {lane.side}">
      <div class="lane-heading">
        {outgoing ? "↗ Shared by you" : dismissed ? "Dismissed" : "↙ Shared with you"}
        <span class="count">{lane.count}</span>
      </div>
      {#each lane.hosts as host (host.source)}
        {@const node = app.machineByAnyId(host.source)}
        {@const live = !!node?.online || app.isMe(host.source)}
        {@const label = node ? displayName(node) : host.ports[0].row.fleet.members.get(host.source)?.label || host.source.slice(0,10)+"…"}
        <section class="share-host" class:offline-host={!live}>
          <div class="host-heading">
            {#if node}<span class="host-art"><DeviceArt art={deviceArt(node)}/></span>{:else}<Icon name="remote"/>{/if}
            <strong>{label}</strong><i class="dot" class:on={live}></i>
            {#if !live}<small>Offline</small>{/if}
            {#if host.canFold && expanded.has(host.key)}
              <button class="txt" onclick={()=>toggle(host.key)}>Show less</button>
            {/if}
          </div>
          {#each host.ports as port}
            {@const row = port.row}
            {@const item = row.item}
            {@const target = byFleet.get(row.fleet.id)!}
            {@const bundle = port.count > 1}
            {@const launch = !outgoing && !dismissed && !bundle ? open(row) : undefined}
            {@const editable = outgoing && !app.browserWorkspace && !!node && app.isMyDevice(node.id) && !app.isKvm(node)}
            {@const title = bundle ? "Show " + port.count + " more" : item.label}
            <div class="port" data-port={row.fleet.id} data-side={lane.side} class:risky={!!row.warning}>
              <button class="open-share" title={row.warning ? row.warning + " on " + label : title}
                aria-label={bundle ? title+" on "+label : (outgoing ? "Manage " : "Open ") + title+" on "+label+" · "+row.fleet.audience}
                disabled={!bundle && (outgoing ? !editable || locked : !launch)}
                onpointerenter={e=>highlight=e.currentTarget.parentElement!} onpointerleave={()=>highlight=undefined}
                onfocus={e=>highlight=e.currentTarget.parentElement!} onblur={()=>highlight=undefined}
                onclick={()=>bundle ? toggle(host.key) : outgoing ? manage(row) : launch?.()}>
                <Icon name={bundle?"list":item.kind}/><span>{title}</span>
                {#if row.warning}<Icon name="alert"/>{/if}
                {#if overview}<small style:color={target.color}>{row.fleet.name} {target.hint ?? ""}</small>
                {:else if !bundle && (item.kind === "sites" || item.kind === "files") && !row.warning}
                  <small>{item.kind === "sites" ? "Service" : "Storage"}</small>
                {/if}
                {#if bundle || editable || launch}<Icon name="next"/>{/if}
              </button>
              {#if !outgoing && !bundle}
                <button class="visibility" disabled={locked}
                  aria-label={(dismissed ? "Restore " : "Dismiss ")+item.label+" from "+label}
                  title={dismissed ? "Restore to your fleet" : "Dismiss for your fleet"}
                  onclick={()=>hide(row)}>{dismissed ? "Restore" : "×"}</button>
              {/if}
            </div>
          {/each}
        </section>
      {:else}
        <div class="no-shares">{outgoing ? "Nothing shared by you" : "Nothing shared with you"}</div>
      {/each}
    </div>
  {/each}
  <div class="hubs">
    {#each views as v (v.fleet.id)}
      {@const fleet = v.fleet}
      <button class="share-hub" data-hub={fleet.id} style:--tint={v.color} onclick={()=>inspect(fleet)} disabled={locked}
        onpointerenter={e=>highlight=e.currentTarget} onpointerleave={()=>highlight=undefined}
        onfocus={e=>highlight=e.currentTarget} onblur={()=>highlight=undefined}
        aria-label={"Devices in "+fleet.audience+(v.hint ? " · "+v.hint : "")}>
        <strong>{fleet.name}</strong>
        {#if v.hint}<small>{v.hint}</small>{/if}
        <span class="members">
          {#each fleet.devices.slice(0,5) as d}
            <span class="host-art" class:dim={!d.node?.online} title={d.label}>
              {#if d.node}<DeviceArt art={deviceArt(d.node)}/>{:else}<Icon name="remote"/>{/if}
            </span>
          {/each}
        </span>
        <small>{fleet.devices.length} {fleet.devices.length===1?"device":"devices"} ›</small>
        {#if overview}<span class="hub-counts"><b class="pink">↗ {v.out.length}</b><b class="cyan">↙ {v.inc.length}</b></span>{/if}
      </button>
    {/each}
  </div>
</div>

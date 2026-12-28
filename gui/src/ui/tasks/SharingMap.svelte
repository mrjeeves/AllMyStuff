<script lang="ts">
  import { onAmsRefresh } from "../../window-refresh";
  import { SvelteSet } from "svelte/reactivity";
  import { app } from "../../store.svelte";
  import { deviceArt } from "../../device-appearance.svelte";
  import { displayName } from "../../types";
  import { shareHosts, managementLabel, managementDetail, type Management, type Fleet, type Overview, type ShareRow } from "../../sharing-overview";
  import { reviewManagement } from "../../managed-controls.svelte";
  import DeviceArt from "../DeviceArt.svelte";
  import Icon from "./Icon.svelte";

  import { matchesResource, type ShareTarget } from "../../sharing-target";
  let { views, overview = false, compact = false, dismissed, locked, manage, inspect, open, hide, focus, preview = false, beforeSettings, connect }: {
    focus?: ShareTarget;
    preview?: boolean;
    beforeSettings?: ()=>void;
    views: (Overview & {visibility?: () => void})[];
    overview?: boolean;
    compact?: boolean;
    connect?: () => void;
    dismissed: boolean;
    locked: boolean;
    manage: (row: ShareRow) => void;
    inspect: (c: Fleet) => void;
    open: (row: ShareRow) => (() => void) | undefined;
    hide?: (row: ShareRow) => void;
  } = $props();

  function linked(row:ShareRow) { return !!focus && matchesResource(focus,row); }
  function settings(link:Management) {
    beforeSettings?.();
    reviewManagement(link.target,link.side==="out");
  }
  const expanded = new SvelteSet<string>();
  const crowded = $derived(overview && views.reduce((sum, v) => sum + v.out.length + v.inc.length, 0) > 32);
  const pairs = $derived(views.map(view => ({
    view,
    lanes: (["out", "inc"] as const).map(side => ({
      side, manager:view.management?.[side], hosts: compact ? [] : shareHosts(view, side, expanded, crowded, linked), count: view[side].length,
    })).filter(lane => lane.count || lane.manager),
  })));
  const mine = $derived(app.catalog.nodes.filter(n => app.isMyDevice(n.id)));
  function toggle(key: string) {
    if (expanded.has(key)) expanded.delete(key);
    else expanded.add(key);
  }

  let board: HTMLDivElement;
  let local: HTMLDivElement;
  let highlight = $state<HTMLElement>();
  type Point = { x: number; y: number };
  function segment(from: Point, to: Point, bow = 0) {
    const {x,y} = from;
    const dx = (to.x-x)*.44;
    const sign = Math.sign(dx);
    const end = to.x-7*sign;
    const mid = (x+end)/2;
    return {
      path: bow
        ? `M${x} ${y} C${x+dx/2} ${y} ${mid-dx/2} ${y+bow} ${mid} ${y+bow} S${end-dx/2} ${y} ${end} ${y}`
        : `M${x} ${y} C${x+dx} ${y} ${to.x-dx} ${to.y} ${end} ${to.y}`,
      arrow: `M${to.x} ${to.y} l${-10*sign} -5.5 v11 Z`,
    };
  }
  type Line = { managed?: boolean; port?: HTMLElement; hub: HTMLElement; out: boolean; start: Point; legs: ReturnType<typeof segment>[] };
  let lines = $state.raw<Line[]>([]);

  // The row button also serves as the keyboard target for its wider SVG hit area.
  function follow(path: SVGPathElement, port: HTMLElement) {
    const button = () => port.querySelector<HTMLButtonElement>(".open-share");
    path.onpointerenter = () => highlight = port;
    path.onpointerleave = () => highlight = undefined;
    path.onclick = () => button()?.click();
    return { update(next: HTMLElement) { port = next; } };
  }

  // On phones each direction connects the two cards directly. Spread the
  // endpoints across the local card in the same order as the remote cards.
  function directLinks(base: DOMRect, hubs: HTMLElement[], groups: typeof pairs): Line[] {
    const a = local.getBoundingClientRect();
    const mid = a.top + a.height/2 - base.top;
    const count = groups.reduce((n,g)=>n+g.lanes.length+Number(!!g.view.visibility && !g.lanes.some(l=>l.side==="out")),0);
    const step = Math.min(22,(a.height-24)/Math.max(1,count-1));
    let index = 0;
    return hubs.flatMap((hub,i) => {
      const b = hub.getBoundingClientRect();
      const {lanes} = groups[i];
      const paths = lanes.map(({side,manager}) => ({side,manager:!!manager}));
      if (groups[i].view.visibility && !paths.some(p => p.side==="out")) paths.push({side:"out",manager:false});
      return paths.map(({side,manager}) => {
        const out = side === "out";
        const offset = paths.length === 1 ? 0 : out ? -11 : 11;
        const left = {x:a.right-base.left, y:mid+(index++-(count-1)/2)*step};
        const right = {x:b.left-base.left, y:b.top+b.height/2-base.top+offset};
        const start = out ? left : right;
        return {hub,out,managed:!!manager,start,legs:[segment(start,out ? right : left,hubs.length===1 ? offset*.6 : 0)]};
      });
    });
  }

  let remeasure = () => {};
  onAmsRefresh(() => remeasure());

  // On wide maps each row forms a single sender → resource → recipient path.
  // Each peer gets its own band so lines never cross into another fleet's rows.
  $effect(() => {
    const current = pairs;
    highlight = undefined;
    const hubs = [...board.querySelectorAll<HTMLElement>("[data-hub]")];
    const ports = [...board.querySelectorAll<HTMLElement>("[data-port]")];
    remeasure = () => {
      const base = board.getBoundingClientRect();
      if (!base.width) return;
      const stacked = getComputedStyle(board).getPropertyValue("--stacked").trim() === "1";
      if (stacked) {
        lines = directLinks(base,hubs,current);
        return;
      }
      const next: Line[] = [];
      const rows = ports.map((port,index) => {
        const box = port.getBoundingClientRect();
        const y = box.top + box.height/2 - base.top;
        return {port, index, left:{x:box.left-base.left,y}, right:{x:box.right-base.left,y}};
      });
      function endpoints(el: HTMLElement, left: boolean, items: typeof rows) {
        const box = el.getBoundingClientRect();
        const x = (left ? box.right : box.left) - base.left;
        const step = Math.min(20,(box.height-28)/Math.max(1,items.length-1));
        const mid = box.top-base.top+box.height/2;
        return items.map((_, i) => ({x, y:mid+(i-(items.length-1)/2)*step}));
      }
      const yours = endpoints(local,true,rows);
      const groups = new Map<string, typeof rows>();
      for (const row of rows) {
        const key = row.port.dataset.port!;
        const group = groups.get(key) ?? [];
        group.push(row);
        groups.set(key,group);
      }
      for (const hub of hubs) {
        const group = groups.get(hub.dataset.hub!) ?? [];
        const theirs = endpoints(hub,false,group);
        group.forEach(({port,left,right,index},i) => {
          const out = port.dataset.side === "out";
          const start = out ? yours[index] : theirs[i];
          const legs = out
            ? [segment(start,left), segment(right,theirs[i])]
            : [segment(start,right), segment(left,yours[index])];
          next.push({port,managed:port.classList.contains("management"),hub,out,start,legs});
        });
      }
      lines = next;
    };
    const observer = new ResizeObserver(remeasure);
    for (const el of [board,local,...hubs,...ports,...board.querySelectorAll(".share-host,.lane,.routes")]) observer.observe(el);
    return () => observer.disconnect();
  });
</script>

<div class="share-map" class:overview class:compact bind:this={board} role="group" style:--rows={Math.max(1,pairs.length)}
  aria-label={overview ? "All fleet shares" : "Sharing map for " + views[0].fleet.name}>
  <svg class="wires" aria-hidden="true">
    {#each lines as line}
      {@const lit = highlight === line.hub || (line.port
        ? highlight===line.port || (!!highlight?.dataset.host && highlight.dataset.host===line.port.dataset.source)
        : highlight?.dataset.side === (line.out ? "out" : "inc"))}
      <g class={line.out ? "out" : "inc"} class:management={line.managed} class:lit class:faint={highlight && !lit}>
        <circle cx={line.start.x} cy={line.start.y} r="3.2" fill="currentColor"/>
        {#each line.legs as leg}
          <path class="wire" d={leg.path}/>
          <path class="arrowhead" d={leg.arrow} fill="currentColor"/>
          <path class="traveler" d="M-3 -4 L2 0 L-3 4" style:offset-path={"path('"+leg.path+"')"}/>
          {#if line.port}
            <path class="wire-hit" d={leg.path} use:follow={line.port} fill="none" stroke="transparent"/>
          {/if}
        {/each}
      </g>
    {/each}
  </svg>
  <div class="participant local-fleet" bind:this={local}>
    <strong>You</strong>
    {#if app.fleetName}<small>{app.fleetName}</small>{/if}
    <span class="members">
      {#each mine.slice(0,5) as node}
        <span class="host-art" class:dim={!node.online && !app.isMe(node.id)} title={displayName(node)}>
          <DeviceArt art={deviceArt(node)}/>
        </span>
      {/each}
    </span>
    <small>{mine.length} {mine.length===1?"device":"devices"}</small>
  </div>
  {#if !pairs.length && connect}
    <button class="find-fleet" aria-haspopup="dialog" onclick={connect}><Icon name="add"/> Find a fleet</button>
  {/if}
  {#each pairs as {view:v,lanes}, i (v.fleet.id)}
    {@const fleet = v.fleet}
    {#if !compact}
    <div class="routes" style:--row={i+1}>
      {#each lanes as lane (lane.side)}
        {@const outgoing = lane.side === "out"}
        {#if lane.manager}
          {@const link = lane.manager}
          <div class="management {lane.side}" data-port={fleet.id} data-side={lane.side}>
            <button class="open-share" disabled={locked} onclick={()=>settings(link)}
              onpointerenter={e=>highlight=e.currentTarget.parentElement!} onpointerleave={()=>highlight=undefined}>
              <Icon name="shield"/>
              <span><strong>{managementLabel(link)}</strong>
                <span>{managementDetail(link)}</span></span>
              <Icon name="next"/>
            </button>
          </div>
        {:else}
        <div class="lane {lane.side}">
          <div class="lane-heading">
            <svg class="lane-arrow" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">
              <path d="M3 12h18m-6-6 6 6-6 6"/>
            </svg>
            {outgoing ? "Shared by you" : dismissed ? "Dismissed" : "Shared with you"}
            <span class="count">{lane.count}</span>
          </div>
          {#each lane.hosts as host (host.source)}
            {@const node = app.machineByAnyId(host.source)}
            {@const live = !!node?.online || app.isMe(host.source)}
            {@const label = node ? displayName(node) : app.deviceLabel(host.source,host.ports[0].row.fleet.members.get(host.source)?.label) || host.source.slice(0,10)+"…"}
            <section class="share-host" class:offline-host={!live} data-host={host.source} data-side={lane.side}>
              <div class="host-heading" role="group" aria-label={label}
                onpointerenter={e=>highlight=e.currentTarget.parentElement!} onpointerleave={()=>highlight=undefined}>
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
                {@const bundle = port.count > 1}
                {@const publication = outgoing && !bundle && !preview && app.browserWorkspace
                  ? app.webShares.find(p=>item.rows.some(r=>r.grant===p.grant)) : undefined}
                {@const launch = !outgoing && !dismissed && !bundle ? open(row) : undefined}
                {@const editable = outgoing && !app.browserWorkspace && !!node && app.isMyDevice(node.id) && !app.isKvm(node)}
                {@const title = bundle ? "Show " + port.count + " more" : item.label}
                <div class="port" data-port={row.fleet.id} data-side={lane.side} data-source={host.source} class:risky={!!row.warning} class:linked={!bundle && linked(row)}>
                  {#if publication}
                    <div class="publication">
                      <strong>{item.label}</strong>
                      <span>Only {app.machineByAnyId(publication.peer)?.label || publication.peer.slice(0,12)} · {publication.count} {publication.count===1?"file":"files"} · {app.webPeers.includes(publication.peer)?"Read-only":"Offline"}</span>
                      <button class="txt" disabled={locked} onclick={()=>app.webPublisher?.revoke(publication.key)}>Stop sharing</button>
                    </div>
                  {:else}
                  <button class="open-share" title={row.warning ? row.warning + " on " + label : title}
                    aria-label={bundle ? title+" on "+label : (preview ? "Review " : outgoing ? "Manage " : "Open ") + title+" on "+label+" · "+row.fleet.audience}
                    disabled={!bundle && (outgoing ? !editable || locked : !launch)}
                    onpointerenter={e=>highlight=e.currentTarget.parentElement!} onpointerleave={()=>highlight=undefined}
                    onfocus={e=>highlight=e.currentTarget.parentElement!} onblur={()=>highlight=undefined}
                    onclick={()=>bundle ? toggle(host.key) : outgoing ? manage(row) : launch?.()}>
                    <Icon name={bundle?"list":item.kind}/><span>{title}</span>
                    {#if row.warning}<Icon name="alert"/>{/if}
                    {#if !bundle && (item.kind === "sites" || item.kind === "files") && !row.warning}
                      <small>{item.kind === "sites" ? "Service" : "Storage"}</small>
                    {/if}
                    {#if bundle || editable || launch}<Icon name="next"/>{/if}
                  </button>
                  {/if}
                  {#if !outgoing && !bundle && !preview}
                    <button class="visibility" disabled={locked}
                      aria-label={(dismissed ? "Restore " : "Dismiss ")+item.label+" from "+label}
                      title={dismissed ? "Restore to your fleet" : "Dismiss for your fleet"}
                      onclick={()=>hide?.(row)}>{dismissed ? "Restore" : "×"}</button>
                  {/if}
                </div>
              {/each}
            </section>
          {/each}
        </div>
        {/if}
      {/each}
      {#if v.visibility}
        <button class="direct-visibility" data-port={fleet.id} data-side="out" disabled={locked}
          onpointerenter={e=>highlight=e.currentTarget} onpointerleave={()=>highlight=undefined}
          onfocus={e=>highlight=e.currentTarget} onblur={()=>highlight=undefined}
          aria-label={"Manage Visibility with "+fleet.name} onclick={v.visibility}>
          <Icon name="sharing"/>Visibility <Icon name="next"/>
        </button>
      {:else if !lanes.length}
        <div class="no-shares">Nothing shared yet</div>
      {/if}
    </div>
    {/if}
    <button class="participant share-hub" data-hub={fleet.id} style:--row={i+1} style:--tint={v.color} onclick={()=>compact && v.visibility ? v.visibility() : fleet.managementOnly && fleet.management ? settings(fleet.management.out ?? fleet.management.inc!) : inspect(fleet)} disabled={locked}
      onpointerenter={e=>highlight=e.currentTarget} onpointerleave={()=>highlight=undefined}
      onfocus={e=>highlight=e.currentTarget} onblur={()=>highlight=undefined}
      aria-label={compact ? undefined : "Devices in "+fleet.audience+(v.hint ? " · "+v.hint : "")}>
      <strong>{fleet.name}</strong>
      {#if v.hint}<small>{v.hint}</small>{/if}
      <span class="members">
        {#each fleet.devices.slice(0,5) as d}
          <span class="host-art" class:dim={!d.node?.online} title={d.label}>
            {#if d.node}<DeviceArt art={deviceArt(d.node)}/>{:else}<Icon name="remote"/>{/if}
          </span>
        {/each}
      </span>
      {#if fleet.devices.length}<small>{fleet.devices.length} {fleet.devices.length===1?"device":"devices"} ›</small>{/if}
      {#if compact}
        <span class="flows">
          {#each lanes as lane}
            <span class={lane.side} class:manager-summary={!!lane.manager}>
              {#if lane.manager}<Icon name="shield"/>{managementLabel(lane.manager)}
              {:else}{lane.side==="out" ? "→ From you" : "← To you"} <b>{lane.count}</b>{/if}
            </span>
          {:else}
            {#if !v.visibility}<small>Nothing shared yet</small>{/if}
          {/each}
          {#if v.visibility}<span class="direct-visibility"><Icon name="sharing"/>Visibility ›</span>{/if}
          {#if v.alerts.length}<span class="danger"><Icon name="alert"/>{v.alerts.length} high-risk</span>{/if}
        </span>
      {:else if v.management?.out && v.management?.inc}<small>Mutual management</small>
      {:else if overview && !v.management}<span class="hub-counts"><b class="pink">→ {v.out.length}</b><b class="cyan">← {v.inc.length}</b></span>{/if}
    </button>
  {/each}
</div>

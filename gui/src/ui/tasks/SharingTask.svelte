<script lang="ts">
  import { tick } from "svelte";
  import { app, type SharePartner } from "../../store.svelte";
  import { clipboardWrite, sharingConnection, type DirectConnection } from "../../tauri";
  import { useSupportNumber } from "../../support-number.svelte";
  import { displayName, MEDIA, type MeshNode } from "../../types";
  import { sharingConnectionGroup } from "../../fleet-groups";
  import type { Item } from "./catalog";
  import Icon from "./Icon.svelte";

  let { initial }: { initial?: Item } = $props();
  type Connection = {
    id: string; name: string; audience: string; link?: DirectConnection;
    devices: MeshNode[]; partners: string[];
    sent: SharePartner["grants"]; received: SharePartner["grants"];
  };
  const number = useSupportNumber();
  const canOfferFleet = $derived(app.myFleetRole === "owner" || app.myFleetRole === "manager");
  let selected = $state("");
  let searching = $state("");
  let editing = $state(false);
  let digits = $state("");
  let scopes = $state<Record<string, boolean>>({});
  let pending = $state(false);
  let error = $state("");
  let removing = $state("");
  let detail = $state<HTMLElement>();
  let input = $state<HTMLInputElement>();

  const grouped = (s: string) => s.replace(/(\d{3})(?=\d)/g, "$1 ");
  const count = (n: number) => n + (n === 1 ? " device" : " devices");
  const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map(w => w[0]).join("").toUpperCase();
  const connections = $derived.by(() => {
    const groups = new Map<string, Connection>();
    for (const link of app.direct.links) {
      const { name, devices, fleet } = link.remote;
      groups.set(link.id, {
        id: link.id, name, link, audience: fleet ? name + "’s fleet" : devices[0].label,
        devices: devices.flatMap(d => app.machineByAnyId(d.key) ?? []),
        partners: devices.map(d => "direct:" + d.key), sent: [], received: [],
      });
    }
    for (const p of app.sharePartners) {
      const link = app.directConnection(p.nodes[0]?.id);
      const { group } = sharingConnectionGroup(p.person);
      const id = link?.id ?? group.key;
      const c: Connection = groups.get(id) ?? {
        id, name: p.person.name, audience: group.label, devices: [], partners: [], sent: [], received: [],
      };
      if (!c.partners.includes(p.person.id)) c.partners.push(p.person.id);
      for (const n of p.nodes) if (!c.devices.some(d => app.isSameMachine(d.id, n.id))) c.devices.push(n);
      for (const row of p.sharedByYou) if (!c.sent.some(r => r.grant.id === row.grant.id)) c.sent.push(row);
      c.received.push(...p.sharedWithYou);
      groups.set(id,c);
    }
    return [...groups.values()];
  });
  const filtered = $derived(connections.filter(c => [c.name, c.link?.number, ...c.devices.map(displayName),
    ...c.sent.map(r => r.grant.label), ...c.received.map(r => r.grant.label)]
    .join(" ").toLowerCase().includes(searching.trim().toLowerCase())));
  const current = $derived(filtered.find(c => c.id === selected)
    ?? filtered.find(c => initial?.partner && c.partners.includes(initial.partner)) ?? filtered[0]);
  let lastInitial = $state<string>();
  $effect(() => {
    if (initial?.key !== lastInitial) {
      lastInitial = initial?.key;
      selected = searching = "";
    }
  });
  async function choose(id: string) {
    selected = id;
    removing = "";
    await tick();
    if (detail && detail.clientWidth < 580) detail.scrollIntoView({block: "nearest"});
  }
  async function act(payload: Parameters<typeof sharingConnection>[0]) {
    if (pending) return;
    pending = true;
    error = "";
    try {
      const direct = await sharingConnection(payload);
      if (payload.action === "invite") {
        editing = false;
        digits = "";
        scopes.new = false;
      }
      if (payload.action === "accept") {
        const request = app.direct.requests.find(r => r.ticket === payload.ticket);
        selected = direct.links.find(l => l.number === request?.number)?.id ?? "";
      }
      removing = "";
      await app.refreshSession();
    } catch (reason) {
      error = String(reason);
    } finally { pending = false; }
  }
  async function copyNumber() {
    try { await clipboardWrite(number.raw); app.toast("ok","Number copied"); }
    catch { app.toast("warn","Couldn’t copy your number"); }
  }
  function offer(device: MeshNode, source = app.localId) {
    if (app.directConnection(device.id)) source = app.localId;
    app.openShareFlow(source, device.id, app.existingShareCaps(source, device.id));
  }
</script>

<header>
  <h1>Sharing</h1>
  {#if number.formatted}
    <button class="number" title="Copy your number" onclick={copyNumber}>Your number <b>{number.formatted}</b></button>
  {:else if number.error}
    <button class="btn small" onclick={number.retry}>Retry number</button>
  {/if}
  <button class="btn primary add" aria-expanded={editing} onclick={async () => {
    editing = !editing; error = ""; await tick(); input?.focus();
  }}><Icon name="add" size={16} /> Add connection</button>
</header>

{#snippet scope(id: string)}
  <div class="scope">
    <span>Show them</span>
    <div class="switch">
      <button type="button" aria-pressed={!scopes[id]} onclick={() => scopes[id] = false}>This PC</button>
      <button type="button" aria-pressed={!!scopes[id]} disabled={!canOfferFleet}
        title={canOfferFleet ? "Include current fleet devices" : "A fleet owner or manager can connect a fleet"}
        onclick={() => scopes[id] = true}>My fleet</button>
    </div>
    <small>Only device visibility. Choose what to share separately.</small>
  </div>
{/snippet}

{#if editing}
  <form class="invite" onsubmit={e => { e.preventDefault(); void act({ action: "invite", number: digits, fleet: !!scopes.new }); }}>
    <div class="line">
      <label>Their nine-digit number
        <input bind:this={input} inputmode="numeric" autocomplete="off" placeholder="000 000 000"
          value={grouped(digits)} oninput={e => {
            digits = e.currentTarget.value.replace(/\D/g, "").slice(0,9);
            e.currentTarget.value = grouped(digits);
          }} />
      </label>
      <button class="btn small" type="button" onclick={() => editing = false}>Cancel</button>
      <button class="btn primary" disabled={pending || digits.length !== 9 || digits === number.raw}>{pending ? "Sending…" : "Send request"}</button>
    </div>
    {@render scope("new")}
    <small>Use the same number as Support. This sends a Sharing request only.</small>
  </form>
{/if}
{#if error || app.direct.notice}<p class="warn" role="status">{error || app.direct.notice}</p>{/if}
{#each app.direct.requests as r (r.ticket)}
  <section class="invite">
    <div class="line">
      <div class="grow">
        <h2>{r.inbound ? r.preview.name + " wants to connect" : "Waiting for approval"}</h2>
        <small>{grouped(r.number)} · {r.inbound ? r.preview.device : "You’re showing " + count(r.preview.count)}
          {#if r.inbound} · {r.preview.fleet ? count(r.preview.count) : "This PC only"}{/if}</small>
      </div>
      <div class="code">Compare codes <b>{grouped(r.code)}</b></div>
    </div>
    {#if r.inbound && !r.accepting}{@render scope(r.ticket)}{/if}
    <div class="line">
      <small class="grow">{r.inbound ? "Confirm the code with the other person before accepting." : "Read this code to the person you’re connecting with."}</small>
      <button class="btn small" disabled={pending || r.accepting} onclick={() => act({action:"decline",ticket:r.ticket})}>
        {r.inbound ? "Decline" : "Cancel request"}
      </button>
      {#if r.inbound}
        <button class="btn primary" disabled={pending || r.accepting} onclick={() => act({action:"accept",ticket:r.ticket,fleet:canOfferFleet && !!scopes[r.ticket]})}>
          {r.accepting ? "Connecting…" : "Accept & show devices"}
        </button>
      {/if}
    </div>
  </section>
{/each}

<div class="layout">
  <nav aria-label="Sharing connections">
    <div class="line caption">Connections <span class="count">{connections.length}</span></div>
    {#if connections.length > 5 || searching}
      <input type="search" placeholder="Find a person or share" aria-label="Find a person or share" bind:value={searching} />
    {/if}
    {#each filtered as c,i (c.id)}
      {@const total = c.sent.length + c.received.length}
      <button class="person line" aria-current={c === current ? "true" : undefined} onclick={() => choose(c.id)}>
        <span class="avatar" data-tint={i % 4}>{initials(c.name)}</span>
        <span class="grow"><strong>{c.name}</strong><small>{count(c.devices.length)} · {total ? total + " shared" : "No shares"}</small></span>
        <i class:live={c.devices.some(d => d.online)}></i>
      </button>
    {/each}
    <button class="legacy" onclick={() => app.openShareFlow(null,null)}><Icon name="sharing" size={15}/> Share with a fleet</button>
  </nav>
  {#if current}
    {@const c = current}
    {@const link = c.link}
    {@const first = c.devices.find(n => n.online) ?? c.devices[0]}
    <article bind:this={detail}>
      <div class="identity">
        <div class="line">
          <span class="avatar" data-tint={filtered.indexOf(c) % 4}>{initials(c.name)}</span>
          <div class="grow">
            <h2>{c.name}</h2>
            <small><span class:up={first?.online}>{first?.online ? "Online" : "Offline"}</span>{#if link} · {grouped(link.number)}{/if}</small>
          </div>
          {#if first}<button class="btn small" onclick={() => app.focusNode(first.id)}>Show in Devices <Icon name="popout" size={13} /></button>{/if}
        </div>
        {#if link}
          <div class="pair">
            <div><Icon name={link.local.fleet ? "sharing" : "remote"} />
              <span><b>{link.local.fleet ? "Your fleet" : "This PC"}</b><small>They see {count(link.local.devices.length)}</small></span></div>
            <span aria-hidden="true">⇆</span>
            <div><Icon name={link.remote.fleet ? "sharing" : "remote"} />
              <span><b>{c.audience}</b><small>You see {count(link.remote.devices.length)}</small></span></div>
          </div>
        {/if}
      </div>
      <div class="blocks">
        <section>
          <h3>{c.name}’s devices</h3>
          <div class="devices">
            {#each c.devices as n (n.id)}
              <button onclick={() => app.focusNode(n.id)} title="Show in Devices">
                <Icon name="remote" size={16} /> {displayName(n)} <i class:live={n.online}></i>{#if !n.online}<small>Offline</small>{/if}
              </button>
            {/each}
          </div>
        </section>
        {#each [true,false] as out}
          {@const rows = out ? c.sent : c.received}
          <section class:incoming={!out}>
            <div class="line">
              <span class="arrow">{out ? "↗" : "↙"}</span>
              <h3>{out ? "Shared by you" : "Shared with you"}</h3>
              <span class="count">{rows.length}</span>
              {#if out && first}
                <button class="btn primary push" onclick={() => offer(first)}><Icon name="add" size={15} /> Share</button>
              {/if}
            </div>
            {#each rows as {grant,node}}
              {@const source = app.machineByAnyId(grant.capability?.split(":")[0] ?? "") ?? (out ? app.node(app.localId) : node)}
              {@const kind = grant.media === "storage" ? "files" : grant.capability?.includes(":site") ? "sites" : grant.capability?.includes(":term") ? "terminal" : "remote"}
              <div class="line resource" class:highlight={grant.id === initial?.grant}>
                <Icon name={kind} size={17} />
                <div class="grow"><strong>{grant.label || MEDIA[grant.media].label}</strong>
                  <small>{source ? displayName(source) : "Device"} → {out ? c.audience : link?.local.fleet ? "Your fleet" : "This PC"}</small></div>
                {#if out}
                  <button onclick={() => offer(node,source?.id)}>Manage</button>
                  <button class="remove" title="Revoke this grant" aria-label={"Revoke " + grant.label} onclick={() => app.revokeGrant(node.id,grant.id)}>×</button>
                {:else}
                  <button onclick={() => app.focusNode(node.id)}>Details</button>
                {/if}
              </div>
            {:else}
              <p>{out ? "You haven’t shared anything with them." : "They haven’t shared anything with you."}</p>
            {/each}
          </section>
        {/each}
      </div>
      <footer class="line">
        <Icon name="sharing" size={15}/><small class="grow">{link ? "Direct connection" : "Existing share"}</small>
        {#if removing === c.id}
          <span>{link ? "Remove this connection and revoke shares from this PC? Offline devices may keep a copy of the connection." : "Revoke these shares?"}</span>
          <button class="btn small" onclick={() => removing = ""}>Cancel</button>
          <button class="btn small danger confirm" disabled={pending} onclick={() => {
            if (link) void act({ action: "remove", id: c.id });
            else for (const id of c.partners) app.stopSharingWith(id);
          }}>Confirm</button>
        {:else if !link || app.isMe(link.local.anchor)}
          <button onclick={() => removing = c.id}>{link ? "Remove connection" : "Stop sharing"}</button>
        {:else}
          <small>Manage on {link.local.devices[0].label}</small>
        {/if}
      </footer>
    </article>
  {:else}
    <article class="empty">
      <Icon name="sharing" size={32} />
      <h2>{searching ? "No matches" : "Connect with someone"}</h2>
      <p>{searching ? "Try a different name or share." : "Exchange numbers to see each other’s devices. After you connect, pick what to share from this PC."}</p>
      {#if !searching && !editing}<button class="btn primary" onclick={async () => { editing = true; await tick(); input?.focus(); }}>Add connection</button>{/if}
    </article>
  {/if}
</div>

<style>
  header,.line,.scope,.switch,.devices,.devices button,.legacy,.number,.pair>div {display:flex;align-items:center;gap:.75em}
  header,.scope,.line,.devices {flex-wrap:wrap}
  header{gap:1em;margin-bottom:1.4em}
  h1,h2,h3,p {margin:0}
  h1 {font-size:1.89em;letter-spacing:-.04em;margin-right:auto}
  h3 {font-size:1.06em;letter-spacing:-.015em}
  small,p,.code,.number,.legacy,footer{color:var(--ink-soft);font-size:.9em}
  small {display:block;line-height:1.45}
  p{margin:.8em 0 .15em}
  button:not(.btn){border:0;background:none;font-size:inherit;color:inherit;padding:.3em}
  button:not(.btn):hover{color:var(--accent-ink)}
  .number b,.code b{color:var(--accent-ink);font-variant-numeric:tabular-nums;letter-spacing:.065em;font-size:1.12em}
  .grow {flex:1;min-width:0;overflow-wrap:anywhere}
  .grow small,.pair small {margin-top:.26em}
  .layout {display:grid;grid-template-columns:clamp(16em,25%,22em) minmax(0,1fr);align-items:start;gap:1.05em}
  nav {padding-right:.95em;border-right:1px solid var(--line);max-height:calc(100dvh - 12em);overflow:auto}
  .caption {text-transform:uppercase;letter-spacing:.07em;font-weight:700;color:var(--ink-soft);font-size:.83em;justify-content:space-between;margin:.45em 0 1em}
  input {min-width:0;width:100%;font-size:inherit;background:var(--surface);border:1px solid var(--line-strong);border-radius:.65em;padding:.7em .85em;color:var(--ink)}
  nav input {margin-bottom:.65em}
  .count {padding:.12em .55em;font-size:.86em;background:var(--surface-2);border-radius:2em;color:var(--ink-soft)}
  button.person {flex-wrap:nowrap;border:1px solid transparent;border-radius:.9em;padding:.9em .75em;text-align:left;width:100%;margin-bottom:.35em}
  button.person:hover,.devices button:hover {background:var(--surface-2);color:var(--ink)}
  button.person[aria-current] {background:linear-gradient(103deg,var(--accent-soft),#f3428910);border-color:var(--accent)}
  button.legacy {font-size:.9em;margin:.85em auto;color:var(--ink-soft)}
  .avatar {width:2.5em;height:2.5em;flex:none;display:grid;place-items:center;background:color-mix(in srgb,currentColor 13%,transparent);color:var(--accent-ink);font-weight:750;border-radius:.8em}
  .identity .avatar{font-size:1.32em}
  [data-tint="1"]{color:#83bbff}
  [data-tint="2"],.up {color:var(--ok)}
  [data-tint="3"]{color:#b4a4ff}
  i{width:.5em;height:.5em;border-radius:50%;background:var(--muted);flex:none}
  i.live{background:var(--ok);box-shadow:0 0 0 .2em #48e9a315}
  article,.invite{border-radius:1.05em;background:var(--surface);border:1px solid var(--line-strong);overflow:hidden}
  .identity,.invite{background:linear-gradient(110deg,#b065ca13,#9773ff06),var(--surface);padding:1.25em}
  .identity{border-bottom:1px solid var(--line)}
  .identity h2 {font-size:1.42em}
  .pair {display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:.85em;margin-top:1.12em;color:var(--muted)}
  .pair>div,.devices button,.switch{border:1px solid var(--line-strong);background:var(--bg);border-radius:.75em;padding:.85em;overflow-wrap:anywhere;color:var(--ink)}
  .pair>div :global(svg),.devices :global(svg){color:#bca5ff;flex:none}
  .pair>div:first-child :global(svg){color:var(--ok)}
  .devices {margin-top:.85em;gap:.5em}
  .devices button {padding:.55em .75em;gap:.55em;font-size:.94em;font-weight:600}
  .blocks {padding:0 1.25em}
  .blocks section {padding:1.15em 0}
  .blocks section + section,footer,.resource+.resource {border-top:1px solid var(--line)}
  .blocks section {--tone:var(--accent-ink)}
  .blocks .incoming {--tone:var(--m-storage)}
  .push{margin-left:auto}
  .resource {padding:.9em .25em;flex-wrap:nowrap}
  .resource:last-child {padding-bottom:0}
  .resource:first-of-type,.incoming h3 {margin-bottom:.1em}
  .arrow,.resource :global(svg),.resource button {color:var(--tone)}
  .resource button:hover,footer button:hover,.number:hover{text-decoration:underline}
  .resource .remove{color:var(--ink-soft);font-size:1.25em}
  .highlight {background:var(--accent-soft)}
  footer {padding:1em 1.35em}
  .empty {display:grid;justify-items:center;gap:1em;text-align:center;padding:4em 2em}
  .empty p{max-width:34em;margin:0 0 .45em;line-height:1.6}
  .empty :global(svg){color:var(--accent-ink)}
  .invite {margin-bottom:1em;display:grid;gap:1em}
  .invite label {flex:1;font-weight:650}
  .invite input{max-width:15em;letter-spacing:.08em;margin-left:1em}
  .switch {gap:.1em;padding:.2em;border-radius:2em}
  .switch button {border-radius:2em;padding:.42em .85em}
  .switch button[aria-pressed=true]{background:var(--accent-soft);color:var(--accent-ink)}
  .warn{color:var(--warn);margin-bottom:1em}
  .confirm {color:var(--danger, #ff8395)}
  .identity small span {margin-right:.32em}
  @container tasks (max-width: 720px) {
    .layout{grid-template-columns:minmax(0,1fr)}
    nav {max-height:15em;border:0;padding:0}
    .pair{gap:.45em}
    .pair>div{padding:.55em;flex-wrap:wrap}
    .identity,.invite{padding:.95em}
    .blocks{padding:0 .95em}
    .invite input{margin:.35em 0 0}
  }
</style>

<script lang="ts">
  import { tick } from "svelte";
  import { app, canonicalNodeId, type SharePartner } from "../../store.svelte";
  import { clipboardWrite, sharingConnection, type DirectConnection } from "../../tauri";
  import { useSupportNumber } from "../../support-number.svelte";
  import { deviceShares } from "../../device-shares";
  import { displayName, type MeshNode } from "../../types";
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
  const canConnect = $derived(!app.fleetNetworkId || app.myFleetRole === "owner" || app.myFleetRole === "manager");
  let selected = $state("");
  let searching = $state("");
  let editing = $state(false);
  let digits = $state("");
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
      const { name, devices } = link.remote;
      const holder = app.machineByAnyId(link.remote.anchor);
      groups.set(link.id, {
        id: link.id, name, link, audience: name + "’s fleet",
        devices: devices.flatMap(d => app.machineByAnyId(d.key) ?? []),
        partners: devices.map(d => "direct:" + d.key),
        sent: holder ? Object.values(link.sources ?? {}).flatMap(grants => grants.map(grant => ({node:holder,grant}))) : [],
        received: [],
      });
    }
    for (const p of app.sharePartners) {
      const link = app.directConnection(p.nodes[0]?.id);
      const { group } = sharingConnectionGroup(p.person);
      const id = link?.id ?? group.key;
      // Imported device grants can have only a key on the graph. Prefer
      // the saved name without promoting it to a fleet identity.
      const audience = group.key.startsWith("device:") ? p.person.name.trim() || group.label : group.label;
      const c: Connection = groups.get(id) ?? {
        id, name: audience.replace(/[’']s fleet$/, ""), audience, devices: [], partners: [], sent: [], received: [],
      };
      if (!c.partners.includes(p.person.id)) c.partners.push(p.person.id);
      for (const n of p.nodes) if (!c.devices.some(d => app.isSameMachine(d.id, n.id))) c.devices.push(n);
      for (const row of p.sharedByYou) if (!c.sent.some(r => r.grant.id === row.grant.id)) c.sent.push(row);
      c.received.push(...p.sharedWithYou);
      groups.set(id,c);
    }
    return [...groups.values()].sort((a,b) =>
      Number(!!b.link) - Number(!!a.link) || a.name.localeCompare(b.name)
    ).map(c => ({
      ...c,
      outgoing: deviceShares(c.sent, app.localId, canonicalNodeId),
      incoming: deviceShares(c.received, null, canonicalNodeId),
    }));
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
  function sourceLabel(source: MeshNode | undefined, key: string, grantLabel: string, saved?: string) {
    const label = source && displayName(source);
    if (label && !label.startsWith(key.slice(0, 8))) return label;
    const prefix = grantLabel.includes(": ") ? grantLabel.split(": ")[0] : "";
    return saved || prefix || label || "Offline device";
  }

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
    app.openShareFlow(source, device.id, app.existingShareCaps(source, device.id));
  }
</script>

<header>
  <div class="heading">
    <h1>Sharing</h1>
    <small>Connect your fleets, then choose what to share from each device.</small>
  </div>
  {#if number.formatted}
    <button class="number" title="Copy your number" onclick={copyNumber}>Your number <b>{number.formatted}</b></button>
  {:else if number.error}
    <button class="btn small" onclick={number.retry}>Retry number</button>
  {/if}
  <button class="btn add" aria-expanded={editing} onclick={async () => {
    editing = !editing; error = ""; await tick(); input?.focus();
  }}><Icon name="add" size={16} /> Connect a fleet</button>
</header>

{#snippet visibility()}
  {#if canConnect}
    <small>Both fleets will appear in Devices. You choose what to share separately.{#if !app.fleetNetworkId} This computer is a fleet of one.{/if}</small>
  {:else}
    <small>A fleet owner or manager needs to approve the connection.</small>
  {/if}
{/snippet}

{#if editing}
  <form class="invite" onsubmit={e => { e.preventDefault(); void act({ action: "invite", number: digits }); }}>
    <div class="line">
      <label>Their nine-digit number
        <input bind:this={input} inputmode="numeric" autocomplete="off" placeholder="000 000 000"
          value={grouped(digits)} oninput={e => {
            digits = e.currentTarget.value.replace(/\D/g, "").slice(0,9);
            e.currentTarget.value = grouped(digits);
          }} />
      </label>
      <button class="btn small" type="button" onclick={() => editing = false}>Cancel</button>
      <button class="btn primary" disabled={pending || !canConnect || digits.length !== 9 || digits === number.raw}>{pending ? "Sending…" : "Send request"}</button>
    </div>
    {@render visibility()}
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
          {#if r.inbound} · {count(r.preview.count)}{/if}</small>
      </div>
      <div class="code">Compare codes <b>{grouped(r.code)}</b></div>
    </div>
    {#if r.inbound && !r.accepting}{@render visibility()}{/if}
    <div class="line">
      <small class="grow">{r.inbound ? "Confirm the code with the other person before accepting." : "Read this code to the person you’re connecting with."}</small>
      <button class="btn small" disabled={pending || r.accepting} onclick={() => act({action:"decline",ticket:r.ticket})}>
        {r.inbound ? "Decline" : "Cancel request"}
      </button>
      {#if r.inbound}
        <button class="btn primary" disabled={pending || r.accepting || !canConnect} onclick={() => act({action:"accept",ticket:r.ticket})}>
          {r.accepting ? "Connecting…" : "Connect fleets"}
        </button>
      {/if}
    </div>
  </section>
{/each}

<div class="layout">
  <nav aria-label="Sharing connections">
    {#if connections.length > 5 || searching}
      <input type="search" placeholder="Find a person or share" aria-label="Find a person or share" bind:value={searching} />
    {/if}
    {#each filtered as c,i (c.id)}
      {@const total = c.outgoing.length + c.incoming.length}
      {#if !i || !!filtered[i-1].link !== !!c.link}
        <div class="line caption">{c.link ? "Connected fleets" : "Existing shares"}
          <span class="count">{filtered.filter(f => !!f.link === !!c.link).length}</span>
        </div>
      {/if}
      <button class="person line" aria-current={c === current ? "true" : undefined} onclick={() => choose(c.id)}>
        <span class="avatar" data-tint={i % 4}>{initials(c.name)}</span>
        <span class="grow"><strong>{c.name}</strong><small>{count(c.devices.length)} · {total ? total + (total === 1 ? " share" : " shares") : "No shares"}</small></span>
        <i class:live={c.devices.some(d => d.online)}></i>
      </button>
    {/each}
    {#if app.shareFleetOptions().some(f => !connections.some(c => c.partners.includes(f.personId)))}
      <button class="another" onclick={() => app.openShareFlow(null,null)}>Share with another fleet…</button>
    {/if}
  </nav>
  {#if current}
    {@const c = current}
    {@const link = c.link}
    {@const first = c.devices.find(n => n.online) ?? c.devices[0]}
    {#key c.id}
    <article bind:this={detail}>
      <div class="identity">
        <div class="line">
          <span class="avatar" data-tint={filtered.indexOf(c) % 4}>{initials(c.name)}</span>
          <div class="grow">
            <h2>{c.audience}</h2>
            <small><span class:up={first?.online}>{c.devices.filter(d => d.online).length} of {count(c.devices.length)} online</span>{#if link} · {grouped(link.number)}{/if}</small>
          </div>
          {#if first}
            <button class="btn primary push" onclick={() => offer(first)}><Icon name="add" size={15}/> Share with {c.name}</button>
          {/if}
        </div>
      </div>
      <div class="blocks">
        {#each [true,false] as out}
          {@const shares = out ? c.outgoing : c.incoming}
          <section class:incoming={!out}>
            <div class="line">
              <span class="arrow"><Icon name="up" size={16}/></span>
              <h3>{out ? "Shared by you" : "Shared with you"}</h3>
              <span class="count">{shares.length}</span>

            </div>
            {#each shares as group (group.source)}
              {@const holder = group.items[0].rows[0].node}
              {@const source = app.machineByAnyId(group.source)}
              {@const sourceName = sourceLabel(source, group.source, group.items[0].rows[0].grant.label ?? "",
                (out ? link?.local : link?.remote)?.devices.find(d => d.key === group.source)?.label)}
              {@const ready = app.shareSourceReady(group.source, holder.id)}
              <div class="device-share" class:highlight={group.items.some(item => item.rows.some(row => row.grant.id === initial?.grant))}>
                <div class="machine"><Icon name="remote" size={20}/></div>
                <div class="grow">
                  <strong>{sourceName}</strong>
                  <div class="resources">
                    {#each group.items as item}
                      <span class="resource"><Icon name={item.kind} size={14}/>{item.label}</span>
                    {/each}
                  </div>
                </div>
                {#if out}
                  {#if ready && source && app.isMyDevice(source.id)}
                    <button class="btn small" onclick={() => offer(holder, source.id)}><Icon name="edit" size={13}/> Manage</button>
                  {:else}
                    <small>{source?.online ? "Edit on source" : "Source offline"}</small>
                  {/if}
                {:else}
                  <button class="btn small" onclick={() => app.focusNode(source?.id ?? holder.id)}>Show device <Icon name="next" size={13}/></button>
                {/if}
              </div>
            {:else}
              <p>{out ? "You haven’t shared anything with this fleet yet." : "Nothing shared with you yet."}</p>
            {/each}
          </section>
        {/each}
      </div>
      <details>
        <summary>{link ? "Devices and connection" : "Devices and access"}</summary>
        <div class="devices">
          {#each c.devices as n (n.id)}
            <button onclick={() => app.focusNode(n.id)} title="Show in Devices">
              <Icon name="remote" size={16} /> {displayName(n)} <i class:live={n.online}></i>{#if !n.online}<small>Offline</small>{/if}
            </button>
          {/each}
        </div>
        <footer class="line">
        <small class="grow">{link ? "Both fleets can see each other’s devices." : "Existing share"}</small>
        {#if first}<button class="btn small" onclick={() => app.focusNode(first.id)}>Show in Devices <Icon name="popout" size={13} /></button>{/if}
        {#if removing === c.id}
          <span>{link ? "Disconnect these fleets and revoke their shares? Offline devices may take time to update." : "Revoke these shares?"}</span>
          <button class="btn small" onclick={() => removing = ""}>Cancel</button>
          <button class="btn small danger confirm" disabled={pending} onclick={() => {
            if (link) void act({ action: "remove", id: c.id });
            else for (const id of c.partners) app.stopSharingWith(id);
          }}>Confirm</button>
        {:else if !link || app.isMe(link.local.anchor)}
          <button onclick={() => removing = c.id}>{link ? "Disconnect fleets" : "Stop sharing"}</button>
        {:else}
          <small>Manage on {link.local.devices[0].label}</small>
        {/if}
        </footer>
      </details>
    </article>
    {/key}
  {:else}
    <article class="empty">
      <Icon name="sharing" size={32} />
      <h2>{searching ? "No matches" : "Connect with someone"}</h2>
      <p>{searching ? "Try a different name or share." : "Exchange numbers to see each other’s devices. After you connect, choose what to share from each device."}</p>
      {#if !searching && !editing}<button class="btn primary" onclick={async () => { editing = true; await tick(); input?.focus(); }}>Connect a fleet</button>{/if}
    </article>
  {/if}
</div>

<style>
  header,.line,.devices,.devices button,.number {display:flex;align-items:center;gap:.75em}
  header,.line,.devices {flex-wrap:wrap}
  header{gap:1em;margin-bottom:1.4em}
  h1,h2,h3,p {margin:0}
  .heading{margin-right:auto}
  .heading small{margin-top:.35em}
  h1 {font-size:1.89em;letter-spacing:-.04em;margin-right:auto}
  h3 {font-size:1.06em;letter-spacing:-.015em}
  small,p,.code,.number,footer{color:var(--ink-soft);font-size:.9em}
  small {display:block;line-height:1.45}
  p{margin:.8em 0 .15em}
  button:not(.btn){border:0;background:none;font-size:inherit;color:inherit;padding:.3em}
  button:not(.btn):hover{color:var(--accent-ink)}
  .number b,.code b{color:var(--accent-ink);font-variant-numeric:tabular-nums;letter-spacing:.065em;font-size:1.12em}
  .grow {flex:1;min-width:0;overflow-wrap:anywhere}
  .grow small {margin-top:.26em}
  .layout {display:grid;grid-template-columns:clamp(16em,25%,22em) minmax(0,1fr);align-items:start;gap:1.05em}
  nav {padding-right:.95em;border-right:1px solid var(--line);max-height:calc(100dvh - 12em);overflow:auto}
  .caption {text-transform:uppercase;letter-spacing:.07em;font-weight:700;color:var(--ink-soft);font-size:.83em;justify-content:space-between;margin:.45em 0 1em}
  input {min-width:0;width:100%;font-size:inherit;background:var(--surface);border:1px solid var(--line-strong);border-radius:.65em;padding:.7em .85em;color:var(--ink)}
  nav input {margin-bottom:.65em}
  .count {padding:.12em .55em;font-size:.86em;background:var(--surface-2);border-radius:2em;color:var(--ink-soft)}
  button.person {flex-wrap:nowrap;border:1px solid transparent;border-radius:.9em;padding:.9em .75em;text-align:left;width:100%;margin-bottom:.35em}
  button.person:hover,.devices button:hover {background:var(--surface-2);color:var(--ink)}
  button.person[aria-current] {background:linear-gradient(103deg,var(--accent-soft),#f3428910);border-color:var(--accent)}
  .person + .caption{margin-top:1.5em}
  .push{max-width:56%;white-space:normal;overflow-wrap:anywhere;margin-left:auto}
  button.another{width:100%;color:var(--ink-soft);padding:.75em;font-size:.92em}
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
  details{border-top:1px solid var(--line);padding:1em 1.25em;color:var(--ink-soft)}
  summary{cursor:pointer;font-weight:600}
  summary:hover{color:var(--ink)}
  .devices {margin-top:.85em;gap:.5em}
  .devices button {border-radius:.7em;color:var(--ink);border:1px solid var(--line-strong);background:var(--bg)}
  .devices :global(svg){color:#bca5ff}
  .devices button {padding:.55em .75em;gap:.55em;font-size:.94em;font-weight:600}
  .blocks {padding:0 1.25em}
  .blocks section {padding:1.15em 0}
  .blocks section + section {border-top:1px solid var(--line)}
  .blocks section {--tone:var(--accent-ink)}
  .blocks .incoming {--tone:var(--m-storage)}
  .arrow,.resource :global(svg){color:var(--tone)}
  .arrow{display:flex;transform:rotate(45deg)}
  .incoming .arrow{transform:rotate(225deg)}
  .device-share{display:flex;gap:1em;align-items:center;padding:1em;background:var(--bg);border:1px solid var(--line);border-radius:.85em;margin-top:.75em}
  .machine{width:2.7em;height:2.7em;border-radius:.7em;flex:none;display:grid;place-items:center;color:var(--tone);background:color-mix(in srgb,var(--tone) 10%,transparent)}
  .device-share strong{font-size:1.09em}
  .device-share>small{max-width:32%;overflow-wrap:anywhere}
  .resources{display:flex;flex-wrap:wrap;gap:.55em 1.1em;margin-top:.5em}
  .resource{display:inline-flex;gap:.45em;align-items:center;font-size:.94em;color:var(--ink-soft);overflow-wrap:anywhere}
  .highlight {background:var(--accent-soft)}
  footer {padding:1.2em 0 .25em}
  .empty {display:grid;justify-items:center;gap:1em;text-align:center;padding:4em 2em}
  .empty p{max-width:34em;margin:0 0 .45em;line-height:1.6}
  .empty :global(svg){color:var(--accent-ink)}
  .invite {margin-bottom:1em;display:grid;gap:1em}
  .invite label {flex:1;font-weight:650}
  .invite input{max-width:15em;letter-spacing:.08em;margin-left:1em}
  .warn{color:var(--warn);margin-bottom:1em}
  .confirm {color:var(--danger, #ff8395)}
  .identity small span {margin-right:.32em}
  @container tasks (max-width: 720px) {
    .machine{display:none}
    .device-share{gap:.7em;padding:.8em}
    .layout{grid-template-columns:minmax(0,1fr)}
    nav {max-height:15em;border:0;padding:0}
    .identity,.invite{padding:.95em}
    .blocks{padding:0 .95em}
    .invite input{margin:.35em 0 0}
  }
</style>

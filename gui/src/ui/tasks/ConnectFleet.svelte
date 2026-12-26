<script lang="ts">
  import VerificationCode from "../VerificationCode.svelte";
  import { app } from "../../store.svelte";
  import { clipboardWrite, sharingConnection } from "../../tauri";
  import { useSupportNumber } from "../../support-number.svelte";
  import { onMount, tick, untrack } from "svelte";
  import type { FleetFinder } from "../../fleet-finder";
  import InviteCode from "./InviteCode.svelte";
  import ConnectEntry from "../ConnectEntry.svelte";
  import { formatConnectNumber } from "../../connect-number";
  import Icon from "./Icon.svelte";
  import FleetMesh from "./FleetMesh.svelte";

  let { close, proceed, caption, finder, initialNumber = "", reviewOnly = false }: {
    reviewOnly?: boolean;
    initialNumber?: string;
    close: () => void;
    proceed: (id: string) => void;
    caption: string;
    finder?: FleetFinder;
  } = $props();

  type Page = "number" | "mesh";
  let page = $state<Page>("number");
  let selectedMesh = $state("");
  let heading: HTMLHeadingElement;
  const number = useSupportNumber(() => page === "number");
  const canConnect = $derived(!app.fleetNetworkId || app.myFleetRole === "owner" || app.myFleetRole === "manager");
  let dialog: HTMLDialogElement;
  let digits = $state(untrack(() => initialNumber));
  let pending = $state(false);
  let error = $state("");
  let copied = $state(false);

  const count = (n: number) => n + (n === 1 ? " device" : " devices");
  const previous = new Set(app.direct.links.map(link => link.id));
  let target = $state(app.direct.requests.find(r => !r.inbound || r.accepting)?.number ?? "");
  const connected = $derived(app.direct.links.find(link => !previous.has(link.id) && link.number === target));
  const title = $derived(page === "mesh"
    ? selectedMesh ? "Fleets on this mesh" : "Turn on or join a mesh"
    : reviewOnly || app.direct.requests.length || connected ? "Connect a fleet" : finder ? "Find a fleet" : "Connect by number");

  onMount(() => {
    dialog.showModal();
    heading.focus();
    return () => dialog.close();
  });

  async function show(next: Page) {
    if (pending) return;
    selectedMesh = error = "";
    copied = false;
    page = next;
    await tick();
    dialog.scrollTop = 0;
    heading.focus();
  }
  async function act(payload: Parameters<typeof sharingConnection>[0]) {
    if (pending) return;
    pending = true;
    error = "";
    try {
      if (payload.action === "invite") target = payload.number;
      if (payload.action === "accept") target = app.direct.requests.find(r => r.ticket === payload.ticket)?.number ?? "";
      await sharingConnection(payload);
      digits = "";
      await app.refreshSession();
    } catch (reason) {
      error = String(reason);
    } finally { pending = false; }
  }
  async function copyNumber() {
    try { await clipboardWrite(number.raw); copied = true; error = ""; }
    catch { error = "Couldn’t copy your Connect Number."; }
  }
</script>

<dialog bind:this={dialog} aria-labelledby="connect-title" onclose={close}>
  <header>
    {#if finder && page === "mesh"}
      <button class="round" aria-label="Back" disabled={pending} onclick={() => show(selectedMesh ? "mesh" : "number")}><Icon name="back"/></button>
    {/if}
    <h2 id="connect-title" tabindex="-1" bind:this={heading}>{title}</h2>
    <button class="round" onclick={() => dialog.close()} aria-label="Close"><Icon name="close" size={16}/></button>
  </header>
  {#if page === "mesh" && finder}
    <FleetMesh {finder} {caption} bind:selected={selectedMesh}/>
  {:else if connected}
    <h3>Connected to {connected.remote.name}</h3>
    <p>These two devices can see each other. Other fleet devices appear when they reach out.</p>
    {@const id = connected.id}
    <button class="btn primary" onclick={() => { dialog.close(); proceed(id); }}>{caption}</button>
  {:else}
    {#if reviewOnly && !app.direct.requests.length}
      {#if !error && !app.direct.notice}<p role="status">No pending requests.</p>{/if}
      <button class="btn" onclick={() => dialog.close()}>Done</button>
    {:else if !app.direct.requests.length}
      <ConnectEntry bind:digits yours={number.raw} busy={pending} disabled={!canConnect}
        changed={() => error = ""} send={() => void act({action:"invite",number:digits})}/>
      {#if finder}
        <button class="choice mesh" disabled={pending} onclick={() => show("mesh")}>
          <span class="symbol"><Icon name="mesh" size={26}/></span>
          <span><strong>Turn on or join a mesh</strong><small>Find fleets on a shared network.</small></span>
          <Icon name="next"/>
        </button>
      {/if}
      {#if number.formatted}
        <small class="divider">or give them yours</small>
        <button class="my-number" title="Copy your Connect Number" onclick={copyNumber}>
          Your Connect Number <b>{number.formatted}</b>
          <span aria-live="polite"><Icon name="copy" size={15}/>{copied ? "Copied" : "Copy"}</span>
        </button>
        <InviteCode value={"ams://connect/"+number.raw}/>
      {:else if number.error}
        <button class="btn small" onclick={number.retry}>Retry Connect Number</button>
      {/if}
      <small class="permissions"><Icon name="lock" size={15}/>{canConnect ? "Connects Chat and Devices. Files and control still need permission." : "A fleet owner or manager needs to connect the fleets."}</small>
    {/if}
    {#if error || app.direct.notice}<p class="warn" role="status">{error || app.direct.notice}</p>{/if}
    {#each app.direct.requests as r (r.ticket)}
      <section class="invite">
        <div class="line">
          <div class="grow">
            <h3 aria-live="polite">
              {#if r.inbound}<bdi>{r.preview.name || "Another fleet"}</bdi> wants to connect
              {:else}{r.received ? "Waiting for approval" : "Waiting for delivery confirmation"}{/if}
            </h3>
            <small><bdi>{formatConnectNumber(r.number)}</bdi> · {#if r.inbound}
              {#if r.preview.device}<bdi>{r.preview.device}</bdi> · {/if}{count(r.preview.count)}
            {:else}You’re showing {count(r.preview.count)}{/if}</small>
          </div>
        </div>
        <VerificationCode code={r.code} />
        {#if !r.inbound && !r.received}
          <small>Keep AMS open on both devices. On older versions, look in Chat or Sharing for the request.</small>
        {:else if r.inbound && !r.accepting}
          <small>{canConnect ? "Compare codes first. Other fleet devices can introduce themselves when they contact you. Files and control still need permission." : "A fleet owner or manager needs to approve this request."}</small>
        {/if}
        <div class="line">
          {#if !r.inbound}<small class="grow">Compare this code with the other person.</small>{/if}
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
  {/if}
</dialog>

<style>
  dialog {
    width:min(456px, calc(100vw - 24px)); max-width:none; max-height:calc(100dvh - 28px);
    padding:clamp(16px,4vw,22px); margin:auto; box-sizing:border-box; overflow:auto; overscroll-behavior:contain;
    background:var(--panel,#13131f); color:var(--ink); border:1px solid #443d59;
    border-radius:20px; box-shadow:0 16px 100px #000a; font:inherit; overflow-wrap:anywhere;
  }
  dialog::backdrop {background:#050510aa}
  header,.line,.my-number,.choice,.permissions,.my-number span,.round,.divider {display:flex; align-items:center; gap:10px}
  header {margin-bottom:1em}
  h2,h3,p {margin:0}
  h2 {font-size:1.28em;line-height:1.2;flex:1;outline:none}
  h3 {font-size:1.1em}
  .round,.choice,.my-number {border:1px solid var(--line-strong);cursor:pointer;background:var(--surface-2);color:inherit}
  .round {width:32px;height:32px;flex:none;border-radius:50%;justify-content:center;color:var(--ink-soft)}
  .round:hover,.my-number:hover {border-color:var(--accent-ink);color:var(--ink)}
  .choice {
    --tint:var(--accent-ink); width:100%; text-align:left; gap:.85em; font:inherit;
    padding:1em .88em; border-radius:15px; margin-top:12px; color:var(--tint);
    background:linear-gradient(105deg,color-mix(in srgb,var(--tint) 6%,var(--surface-2)),var(--surface));
    border-color:color-mix(in srgb,var(--tint) 26%,var(--line-strong));
  }
  .mesh {--tint:#53e1ce}
  .choice:hover,.choice:focus-visible {border-color:var(--tint);background:color-mix(in srgb,var(--tint) 9%,var(--surface))}
  .symbol {display:grid;place-items:center;flex:none;width:2.85em;height:2.85em;border-radius:13px;
    border:1px solid color-mix(in srgb,currentColor 20%,transparent);background:color-mix(in srgb,currentColor 7%,transparent)}
  .choice span:nth-child(2) {flex:1}
  .choice strong {color:var(--ink)}
  .choice small {margin-top:.32em;font-size:.88em}
  p,small,.my-number {color:var(--ink-soft);font-size:.86em;line-height:1.5}
  small {display:block}
  p {font-size:.92em;margin:0 0 1.2em}
  .permissions,.divider {justify-content:center;margin-top:1.35em}
  .divider {margin-block:1.1em}
  .divider::before,.divider::after {content:"";flex:1;height:1px;background:var(--line-strong)}
  .line,.my-number {justify-content:space-between;flex-wrap:wrap}
  .line {align-items:center}
  .my-number {width:100%;background:var(--bg);border:1px solid var(--line-strong);border-radius:11px;padding:.75em}
  .my-number {margin-bottom:1em;text-align:left}
  .my-number span {gap:6px;margin-left:auto;color:var(--ink)}
  .my-number b {color:var(--accent-ink);font-size:1.18em;white-space:nowrap;letter-spacing:.035em}
  .invite {border-top:1px solid var(--line-strong);padding-top:16px;display:grid;gap:12px}
  .grow {flex:1;min-width:min(100%,146px)}
  .warn {margin-top:1em}
  .warn {color:#ffbc75}
  @media (max-width:430px) {
    .my-number b {order:1;width:100%;text-align:left}
    .choice {gap:.6em;padding:.8em}
    .symbol {width:2.4em;height:2.4em}
  }
</style>

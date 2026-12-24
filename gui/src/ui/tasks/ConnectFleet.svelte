<script lang="ts">
  import { app } from "../../store.svelte";
  import { clipboardWrite, sharingConnection } from "../../tauri";
  import { useSupportNumber } from "../../support-number.svelte";
  import { onMount, tick, untrack } from "svelte";
  import type { FleetFinder } from "../../fleet-finder";
  import InviteCode, {connectDigits} from "./InviteCode.svelte";
  import Icon from "./Icon.svelte";
  import FleetMesh from "./FleetMesh.svelte";

  let { close, proceed, caption, finder }: {
    close: () => void;
    proceed: (id: string) => void;
    caption: string;
    finder?: FleetFinder;
  } = $props();

  type Page = "find" | "number" | "mesh";
  let page = $state<Page>(untrack(() => finder ? "find" : "number"));
  let selectedMesh = $state("");
  let heading: HTMLHeadingElement;
  const number = useSupportNumber(() => page === "number");
  const canConnect = $derived(!app.fleetNetworkId || app.myFleetRole === "owner" || app.myFleetRole === "manager");
  let dialog: HTMLDialogElement;
  let digits = $state("");
  let pending = $state(false);
  let error = $state("");
  let input = $state<HTMLInputElement>();
  let copied = $state(false);

  const grouped = (s: string) => s.replace(/(\d{3})(?=\d)/g, "$1 ");
  const count = (n: number) => n + (n === 1 ? " device" : " devices");
  const previous = new Set(app.direct.links.map(link => link.id));
  let target = $state(app.direct.requests.find(r => !r.inbound || r.accepting)?.number ?? "");
  const connected = $derived(app.direct.links.find(link => !previous.has(link.id) && link.number === target));
  const title = $derived(page === "find" ? "Find a fleet" : page === "mesh"
    ? selectedMesh ? "Fleets on this mesh" : "Turn on or join a mesh"
    : app.direct.requests.length || connected ? "Connect a fleet" : "Connect by number");

  onMount(() => {
    dialog.showModal();
    (input ?? heading).focus();
    return () => dialog.close();
  });

  async function show(next: Page) {
    if (pending) return;
    selectedMesh = error = "";
    copied = false;
    page = next;
    await tick();
    dialog.scrollTop = 0;
    (input ?? heading).focus();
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
    {#if finder && page !== "find"}
      <button class="round" aria-label="Back" disabled={pending} onclick={() => show(selectedMesh ? "mesh" : "find")}><Icon name="back"/></button>
    {/if}
    <h2 id="connect-title" tabindex="-1" bind:this={heading}>{title}</h2>
    <button class="round" onclick={() => dialog.close()} aria-label="Close"><Icon name="close" size={16}/></button>
  </header>
  {#if page === "find"}
    <button class="choice" onclick={() => show("number")}>
      <span class="symbol"><Icon name="keypad" size={26}/></span>
      <span><strong>Connect by number</strong><small>Use their nine-digit Connect Number to ask for a direct connection.</small></span>
      <Icon name="next"/>
    </button>
    <button class="choice mesh" onclick={() => show("mesh")}>
      <span class="symbol"><Icon name="mesh" size={26}/></span>
      <span><strong>Turn on or join a mesh</strong><small>Find fleets on a shared network. Use a saved mesh, a name or an invite.</small></span>
      <Icon name="next"/>
    </button>
    <small class="permissions"><Icon name="lock" size={15}/>Files and remote control still require permission.</small>
  {:else if page === "mesh" && finder}
    <FleetMesh {finder} {caption} bind:selected={selectedMesh}/>
  {:else if connected}
    <h3>Connected to {connected.remote.name}</h3>
    <p>You can chat and see each other in Devices. Choose what to share in Sharing.</p>
    {@const id = connected.id}
    <button class="btn primary" onclick={() => { dialog.close(); proceed(id); }}>{caption}</button>
  {:else}
    {#if !app.direct.requests.length}
      <p>Ask for the nine digits on their Home or Support screen. This won’t start a support session.</p>
      <form onsubmit={e => {
        e.preventDefault();
        if (canConnect && digits.length === 9 && digits !== number.raw) void act({ action: "invite", number: digits });
      }}>
        <div class="line">
          <label>Their Connect Number
            <input bind:this={input} inputmode="numeric" autocomplete="off" placeholder="000 000 000" disabled={pending}
              value={grouped(digits)} oninput={e => {
                digits = e.currentTarget.value.replace(/\D/g, "").slice(0,9);
                e.currentTarget.value = grouped(digits);
                error = "";
              }} />
          </label>
          <button class="btn primary" disabled={pending || !canConnect || digits.length !== 9 || digits === number.raw}>{pending ? "Sending…" : "Send request"}</button>
        </div>
        {#if digits && digits === number.raw}<small class="warn" role="alert">That’s your Connect Number. Enter theirs instead.</small>{/if}
      </form>
      {#if canConnect && !pending}
        <InviteCode scan="Scan Connect Number" accept={text=>{digits=connectDigits(text);error="";}}/>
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
      <small>{canConnect ? "If they accept, you’ll see each other in Chat and Devices." : "A fleet owner or manager needs to connect the fleets."}</small>
    {/if}
    {#if error || app.direct.notice}<p class="warn" role="status">{error || app.direct.notice}</p>{/if}
    {#each app.direct.requests as r (r.ticket)}
      <section class="invite">
        <div class="line">
          <div class="grow">
            <h3>{r.inbound ? r.preview.name + " wants to connect" : "Waiting for approval"}</h3>
            <small>{grouped(r.number)} · {r.inbound ? r.preview.device : "You’re showing " + count(r.preview.count)}
              {#if r.inbound} · {count(r.preview.count)}{/if}</small>
          </div>
          <div class="code">Compare codes <b>{grouped(r.code)}</b></div>
        </div>
        {#if r.inbound && !r.accepting}
          <small>{canConnect ? "Connecting makes both fleets visible in Chat and Devices. Files and remote control still require permission." : "A fleet owner or manager needs to approve this request."}</small>
        {/if}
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
  .line {align-items:flex-end}
  .my-number,input {width:100%;background:var(--bg);border:1px solid var(--line-strong);border-radius:11px;padding:.75em}
  .my-number {margin-bottom:1em;text-align:left}
  .my-number span {gap:6px;margin-left:auto;color:var(--ink)}
  .my-number b,.code b {color:var(--accent-ink);font-size:1.18em;white-space:nowrap;letter-spacing:.035em}
  .invite {border-top:1px solid var(--line-strong);padding-top:16px;display:grid;gap:12px}
  label,.grow {flex:1;min-width:min(100%,146px)}
  label {font-size:.88em;font-weight:600}
  input:focus-visible {outline:2px solid var(--accent-ink);outline-offset:1px}
  input {font:inherit;font-size:1.25em;letter-spacing:.08em;display:block;padding:10px 12px;margin-top:8px;color:inherit}
  form .btn {min-height:42px;justify-content:center}
  .warn,form + small:not(.divider) {margin-top:1em}
  .warn {color:#ffbc75}
  @media (max-width:430px) {
    form .btn {width:100%}
    .my-number b {order:1;width:100%;text-align:left}
    .choice {gap:.6em;padding:.8em}
    .symbol {width:2.4em;height:2.4em}
  }
</style>

<script lang="ts">
  import { app } from "../../store.svelte";
  import { clipboardWrite, sharingConnection } from "../../tauri";
  import { useSupportNumber } from "../../support-number.svelte";
  import { onMount } from "svelte";
  let { close, proceed, caption }: { close: () => void; proceed: (id: string) => void; caption: string } = $props();
  const number = useSupportNumber();
  const canConnect = $derived(!app.fleetNetworkId || app.myFleetRole === "owner" || app.myFleetRole === "manager");
  let dialog: HTMLDialogElement;
  let digits = $state("");
  let pending = $state(false);
  let error = $state("");
  let input = $state<HTMLInputElement>();

  const grouped = (s: string) => s.replace(/(\d{3})(?=\d)/g, "$1 ");
  const count = (n: number) => n + (n === 1 ? " device" : " devices");
  const previous = new Set(app.direct.links.map(link => link.id));
  let target = $state(app.direct.requests.find(r => !r.inbound || r.accepting)?.number ?? "");
  const connected = $derived(app.direct.links.find(link => !previous.has(link.id) && link.number === target));
  onMount(() => {
    dialog.showModal();
    if (!app.direct.requests.length) input?.focus();
    return () => dialog.close();
  });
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
    try { await clipboardWrite(number.raw); app.toast("ok","Number copied"); }
    catch { app.toast("warn","Couldn’t copy your number"); }
  }
</script>

<dialog bind:this={dialog} aria-labelledby="connect-title" aria-modal="true" onclose={close}>
  <header>
    <h2 id="connect-title">Connect a fleet</h2>
    <button class="btn small" onclick={() => dialog.close()} aria-label="Close">✕</button>
  </header>
  {#if connected}
    <h2>Connected to {connected.remote.name}</h2>
    <p>You can chat and see each other in Devices. Choose what to share in Sharing.</p>
    {@const id = connected.id}
    <button class="btn primary" onclick={() => { dialog.close(); proceed(id); }}>{caption}</button>
  {:else}
    <p>Use a number to reach a fleet outside your meshes. You’ll see each other in Chat and Devices. Sharing files or controls takes a separate step.</p>
    {#if number.formatted}
      <button class="btn my-number" title="Copy your number" onclick={copyNumber}>Your number <b>{number.formatted}</b> Copy</button>
    {:else if number.error}
      <button class="btn small" onclick={number.retry}>Retry number</button>
    {/if}
    {#snippet visibility()}
      {#if canConnect}
        <small>Use the same number as Support. This won’t start a support session.{#if !app.fleetNetworkId} This computer is a fleet of one.{/if}</small>
      {:else}
        <small>A fleet owner or manager needs to approve the connection.</small>
      {/if}
    {/snippet}
    {#if !app.direct.requests.length}
      <form class="invite" onsubmit={e => { e.preventDefault(); void act({ action: "invite", number: digits }); }}>
        <div class="line">
          <label>Their nine-digit number
            <input bind:this={input} inputmode="numeric" autocomplete="off" placeholder="000 000 000"
              value={grouped(digits)} oninput={e => {
                digits = e.currentTarget.value.replace(/\D/g, "").slice(0,9);
                e.currentTarget.value = grouped(digits);
              }} />
          </label>
          <button class="btn primary" disabled={pending || !canConnect || digits.length !== 9 || digits === number.raw}>{pending ? "Sending…" : "Send request"}</button>
        </div>
        {@render visibility()}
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
  {/if}
</dialog>

<style>
  dialog { color:var(--text,#efeff7); background:var(--panel,#13131f); width:min(480px,92vw); padding:22px; border:1px solid #403951; border-radius:19px; box-shadow:0 16px 100px #000a }
  dialog::backdrop {background:#050510aa}
  h2,p {margin:0}
  h2 {font-size:1.25em}
  header,.line,.my-number {display:flex;align-items:center;gap:12px;justify-content:space-between;flex-wrap:wrap}
  .line {align-items:flex-end}
  p,small {color:#c6c6d9;line-height:1.5}
  p,.invite,.my-number {margin:15px 0}
  .my-number {width:100%; padding:12px 15px;border-radius:12px}
  .my-number b,.code b {color:#ff75c2;font-size:1.2em;letter-spacing:.065em}
  .invite {border-top:1px solid #373549;padding-top:16px;display:grid;gap:12px}
  label,.grow {flex:1;min-width:145px}
  input {font-size:1.1em;letter-spacing:.08em;width:100%;display:block;padding:8px 10px;margin-top:6px;border:1px solid #4c425e;border-radius:7px;background:#0b0b15;color:inherit}
  .warn {color:#ffbc75}
</style>

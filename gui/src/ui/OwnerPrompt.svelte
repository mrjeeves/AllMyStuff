<script lang="ts">
  import OwnerDevicesMenu from "./OwnerDevicesMenu.svelte";
  import { untrack } from "svelte";
  import { desk, me, label, title, isOwner } from "../owner-desk.svelte";
  import { deviceLock } from "../device-lock.svelte";
  const r = $derived(desk.prompt);
  const codes = $derived(
    Object.keys(desk.rules?.keys ?? {}).filter((d) => desk.rules?.keys[d].code && isOwner(d)),
  );
  let pin = $state(""),
    digits = $state(""),
    device = $state(""),
    error = $state(""),
    busy = $state(false);
  let modal = $state<HTMLDialogElement>();
  $effect(() => {
    const current = r;
    if (deviceLock.locked || !current) {
      modal?.close();
      pin = digits = error = "";
      return;
    }
    if (modal && !modal.open) {
      modal.showModal();
    }
  });
  $effect(() => {
    void r;
    pin = digits = error = "";
    device = untrack(() => codes.find((d) => d !== me()) ?? codes[0] ?? "");
  });
  async function run(action: () => Promise<void>) {
    if (busy) return;
    busy = true;
    error = "";
    try {
      await action();
    } catch (e) {
      error = String(e).replace(/^Error: /, "");
    } finally {
      pin = digits = "";
      busy = false;
    }
  }
</script>

{#if r && !deviceLock.locked}
  {@const req = r}
  {@const code = req.c.mode === "code"}
  {@const localKey = desk.rules?.keys[me()]}
  {@const manager = req.local && req.c.mode === "manager" && !isOwner()}
  <dialog
    bind:this={modal}
    aria-label="Fleet approval"
    oncancel={(e) => {
      e.preventDefault();
      desk.prompt = undefined;
    }}
  >
    <form
      onsubmit={(e) => {
        e.preventDefault();
        void run(() =>
          code
            ? desk.sendCode(req, device, digits)
            : manager
              ? desk.confirmManager(req, pin)
              : desk.approve(req, pin),
        );
      }}
    >
      <h2>{title(req)}?</h2>
      <p>
        Requested by {label(req.peer)} · {req.peer.slice(-9)}<br />Device ending in {req.c.target.slice(-9)}
      </p>
      <OwnerDevicesMenu request={req} />
      {#if code}
        {#if codes.length}
          <label
            >Authenticator<select bind:value={device}
              >{#each codes as d}<option value={d}>{label(d)}</option>{/each}</select
            ></label
          >
          {#if device === me() && !desk.view.digits}
            <label
              >Owner PIN<input
                type="password"
                inputmode="numeric"
                autocomplete="off"
                bind:value={pin}
                maxlength="16"
              /></label
            >
            <button class="btn" type="button" disabled={busy} onclick={() => run(() => desk.show(pin))}
              >Show code</button
            >
          {:else}
            {#if device === me()}<strong
                >{desk.view.digits.slice(0, 3)} {desk.view.digits.slice(3)} · {desk.view.left}s</strong
              >
            {:else}<p>Open Security on {label(device)} and choose Show code.</p>{/if}
            <label
              >6-digit code<input
                inputmode="numeric"
                autocomplete="one-time-code"
                bind:value={digits}
                maxlength="6"
                required
              /></label
            >
          {/if}
        {:else}<p>No active owner authenticator. Review the rules in Security.</p>{/if}
      {:else if localKey || manager}
        <label
          >{manager ? "Manager PIN" : "Owner PIN"}<input
            type="password"
            inputmode="numeric"
            autocomplete="off"
            bind:value={pin}
            maxlength="16"
            required
          /></label
        >
      {/if}
      {#if error}<p role="alert">{error}</p>{/if}
      <div class="buttons">
        <button type="button" class="btn" disabled={busy} onclick={() => desk.dismiss(req)}
          >{req.local ? "Cancel" : "Decline"}</button
        >
        {#if !code && !manager && req.local && Object.keys(desk.rules?.keys ?? {}).some((k) => k !== me() && isOwner(k))}
          <button type="button" disabled={busy} class="btn" onclick={() => run(() => desk.sendRequest(req))}
            >Ask another owner</button
          >
        {/if}
        {#if code || localKey || manager}<button
            type="submit"
            class="btn primary"
            disabled={busy || (code ? digits.length !== 6 : !pin)}>{busy ? "Checking…" : "Approve"}</button
          >{/if}
      </div>
    </form>
  </dialog>
{/if}

<style>
  dialog {
    width: min(92vw, 28rem);
    color: var(--ink);
    background: var(--surface);
    border: 1px solid var(--line-strong);
    border-radius: 1.2rem;
    padding: 1.25rem;
  }
  dialog::backdrop {
    background: #03030bbd;
    backdrop-filter: blur(4px);
  }
  form,
  label {
    display: grid;
    gap: 0.8rem;
  }
  h2,
  p {
    margin: 0;
    overflow-wrap: anywhere;
  }
  h2 {
    font-size: 1.18rem;
  }
  p {
    color: var(--ink-soft);
    font-size: 0.88rem;
  }
  .buttons {
    display: flex;
    justify-content: flex-end;
    gap: 0.55rem;
    flex-wrap: wrap;
  }
  input,
  select {
    font: inherit;
    border: 1px solid var(--line-strong);
    border-radius: 0.6rem;
    color: inherit;
    background: var(--surface-2);
    padding: 0.7rem;
    min-width: 0;
  }
  [role="alert"] {
    color: var(--warn);
  }
</style>

<script lang="ts">
  import { onMount } from "svelte";
  import { app, canonicalNodeId } from "../store.svelte";
  import { meshNetworks, meshPeers, sessionSnapshot } from "../tauri";
  import { visibleFleets } from "../device-fleets";
  import type { NetworkSummary } from "../types";

  let { mode }: { mode: "once" | "always" | "start" } = $props();
  let dialog: HTMLDialogElement;
  let scanning = $state(true);
  let busy = $state(false);
  let error = $state("");
  let meshes = $state<NetworkSummary[]>([]);
  let fleets = $state<string[]>([]);
  const once = $derived(mode === "once");
  const persistent = $derived(mode === "always");

  async function scan() {
    scanning = true;
    error = "";
    try {
      const active = (await meshNetworks()).filter(n =>
        n.network_id && !app.isManagedCecMesh(n) && !app.isLocalClaimMesh(n) &&
        !app.isFleetMesh(n) && !app.isManagerMesh(n) && !n.network_id.startsWith("ams-direct-") && !n.network_id.startsWith("amsclaim-"));
      const lists = await Promise.all(active.map(n => meshPeers(n.config_id || n.network_id)));
      const snapshot = await sessionSnapshot();
      if (!snapshot?.ready) throw new Error("No current session");
      const visible = new Set(lists.flat().filter(p => p.status === "active" ||
        p.status === "shelved" || p.status === "sighted").map(p => canonicalNodeId(p.device_id)));
      if (snapshot.me) visible.delete(canonicalNodeId(snapshot.me));
      fleets = visibleFleets(visible, snapshot.peers ?? [], canonicalNodeId);
      meshes = active;
    } catch {
      error = "Couldn’t check the active meshes. Check your connection and try again.";
    } finally {
      scanning = false;
    }
  }

  function cancel() {
    if (!busy) app.publicReview = null;
  }
  async function approve() {
    if (busy || scanning || error || (once && !meshes.length)) return;
    busy = true;
    try {
      const applied = persistent
        ? await app.setPublicClaims(true)
        : await app.setLocalClaimable(true, once ? meshes.map(n => n.network_id) : undefined, true);
      if (applied) app.publicReview = null;
      else error = persistent
        ? "Couldn’t confirm the public claiming setting. Check Fleet settings before trying again."
        : "Couldn’t confirm the offer. Check that this device is still unclaimed and connected to a joined mesh.";
    } finally {
      busy = false;
    }
  }
  onMount(() => {
    // Native Escape cancels the dialog. Keep the same key from also
    // dismissing Settings or closing the drawer behind it.
    const containKey = (event: KeyboardEvent) => event.stopPropagation();
    dialog.addEventListener("keydown", containKey);
    dialog.showModal();
    void scan();
    return () => {
      dialog.removeEventListener("keydown", containKey);
      dialog.close();
    };
  });
</script>

<dialog bind:this={dialog} aria-labelledby="offer-heading" oncancel={(e) => { e.preventDefault(); cancel(); }}>
  <h2 id="offer-heading">{persistent ? "Keep public claiming on?" : "Offer this device on joined meshes?"}</h2>
  {#if scanning}
    <p role="status">Checking joined meshes…</p>
  {:else if error}
    <p role="alert">{error}</p>
  {:else}
    {#if fleets.length > 1}
      <div class="warning" role="alert">
        <strong>⚠ {fleets.length} fleets are visible</strong>
        <div>{fleets.join(" · ")}</div>
        Make sure you trust everyone on these meshes before you continue.
      </div>
    {:else if fleets.length}
      <p>Visible fleet · <strong>{fleets[0]}</strong></p>
    {/if}
    {#if meshes.length}
      <p>Joined meshes · <strong>{meshes.map(n => n.label || n.network_id).join(" · ")}</strong></p>
    {:else if once}
      <p>Join a mesh with your other device first. You can still use local claiming.</p>
    {/if}
    {#if once && meshes.length}
      <p>Anyone on these meshes, including someone who joins later, could claim this device and gain access to it.</p>
      <p>The offer ends after one claim or five minutes. You can stop it sooner. Your public claiming setting stays off.</p>
    {:else if !once}
      {#if persistent}
        <p>This also allows claims over meshes you join later. It stays on until you turn it off in Fleet settings.</p>
      {/if}
      <p>While this device is claimable, anyone on a joined mesh could claim it and gain access to it.</p>
    {/if}
  {/if}
  <footer>
    <button class="btn" disabled={busy} onclick={cancel}>Cancel</button>
    {#if error}
      <button class="btn" onclick={scan}>Try again</button>
    {:else if !scanning && (!once || meshes.length)}
      <button class="btn primary" disabled={busy} onclick={approve}>
        {busy ? "Applying…" : once ? "Offer for 5 minutes" : persistent ? "Enable public claiming" : "Make claimable"}
      </button>
    {/if}
  </footer>
</dialog>

<style>
  dialog {
    width: min(440px, calc(100% - 32px));
    box-sizing: border-box;
    margin: auto;
    padding: 22px;
    background: var(--surface);
    color: var(--ink);
    border: 1px solid var(--line-strong);
    border-radius: var(--r-lg);
    box-shadow: var(--shadow-lg);
    overflow-wrap: anywhere;
    line-height: 1.45;
  }
  dialog::backdrop { background: #03020ba8; }
  h2 { font-size: 18px; margin: 0 0 14px; }
  p { color: var(--ink-soft); margin: 9px 0; }
  strong { color: var(--ink); }
  .warning { padding: 12px; background: #ffa00012; border-radius: var(--r-md); }
  .warning strong { color: var(--warn); }
  .warning div { margin: 4px 0; color: var(--ink-soft); }
  footer { margin-top: 20px; display: flex; gap: 8px; flex-wrap: wrap; justify-content: flex-end; }
</style>

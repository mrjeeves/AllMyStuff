<script lang="ts">
  import { app } from "../store.svelte";
  import { isTauri } from "../tauri";

  let { id = "workspace-fleet-owner" }: { id?: string } = $props();
  let ownerName = $state("");
  let editingOwner = $state(false);
  let savingOwner = $state(false);
  let ownerError = $state("");
  const startingFleet = $derived(!app.inFleet);
  const canEditOwner = $derived(startingFleet || app.isFleetOwner);
  const namePending = $derived(ownerName.trim() !== app.fleetName);
  const nodeReady = $derived(!isTauri() || app.backendConnected);

  $effect(() => {
    const liveName = app.fleetName;
    if (!editingOwner) ownerName = liveName;
  });

  async function saveOwnerName(event: SubmitEvent) {
    event.preventDefault();
    const name = ownerName.trim();
    if (!nodeReady || !canEditOwner || savingOwner || !name || !namePending) return;
    savingOwner = true;
    ownerError = "";
    try {
      if (startingFleet) {
        await app.startFleet(name);
      } else if (await app.setFleetName(name)) {
        await app.loadOwnedFleet();
      } else {
        return;
      }
      editingOwner = false;
    } catch (error) {
      ownerError = error instanceof Error ? error.message : String(error);
    } finally {
      savingOwner = false;
    }
  }
</script>

  <div class="card owner-card">
    {#if canEditOwner}
      <form class="owner-row" onsubmit={saveOwnerName}>
        <label for={id}>Fleet Owner Name</label>
        <input id={id} type="text" placeholder="Enter your name"
          maxlength="120" autocomplete="name" bind:value={ownerName}
          aria-describedby={startingFleet ? id + "-hint" : undefined}
          oninput={() => { editingOwner = true; ownerError = ""; }}
          disabled={savingOwner || !!app.browserFleetStatus.progress} />
        {#if startingFleet || namePending || savingOwner}
          <button class="btn small primary" type="submit"
            disabled={!nodeReady || !!app.browserFleetStatus.progress || savingOwner || !ownerName.trim() || !namePending}>
            {savingOwner ? "Saving…" : startingFleet ? "Start fleet" : "Save"}
          </button>
        {/if}
      </form>
      {#if startingFleet}
        <p id={id + "-hint"}>{app.browserWorkspace
          ? "This browser will own the fleet. Clearing site data removes its owner identity."
          : "Start a private fleet with just this device. You can claim your other devices afterward."}</p>
      {/if}
      {#if ownerError}<p class="owner-error" role="alert">{ownerError}</p>{/if}
    {:else}
      <div class="owner-row"><strong>Fleet Owner Name</strong><span>{app.fleetName || "Unnamed owner"}</span></div>
      <p>Fleet owners can edit this name.</p>
    {/if}
  </div>

<style>
  p { margin: 0; }
  p { color: var(--ink-soft); font-size: calc(0.8 * var(--ui-font-unit, 1rem)); line-height: 1.45; overflow-wrap: anywhere; }
  .card { display: grid; gap: 0.45rem; padding: 0.6rem; border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--bg); font-size: calc(0.83 * var(--ui-font-unit, 1rem)); overflow-wrap: anywhere; }
  .owner-row { display: flex; flex-wrap: wrap; align-items: center; gap: 0.4rem 0.7rem; }
  .owner-row label { font-weight: 650; }
  .owner-row input {
    flex: 1 1 9rem; min-width: 0; max-width: 17rem; color: var(--ink);
    background: transparent; border: 1px solid transparent; border-bottom: 1px dashed var(--line-strong);
    border-radius: 0; padding: 0.3rem 0.4rem;
  }
  .owner-row input::placeholder { color: var(--ink-soft); font-style: italic; }
  .owner-row input:hover, .owner-row input:focus {
    background: var(--surface-2); border-bottom-color: var(--accent-ink);
  }
  .owner-row span { color: var(--ink-soft); }
  .owner-card .owner-error { color: var(--danger); }
</style>

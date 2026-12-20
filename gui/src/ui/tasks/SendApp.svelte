<script lang="ts">
  import { app } from "../../store.svelte";
  import { inbox } from "../../chat.svelte";
  import { address } from "../../chat";
  import Icon from "./Icon.svelte";
  let { message, thread = "", sent }: { message: string; thread?: string; sent?: () => void } = $props();
  let choice = $state(""),
    busy = $state(false),
    error = $state("");
  const rows = $derived(
    inbox.threads.filter(
      (t) => !t.inactive && (!t.unavailable || t.viaFleet) && inbox.prefs[t.key]?.block !== "1"
    )
  );
  const recipient = $derived(rows.find((t) => t.key === (thread || choice)));
  async function send() {
    if (!recipient || busy || !message) return;
    const row = recipient;
    busy = true;
    error = "";
    try {
      await inbox.send(address(row), message);
      app.toast("ok", "Sent to " + row.title);
      sent?.();
      app.openTask("rooms", undefined, row.key);
    } catch (e) {
      error = String(e);
    } finally {
      busy = false;
    }
  }
</script>

<div class="send-app">
  {#if thread}
    <span>{recipient?.title ?? "Chat unavailable"}</span>
  {:else}
    <select aria-label="Choose a chat" bind:value={choice} disabled={busy}>
      <option value="">Choose a chat</option>
      {#each rows as row}
        <option value={row.key}>{row.title}{row.hint ? " · " + row.hint : ""}</option>
      {/each}
    </select>
  {/if}
  <button class="btn primary" disabled={busy || !recipient || !message} onclick={send}
    ><Icon name="rooms" size={16} />Send to Chat</button
  >
</div>
{#if error}<p role="alert">{error}</p>{/if}

<style>
  .send-app {
    display: flex;
    align-items: center;
    gap: 0.6em;
    flex-wrap: wrap;
    margin: 0.85em 0;
  }
  select,
  span {
    min-width: 0;
    flex: 1 1 12em;
    overflow-wrap: anywhere;
  }
  select {
    padding: 0.62em;
    background: var(--bg);
    border: 1px solid var(--line-strong);
    color: var(--ink);
    border-radius: 0.6em;
    font: inherit;
  }
</style>

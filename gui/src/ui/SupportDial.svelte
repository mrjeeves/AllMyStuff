<script lang="ts">
  import { app } from "../store.svelte";
</script>

<form aria-label="Connect to a device by support number" onsubmit={(event) => {
  event.preventDefault();
  void app.dialCec();
}}>
  <input type="text" inputmode="numeric" autocomplete="off" spellcheck="false"
    placeholder="Support number" aria-label="Support number" bind:value={app.cecNumberDraft} />
  <button type="submit" class="btn primary"
    disabled={app.cecDialing || !app.cecNumberDraft.trim() || !app.cecAgentName.trim()}>
    {app.cecDialing ? "Connecting…" : "Connect"}
  </button>
</form>

<style>
  form { display: flex; flex-wrap: wrap; gap: 0.4rem; }
  input {
    flex: 1; width: 100%; min-width: 7rem; padding: 0.48rem 0.55rem;
    border: 1px solid var(--line-strong); border-radius: var(--r-sm); background: var(--bg);
    color: var(--ink); font: inherit; font-size: 0.82rem; font-variant-numeric: tabular-nums;
  }
  input:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
  button { font-size: 0.8rem; }
</style>

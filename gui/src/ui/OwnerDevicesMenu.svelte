<script lang="ts">
  import { app } from "../store.svelte";
  import { desk, label } from "../owner-desk.svelte";
  let { request: r }: { request: (typeof desk.queue)[number] } = $props();
  function manage(device: string) {
    if (desk.prompt === r) desk.prompt = undefined;
    app.focusNode(device);
  }
</script>

<details>
  <summary>Manage devices</summary>
  {#each [...new Set([r.peer, r.c.target])] as id (id)}
    <button type="button" class="btn small" onclick={() => manage(id)}>
      <span
        >{id === r.peer
          ? r.peer === r.c.target
            ? "Requester and target"
            : "Requested by"
          : "Affected device"} · {label(id)}</span
      >
      <small>{id}</small>
    </button>
  {/each}
</details>

<style>
  summary {
    cursor: pointer;
    color: var(--accent-ink);
    font-size: 0.87rem;
  }
  button.btn {
    display: grid;
    justify-items: start;
    max-width: 100%;
    margin-top: 0.55rem;
    border-radius: 0.7rem;
    white-space: normal;
    text-align: left;
    overflow-wrap: anywhere;
  }
  small {
    color: var(--ink-soft);
  }
</style>

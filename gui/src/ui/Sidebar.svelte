<script lang="ts">
  import { app } from "../store.svelte";
  import { pages } from "../task-navigation";
  import Icon from "./tasks/Icon.svelte";

  let { storageNotice }: { storageNotice?: string } = $props();
  const siteCount = $derived(app.sitesByMachine.reduce((n, group) => n + group.sites.length, 0));
  const links = ["files", "sites", "support"] as const;
</script>

<nav aria-label="Device shortcuts">
  {#each links as page}
    <button aria-label={pages[page]} title={page === "files" && storageNotice ? storageNotice : pages[page]}
      onclick={() => app.openTask(page)}>
      <Icon name={page} size={20} />
      {#if page === "files" && storageNotice}<span class="attention" aria-label={storageNotice}></span>{/if}
      {#if page === "sites" && siteCount}<span>{siteCount}</span>{/if}
    </button>
  {/each}
  <button aria-label="Devices" title="Devices" aria-current="page" onclick={() => app.openDevices()}>
    <Icon name="remote" size={20} />
  </button>
</nav>

<style>
  nav { display:flex; flex-direction:column; gap:.35rem; padding:.6rem .35rem; overflow:auto;
    background:var(--surface); border-right:1px solid var(--line); flex:none; }
  button { display:grid; place-items:center; position:relative; padding:0; width:2.25rem; height:2.25rem;
    flex:none; background:transparent; border:0; border-radius:var(--r-md); color:var(--ink-soft); }
  button:hover { color:var(--ink); background:var(--surface-2); }
  button[aria-current] { color:var(--accent-ink); background:var(--accent-soft); }
  span { position:absolute; top:0; right:0; background:var(--accent); color:white; font-size:.65rem;
    padding:0 .22rem; border-radius:1rem; font-weight:700; }
  .attention { width:.55rem; height:.55rem; background:var(--warn); }
</style>

<script lang="ts">
  import { untrack } from "svelte";
  import { app } from "../store.svelte";
  import { siteIcon, type ListeningService, type MeshNode } from "../types";

  let { node }: { node: MeshNode } = $props();
  let exposeNames = $state<Record<string, string>>({});
  const deviceSites = $derived(app.deviceServices(node.id));
  function exposeNameFor(svc: ListeningService) {
    return exposeNames[svc.id] ?? (app.deviceExposeName(node.id, svc.id) || app.defaultSiteName(svc));
  }

  const id = $derived(node.id);
  const online = $derived(node.online);
  $effect(() => {
    const target = id;
    exposeNames = {};
    if (app.browserWorkspace && online) untrack(() => app.ensureDeviceSites(target));
  });
</script>

{#if deviceSites.length === 0}
  <p class="sites-empty">
    {app.isMe(node.id)
      ? "No listening services found."
      : "No services reported: it may be offline or older."}
  </p>
{:else}
  <ul class="dsites">
    {#each deviceSites as svc (svc.id)}
      {@const exposed = app.deviceIsExposed(node.id, svc.id)}
      <li class="dsite" class:lit={exposed}>
        <span class="ds-icon" aria-hidden="true">{siteIcon(svc.scheme)}</span>
        <div class="ds-main">
          <div class="ds-name">{svc.name}<span class="ds-port">:{svc.port}</span></div>
          <div class="ds-sub">
            {#if svc.loopback}<span class="tag">local-only</span>{/if}
            {#if svc.process}{svc.process}{/if}
          </div>
        </div>
        <div class="ds-controls">
          <input
            class="ds-in"
            placeholder={app.defaultSiteName(svc)}
            value={exposeNameFor(svc)}
            title="Name your fleet sees this site under"
            oninput={(e) => (exposeNames[svc.id] = (e.currentTarget as HTMLInputElement).value)}
            onkeydown={(e) => {
              if (e.key === "Enter" && exposed) app.exposeOnDevice(node.id, svc.id, exposeNameFor(svc));
            }}
            onblur={() => exposed && app.exposeOnDevice(node.id, svc.id, exposeNameFor(svc))}
          />
          {#if exposed}
            <button class="btn small ghost" onclick={() => app.unexposeOnDevice(node.id, svc.id)}>Stop</button>
          {:else}
            <button class="btn small primary" onclick={() => app.exposeOnDevice(node.id, svc.id, exposeNameFor(svc))}>Expose</button>
          {/if}
        </div>
      </li>
    {/each}
  </ul>
{/if}

<style>
  .sites-empty {
    font-size: calc(0.78 * var(--ui-font-unit, 1rem));
    color: var(--ink-faint);
    margin: 0.3rem 0 0;
  }
  .dsites {
    list-style: none;
    margin: 0.3rem 0 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
  }
  .dsite {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.4rem;
    background: var(--surface-2);
    border-radius: var(--r-sm);
    padding: 0.4rem 0.45rem;
  }
  .dsite.lit {
    box-shadow: inset 0 0 0 1px var(--accent);
  }
  .ds-icon {
    font-size: calc(0.95 * var(--ui-font-unit, 1rem));
    flex-shrink: 0;
  }
  .ds-main {
    flex: 1;
    min-width: 6rem;
  }
  .ds-name {
    font-size: calc(0.82 * var(--ui-font-unit, 1rem));
    font-weight: 600;
  }
  .ds-port {
    color: var(--ink-faint);
    font-weight: 500;
    margin-left: 0.2rem;
    font-family: var(--mono);
    font-size: calc(0.76 * var(--ui-font-unit, 1rem));
  }
  .ds-sub {
    font-size: calc(0.68 * var(--ui-font-unit, 1rem));
    color: var(--ink-faint);
    display: flex;
    align-items: center;
    gap: 0.3rem;
  }
  .ds-controls {
    display: flex;
    align-items: center;
    gap: 0.35rem;
    flex: 1 1 100%;
  }
  .ds-in {
    flex: 1;
    min-width: 4rem;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-sm);
    padding: 0.25rem 0.4rem;
    font-size: calc(0.74 * var(--ui-font-unit, 1rem));
    font-family: inherit;
    background: var(--surface);
    color: var(--ink);
  }
  .tag {
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: var(--r-pill);
    padding: 0 0.32rem;
    font-size: calc(0.62 * var(--ui-font-unit, 1rem));
    font-weight: 700;
    color: var(--ink-faint);
  }

</style>

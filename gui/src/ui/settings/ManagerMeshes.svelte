<script lang="ts">
  import { onMount } from "svelte";
  import { SvelteMap } from "svelte/reactivity";
  import { app } from "../../store.svelte";
  import { fleetManagement, meshPeers, onMeshEvent } from "../../tauri";
  import { fleetLabel, type Link } from "../../claim-destinations";
  import { bridgeNetwork, connectedBridgePeer } from "../../bridge-readiness";
  import { canonicalNodeId } from "../../device-presence";
  import FleetOption from "./FleetOption.svelte";
  import ManagerBridge from "./ManagerBridge.svelte";

  let busy = $state(false);
  let error = $state("");
  let links = $state.raw<{grants: Link[]; destinations: Link[]}>({grants: [], destinations: []});
  const rows = $derived([...links.grants, ...links.destinations].map(link => ({link, network: bridgeNetwork(link)})));
  const status = new SvelteMap<string, "Online" | "Offline" | "Unavailable">();
  const total = $derived(rows.filter(({link}) => link.bridge !== "deleted").length);
  const online = $derived(rows.filter(({network}) => network && status.get(network) === "Online").length);
  const unknown = $derived(rows.some(({network}) => network && (!status.has(network) || status.get(network) === "Unavailable")));

  // Read local daemon state once, then follow peer events on the exact
  // bridge. An event received during the initial read takes precedence.
  async function refresh(edit?: Record<string, unknown>) {
    if (busy) return;
    busy = true;
    error = "";
    try {
      if (edit) await fleetManagement({kind:"settings", gateway:app.localId, edit});
      links = await fleetManagement<typeof links>({kind:"bridges"});
      if (edit) void app.refreshNetworks();
      status.clear();
      await Promise.all(rows.map(async ({link, network}) => {
        if (!network) return;
        try {
          const peers = await meshPeers(network);
          if (!status.has(network)) status.set(network, connectedBridgePeer(link, peers) ? "Online" : "Offline");
        } catch {
          if (!status.has(network)) status.set(network, "Unavailable");
        }
      }));
    } catch (e) { error = String(e); }
    finally { busy = false; }
  }

  onMount(() => {
    const unsubscribe = onMeshEvent(event => {
      if (event.event_kind !== "peer" || typeof event.device_id !== "string") return;
      if (event.kind !== "approved" && event.kind !== "dropped") return;
      const row = rows.find(r => r.network && r.network === event.network_id);
      if (row?.network && canonicalNodeId(event.device_id) === row.link.contact.peer) {
        status.set(row.network, event.kind === "approved" ? "Online" : "Offline");
      }
    });
    void refresh();
    return () => { void unsubscribe.then(stop => stop()); };
  });
</script>

{#if rows.length || error}
  <section aria-label="Fleet manager bridges">
    <FleetOption icon="mesh" title="Fleet manager bridges">
      {#snippet description()}
        {#if error}
          <span class="error">Couldn’t refresh bridges</span>
        {:else}
          <span class="count" class:live={online > 0}>
            <i></i>{online} / {total} online{unknown ? busy ? " · Checking…" : " · Some unavailable" : ""}
          </span>
        {/if}
      {/snippet}
      <p>Pausing a bridge keeps other routes open. To end access, remove the grant in
        <button onclick={() => app.openSettings("fleet", "managers")}>Fleet settings</button>.</p>
      {#each rows as {link, network} (link.id)}
        {@const state = link.moving ? "Moving" : link.bridge === "deleted" ? "Removed"
          : link.bridge === "off" ? "Paused" : network && status.get(network) || "Checking…"}
        <article>
          <header>
            <strong>{fleetLabel(link.contact.name)}</strong>
            <span class:live={state === "Online"}>{state}</span>
          </header>
          <small>{links.grants.includes(link) ? "Manages us" : "We manage"} · {link.contact.fleet.slice(0,8)}</small>
          {#if link.moving}
            <p>An owner can finish the move in <button onclick={() => app.openSettings("fleet", "managers")}>Fleet settings</button>.</p>
          {:else}
            <ManagerBridge {link} {busy} change={refresh}/>
          {/if}
        </article>
      {/each}
      {#if error}<p role="alert" class="error">{error} <button disabled={busy} onclick={() => refresh()}>Retry</button></p>{/if}
    </FleetOption>
  </section>
{/if}

<style>
  section { background:var(--surface); border:1px solid var(--line-strong); border-radius:1.1em; min-width:0; overflow:clip; }
  .count { display:inline-flex; align-items:center; gap:.55em; font-variant-numeric:tabular-nums; }
  i { width:.5em; height:.5em; border-radius:50%; background:currentColor; }
  .live { color:var(--ok); }
  header { display:flex; gap:.55em; justify-content:space-between; flex-wrap:wrap; overflow-wrap:anywhere; }
  p,small,header span { color:var(--ink-soft); line-height:1.45; }
  p { font-size:.92em; margin:0; }
  button { background:none; border:none; font:inherit; color:var(--accent-ink); cursor:pointer; padding:0; text-decoration:underline; }
  article { margin-top:.85em; padding:.85em; border:1px solid var(--line); background:var(--bg); border-radius:.8em; }
  .error { color:var(--warn); }
</style>

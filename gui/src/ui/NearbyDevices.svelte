<script lang="ts">
  import { app } from "../store.svelte";
  import { PUBLIC_VENUE_ID } from "../venues";
  import { nearbyDirectory } from "../nearby-directory";
  import { formatConnectNumber } from "../connect-number";
  import { useSupportNumber } from "../support-number.svelte";
  import Icon from "./tasks/Icon.svelte";

  let { pick, disabled = false }: {
    pick: (number: string) => void; disabled?: boolean;
  } = $props();
  const enabled = $derived(app.backendConnected && app.isVenueActive(PUBLIC_VENUE_ID));
  const mine = useSupportNumber(() => enabled);
  let candidates = $state.raw<{ id: string; number: string }[]>([]);
  $effect(() => {
    candidates = [];
    // A browser with requests paused must not open a discovery socket.
    if (!enabled || (app.browserWorkspace && !app.browserReceivingSupport.online)) return undefined;
    return nearbyDirectory.subscribe(rows => candidates = rows);
  });
  const devices = $derived(candidates.filter(({ id, number }) =>
    !app.isMe(id) && number !== mine.raw && !app.isFleetMember(id) && !app.machineByAnyId(id) &&
    candidates.filter(item => item.number === number).length === 1));
</script>

{#if devices.length}
  <section aria-label="Possibly nearby">
    <div><Icon name="devices" size={16}/><strong>Possibly nearby</strong><small>Check the number on the other device</small></div>
    <div class="numbers" title="These devices may share your internet connection.">
      {#each devices as device (device.id)}
        <button type="button" disabled={disabled || !app.canClaimDevice}
          onclick={() => pick(device.number)}>
          <Icon name="claim" size={16}/>{formatConnectNumber(device.number)}
        </button>
      {/each}
    </div>
  </section>
{/if}

<style>
  section {min-width:0; padding:.6rem .85rem; border-top:1px solid var(--line)}
  div, button {display:flex; align-items:center; gap:.45rem}
  div {flex-wrap:wrap; font-size:.91em; row-gap:.15rem}
  small {color:var(--ink-soft)}
  .numbers {margin-top:.4rem; flex-wrap:nowrap; overflow-x:auto; padding:.12rem; overscroll-behavior-x:contain}
  button {flex:none; border:1px solid var(--line); border-radius:2rem; color:inherit; background:var(--panel);
    font:inherit; font-variant-numeric:tabular-nums; padding:.55rem .85rem; min-height:2.45rem;cursor:pointer}
  button:disabled {cursor:default}
  button :global(svg) {color:var(--accent-ink)}
  button:enabled:hover {border-color:var(--accent-ink); color:var(--accent-ink)}
</style>

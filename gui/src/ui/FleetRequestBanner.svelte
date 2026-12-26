<script lang="ts">
  import { app } from "../store.svelte";
  import ConnectFleet from "./tasks/ConnectFleet.svelte";
  import Icon from "./tasks/Icon.svelte";

  let reviewing = $state(false);
  let dismissed = $state<string[]>([]);
  const incoming = $derived(app.direct.requests.filter(r => r.inbound && !r.accepting));
  const request = $derived(incoming.find(r => !dismissed.includes(r.ticket)));

  function later() {
    dismissed = incoming.map(r => r.ticket);
    reviewing = false;
  }
</script>

{#if reviewing}
  <ConnectFleet caption="Done" close={later} proceed={later} reviewOnly />
{:else if request}
  <aside aria-label="Fleet connection" class="fleet-request">
    <Icon name="mesh" size={22} />
    <span role="status">
      {#if incoming.length > 1}{incoming.length} fleet connection requests
      {:else}<bdi>{request.preview.name || "Another fleet"}</bdi> wants to connect{/if}
    </span>
    <button class="btn primary small" aria-label="Review connection request" aria-haspopup="dialog"
      onclick={() => reviewing = true}>Review</button>
    <button class="later" title="Review later in Chat or Sharing" aria-label="Review later in Chat or Sharing"
      onclick={later}><Icon name="close" size={16}/></button>
  </aside>
{/if}

<style>
  .fleet-request {
    position:fixed; inset:calc(env(safe-area-inset-top,0px) + 3.6rem) 0 auto; margin:auto;
    z-index:90; display:flex; align-items:center; gap:.7em; padding:.75em;
    width:min(29rem,calc(100% - 1.5rem)); box-sizing:border-box; border-radius:1.15em;
    border:1px solid var(--line-strong); background:var(--surface); box-shadow:0 10px 36px #0007;
  }
  :global(body:has(dialog[open] #connect-title)) .fleet-request {display:none}
  span {flex:1;overflow-wrap:anywhere;display:-webkit-box;line-clamp:2;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
  .later {display:grid;place-items:center;width:2.3em;height:2.3em;border:none;border-radius:50%;color:var(--ink-soft);background:var(--bg)}
</style>

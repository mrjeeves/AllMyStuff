<script lang="ts">
  import { untrack, type Snippet } from "svelte";
  import { useSupportNumber } from "../../support-number.svelte";
  import YourConnectNumber from "../YourConnectNumber.svelte";
  import { app } from "../../store.svelte";
  import Icon from "./Icon.svelte";
  import { displayName } from "../../types";
  import FleetMesh from "./FleetMesh.svelte";
  import ComputerSteps from "./ComputerSteps.svelte";
  import RemoteClaimForm from "../settings/RemoteClaimForm.svelte";

  let { review, canReview = !app.nearbyClaimBlockReason, compact = false, showNumber = true, onclaimed, beforeList, afterList, refreshMeshes = true, digits = $bindable("") }: {
    digits?: string;
    review: (id: string) => void;
    canReview?: boolean;
    compact?: boolean;
    showNumber?: boolean;
    onclaimed?: () => void;
    beforeList?: Snippet;
    afterList?: Snippet;
    refreshMeshes?: boolean;
  } = $props();
  const number = useSupportNumber(() => !compact);
  const nearby = $derived(app.nearbyClaimables);
  const local = $derived(!app.browserWorkspace && app.discoveryMeshes.some(mesh => mesh.local && mesh.on));
  const shared = $derived(app.canRequestLocalClaim ? [] : app.discoveryMeshes.filter(mesh => !mesh.local && mesh.on));

  $effect(() => {
    if (!compact && refreshMeshes && app.backendConnected) untrack(() => void app.refreshNetworkLists());
  });
</script>

{#if !compact}
{#if showNumber}<div class="your-number"><YourConnectNumber {number} qr/></div>{/if}
{#each app.incomingClaims as ticket (ticket.id)}
  <button class="choice" onclick={() => app.claimReview = ticket.id}>
    <span class="symbol"><Icon name="claim" size={20}/></span>
    <span><strong>{ticket.label || ticket.device.slice(0,12)}</strong><small>Requested by {app.deviceLabel(ticket.requester) || ticket.requester.slice(0,12)}</small></span>
    <b>Review <Icon name="next" size={14}/></b>
  </button>
{/each}
{#if app.outgoingClaim}
  <p role="status">Waiting for {app.deviceLabel(app.outgoingClaim.approver) || "the selected approver"} to approve {app.outgoingClaim.label || "this device"}. Requests expire in five minutes.</p>
{:else if app.canRequestLocalClaim}
  <p>Ask a fleet owner or manager to approve a device on this local network. Keep both devices online until they join.</p>
{/if}
{/if}
{#if !compact && (nearby.length || local || shared.length || app.canRequestLocalClaim)}
<div class="discovery" class:found={nearby.length > 0} role="status">
  <span class="signal" class:looking={!nearby.length && (local || shared.length > 0)}>
    <Icon name={nearby.length ? "claim" : "search"} size={22}/>
  </span>
  <div>
    <strong>
      {#if nearby.length}
        Ready to claim
      {:else if local || shared.length}
        Looking for devices to <span class="ending">claim<span class="dots" aria-hidden="true">...</span></span>
      {:else}
        {app.canRequestLocalClaim ? "Turn on Local discovery" : "Use a Connect Number or a mesh"}
      {/if}
    </strong>
    {#if !nearby.length && (local || shared.length)}
      <small>{[...(local ? ["Local network"] : []), ...shared.map(mesh => mesh.label)].join(" · ")}</small>
    {/if}
  </div>
</div>
{/if}
{#if !compact}{@render beforeList?.()}{/if}
{#snippet choices()}
{#each nearby as device (device.id)}
  <button class="choice" disabled={!canReview || app.isSendingClaim(device.id)} onclick={() => review(device.id)}>
    <span class="symbol"><Icon name="remote" size={20}/></span>
    <span><strong>{displayName(device)}</strong><small>{device.id.slice(0, 12)}…</small></span>
    <b>{app.isSendingClaim(device.id) ? "Sending…" : "Review"} <Icon name="next" size={14}/></b>
  </button>
{/each}
{/snippet}
{#if compact && nearby.length}
  <section class="ready-claims" aria-label="Ready to claim">
    <h3><Icon name="claim" size={17}/> Ready to claim <span>{nearby.length}</span></h3>
    <div class="claim-list">{@render choices()}</div>
  </section>
{:else}
  {@render choices()}
{/if}
{#if !compact}
{#if !app.canRequestLocalClaim}
  <RemoteClaimForm yours={number.raw} {onclaimed} solo={afterList} bind:digits>
    {#snippet setup()}<ComputerSteps browser={!!app.browserWorkspace} />{/snippet}
    {#snippet mesh()}
      <FleetMesh />
      <details>
        <summary>Offer the other device</summary>
        <p>On that device, choose <b>Settings → Fleet → Offer on joined meshes</b>. Anyone on those meshes can claim it for five minutes or until claimed.</p>
      </details>
    {/snippet}
  </RemoteClaimForm>
{:else}
  <p>Choose <strong>Make claimable</strong> on the nearby device.</p>
{/if}
{/if}

<style>
  .your-number {margin-bottom:.85em}
  .ending { white-space:nowrap; }
  /* Discovery may stay open for hours. Let the intro settle on the full
     ellipsis without asking the GPU to composite a ring on every frame. */
  .dots { display:inline-block; }
  @media (prefers-reduced-motion: no-preference) {
    .dots { animation:waiting 2.4s step-end 2; }
  }
  @keyframes waiting {
    0% { clip-path:inset(0 66.667% 0 0); }
    33.333% { clip-path:inset(0 33.333% 0 0); }
    66.667%, 100% { clip-path:inset(0); }
  }
  .discovery {display:flex;align-items:center;gap:.7em;margin:0 0 .9em;color:var(--ink-soft);font-size:.85em;overflow-wrap:anywhere}
  .discovery > div {display:flex;align-items:center;flex-wrap:wrap;gap:.2em .8em}
  .ready-claims { padding:.8em; border-radius:1em; border:1px solid color-mix(in srgb,var(--accent) 40%,var(--line));
    background:linear-gradient(115deg,var(--accent-soft),var(--surface)); }
  .ready-claims h3 { display:flex; align-items:center; gap:.45em; font-size:1em; margin:0; }
  .ready-claims h3 :global(svg) { color:var(--accent-ink); }
  .ready-claims h3 span { margin-left:auto; font-size:.92em; color:var(--ink-soft); }
  .claim-list { max-height:max(8em,32dvh); overflow:auto; scrollbar-width:thin; }
  .claim-list button.choice { margin-top:.55em; padding:.65em; gap:.55em; background:var(--bg); }
  .signal { flex:none; display:grid; place-items:center; width:2em; height:2em; border-radius:50%;
    color:var(--accent-ink); background:var(--surface); position:relative; }
  .found .signal { color:var(--ok); }
  @media (prefers-reduced-motion: no-preference) {
    .signal.looking::after { content:""; position:absolute; inset:0; border-radius:50%; border:1px solid currentColor;
      opacity:0; animation:searching 2.4s ease-out 2; }
  }
  @keyframes searching { from { opacity:.7; } to { opacity:0; transform:scale(1.55); } }
  h3 { font-size:1em; margin:1.3em 0 .4em; }
  details { margin-top:.8em; font-size:.92em; border-top:1px solid var(--line); }
  summary { color:var(--accent-ink); cursor:pointer; font-weight:600; padding:1em 0 .25em; }
  details[open] summary { padding-bottom:1em; }
  summary:hover { color:var(--ink); }
  .choice,.symbol,b { display:flex; align-items:center; }
  .choice b { color:var(--accent-ink); gap:.35em; font-size:.94em; flex:none; }
  p,small { color:var(--ink-soft); line-height:1.5; }
  p { margin:.55em 0 0; }
  strong { color:var(--ink); }
  button { font:inherit; cursor:pointer; }
  button:disabled { opacity:.55; cursor:default; }
  .choice { gap:.9em; border:1px solid var(--line); border-radius:1em; color:var(--ink-soft); text-align:left;
    width:100%; padding:1em; background:var(--surface-2); margin-top:1em; }
  .choice:not(:disabled):hover,.choice:focus-visible { border-color:var(--accent); background:var(--accent-soft); }
  .choice span:nth-child(2) { flex:1; min-width:0; overflow-wrap:anywhere; }
  small { display:block; font-size:.9em; margin-top:.2em; }
  .symbol { flex:none; width:2.65em; height:2.65em; justify-content:center; color:var(--accent-ink); background:var(--accent-soft); border-radius:.85em; }
</style>

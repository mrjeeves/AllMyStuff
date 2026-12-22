<script lang="ts">
  import { untrack, type Snippet } from "svelte";
  import { app } from "../../store.svelte";
  import Icon from "./Icon.svelte";
  import { displayName } from "../../types";
  import FleetMesh from "./FleetMesh.svelte";
  import ComputerSteps from "./ComputerSteps.svelte";
  import BrowserLan from "../settings/BrowserLan.svelte";
  import RemoteClaimForm from "../settings/RemoteClaimForm.svelte";

  let { review, canReview = !app.nearbyClaimBlockReason, offersOnly = false, stepsOpen = false, onclaimed, beforeList, afterList, refreshMeshes = true }: {
    review: (id: string) => void;
    canReview?: boolean;
    offersOnly?: boolean;
    stepsOpen?: boolean;
    onclaimed?: () => void;
    beforeList?: Snippet;
    afterList?: Snippet;
    refreshMeshes?: boolean;
  } = $props();
  const nearby = $derived(app.nearbyClaimables);
  let remote = $state(false);
  let help = $state(false);
  const local = $derived(!app.browserWorkspace && app.discoveryMeshes.some(mesh => mesh.local && mesh.on));
  const shared = $derived(app.canRequestLocalClaim ? [] : app.discoveryMeshes.filter(mesh => !mesh.local && mesh.on));

  $effect(() => {
    if (!offersOnly && refreshMeshes && app.backendConnected) untrack(() => void app.refreshNetworkLists());
  });
</script>

{#if !offersOnly}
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
        {app.canRequestLocalClaim ? "Turn on Local discovery" : "Choose a mesh or use an ID"}
      {/if}
    </strong>
    {#if nearby.length}
      <small>Review the device name before you claim it.</small>
    {:else if local || shared.length}
      <small>{[...(local ? ["Local network"] : []), ...shared.map(mesh => mesh.label)].join(" · ")}</small>
    {:else}
      <small>{app.browserWorkspace ? "Browsers can’t discover computers over Wi-Fi alone." : "Local discovery is off. See the connection options below."}</small>
    {/if}
  </div>
</div>
{@render beforeList?.()}
{/if}
{#each nearby as device (device.id)}
  <button class="choice" disabled={!canReview || app.isSendingClaim(device.id)} onclick={() => review(device.id)}>
    <span class="symbol"><Icon name="remote" size={20}/></span>
    <span><strong>{displayName(device)}</strong><small>{device.id.slice(0, 12)}…</small></span>
    <b>{app.isSendingClaim(device.id) ? "Sending…" : "Review"} <Icon name="next" size={14}/></b>
  </button>
{:else}
  {#if !offersOnly}<p>On the new computer, choose <strong>Join my fleet</strong>, give it a name and select <strong>Make claimable</strong>. Keep it open.</p>{/if}
{/each}
{#if !offersOnly}
{@render afterList?.()}
<details open={stepsOpen}>
  <summary>Set up the other device</summary>
  <ComputerSteps browser={!!app.browserWorkspace} />
</details>
{#if app.browserWorkspace}
  <RemoteClaimForm {onclaimed} />
{/if}
{#if !app.canRequestLocalClaim}
<details bind:open={remote}>
  <summary>{app.browserWorkspace ? "Where do I find the ID?" : "Use a remote claim ID"}</summary>
  {#if remote}
    <p>On the new computer, open <strong>Settings → Fleet → Create private ID</strong>. Enter the ID here within five minutes. Only share it with someone you trust to control that device.</p>
    {#if !app.browserWorkspace}<RemoteClaimForm {onclaimed} />{/if}
  {/if}
</details>
{#if app.browserWorkspace}
  <details open={app.browserLan.phase !== "idle"}>
    <summary>Find devices on the local network</summary>
    <BrowserLan />
  </details>
{/if}
{/if}
<details bind:open={help}>
  <summary>Don’t see the device you’re looking for?</summary>
  {#if help}
    {#if !app.browserWorkspace}
      <strong>On the same network</strong>
      <p>Turn on Local on both computers, then choose <strong>Make claimable</strong> on the new one. A device already in a fleet can’t be claimed again.</p>
    {:else}
      <p>Browsers need a shared mesh or a remote claim ID. Being on the same Wi-Fi isn’t enough.</p>
    {/if}
    {#if !app.canRequestLocalClaim}
    <h3>Connect to the same mesh</h3>
    <FleetMesh />
    <h3>Offer the new computer for five minutes</h3>
    <p>On the <strong>new computer</strong>, open <strong>Settings → Fleet → Offer on joined meshes…</strong>.
      Anyone on those meshes can claim it. If you trust everyone there, choose <strong>Offer for 5 minutes</strong>.
      The offer ends after one claim or five minutes.</p>
    {/if}
  {/if}
</details>

{/if}

<style>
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
  .discovery { display:flex; align-items:center; gap:1.1em; padding:1.2em; border:1px solid var(--line); border-radius:1em;
    background:linear-gradient(115deg,var(--accent-soft),var(--surface-2)); overflow-wrap:anywhere; }
  .signal { flex:none; display:grid; place-items:center; width:2.8em; height:2.8em; border-radius:50%;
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
  b { color:var(--accent-ink); gap:.35em; font-size:.94em; flex:none; }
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

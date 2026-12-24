<script lang="ts">
  import Icon from "./tasks/Icon.svelte";

  let { number, onclick, big = false, copy = false, ready = false,
    pending = "Connecting…", hint = "" }: {
    number: string; onclick: () => void; big?: boolean; copy?: boolean;
    ready?: boolean; pending?: string; hint?: string;
  } = $props();
</script>

<button class="get-help" class:big class:support-number={copy} {onclick}
  aria-label={copy ? "Copy your Connect Number " + number : undefined}>
  <span class="heading">
    <Icon name="support" size={21} />Get help
    {#if copy}
      {#if ready}<span class="ready">Ready for requests</span>{/if}
    {:else}
      <Icon name="next" size={16} />
    {/if}
  </span>
  <span class="number-block">
    <small>Your Connect Number</small>
    {#if number}<strong>{number}</strong>{:else}<span>{pending}</span>{/if}
  </span>
  {#if number}
    <small class="permissions">People can request support or a fleet connection for Sharing and Chat. You choose what to approve.</small>
  {/if}
  {#if copy}
    <span class="copy">
      <svg width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
        <rect x="7" y="7" width="10" height="11" rx="2"/><path d="M4.5 13H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v.5"/>
      </svg>
      Copy number
    </span>
  {:else if big && hint}
    <small>{hint}</small>
  {/if}
</button>

<style>
  .get-help {
    flex:1; display:flex; flex-direction:column; align-items:stretch; justify-content:space-between;
    gap:.58em; container-type:inline-size; overflow:hidden; position:relative; isolation:isolate;
    font:inherit; text-align:left; padding:1em; background:none; border:0; color:var(--ink);
    width:100%; min-width:0; border-radius:inherit; cursor:pointer;
  }
  .big { padding:1.5em; background:linear-gradient(125deg,#fa219612,transparent 75%); }
  .big::before {
    content:""; position:absolute; right:-26%; bottom:-78%; width:88%; aspect-ratio:1; border-radius:50%;
    border:1px solid #fc64b222; box-shadow:0 0 0 1.65em #fa329009,0 0 0 3.6em #fa329007,0 0 0 5.8em #fa329005; z-index:-1;
  }
  .heading,.copy,.ready { display:flex; align-items:center; gap:.5em; font-weight:700; }
  .heading :global(svg:first-child) { color:var(--accent-ink); }
  .heading :global(svg:last-child:not(:first-child)) { margin-left:auto; color:var(--ink-soft); }
  .big .heading { font-size:1.18em; }
  small { font-size:.91em; color:var(--ink-soft); }
  .permissions { line-height:1.4; text-wrap:pretty; }
  .number-block { display:grid; gap:.22em; margin-block:auto; }
  .number-block small { color:var(--accent-ink); font-weight:600; }
  .number-block strong { font-size:min(14.3cqi,2.1em); font-variant-numeric:tabular-nums; letter-spacing:-.025em; line-height:1.1; white-space:nowrap; }
  .big .number-block strong { font-size:min(14.3cqi,3.85em); }
  .number-block > span { font-weight:600; }
  .support-number {
    padding:1.15em; gap:1.3em; border:1px solid color-mix(in srgb,var(--accent-ink) 20%,var(--line));
    border-radius:var(--r-lg); font-size:calc(.85 * var(--ui-font-unit,1rem));
    background:linear-gradient(125deg,#fa219612,transparent 75%),
      radial-gradient(ellipse farthest-corner at bottom left,#fa329026,transparent 90%),var(--surface);
  }
  .support-number::before { bottom:-42%; width:105%; }
  .support-number .heading { flex-wrap:wrap; }
  .ready { margin-left:auto; color:var(--ok); font-size:.7em; font-weight:500; }
  .ready::before { content:""; background:currentColor; width:.48em; height:.48em; border-radius:50%; }
  .copy { align-self:flex-start; font-size:.88em; border:1px solid var(--line-strong);
    border-radius:2em; padding:.42em .85em; background:var(--surface); }
  .support-number:hover,.support-number:hover .copy { border-color:var(--accent); }
  .support-number:hover .copy { color:var(--accent-ink); }
  /* Landscape Home can fit two rows by using the heading and number alone. */
  @container widget (height < 94px) {
    .get-help:not(.big) { padding-block: 3px; gap: 0; }
    .number-block { gap: 0; }
    .number-block small { position: absolute; clip-path: inset(50%); }
    .number-block strong { font-size: min(14.3cqi, 24px); }
  }
  .get-help:focus-visible { outline:2px solid var(--accent-ink); outline-offset:2px; }
</style>

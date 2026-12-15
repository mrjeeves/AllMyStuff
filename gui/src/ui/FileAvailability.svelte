<script lang="ts">
  import {availabilityLabel,type Availability} from "../files-availability";
  let {item,compact=false}:{item?:Availability;compact?:boolean}=$props();
  const state=$derived(item?.state);
  const label=$derived(availabilityLabel(item));
</script>

<span class="availability" class:compact data-state={state} title={item?.issue ?? label}>
  <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    {#if state==="local" || state==="pinned"}
      <circle cx="10" cy="10" r="8" fill={state==="pinned"?"currentColor":"none"}/>
      <path d="m6 10 3 3 5-6" stroke={state==="pinned"?"#0d2220":"currentColor"}/>
    {:else if state==="folder"}
      <path d="m10 2 8 4-8 4-8-4zM2 10l8 4 8-4M2 14l8 4 8-4"/>
    {:else if state==="online" || state==="unavailable"}
      <path d="M6 15h9a4 4 0 0 0 0-8A6 6 0 0 0 4 8a3.6 3.6 0 0 0 2 7Z"/>
      {#if state==="unavailable"}<path d="m2 2 16 16"/>{/if}
    {:else if state==="stored"}
      <path d="M2 12l3-8h10l3 8v4H2zM2 11h16M5 14h1"/>
    {:else if state==="downloading" || state==="waiting"}
      <path d="M10 2v11m-4-4 4 4 4-4M3 14v3h14v-3"/>
    {:else}
      <circle cx="10" cy="10" r="8"/><path d="M10 6v4m0 4h.01"/>
    {/if}
  </svg>
  {#if !compact}<span>{label}</span>{/if}
</span>

<style>
  .availability{display:inline-flex;align-items:center;gap:.42rem;min-width:0;max-width:100%;color:var(--ink);font-weight:550}
  .availability span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  svg{flex:none;color:var(--ink-soft)}
  [data-state="stored"] svg,[data-state="local"] svg,[data-state="pinned"] svg{color:#60e6a6}
  [data-state="online"] svg,[data-state="downloading"] svg{color:var(--m-storage)}
  [data-state="folder"] svg{color:#ba9bf9}
  [data-state="waiting"] svg,[data-state="changed"] svg,[data-state="unavailable"] svg{color:#ffc265}
  .compact{position:absolute;right:-.18rem;bottom:-.1rem;border-radius:50%;padding:2px;background:var(--surface);box-shadow:0 0 0 1px var(--line-strong);pointer-events:none}
</style>

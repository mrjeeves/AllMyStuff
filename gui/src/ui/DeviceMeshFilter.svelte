<script lang="ts">
  import { type DeviceMesh, type MeshFilter } from "../device-mesh-filter";

  let { options, filter, compact, besideSearch, height, change, highlight }: {
    options: DeviceMesh[]; filter: MeshFilter; compact: boolean; height: number; besideSearch: boolean;
    change: (keys: string[], exact?: string[]) => void;
    highlight: (key: string) => void;
  } = $props();

  const uid = $props.id();
  let open = $state(false);
  let host: HTMLDivElement;
  let trigger: HTMLButtonElement;
  const selected = $derived(filter.selected);
  const keys = $derived(selected.map(m => m.key));
  const count = $derived(selected.length);
  const caption = $derived(filter.region
    ? filter.region.meshes.length === 1 ? filter.region.meshes[0].label + " only" : "Overlap"
    : count === 1 ? selected[0].label : count + " meshes");
  function close(focus = false) {
    open = false;
    highlight("");
    if (focus) trigger.focus({ preventScroll: true });
  }
  function outside(e: Event) {
    if (open && !e.composedPath().includes(host)) close();
  }
  function toggle(key: string) {
    change(keys.includes(key) ? keys.filter(k => k !== key) : [...keys, key]);
  }
  function names(list: DeviceMesh[]) { return list.map(m => m.label).join(" + "); }
</script>

<svelte:window onpointerdown={outside} onfocusin={outside} onblur={() => open && close()}
  onkeydown={e => { if (open && e.key === "Escape") { e.preventDefault(); close(true); } }} />

<div class="mesh-filter" bind:this={host}>
  <button class="trigger" class:active={count > 0} class:compact class:besideSearch aria-expanded={open}
    aria-controls={open ? uid : undefined} aria-label={count ? "Filter meshes, " + names(selected) : "Filter meshes"}
    bind:this={trigger} onclick={() => open ? close() : open = true}>
    <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" aria-hidden="true">
      <path d="M3 5h18l-7 8v5l-4 2v-7z"/>
    </svg>
    {#if count}<span>{caption}</span>
    {:else}<span>{compact ? "Meshes" : "Filter meshes"}</span>{/if}
    <svg width="11" height="11" viewBox="0 0 12 12" aria-hidden="true"><path d="m2 4 4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>
  </button>
  {#if open}
    <div class="panel" id={uid} role="group" aria-label="Filter devices by mesh"
      style:max-height={Math.max(105,height-83) + "px"}>
      <div class="head">
        <strong>Filter devices</strong>
        <button class="clear" disabled={!count} onclick={() => { change([]); close(true); }}>Show all</button>
      </div>
      <p>Choose which devices to show. Venn view shows where meshes overlap.</p>
      {#each options as mesh (mesh.key)}
        {@const checked = keys.includes(mesh.key)}
        <button class="option" class:checked role="switch" aria-checked={checked}
          aria-label={"Filter by " + mesh.label} style:--tone={mesh.color}
          onpointerenter={() => highlight(mesh.key)} onpointerleave={() => highlight("")}
          onfocus={() => highlight(mesh.key)} onblur={() => highlight("")}
          onclick={() => toggle(mesh.key)}>
          <i class="dot"></i>
          <span class="name">{mesh.label}</span>
          <small>{!mesh.on ? "Off" : mesh.kind === "Local" ? "LAN" : mesh.kind}</small>
          <b>{mesh.devices.size}</b>
          <span class="switch"></span>
        </button>
      {:else}
        <p>No meshes to filter yet.</p>
      {/each}
    </div>
  {/if}
</div>

<style>
  .mesh-filter { min-width:0; justify-self:center; color:var(--ink); --filter:#83dbff; }
  button { font:inherit; color:inherit; cursor:pointer; border:0; background:none; }
  button:disabled { cursor:default; opacity:.5; }
  button:focus-visible { outline:2px solid var(--filter); outline-offset:-2px; }
  .trigger,.head,.option { display:flex; align-items:center; gap:.55rem; }
  .trigger {
    margin:auto; padding:.42rem .78rem; border-radius:999px; border:1px solid #83dbff55;
    background:color-mix(in srgb,var(--surface) 89%,var(--filter)); color:var(--filter);
    font-size:.82rem; font-weight:660; min-height:2.15rem; max-width:100%;
  }
  .trigger.active,.trigger:hover,.trigger[aria-expanded=true] { border-color:var(--filter); background:color-mix(in srgb,var(--surface) 78%,var(--filter)); }
  .trigger svg { flex:none; }
  .trigger span { max-width:11rem; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .trigger.compact { min-height:2.55rem; gap:.35rem; padding-inline:.65rem; }
  .compact span { max-width:20cqi; }
  @container (max-width:440px) {
    .trigger.besideSearch { min-width:2.55rem; padding:.4rem; gap:.18rem; justify-content:center; }
    .besideSearch span { display:none; }
  }
  .panel {
    position:absolute; z-index:12; left:50%; transform:translateX(-50%); top:calc(100% + 5px);
    width:min(23rem,100% - 16px); padding:.7rem; border:1px solid var(--line-strong);
    background:var(--surface); border-radius:1rem; box-shadow:0 14px 38px #0007;
    overflow:auto; overscroll-behavior:contain; font-size:.87rem;
  }
  .head { justify-content:space-between; }
  .head { padding:0 .35rem; min-height:1.85rem; }
  .clear { color:var(--filter); font-weight:650; font-size:.8rem; padding:.25rem; }
  p { color:var(--ink-soft); line-height:1.4; font-size:.78rem; margin:.12rem .35rem .58rem; }
  .option { width:100%; min-height:2.65rem; padding:.48rem .45rem; border-radius:.65rem; text-align:left; }
  .option:hover { background:var(--surface-2); }
  .option.checked { background:color-mix(in srgb,var(--tone) 9%,transparent); }
  .dot { width:.58rem; height:.58rem; border-radius:50%; background:var(--tone); flex:none; }
  .name { flex:1; min-width:0; font-weight:640; overflow-wrap:anywhere; }
  small { color:var(--ink-soft); font-size:.73rem; }
  b { font-size:.8rem; min-width:1.5em; text-align:center; font-variant-numeric:tabular-nums; }
  .switch { width:2.1rem; height:1.24rem; padding:.15rem; border-radius:2rem; background:var(--line-strong); flex:none; }
  .switch::after { content:""; display:block; width:.94rem; height:.94rem; border-radius:50%; background:var(--ink); }
  .checked .switch { background:var(--tone); }
  .checked .switch::after { margin-left:auto; background:#151527; }
  @container (max-width:540px) {
    .trigger:not(.compact) span { display:none; }
    .trigger:not(.compact) { padding:.45rem; gap:.2rem; }
  }
</style>

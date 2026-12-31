<script lang="ts">
  import type { Snippet } from "svelte";
  import type { Appearance } from "../device-map";
  import type { FleetRole } from "../fleet-controls";
  import DeviceArt from "./DeviceArt.svelte";

  let { label, art, online, needsTurn, subtitle, hint, role, fallback, nameControl,
    customize, manage, expanded, children }: {
    label: string; art: Appearance; online: boolean; needsTurn?: boolean;
    subtitle: string; hint?: string; role?: FleetRole; fallback?: string;
    nameControl?: Snippet; customize?: (e: MouseEvent) => void;
    manage?: (e: MouseEvent) => void; expanded?: boolean; children?: Snippet;
  } = $props();
  const status = $derived(online ? "Online" : needsTurn ? "Needs relay" : "Offline");
</script>

{#snippet roleBadge(role: FleetRole)}
  <span class="role-badge" class:owner={role === "owner"} class:manager={role === "manager"}>
    {#if role === "owner"}
      <svg viewBox="0 0 20 18" aria-hidden="true"><path d="m2 4 4 4 4-6 4 6 4-4-2 10H4zM5 17h10"/></svg>
    {:else if role === "manager"}
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <rect x="6.5" y="1.5" width="7" height="4" rx="1.4"/>
        <path d="M6 3H4.5A1.5 1.5 0 0 0 3 4.5V17a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 17 17V4.5A1.5 1.5 0 0 0 15.5 3H14M6.5 10h7m-7 4h4"/>
      </svg>
    {/if}
    {role === "owner" ? "Owner" : role === "manager" ? "Manager" : role === "limited" ? "Limited" : "Member"}
  </span>
{/snippet}

<div class="node-top">
  <div class="node-id">
    {#if nameControl}
      {@render nameControl()}
    {:else}
      <div class="node-label" title={label}>{label}</div>
    {/if}
  </div>
  <span class="presence" class:live={online} class:relay={!online && needsTurn}
    role="img" aria-label={status}
    title={needsTurn && !online ? "Direct connection failed. Add a TURN server to the mesh venue." : status}></span>
</div>
<div class="node-meta" class:offline={!online}>
  {#if customize}
    <button class="avatar" data-tip="Customize icon and colors" aria-label="Customize icon for {label}" onclick={customize}>
      <DeviceArt {art}/>
    </button>
  {:else}
    <span class="avatar"><DeviceArt {art}/></span>
  {/if}
  <div class="node-info">
    <div class="node-sub" title={hint}>{subtitle}</div>
    {#if manage}
      <button class="fleet-trigger" data-tip="Manage fleet" aria-label="{label} fleet options"
        aria-haspopup="menu" aria-expanded={expanded} onclick={manage}>
        {@render roleBadge(role ?? "member")}
      </button>
    {:else if role}
      {@render roleBadge(role)}
    {:else}
      <span>{!online && needsTurn ? "Needs relay" : fallback}</span>
    {/if}
  </div>
  {@render children?.()}
</div>

<style>
  .offline .avatar { filter:grayscale(.86);opacity:.65; }
  .node-top { display:flex; align-items:flex-start; gap:7px; }
  .avatar {
    flex:none; width:clamp(32px,calc(2.65 * var(--ui-font-unit)),54px); aspect-ratio:1.12;
    border:0; background:transparent; border-radius:6px; padding:0; cursor:pointer;
  }
  span.avatar { display:block; cursor:inherit; }
  button.avatar:hover { background:var(--accent-soft); outline:1px solid var(--accent); }
  .node-id {
    min-width: 0;
    flex: 1;
  }
  .node-label {
    font:inherit; font-size:calc(.9 * var(--ui-font-unit)); font-weight:700;
    line-height: 1.2;
    display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2; line-clamp:2;
    overflow-wrap:anywhere; overflow:hidden; text-overflow:ellipsis;
  }
  .node-sub {
    font-size: calc(0.72 * var(--ui-font-unit, 1rem));
    color:var(--ink-soft);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .node-meta {
    display:flex; gap:8px; align-items:center; color:var(--ink-soft);
    font-size:calc(.73 * var(--ui-font-unit)); line-height:1.4;
  }
  .node-info { min-width:0; }
  .presence {
    box-sizing:border-box; flex:none; width:8px; height:8px; margin:calc(.54 * var(--ui-font-unit) - 4px) 1px 0 0;
    border-radius:50%; border:1.5px solid #9291ab;
  }
  .presence.live { background:#5ae7b6; border-color:#5ae7b6; box-shadow:0 0 0 3px #5ae7b616; }
  .presence.relay { background:#f6b34e; border-color:#f6b34e; }
  .fleet-trigger { display:flex; color:inherit; font:inherit; cursor:pointer; padding:0; background:transparent; border:none; }
  .role-badge { display:flex; align-items:center; gap:4px; }
  .role-badge svg { width:1.08em; height:1.08em; stroke:currentColor; stroke-width:1.6; stroke-linecap:round; stroke-linejoin:round; fill:none; }
  .role-badge.owner { color:#f4cb81; }
  .role-badge.manager { color:#9ccaff; }
  .fleet-trigger:hover .role-badge,.fleet-trigger[aria-expanded=true] .role-badge { color:var(--accent); }
</style>

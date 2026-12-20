<script lang="ts">
  import { app } from "../../store.svelte";
  import { defaultArt, systemLabel } from "../../device-map";
  import { deviceArt } from "../../device-appearance.svelte";
  import type { HubMode } from "../../fleet-hubs";
  import DeviceCardFace from "../DeviceCardFace.svelte";
  import Icon from "../tasks/Icon.svelte";

  let { device, name, selected, mode, disabled, choose, evidence, before, after }: {
    device: string; name: string; selected: boolean; mode: HubMode; disabled: boolean;
    choose?: (value: HubMode) => void; evidence?: string;
    before?: number; after?: number;
  } = $props();
  const group = $props.id();
  const options = [
    { value: "auto", label: "Auto", icon: "agents", title: "Let AMS consider this device when you ask for recommendations" },
    { value: "always", label: "Always", icon: "pin", title: "Always include this device as a hub" },
    { value: "never", label: "Never", icon: "exclude", title: "Never use this device as a hub" },
  ] as const;
  const self = $derived(app.isMe(device));
  const node = $derived(self ? app.localNode : app.machineByAnyId(device));
  const kvm = $derived(app.isKvm(node ?? undefined));
  const art = $derived(node ? deviceArt(node) : defaultArt(name, kvm));
  const online = $derived(self ? app.backendConnected : !!node?.online);
</script>

<article class="hub-device" class:selected class:offline={!online} class:tinted={!!art.color}
  style:--tint={art.color} aria-label={name}>
  <DeviceCardFace label={name} {online} {art} needsTurn={node?.needsTurn}
    subtitle={self ? "This device" : kvm ? "Hardware KVM" : systemLabel(node?.summary?.os) || "Device"}
    role={app.fleetRoleOf(device) ?? "member"}>
    <span class="outcome">Will be: <strong>{selected ? "Hub" : "User"}</strong></span>
  </DeviceCardFace>
  {#if before !== undefined && after !== undefined}
    <div class="link-count">Direct links <b>{before} → {after}</b></div>
  {/if}
  {#if evidence}<small>{evidence}</small>{/if}
  {#if choose}
    <fieldset {disabled} aria-label={"Hub preference for " + name}>
      {#each options as option}
        <label title={option.title} class={option.value}>
          <input type="radio" name={group} value={option.value} checked={mode === option.value}
            onchange={() => choose?.(option.value)} />
          <Icon name={option.icon} size={17}/>
          <span>{option.label}</span>
        </label>
      {/each}
    </fieldset>
  {/if}
</article>

<style>
  article {
    --ui-font-unit:1rem; display:flex; flex-direction:column; gap:6px; min-width:0;
    background:#191828; border:1px solid #343248; border-radius:12px; padding:9px;
  }
  .offline { background:#141321; }
  .tinted { background:linear-gradient(110deg,color-mix(in srgb,var(--tint) 18%,var(--surface)),var(--surface-2)); }
  .selected { border-color:color-mix(in srgb,var(--accent) 64%,var(--line)); }
  .outcome { margin-left:auto; flex:none; color:var(--ink-soft); font-size:.7rem; text-align:center; line-height:1.25; }
  .outcome strong { display:block; margin-top:.12rem; padding:.12rem .47rem; border-radius:1rem;
    font-size:.76rem; color:#c7bdff; background:#a892ff20; }
  .selected .outcome strong { color:var(--accent-ink); background:var(--accent-soft); }
  .link-count { display:flex; justify-content:flex-end; gap:.4rem; color:var(--ink-soft); font-size:.75rem; }
  .link-count b { color:var(--ink); font-variant-numeric:tabular-nums; }
  small { color:var(--ink-soft); line-height:1.35; font-size:.74rem; }
  fieldset { margin:auto 0 0; min-width:0; display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:.2rem;
    padding:3px; border-radius:.67rem; background:var(--surface); border:1px solid var(--line); }
  label { display:flex; flex-direction:column; align-items:center; justify-content:center; gap:.22rem;
    color:var(--ink-soft); font-size:.74rem; line-height:1.15; font-weight:600; position:relative;
    min-height:44px; border-radius:.49rem; cursor:pointer; --mode:#baaaff; }
  .always { --mode:var(--accent-ink); }
  .never { --mode:#ffad83; }
  input { margin:0; position:absolute; inset:0; width:100%; height:100%; opacity:0; cursor:inherit; }
  label:hover { background:var(--surface-2); color:var(--ink); }
  label:has(:checked) { color:var(--mode); background:color-mix(in srgb,var(--mode) 15%,transparent);
    box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--mode) 50%,transparent); }
  label:has(:focus-visible) { outline:2px solid var(--ink); }
  fieldset:disabled { opacity:.7; }
</style>

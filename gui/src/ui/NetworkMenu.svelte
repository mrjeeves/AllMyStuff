<script lang="ts">
  // The network pill's dropdown: every network this device knows — the
  // ones it's joined (live) and the ones switched off (parked) — each
  // with an on/off switch, so a network can be quieted **without
  // deleting it**. Off = the daemon leaves the network (peers there stop
  // seeing this device) but the full config is kept; on = re-join with
  // everything (servers, label, roster) intact.
  import { app } from "../store.svelte";

  import type { DeviceMesh, MeshEdit } from "../tauri";
  type Row = DeviceMesh & { fleet?: boolean; local?: boolean; configId?: string };
  let { onManage = () => app.openTask("networking"), device, rows = app.meshRows, busy, error, toggle, edit }: {
    onManage?: () => void;
    device?: string;
    rows?: Row[];
    busy?: boolean;
    error?: string;
    edit?: (key:string, op:MeshEdit) => Promise<void>;
    toggle?: (key:string, on:boolean) => void;
  } = $props();
  const heading = $derived(device ? "Meshes · " + device : "Your meshes");

  let adding = $state(false);
  let name = $state("");
  let removing = $state<Row>();
  async function change(key:string, op:MeshEdit) {
    if (busy || !edit) return;
    await edit(key, op);
    if (!error) {
      removing = undefined;
      adding = false;
      name = "";
    }
  }

  function close() {
    app.netMenuOpen = false;
  }

</script>

<div class="net-menu" role="menu" aria-label={heading} aria-busy={!!busy}>
  <div class="menu-head">{heading}</div>

  {#if error}
    <p class="menu-empty" role="alert">{error}</p>
  {:else if busy && !rows.length}
    <p class="menu-empty" role="status">Loading meshes…</p>
  {:else if device && !rows.length}
    <p class="menu-empty">No optional meshes saved on this device.</p>
  {:else if !rows.length}
    <p class="menu-empty">Choose Manage Networking to join or import a mesh.</p>
  {/if}

  {#each rows as m (m.key)}
    {@const fleetMesh = m.fleet}
    <div class="row" class:fleet={fleetMesh} class:off={!m.on}>
      <span class="row-dot" class:live={m.on}></span>
      <div class="row-main">
        <div class="row-name">{m.label}{#if fleetMesh}<span class="fleet-tag">🔗 fleet</span>{/if}</div>
        <div class="row-sub">
          {#if m.pending}
            Waiting for this device…
          {:else if m.local}
            {m.on ? "Nearby devices" : "Local discovery off"}
          {:else}
            {m.on ? m.key : "disabled: kept for later"}
          {/if}
        </div>
      </div>
      {#if fleetMesh}
        <!-- The fleet mesh can't be switched off here — it's the closed
             network your fleet rides on. Leave the fleet to leave this mesh. -->
        <span
          class="lock"
          title="This is your fleet mesh: it can't be turned off here. Leave the fleet (Settings → Fleet) to leave this mesh."
          aria-label="Fleet mesh: locked"
        >🔒</span>
      {:else}
        {#if device && edit && !m.local}
          <button class="remove" aria-label="Delete {m.label} from fleet" title="Delete from fleet"
            disabled={busy || m.pending} onclick={() => { adding = false; removing = m; }}>
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
              <path d="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7"/>
            </svg>
          </button>
        {/if}
        <button
          class="switch"
          class:on={m.on}
          role="switch"
          aria-checked={m.on}
          aria-label="{m.on ? 'Disable' : 'Enable'} {m.label}"
          title={m.on ? "Disable: leave this mesh but keep it for later" : "Enable: re-join this mesh"}
          disabled={busy || m.pending}
          onclick={() => toggle ? toggle(m.key, !m.on) : app.toggleNetworkEnabled(m.configId ?? m.key, !m.on)}
        >
          <span class="knob"></span>
        </button>
      {/if}
    </div>
  {/each}

  {#if device && edit}
    <div class="menu-foot">
      {#if removing}
        <p class="menu-empty">Delete <strong>{removing.label}</strong> from every device in this fleet?</p>
        <div class="controls">
          <button class="btn small" disabled={busy} onclick={() => removing = undefined}>Cancel</button>
          <button class="btn small danger" disabled={busy} onclick={() => removing && change(removing.key,"delete")}>Delete from fleet</button>
        </div>
      {:else if adding}
        <form onsubmit={e => {e.preventDefault(); void change(name.trim(),"add");}}>
          <input bind:value={name} disabled={busy} aria-label="Public mesh name" placeholder="Public mesh name"
            title="Use 3–64 lowercase letters, digits or hyphens" required maxlength="64" autocapitalize="none" spellcheck="false" />
          <p class="menu-empty">Saved to the fleet. Starts off on each device.</p>
          <div class="controls">
            <button class="btn small" type="button" disabled={busy} onclick={() => adding = false}>Cancel</button>
            <button class="btn small primary" disabled={busy || !/^[a-z0-9-]{3,64}$/.test(name.trim())}>Add mesh</button>
          </div>
        </form>
      {:else}
        <button class="btn small wide" disabled={busy} onclick={() => adding = true}>＋ Add mesh</button>
      {/if}
    </div>
  {:else if !device}
  <div class="menu-foot">
    <button class="btn small wide" onclick={() => { close(); onManage(); }}>
      <span aria-hidden="true">⚙</span> Manage Networking
    </button>
  </div>
  {/if}
</div>

<style>
  .net-menu {
    width: min(19rem, 85vw);
    max-height: max(7rem, calc(100dvh - 17rem));
    overflow: auto;
    background: var(--surface);
    border: 1px solid var(--line-strong);
    border-radius: var(--r-md);
    box-shadow: var(--shadow-lg);
    padding: 0.45rem;
    animation: drop 0.12s ease;
    text-align: left;
  }
  @keyframes drop {
    from {
      transform: translateY(-4px);
      opacity: 0;
    }
  }
  .menu-head {
    overflow-wrap:anywhere;
    font-size: 0.7rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--ink-faint);
    padding: 0.25rem 0.45rem 0.4rem;
  }
  .menu-empty {
    font-size: 0.78rem;
    color: var(--ink-soft);
    margin: 0 0 0.3rem;
    padding: 0 0.45rem;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.4rem 0.45rem;
    border-radius: var(--r-sm);
  }
  .row:hover {
    background: var(--surface-2);
  }
  .row.off .row-name {
    color: var(--ink-faint);
  }
  .row-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--line-strong);
    flex-shrink: 0;
  }
  .row-dot.live {
    background: var(--ok);
    box-shadow: 0 0 0 3px oklch(0.8 0.17 150 / 0.16);
  }
  .row-main {
    flex: 1;
    min-width: 0;
  }
  .row-name {
    font-size: 0.82rem;
    font-weight: 650;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .row-sub {
    font-size: 0.66rem;
    color: var(--ink-faint);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .switch {
    position: relative;
    width: 2.1rem;
    height: 1.15rem;
    border-radius: var(--r-pill);
    border: 1px solid var(--line-strong);
    background: var(--surface-2);
    padding: 0;
    flex-shrink: 0;
    transition: background 0.12s ease, border-color 0.12s ease;
  }
  .switch .knob {
    position: absolute;
    top: 1px;
    left: 1px;
    width: 0.95rem;
    height: 0.95rem;
    border-radius: 50%;
    background: var(--ink-faint);
    transition: transform 0.12s ease, background 0.12s ease;
  }
  /* On = the mesh concept colour (magenta), with a lit, buttony track. */
  .switch.on {
    background: linear-gradient(
      180deg,
      color-mix(in oklch, var(--c-mesh) 78%, white),
      var(--c-mesh)
    );
    border-color: var(--c-mesh);
    box-shadow: inset 0 1px 0 oklch(1 0 0 / 0.3),
      0 2px 8px -3px var(--c-mesh-soft);
  }
  .switch.on .knob {
    transform: translateX(0.92rem);
    background: linear-gradient(180deg, #fff, oklch(0.93 0.01 285));
  }
  .lock {
    flex-shrink: 0;
    font-size: 0.95rem;
    opacity: 0.75;
    cursor: not-allowed;
    padding: 0 0.2rem;
  }
  /* The fleet mesh — tagged in the fleet concept's green. */
  .fleet-tag {
    margin-left: 0.35rem;
    font-size: 0.6rem;
    font-weight: 700;
    color: var(--c-fleet-ink);
    background: var(--c-fleet-soft);
    border-radius: var(--r-pill);
    padding: 0.05rem 0.35rem;
    vertical-align: middle;
  }
  .row.fleet {
    box-shadow: inset 0 0 0 1px var(--c-fleet-soft);
  }
  .menu-foot {
    position: sticky;
    bottom: 0;
    margin-top: 0.35rem;
    padding-top: 0.35rem;
    background: var(--surface);
    border-top: 1px solid var(--line);
  }
  .remove { display:grid; place-items:center; width:2rem; height:2rem; border:0; background:none; color:var(--ink-faint); }
  .remove:hover, .danger { color:var(--danger, #ff7796); }
  .controls { display:flex; justify-content:flex-end; gap:.45rem; }
  input { box-sizing:border-box; width:100%; margin-bottom:.45rem; padding:.45rem; border-radius:var(--r-sm); background:var(--surface-2); color:inherit; border:1px solid var(--line-strong); }
  .menu-empty { overflow-wrap:anywhere; }
  .wide {
    width: 100%;
    justify-content: center;
  }
</style>

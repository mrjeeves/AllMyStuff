<script module lang="ts">
  export const FIRST_RUN_KEY = "allmystuff.firstRunTour.v1";
</script>

<script lang="ts">
  import { onMount, tick } from "svelte";
  import { app } from "../store.svelte";

  let { preview = false, onClose }: { preview?: boolean; onClose: () => void } = $props();

  const steps = {
    name: { index: 1, title: "Name this device", target: "this-device" },
    fleet: { index: 2, title: "Join or start a fleet", target: "add-device" },
    owner: { index: 3, title: "Name the fleet owner", target: "add-device" },
  };
  let step = $state<keyof typeof steps>("name");
  let deviceName = $state("");
  let ownerName = $state("");
  let busy = $state(false);
  let error = $state("");
  const offering = $derived(!!app.localNode?.claimable);
  const connected = $derived(preview || app.backendConnected);
  let panel = $state<HTMLElement>();
  let heading = $state<HTMLHeadingElement>();
  let target = $state<{ left: number; top: number; width: number; height: number }>();
  let viewport = $state({ width: 1, height: 1 });
  let position = $state({ left: 20, top: 72 });
  const shade = $derived(
    `M0 0 H${viewport.width} V${viewport.height} H0 Z` +
    (target ? ` M${target.left} ${target.top} h${target.width} v${target.height} h-${target.width} Z` : ""),
  );

  function measure() {
    if (!panel) return;
    viewport = { width: innerWidth, height: innerHeight };
    const el = document.querySelector(`[data-tour-target="${steps[step].target}"]`);
    const rect = el?.getBoundingClientRect();
    target = rect?.width && rect.height && rect.bottom > 0 && rect.top < innerHeight
      ? { left: rect.left - 5, top: rect.top - 5, width: rect.width + 10, height: rect.height + 10 }
      : undefined;

    const width = panel.offsetWidth;
    const height = panel.offsetHeight;
    const margin = 14;
    const maxLeft = innerWidth - width - margin;
    const maxTop = innerHeight - height - margin;
    if (!target) {
      position = { left: maxLeft, top: maxTop };
      return;
    }
    const right = target.left + target.width + margin;
    const left = target.left - width - margin;
    if (right <= maxLeft || left >= margin) {
      position = { left: right <= maxLeft ? right : left, top: Math.min(target.top, maxTop) };
    } else {
      // On a narrow screen stack above This Device or below Add device.
      const below = target.top + target.height + margin;
      const above = target.top - height - margin;
      position = { left: (innerWidth - width) / 2,
        top: below <= maxTop ? below : Math.max(margin, above) };
    }
  }

  onMount(() => {
    deviceName = app.identity?.label || app.localNode?.label || "";
    const outside = (event: Event) => {
      if (app.publicReview) return;
      if (event.target instanceof Element && event.target.closest("[data-first-run]")) return;
      onClose();
    };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape" && !app.publicReview) onClose(); };
    // The spotlight is paint-only. An outside interaction dismisses the tour
    // and the original event still reaches the control the user picked.
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("click", outside, true);
    window.addEventListener("focusin", outside, true);
    window.addEventListener("keydown", escape);
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("click", outside, true);
      window.removeEventListener("focusin", outside, true);
      window.removeEventListener("keydown", escape);
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  });

  $effect(() => {
    if (!panel) return;
    const resize = new ResizeObserver(measure);
    resize.observe(panel);
    return () => resize.disconnect();
  });

  $effect(() => {
    if (step && panel) void tick().then(() => {
      heading?.focus({ preventScroll: true });
      measure();
    });
  });

  // A claim can complete on another machine while setup is still open.
  $effect(() => {
    if (!preview && app.inFleet) onClose();
  });

  async function saveDevice(event: SubmitEvent) {
    event.preventDefault();
    if (busy || !connected || !deviceName.trim()) return;
    busy = true;
    error = "";
    try {
      if (await app.setIdentityLabel(deviceName.trim())) step = "fleet";
      else error = "Couldn’t save this device name. Try again or skip setup.";
    } finally {
      busy = false;
    }
  }

  async function offerDevice(on: boolean) {
    if (busy || !connected) return;
    busy = true;
    error = "";
    try {
      await app.setLocalClaimable(on);
      if (!app.publicReview && offering !== on) error = on ? "Couldn’t make this device claimable." : "Couldn’t stop claiming.";
    } finally {
      busy = false;
    }
  }

  async function startFleet(event: SubmitEvent) {
    event.preventDefault();
    if (busy || !connected || offering || !ownerName.trim()) return;
    busy = true;
    error = "";
    try {
      await app.startFleet(ownerName.trim());
      onClose();
    } catch (failure) {
      error = String(failure);
    } finally {
      busy = false;
    }
  }
</script>

<svg class="overlay" width={viewport.width} height={viewport.height} aria-hidden="true">
  <path class="shade" d={shade} fill-rule="evenodd" />
  {#if target}
    <rect class="spotlight" x={target.left} y={target.top} width={target.width} height={target.height} rx="7" />
  {/if}
</svg>

<div class="tour" data-first-run role="dialog" aria-labelledby="first-run-title"
  bind:this={panel} style:left={position.left + "px"} style:top={position.top + "px"}>
  <header>
    <span class="progress">Quick setup · Step {steps[step].index}</span>
    <h2 id="first-run-title" tabindex="-1" bind:this={heading}>{steps[step].title}</h2>
  </header>

  {#if step === "name"}
    <form onsubmit={saveDevice}>
      <p>Pick a name you’ll recognize on your other devices. You can change it later in <strong>This Device</strong>.</p>
      <label>Device name <input bind:value={deviceName} required maxlength="120" placeholder="Studio PC" /></label>
      <div class="actions">
        <button type="button" class="skip" onclick={onClose}>Skip tour</button>
        <button class="btn primary" disabled={!connected || busy || !deviceName.trim()}>Next · Set up a fleet</button>
      </div>
    </form>
  {:else if step === "fleet"}
    {#if offering}
      <p role="status"><strong>{deviceName.trim()}</strong> is ready to claim. On a device in your fleet, open <strong>Tasks → Overview → Add device</strong> and select it.</p>
      {#if app.publicOffer}
        <p>Offering on joined meshes for up to five minutes.</p>
      {:else if connected && !preview && !app.publicClaims}
        <button class="btn" onclick={() => app.publicReview = "once"}>Offer on joined meshes…</button>
      {/if}
      <div class="actions">
        <button class="skip" disabled={!connected || busy} onclick={() => offerDevice(false)}>Stop offering</button>
        <button class="btn primary" disabled={busy} onclick={onClose}>Done</button>
      </div>
    {:else}
      <p>A fleet groups the devices you own.</p>
      <button class="choice" disabled={busy} onclick={() => { error = ""; step = "owner"; }}>
        <strong>Start a fleet</strong>
        <span>Next, enter your name as the owner.</span>
      </button>
      <button class="choice" disabled={!connected || busy} onclick={() => offerDevice(true)}>
        <strong>Join a fleet</strong>
        <span>Make this device claimable by your existing fleet.</span>
      </button>
      <div class="actions">
        <button class="skip" onclick={onClose}>Skip tour</button>
        <button class="skip" disabled={busy} onclick={() => { error = ""; step = "name"; }}>Back</button>
      </div>
    {/if}
  {:else}
    <form onsubmit={startFleet}>
      <p>Use your own name here. <strong>{deviceName.trim()}</strong> will be the first device in your fleet.</p>
      <label>Fleet owner name <input bind:value={ownerName} required maxlength="120" autocomplete="name" placeholder="Taylor" /></label>
      <div class="actions">
        <button type="button" class="skip" onclick={onClose}>Skip tour</button>
        <button type="button" class="skip" disabled={busy} onclick={() => { error = ""; step = "fleet"; }}>Back</button>
        <button class="btn primary" disabled={!connected || busy || offering || !ownerName.trim()}>Start fleet</button>
      </div>
    </form>
  {/if}
  {#if !connected}<p class="error" role="status">Waiting for this device to reconnect…</p>
  {:else if error}<p class="error" role="alert">{error}</p>{/if}
</div>

<style>
  .overlay { position: fixed; inset: 0; z-index: 185; pointer-events: none; overflow: hidden; }
  .shade { fill: rgb(4 3 10 / 0.7); }
  .spotlight {
    fill: none; stroke: var(--accent); stroke-width: 1px;
  }
  .tour {
    position: fixed; z-index: 186; width: min(414px, calc(100vw - 28px)); max-height: calc(100dvh - 28px);
    overflow-y: auto; border-radius: var(--r-lg); border: 1px solid var(--accent);
    padding: 1.05rem; background: var(--surface); box-shadow: var(--shadow-lg);
    color: var(--ink);
  }
  .progress { color: var(--accent); font-size: 0.73rem; font-weight: 650; }
  h2 { margin: 0.23rem 0 0.65rem; font-size: 1.27rem; letter-spacing: -0.02em; }
  h2:focus { outline: none; }
  p { color: var(--ink-soft); font-size: 0.82rem; line-height: 1.5; }
  p { margin: 0 0 0.8rem; }
  p strong { color: var(--ink); }
  .error { margin-top: 0.5rem; color: var(--danger); }
  label { display: grid; gap: 0.32rem; color: var(--ink-soft); font-size: 0.78rem; }
  input {
    min-width: 0; width: 100%; padding: 0.63rem; color: var(--ink);
    background: var(--bg); border: 1px solid var(--line-strong); border-radius: var(--r-sm);
    font: inherit;
  }
  .actions { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 0.55rem; margin-top: 0.9rem; }
  .skip { padding: 0.45rem 0.6rem; border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--surface-2); color: var(--ink-soft); font-size: 0.77rem; }
  .choice {
    display: grid; width: 100%; padding: 0.75rem; gap: 0.22rem; text-align: left;
    color: var(--ink); background: var(--surface-2); border: 1px solid var(--line-strong);
    border-radius: var(--r-md); font-size: 0.9rem;
  }
  .choice + .choice { margin-top: 0.5rem; }
  .choice span { font-size: 0.8rem; line-height: 1.4; color: var(--ink-soft); }
  .choice:hover, .choice:focus-visible { background: var(--accent-soft); border-color: var(--accent); }
  .btn { white-space: normal; }
  button:disabled { opacity: 0.54; cursor: default; }
</style>

<script module lang="ts">
  export type FirstRunStep = "name" | "fleet" | "activate" | "claim";
  export const FIRST_RUN_KEY = "allmystuff.firstRunTour.v1";
</script>

<script lang="ts">
  import { onMount, tick } from "svelte";
  import { app } from "../store.svelte";

  let { step, preview = false, practiceOpen, onPracticeOpen, onPracticeComplete, onStep, onClose }: {
    step: FirstRunStep;
    preview?: boolean;
    practiceOpen: boolean;
    onPracticeOpen: () => void;
    onPracticeComplete: () => void;
    onStep: (next: FirstRunStep) => void;
    onClose: (restoreMode: boolean) => void;
  } = $props();

  let deviceName = $state("");
  let ownerName = $state("");
  let join = $state(false);
  let busy = $state(false);
  let error = $state("");
  let armed = $state(false);
  let done = $state(false);
  let panel = $state<HTMLElement>();
  let heading = $state<HTMLHeadingElement>();
  let highlights = $state<{ left: number; top: number; width: number; height: number }[]>([]);
  let viewport = $state({ width: 1, height: 1 });
  let position = $state({ left: 20, top: 72 });
  const steps = {
    name: { index: 1, title: "Name this device" },
    fleet: { index: 2, title: "Join or start a fleet" },
    activate: { index: 3, title: "Activate claiming" },
    claim: { index: 4, title: "Find and claim a device" },
  };
  const existingFleet = $derived(!preview && app.inFleet);
  const shade = $derived(
    `M0 0 H${viewport.width} V${viewport.height} H0 Z ` + highlights.map((rect) =>
      `M${rect.left} ${rect.top} h${rect.width} v${rect.height} h-${rect.width} Z`).join(" "),
  );

  function measureForTarget(name: string) {
    if (!panel) return;
    viewport = { width: innerWidth, height: innerHeight };
    const primary = `[data-tour-target="${name}"]`;
    const targets = name === "claim-nudge" ? primary + ", .practice-node, [data-tour-target='claim-list']" : primary;
    highlights = Array.from(document.querySelectorAll(targets)).flatMap((target) => {
      const rect = target.getBoundingClientRect();
      if (!rect.width || !rect.height || rect.right <= 0 || rect.bottom <= 0 ||
        rect.left >= innerWidth || rect.top >= innerHeight) return [];
      const left = Math.max(1, rect.left - 5);
      const top = Math.max(1, rect.top - 5);
      return [{ left, top, width: Math.min(rect.width + 10, innerWidth - left),
        height: Math.min(rect.height + 10, innerHeight - top) }];
    });
    const spotlight = highlights[0];
    const width = panel.offsetWidth;
    const height = panel.offsetHeight;
    const margin = 14;
    if (!spotlight || innerWidth < 780) {
      position = { left: Math.max(margin, innerWidth - width - margin), top: Math.max(margin, innerHeight - height - margin) };
      return;
    }
    const right = spotlight.left + spotlight.width + margin;
    const left = spotlight.left - width - margin;
    const below = spotlight.top + spotlight.height + margin;
    if (name === "claim-nudge") {
      position = { left: Math.max(margin, innerWidth - width - margin),
        top: Math.max(margin, Math.min(below, innerHeight - height - margin)) };
      return;
    }
    position = right + width <= innerWidth - margin
      ? { left: right, top: Math.min(spotlight.top, innerHeight - height - margin) }
      : left > margin
        ? { left, top: Math.min(spotlight.top, innerHeight - height - margin) }
        : { left: Math.min(Math.max(margin, spotlight.left), innerWidth - width - margin), top: Math.min(below, innerHeight - height - margin) };
  }

  function measure() { measureForTarget(targetName); }

  onMount(() => {
    deviceName = app.identity?.label || app.localNode?.label || "";
    const outside = (event: Event) => {
      if (event.target instanceof Element && event.target.closest("[data-first-run], [data-tour-action]")) {
        if (event.type === "click") void tick().then(measure);
        return;
      }
      onClose(false);
    };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(true); };
    // The spotlight is paint-only. An outside interaction dismisses the tour
    // and the original event still reaches the control the user picked.
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("click", outside, true);
    window.addEventListener("focusin", outside, true);
    window.addEventListener("keydown", escape);
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    void tick().then(measure);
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

  const targetName = $derived(step === "claim" && !done ? "claim-nudge" : "this-device");
  $effect(() => {
    const currentTarget = targetName;
    if (panel) void tick().then(() => measureForTarget(currentTarget));
  });

  $effect(() => {
    if (steps[step] && heading) heading.focus({ preventScroll: true });
  });

  async function saveDevice(event: SubmitEvent) {
    event.preventDefault();
    if (busy || !deviceName.trim()) return;
    busy = true;
    error = "";
    try {
      if (await app.setIdentityLabel(deviceName.trim())) onStep("fleet");
      else error = "The name couldn't be saved. You can try again or skip the tour.";
    } finally {
      busy = false;
    }
  }

  async function saveFleet(event: SubmitEvent) {
    event.preventDefault();
    if (busy) return;
    if (existingFleet || join) {
      onStep("activate");
      return;
    }
    if (!ownerName.trim()) return;
    busy = true;
    error = "";
    try {
      await app.startFleet(ownerName);
      onStep("activate");
    } catch (failure) {
      error = String(failure);
    } finally {
      busy = false;
    }
  }
</script>

<svg class="overlay" width={viewport.width} height={viewport.height} aria-hidden="true">
  <path class="shade" d={shade} fill-rule="evenodd" />
  {#each highlights as box}
    <rect class="spotlight" x={box.left} y={box.top} width={box.width} height={box.height} rx="7" />
  {/each}
</svg>

<div class="tour" data-first-run role="dialog" aria-labelledby="first-run-title"
  bind:this={panel} style:left={position.left + "px"} style:top={position.top + "px"}>
  <header>
    <span class="progress">Quick setup · {steps[step].index} of 4</span>
    <h2 id="first-run-title" tabindex="-1" bind:this={heading}>{steps[step].title}</h2>
  </header>

  {#if step === "name"}
    <form onsubmit={saveDevice}>
      <p>This is the name you'll see on the graph and on your other computers.</p>
      <label>Device name <input bind:value={deviceName} required maxlength="120" /></label>
      {#if error}<p class="error" role="alert">{error}</p>{/if}
      <div class="actions">
        <button type="button" class="skip" onclick={() => onClose(true)}>Skip tour</button>
        <button class="btn primary" disabled={busy || !deviceName.trim()}>Next · Set up a fleet</button>
      </div>
    </form>
  {:else if step === "fleet"}
    <form onsubmit={saveFleet}>
      {#if existingFleet}
        <p>This device is already in {app.fleetName ? app.fleetName + "’s fleet" : "a fleet"}. You can practice claiming next.</p>
      {:else}
        <div class="choice" role="group" aria-label="Fleet setup">
          <button type="button" class:active={!join} aria-pressed={!join} onclick={() => { join = false; error = ""; }}>Start a fleet</button>
          <button type="button" class:active={join} aria-pressed={join} onclick={() => { join = true; error = ""; }}>Join a fleet</button>
        </div>
        {#if join}
          <p>Make this device claimable. On the computer that already owns the fleet, choose this device and claim it.</p>
          <button type="button" class="btn small" aria-pressed={!!app.localNode?.claimable}
            onclick={() => void app.setLocalClaimable(!app.localNode?.claimable)}>{app.localNode?.claimable ? "Stop offering this device" : "Make this device claimable"}</button>
        {:else}
          <p>Use your name as the fleet owner's name. It’s how the group of devices you own will appear.</p>
          <label>Your name <input bind:value={ownerName} required maxlength="120" autocomplete="name" placeholder="Taylor" /></label>
        {/if}
      {/if}
      {#if error}<p class="error" role="alert">{error}</p>{/if}
      <div class="actions">
        <button type="button" class="skip" onclick={() => onClose(true)}>Skip tour</button>
        <button class="btn primary" disabled={busy || (!existingFleet && !join && !ownerName.trim())
          || (join && !existingFleet && !app.localNode?.claimable)}>Next · Practice claiming</button>
      </div>
    </form>
  {:else if step === "activate"}
    <p><strong>On the computer you want to add</strong>, open its <strong>This Device</strong> card and choose <strong>Make claimable</strong>. Try that with Studio PC.</p>
    <div class="demo">
      <div><strong>Studio PC</strong><small>Demo device</small></div>
      <button class="btn small" disabled={armed} onclick={() => (armed = true)}>{armed ? "Ready to claim" : "Make claimable"}</button>
    </div>
    <div class="actions">
      <button class="skip" onclick={() => onClose(true)}>Skip tour</button>
      <button class="btn primary" disabled={!armed} onclick={() => onStep("claim")}>Next · Find and claim Studio PC</button>
    </div>
  {:else}
    {#if done}
      <p><strong>Studio PC joined your demo fleet.</strong> To add a real computer, make it claimable there and claim it here.</p>
    {:else}
      <p><strong>On the computer that owns the fleet</strong>, look for claimable devices in three places.</p>
      <ul>
        <li><strong>Top bar</strong> · the device-to-claim badge</li>
        <li><strong>Graph</strong> · a device card marked ＋ claim</li>
        <li><strong>List view</strong> · the Ready to claim group</li>
      </ul>
      {#if practiceOpen}
        <div class="demo claim-demo">
          <div><strong>Studio PC</strong><small>Demo device · ready to claim</small></div>
          <button class="btn small primary" onclick={() => { done = true; onPracticeComplete(); }}>Claim demo device</button>
        </div>
      {:else}
        <button class="btn small" onclick={onPracticeOpen}>Open demo claim</button>
      {/if}
    {/if}
    <div class="actions">
      <button class="skip" onclick={() => onClose(true)}>Skip tour</button>
      <button class="btn primary" disabled={!done} onclick={() => onClose(true)}>Start using AllMyStuff</button>
    </div>
  {/if}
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
  p, li { color: var(--ink-soft); font-size: 0.82rem; line-height: 1.5; }
  p { margin: 0 0 0.8rem; }
  p strong, li strong { color: var(--ink); }
  .error { margin-top: 0.5rem; color: var(--danger); }
  label { display: grid; gap: 0.32rem; color: var(--ink-soft); font-size: 0.78rem; }
  input {
    min-width: 0; width: 100%; padding: 0.63rem; color: var(--ink);
    background: var(--bg); border: 1px solid var(--line-strong); border-radius: var(--r-sm);
    font: inherit;
  }
  ul { margin: 0 0 0.8rem; padding-left: 1.25rem; }
  .actions { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 0.55rem; margin-top: 0.9rem; }
  .skip, .choice button { padding: 0.45rem 0.6rem; border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--surface-2); color: var(--ink-soft); font-size: 0.77rem; }
  .choice { display: flex; gap: 0.45rem; margin-bottom: 0.7rem; }
  .choice button.active { background: var(--accent-soft); border-color: var(--accent); color: var(--ink); }
  .demo {
    display: flex; gap: 0.6rem; align-items: center; justify-content: space-between;
    padding: 0.65rem; border: 1px solid var(--line-strong); background: var(--bg); border-radius: var(--r-sm);
  }
  .demo strong, .demo small { display: block; }
  .demo small { color: var(--ink-soft); font-size: 0.73rem; margin-top: 0.2rem; }
  .claim-demo { border-color: var(--accent); }
  .btn { white-space: normal; }
  button:disabled { opacity: 0.54; cursor: default; }
</style>

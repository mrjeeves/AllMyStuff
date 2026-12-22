<script lang="ts">
  import type { Snippet } from "svelte";
  import { app } from "../store.svelte";
  import KvmPowerInputs from "./KvmPowerInputs.svelte";

  let { nodeId, suppressed = false, wide = false, label, children }: {
    nodeId: string;
    label?: string;
    suppressed?: boolean;
    wide?: boolean;
    children: Snippet<[string | undefined]>;
  } = $props();

  const tooltipId = $props.id();
  let anchor = $state<HTMLSpanElement>();
  let hovered = $state(false);
  let focused = $state(false);
  let position = $state({ left: 0, top: 0, above: false });
  const visible = $derived((hovered || focused) && !suppressed);

  $effect(() => {
    const trigger = anchor;
    if (!trigger || !visible) return;
    const place = () => {
      const rect = trigger.getBoundingClientRect();
      const width = Math.min(164, window.innerWidth - 16);
      const above = rect.bottom + 96 > window.innerHeight && rect.top > 96;
      position = {
        left: Math.max(8, Math.min((rect.left + rect.right - width) / 2, window.innerWidth - width - 8)),
        top: above ? rect.top - 6 : rect.bottom + 6,
        above,
      };
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  });

  function portal(node: HTMLElement) {
    document.body.append(node);
    return { destroy: () => node.remove() };
  }
</script>

<span
  bind:this={anchor}
  class="trigger"
  class:wide
  role="presentation"
  onpointerenter={(event) => { if (event.pointerType !== "touch") hovered = true; }}
  onpointerleave={() => (hovered = false)}
  onfocusin={(event) => (focused = event.target instanceof HTMLElement && event.target.matches(":focus-visible"))}
  onfocusout={() => (focused = false)}
  onkeydown={(event) => { if (event.key === "Escape") { focused = false; hovered = false; } }}
>
  {@render children(visible ? tooltipId : undefined)}
</span>

{#if visible}
  <div
    use:portal
    id={tooltipId}
    role="tooltip"
    class="power-tooltip"
    class:above={position.above}
    style:left={`${position.left}px`}
    style:top={`${position.top}px`}
  >
    {#if label}<strong>{label}</strong>{/if}
    <KvmPowerInputs signals={app.kvmPowerSignals(nodeId)} />
  </div>
{/if}

<style>
  .trigger { display: inline-flex; }
  .power-tooltip strong { display:block; margin-bottom:.35em; font-size:.8rem; }
  .trigger.wide { display: flex; width: 100%; }
  .power-tooltip {
    position: fixed;
    z-index: 10000;
    box-sizing: border-box;
    width: min(164px, calc(100vw - 16px));
    padding: 0.5rem 0.65rem;
    border: 1px solid var(--line);
    border-radius: var(--r-sm);
    background: var(--surface);
    color: var(--ink);
    box-shadow: 0 6px 18px #0006;
    pointer-events: none;
  }
  .above { transform: translateY(-100%); }
</style>

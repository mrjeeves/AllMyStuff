<script lang="ts">
  import type { Snippet } from "svelte";
  let { label, tip, children }: { label: string; tip: string; children: Snippet } = $props();
  const id = $props.id();
  let row: HTMLDivElement;
  let trigger: HTMLButtonElement;
  let visible = $state(false);
  let delay: ReturnType<typeof setTimeout> | undefined;
  function hide() {
    clearTimeout(delay);
    visible = false;
  }
  function hover(e: PointerEvent) {
    if (e.pointerType !== "touch" && !e.buttons) delay = setTimeout(() => (visible = true), 350);
  }
  function place(el: HTMLElement) {
    const ctrl = new AbortController();
    const { signal } = ctrl;
    function position() {
      const box = row.getBoundingClientRect();
      const top = box.top > el.offsetHeight + 12 ? box.top - el.offsetHeight - 5 : box.bottom + 5;
      el.style.left = Math.max(8, Math.min(box.right - el.offsetWidth, innerWidth - el.offsetWidth - 8)) + "px";
      el.style.top = Math.max(8, Math.min(top, innerHeight - el.offsetHeight - 8)) + "px";
    }
    position();
    window.addEventListener("resize", position, { signal });
    // Tabbing into the help button can scroll its dialog after focus.
    // Keep keyboard help anchored while the button is still visible.
    function scrolled(event: Event) {
      if (!trigger.matches(":focus-visible")) return hide();
      const bounds = event.target instanceof Element ? event.target.getBoundingClientRect() : null;
      const button = trigger.getBoundingClientRect();
      if (button.bottom <= (bounds?.top ?? 0) || button.top >= (bounds?.bottom ?? innerHeight)) return hide();
      position();
    }
    window.addEventListener("scroll", scrolled, { capture: true, signal });
    window.addEventListener(
      "pointerdown",
      (e) => {
        if (!row.contains(e.target as Node)) hide();
      },
      { capture: true, signal }
    );
    window.addEventListener(
      "keydown",
      (e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          hide();
        }
      },
      { signal, capture: true }
    );
    return { destroy: () => ctrl.abort() };
  }
  $effect(() => () => clearTimeout(delay));
</script>

<div
  class="field"
  role="presentation"
  bind:this={row}
  onpointerenter={hover}
  onpointerleave={(e) => {
    if (e.pointerType !== "touch") hide();
  }}
  onfocusout={(e) => {
    if (!row.contains(e.relatedTarget as Node | null)) hide();
  }}
>
  <div>{@render children()}</div>
  <button
    type="button"
    bind:this={trigger}
    aria-label={"About " + label}
    aria-describedby={visible ? id : undefined}
    onfocus={(e) => {
      if (e.currentTarget.matches(":focus-visible")) visible = true;
    }}
    onclick={(e) => {
      clearTimeout(delay);
      visible = e.detail === 0 || !visible;
    }}>?</button
  >
  {#if visible}<div role="tooltip" {id} use:place>{tip}</div>{/if}
</div>

<style>
  .field {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 0.45rem;
    align-items: center;
  }
  button {
    display: grid;
    place-items: center;
    width: 2rem;
    height: 2rem;
    border: none;
    background: none;
    cursor: help;
    color: var(--ink-soft);
    font: inherit;
    font-size: 0;
    padding: 0;
  }
  button::before {
    display: grid;
    place-items: center;
    content: "?";
    font-size: 0.8rem;
    font-weight: 700;
    line-height: 1;
    width: 1.2rem;
    height: 1.2rem;
    border: 1.5px solid currentColor;
    border-radius: 50%;
  }
  button:hover,
  button:focus-visible,
  button[aria-describedby] {
    color: var(--accent-ink);
  }
  [role="tooltip"] {
    position: fixed;
    z-index: 8;
    pointer-events: none;
    max-width: min(20rem, calc(100vw - 1.5rem));
    padding: 0.7rem 0.85rem;
    line-height: 1.4;
    font-size: 0.91rem;
    color: var(--ink);
    background: var(--surface-2);
    border: 1px solid var(--line-strong);
    border-radius: 0.8rem;
    box-shadow: 0 0.4rem 1.5rem #0004;
  }
</style>

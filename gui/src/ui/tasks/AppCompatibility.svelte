<script lang="ts">
  import type { Compatibility } from "../../app-compatibility";
  import Icon from "./Icon.svelte";
  let { info, review = false }: { info: Compatibility; review?: boolean } = $props();
</script>

{#snippet status()}
  <span class="status" aria-live="polite" aria-atomic="true">
    <Icon
      name={info.level === "conflict" ? "alert" : info.level === "desktop" ? "remote" : "monitorPhone"}
      size={18}
    />
    <span><strong>{info.title}</strong><span class="reason">{info.reason}</span></span>
  </span>
{/snippet}
{#snippet tips()}
  {#each info.details as text}<p>{text}</p>{/each}
{/snippet}
<div
  class="compatibility"
  class:review
  class:conflict={info.level === "conflict"}
  aria-label="Device compatibility"
  role="group"
>
  {#if review}
    {#if info.details.length > 1}
      <details>
        <summary>{@render status()}<span class="explain">Why?</span><Icon name="next" size={13} /></summary>
        {@render tips()}
      </details>
    {:else}
      {@render status()}
      {@render tips()}
    {/if}
  {:else if info.details.length}
    <details>
      <summary>{@render status()}<Icon name="next" size={13} /></summary>
      <div class="tips">{@render tips()}</div>
    </details>
  {:else}
    {@render status()}
  {/if}
</div>

<style>
  .compatibility {
    min-width: 0;
    flex: 1 1 10rem;
    font-size: 0.88em;
    line-height: 1.35;
    color: var(--ink);
    overflow-wrap: anywhere;
  }
  .review {
    margin: 0.7em 0 1em;
    background: var(--bg);
    border-radius: 0.85em;
    border: 1px solid var(--line);
    padding: 0.8em 1em;
  }
  .status,
  summary {
    display: flex;
    align-items: center;
    gap: 0.55em;
  }
  .status {
    flex: 1;
  }
  .status :global(svg) {
    flex-shrink: 0;
    color: var(--accent-ink);
  }
  .status strong,
  .reason {
    display: block;
  }
  .explain {
    color: var(--accent-ink);
    font-weight: 600;
  }
  .review summary > :global(svg) {
    transform: rotate(90deg);
  }
  .review details[open] summary > :global(svg) {
    transform: rotate(-90deg);
  }
  .reason,
  p {
    color: var(--ink-soft);
  }
  .conflict .status :global(svg),
  .conflict strong {
    color: var(--warn);
  }
  p {
    margin: 0.45em 0 0;
  }
  summary {
    cursor: pointer;
    min-height: 2.6em;
    padding: 0.2em 0.35em;
    border-radius: 0.6em;
    list-style: none;
  }
  summary::-webkit-details-marker {
    display: none;
  }
  summary:hover,
  details[open] summary {
    background: var(--bg);
  }
  summary > :global(svg) {
    transform: rotate(-90deg);
    flex-shrink: 0;
  }
  details[open] summary > :global(svg) {
    transform: rotate(90deg);
  }
  .tips {
    position: absolute;
    bottom: 100%;
    left: 0;
    right: 0;
    padding: 0.6rem 0.85rem 0.9rem;
    max-height: 32dvh;
    overflow: auto;
    background: var(--surface);
    border: 1px solid var(--line-strong);
    border-radius: 1em;
    box-shadow: 0 6px 30px #0004;
  }
  @media (max-width: 530px) {
    .compatibility:not(.review) {
      flex-basis: 100%;
      order: -2;
    }
  }
</style>

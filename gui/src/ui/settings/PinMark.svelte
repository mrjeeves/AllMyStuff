<script lang="ts">
  import Icon from "../tasks/Icon.svelte";
  let { icon }: { icon: string } = $props();
</script>

<span class="mark" aria-hidden="true">
  {#if icon === "crown"}
    <svg
      width="23"
      height="23"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.8"
      stroke-linejoin="round"
      stroke-linecap="round"
      aria-hidden="true"
    >
      <path d="M4.5 16 2 6l5.5 4 4.5-7 4.5 7L22 6l-2.5 10h-15ZM5.5 20h13" />
    </svg>
  {:else}<Icon name={icon} size={23} />{/if}
</span>

<style>
  .mark {
    color: var(--tint, var(--tone));
    width: var(--mark-size,2.65rem);
    height: var(--mark-size,2.65rem);
    border-radius: 0.85rem;
    display: grid;
    place-items: center;
    background: color-mix(in srgb, var(--tint, var(--tone)) 14%, var(--surface));
    border: 1px solid color-mix(in srgb, var(--tint, var(--tone)) 22%, transparent);
  }
</style>

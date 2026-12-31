<script lang="ts">
  import Icon from "../tasks/Icon.svelte";
  let {
    title,
    hint,
    checked,
    change,
    disabled = false,
    icon,
  }: {
    title: string;
    hint?: string;
    checked: boolean;
    change: (value: boolean) => void;
    disabled?: boolean;
    icon?: string;
  } = $props();
  const uid = $props.id();
</script>

<label class:disabled>
  {#if icon}<span class="icon"><Icon name={icon} size={20} /></span>{/if}
  <span class="copy"
    >{title}
    {#if hint}<small id={uid}>{hint}</small>{/if}
  </span>
  <input
    type="checkbox"
    role="switch"
    aria-label={title}
    aria-describedby={hint ? uid : undefined}
    {checked}
    {disabled}
    onchange={(e) => change(e.currentTarget.checked)}
  />
</label>

<style>
  label {
    display: flex;
    align-items: center;
    gap: 0.8rem;
    min-height: 3.4rem;
    font-size: 0.97rem;
    font-weight: 600;
    cursor: pointer;
    padding-block: 0.7rem;
  }
  .copy {
    flex: 1;
    min-width: 0;
  }
  .icon {
    color: var(--tone, var(--accent-ink));
    display: grid;
    place-items: center;
    width: 1.4rem;
  }
  small {
    display: block;
    color: var(--ink-soft);
    font-weight: 400;
    font-size: 0.85rem;
    line-height: 1.4;
    margin-top: 0.15rem;
  }
  input {
    appearance: none;
    flex: none;
    cursor: inherit;
    border: 0;
    padding: 3px;
    border-radius: 2rem;
    width: 2.85rem;
    height: 1.65rem;
    margin: 0;
    background: var(--ink-soft);
  }
  input:before {
    content: "";
    width: calc(1.65rem - 6px);
    aspect-ratio: 1;
    border-radius: 50%;
    display: block;
    background: white;
    box-shadow: 0 1px 3px #0004;
  }
  input:checked {
    background: var(--accent);
  }
  input:checked:before {
    transform: translateX(1.2rem);
  }
  input:focus-visible {
    outline: 2px solid var(--ink);
    outline-offset: 3px;
  }
  .disabled {
    opacity: 0.65;
    cursor: default;
  }
  @media (prefers-reduced-motion: no-preference) {
    input:before {
      transition: transform 0.14s ease;
    }
    input {
      transition: background-color 0.14s ease;
    }
  }
  @media (forced-colors: active) {
    input {
      appearance: auto;
    }
    input:before {
      content: none;
    }
  }
</style>

<script lang="ts">
  import { colors, symbols } from "../../fleet-apps";
  import AppIcon from "./AppIcon.svelte";
  import Icon from "./Icon.svelte";
  let { icon = $bindable(), fallback }: { icon?: string; fallback: string } = $props();
  let open = $state(false);
  const symbol = $derived(
    icon?.split(":")[0] ??
      {
        binary: "code",
        "binary-server": "film",
        browser: "sites",
        "browser-server": "sites",
        checklist: "list",
        room: "rooms",
        service: "server",
      }[fallback] ??
      "cube"
  );
  const color = $derived(icon?.split(":")[1] ?? "indigo");
</script>

<button
  class="preview"
  type="button"
  aria-label="Choose app icon"
  aria-expanded={open}
  onclick={() => (open = !open)}
  title="Choose app icon"
>
  <AppIcon id={icon ?? fallback} size={54} />
  <span><Icon name="edit" size={12} /></span>
</button>
{#if open}
  <div class="picker" role="group" aria-label="App icon">
    <header>
      <strong>App icon</strong>
      <button type="button" class="btn small" disabled={!icon} onclick={() => (icon = undefined)}>Reset</button>
      <button type="button" class="btn small" onclick={() => (open = false)}>Done</button>
    </header>
    <div class="colors">
      {#each Object.entries(colors) as [name, stops]}
        <button
          type="button"
          aria-label={"Color " + name}
          title={name}
          aria-pressed={!!icon && name === color}
          onclick={() => (icon = symbol + ":" + name)}
        >
          <span style:background={"linear-gradient(145deg," + stops.join(",") + ")"}
            >{#if icon && name === color}✓{/if}</span
          >
        </button>
      {/each}
    </div>
    <div class="symbols">
      {#each Object.entries(symbols) as [id, title]}
        <button
          type="button"
          aria-label={title + " icon"}
          {title}
          aria-pressed={!!icon && symbol === id}
          onclick={() => (icon = id + ":" + color)}
        >
          <AppIcon id={id + ":" + color} size={34} />
        </button>
      {/each}
    </div>
  </div>
{/if}

<style>
  .preview,
  .symbols button,
  .colors button {
    position: relative;
    background: none;
    border: 0;
    padding: 0;
    cursor: pointer;
    color: white;
    display: grid;
    place-items: center;
  }
  .preview > span {
    position: absolute;
    bottom: -4px;
    right: -5px;
    background: var(--panel, #282238);
    padding: 4px;
    border: 1px solid var(--line-strong);
    border-radius: 50%;
    display: grid;
    color: var(--ink);
  }
  .picker {
    container-type: inline-size;
    grid-column: 1/-1;
    background: var(--bg);
    border: 1px solid var(--line);
    border-radius: 1rem;
    padding: 0.8em;
  }
  header {
    display: flex;
    gap: 0.4em;
    align-items: center;
  }
  header strong {
    margin-right: auto;
  }
  .colors,
  .symbols {
    display: grid;
    grid-template-columns: repeat(8, minmax(0, 1fr));
    gap: 4px;
    margin-top: 0.65em;
  }
  .colors {
    border-bottom: 1px solid var(--line);
    padding-bottom: 0.65em;
  }
  .colors button span {
    display: grid;
    place-items: center;
    border-radius: 50%;
    font-weight: 800;
    width: 30px;
    height: 30px;
  }
  .symbols button,
  .colors button {
    min-height: 44px;
    border-radius: 0.75em;
  }
  .symbols button[aria-pressed="true"],
  .colors button[aria-pressed="true"] {
    box-shadow: inset 0 0 0 2px var(--accent);
  }
  button:hover {
    background: var(--line);
  }
  @container (max-width:365px) {
    .symbols {
      grid-template-columns: repeat(6, 1fr);
    }
    .colors {
      grid-template-columns: repeat(4, 1fr);
    }
  }
  @container (max-width:266px) {
    .symbols {
      grid-template-columns: repeat(4, 1fr);
    }
  }
</style>

<script lang="ts">
  import { appIcon } from "../../fleet-apps";
  import { isBuiltIn } from "../../task-navigation";
  import { recentDescription, type Item } from "./catalog";
  import AppIcon from "./AppIcon.svelte";
  import Icon from "./Icon.svelte";

  let {
    items,
    large,
    wide,
    clear,
    go,
  }: {
    items: Item[];
    large: boolean;
    wide: boolean;
    clear: () => void;
    go: (item: Item, direct: boolean) => void;
  } = $props();

  const id = $props.id();
  function artwork(item: Item) {
    if (item.userApp) return appIcon(item.userApp.app);
    const target = item.shortcut;
    if (target && "task" in target && isBuiltIn(target.task)) return target.task;
    return undefined;
  }
</script>

<div class="recent" class:large class:wide={large && wide}>
  <header>
    <Icon name="recent" size={18} />
    <strong>Recent</strong>
    {#if items.length}
      <button class="clear" aria-label="Clear recent history" onclick={clear}>Clear</button>
    {/if}
  </header>
  {#if items.length}
    <div class="entries">
      {#each items.slice(0, large ? 6 : 2) as item, i (item.key)}
        {@const art = artwork(item)}
        {@const detail = recentDescription(item)}
        <!-- A remote target must reopen its chooser, never take control on tap. -->
        <button
          class="entry"
          aria-label={item.title}
          aria-describedby={id + "-" + i}
          title={item.title + " · " + detail}
          onclick={() => go(item, item.page !== "remote")}
        >
          {#if art}
            <AppIcon id={art} size={26} />
          {:else}
            <span class="symbol" data-kind={item.action ?? item.kind}>
              <Icon name={item.icon ?? item.action ?? item.kind} size={17} />
            </span>
          {/if}
          <span class="copy"><strong>{item.title}</strong><small id={id + "-" + i}>{detail}</small></span>
        </button>
      {/each}
    </div>
  {:else}
    <p>Apps, devices and files you open will appear here.</p>
  {/if}
</div>

<style>
  .recent {
    display: flex;
    flex-direction: column;
    height: 100%;
    padding: 0.3em 0.65em 0.45em;
  }
  header,
  .entry {
    display: flex;
    align-items: center;
    gap: 0.55em;
    min-width: 0;
  }
  header {
    padding-left: 0.2em;
    min-height: 2.25em;
  }
  header :global(svg) {
    color: var(--accent-ink);
  }
  button {
    background: none;
    color: inherit;
    padding: 0;
    font: inherit;
    border: none;
    cursor: pointer;
    border-radius: 0.6em;
  }
  button:hover,
  button:focus-visible {
    background: var(--surface-2);
  }
  .clear {
    margin-left: auto;
    color: var(--accent-ink);
    padding: 0.55em 0.35em;
    font-size: 0.88em;
  }
  .entries {
    display: grid;
    flex: 1;
    min-height: 0;
    grid-auto-rows: minmax(0, 1fr);
    grid-template-columns: minmax(0, 1fr);
  }
  .entry {
    text-align: left;
    padding: 0 0.2em;
  }
  .symbol {
    display: grid;
    place-items: center;
    border-radius: 0.5em;
    flex: none;
    width: 26px;
    height: 26px;
    color: var(--tone);
    background: color-mix(in srgb, var(--tone) 15%, transparent);
  }
  .copy {
    min-width: 0;
  }
  .copy strong,
  small {
    display: block;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .copy strong {
    font-size: 0.93em;
  }
  small,
  p {
    color: var(--ink-soft);
    font-size: 0.86em;
  }
  p {
    margin: auto 0;
    padding: 0.25em;
  }
  .large:not(.wide) .entries {
    grid-template-rows: repeat(6, minmax(0, 1fr));
  }
  .wide .entries {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
  @container widget (max-height: 10em) {
    small {
      display: none;
    }
  }
  /* Keep the six targets easy to tap in a short two-row widget. */
  @container widget (max-height: 310px) {
    .large small {
      display: none;
    }
    .large:not(.wide) .entries {
      grid-template: repeat(3, minmax(0, 1fr)) / repeat(2, minmax(0, 1fr));
    }
    .large:not(.wide) .entry {
      flex-direction: column;
      justify-content: center;
      text-align: center;
      gap: 0.25em;
    }
    .large:not(.wide) .copy {
      max-width: 100%;
    }
    .large:not(.wide) .copy strong {
      display: -webkit-box;
      -webkit-line-clamp: 2;
      line-clamp: 2;
      -webkit-box-orient: vertical;
      white-space: normal;
      overflow-wrap: anywhere;
      line-height: 1.1;
      font-size: 0.83em;
    }
  }
  @container widget (max-width: 13em) {
    .recent {
      font-size: 0.94em;
    }
    .entry {
      gap: 0.4em;
    }
  }
  @container widget (max-height: 7.2em) {
    .recent {
      padding-block: 0 0.15em;
      font-size: 0.85em;
    }
    header {
      min-height: 1.8em;
    }
    .clear {
      padding-block: 0.3em;
    }
  }
</style>

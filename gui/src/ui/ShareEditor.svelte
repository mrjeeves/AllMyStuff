<script lang="ts">
  import { tick } from "svelte";
  import type { EditorChoice } from "../share-access";
  import Icon from "./tasks/Icon.svelte";

  let { items, disabled, folderReason, onfolder, ontoggle }: {
    items: EditorChoice[];
    disabled: boolean;
    folderReason: string | null;
    onfolder: () => void;
    ontoggle: (key: string) => void;
  } = $props();

  const folders = $derived(items.filter(i => i.key.startsWith("folder:")));
  const sites = $derived(items.filter(i => i.key.startsWith("site:")));
  const extra = $derived(items.filter(i => i.key.startsWith("other:")));
  const access = $derived(items.filter(i => i.key === "console" || i.key === "terminal"));
  const active = $derived(access.filter(i => i.selected));
  let expanded = $state(false);
  let editor: HTMLDivElement;
  let linked = $state("");

  // Locate the saved choice without changing its selection. Labels can repeat.
  export async function revealChoice(key: string) {
    linked = key;
    if (access.some(i => i.key === key)) expanded = true;
    await tick();
    if (!editor || linked!==key) return;
    const button = [...editor.querySelectorAll<HTMLButtonElement>("[data-choice]")]
      .find(el => el.dataset.choice === key);
    button?.focus({preventScroll:true});
    button?.scrollIntoView({block:"nearest"});
  }
</script>

{#snippet item(option: EditorChoice)}
  <button type="button" class="resource" class:linked={linked===option.key} data-choice={option.key} aria-pressed={option.selected}
    disabled={disabled || (!option.selected && option.available === false)} onclick={() => ontoggle(option.key)}>
    <span class="mark" aria-hidden="true">{option.selected ? "✓" : ""}</span>
    <span><strong>{option.label}</strong>{#if option.detail}<small>{option.detail}</small>{/if}</span>
  </button>
{/snippet}

<div class="share-editor" bind:this={editor}>
  <div class="resources">
    {#each [folders, sites] as options, index}
      <section class:sites={index === 1}>
        <header>
          <span class="symbol"><Icon name={index ? "sites" : "files"} size={20}/></span>
          <strong>{index ? "Services" : "Folders & drives"}</strong>
          <span class="total">{options.filter(i => i.selected).length}</span>
        </header>
        {#each options as option (option.key)}
          {@render item(option)}
        {:else}
          <p>{index ? "No services available. Host a service on this device to share it here."
            : folderReason || "Choose a single folder to keep the rest of the drive private."}</p>
        {/each}
        {#if !index}
          <button type="button" class="choose" class:linked={linked==="files"} data-choice="files" disabled={disabled || !!folderReason}
            title={folderReason || undefined} onclick={onfolder}><Icon name="add" size={16}/> Choose folder or drive</button>
        {/if}
      </section>
    {/each}
  </div>
  {#if extra.length}
    <section class="extra">
      <strong>Other permissions</strong>
      {#each extra as option (option.key)}{@render item(option)}{/each}
    </section>
  {/if}
  <section class="access" class:active={active.length}>
    <button type="button" class="disclosure" aria-expanded={expanded} onclick={() => expanded = !expanded}>
      <Icon name={active.length ? "alert" : "lock"} size={18}/>
      <span><strong>Device access</strong>
        <small>{active.length ? active.map(i => i.label).join(" · ") + " selected" : "Remote Control and Terminal"}</small>
      </span>
      <span class="risk">High risk</span>
      <Icon name="next" size={16}/>
    </button>
    {#if expanded}
      <p>For one-time help, try a Chat call or Support. Use External managers in Fleet settings for trusted administrators.</p>
      {#each access as option (option.key)}
        {@render item(option)}
      {/each}
    {/if}
  </section>
</div>

<style>
  .share-editor button.linked { outline:2px solid var(--accent-ink);outline-offset:-2px }
  .share-editor {container:editor / inline-size;min-width:0;text-align:left;overflow-wrap:anywhere}
  .resources {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.8em}
  section {--tone:#d0adff;background:var(--bg);border:1px solid var(--line);border-radius:13px;
    display:flex;flex-direction:column;gap:.42em;min-width:0;padding:.8em}
  .sites {--tone:#6ae6e0}
  section:has(.resource[aria-pressed=true]) {border-color:color-mix(in srgb,var(--tone) 35%,var(--line))}
  header,.disclosure,.resource,.choose {display:flex;align-items:center;gap:.65em}
  header {margin-bottom:.24em;letter-spacing:-.015em}
  .symbol,.total {color:var(--tone);background:color-mix(in srgb,var(--tone) 12%,transparent);display:grid;place-items:center;flex:none}
  .symbol {border-radius:10px;width:2.25em;height:2.25em}
  .total {border-radius:99px;margin-left:auto;font-weight:650;padding:.14em .55em;font-size:.85em}
  button {font:inherit;background:none;color:var(--ink);text-align:left;border:1px solid transparent;
    border-radius:9px;cursor:pointer;white-space:normal;overflow-wrap:anywhere;padding:.52em;line-height:1.35}
  .resource:focus {outline:2px solid var(--tone);outline-offset:1px}
  button:focus-visible {outline:2px solid var(--accent-ink);outline-offset:2px}
  .resource {font-size:.95em;width:100%;min-height:2.75em;background:var(--surface)}
  button:disabled {cursor:default;opacity:.65}
  .resource span:nth-child(2),.disclosure span {min-width:0}
  .mark {display:grid;place-items:center;flex:none;width:1.25em;height:1.25em;line-height:1;border:1px solid var(--line-strong);border-radius:5px}
  .resource[aria-pressed=true] {background:color-mix(in srgb,var(--tone) 10%,var(--bg))}
  [aria-pressed=true] .mark {background:var(--tone);color:#09091a;border-color:var(--tone);font-weight:800}
  .choose {justify-content:center;font-weight:650;min-height:2.8em;font-size:.94em;
    margin-top:auto;color:var(--tone);border:1px dashed color-mix(in srgb,var(--tone) 45%,transparent)}
  .resource:enabled:hover,.choose:enabled:hover,.disclosure:hover {border-color:var(--tone);background:var(--surface-2)}
  p,small {display:block;color:var(--ink-soft);font-size:.9em;line-height:1.42}
  p {margin:.15em .18em .45em}
  .extra,.access {margin-top:.8em}
  .access {--tone:#ffbf79;padding:.38em}
  .access p {margin:.05em .6em .45em}
  .access.active {border-color:#845638;background:#211a1b}
  .disclosure {width:100%}
  .disclosure :global(svg:first-child),.active small,.risk {color:var(--tone)}
  .risk {margin-left:auto;font-size:.82em;white-space:nowrap;font-weight:650}
  .disclosure[aria-expanded=true] :global(svg:last-child) {transform:rotate(90deg)}
  @container editor (max-width:29em) {.resources {grid-template-columns:minmax(0,1fr)}.resource {min-height:44px}}
</style>

<script module lang="ts">
  import type { Emoji, EmojiMartData } from "@emoji-mart/data";

  const categories = [
    ["people", "😄", "Smileys & people"], ["nature", "🐻", "Animals & nature"],
    ["foods", "🍎", "Food & drink"], ["activity", "⚽", "Activities"],
    ["places", "🚗", "Travel & places"], ["objects", "💡", "Objects"],
    ["symbols", "💕", "Symbols"], ["flags", "🏁", "Flags"],
  ];
  const tones = ["Default", "Light", "Medium light", "Medium", "Medium dark", "Dark"];
  const hands = ["👋","👋🏻","👋🏼","👋🏽","👋🏾","👋🏿"];
  // Only remember picker choices in this window, never scan message history.
  let recent = $state<string[]>([]);
  let tone = $state(0);
  let catalog = $state.raw<EmojiMartData>();
</script>

<script lang="ts">
  import { tick } from "svelte";
  import { searchEmoji } from "../chat-emoji";

  let { input, disabled = false }: {
    input: HTMLTextAreaElement | HTMLInputElement | undefined;
    disabled?: boolean;
  } = $props();
  let trigger: HTMLButtonElement;
  let search = $state<HTMLInputElement>();
  let results = $state<HTMLDivElement>();
  let pinned = $state<string[]>([]);
  let open = $state(false);
  let failed = $state(false);
  let query = $state("");
  let selected = $state(0);
  const term = $derived(query.trim().toLowerCase());
  const entries = $derived.by((): Emoji[] => {
    if (!catalog) return [];
    const {categories: groups, emojis} = catalog;
    if (!term) {
      const category = groups.find(c => c.id === categories[selected][0]);
      return category?.emojis.map(id => emojis[id]).filter(Boolean) ?? [];
    }
    return searchEmoji(emojis, term);
  });

  async function toggle() {
    open = !open;
    if (!open) return;
    // Hold the row still until the next opening, so consecutive clicks
    // at the same point always choose the same emoji.
    pinned = recent.slice();
    query = "";
    failed = false;
    await tick();
    search?.focus({ preventScroll:true });
    if (!catalog) {
      try {
        // Splits the local catalog into its own chunk. No CDN or network lookup.
        const data = await import("@emoji-mart/data");
        catalog = data.default as unknown as EmojiMartData;
      } catch {
        failed = true;
      }
    }
  }

  function choose(emoji: Emoji) {
    if (!input || disabled) return;
    const glyph = (emoji.skins[tone] ?? emoji.skins[0]).native;
    input.setRangeText(glyph, input.selectionStart ?? input.value.length,
      input.selectionEnd ?? input.value.length, "end");
    input.dispatchEvent(new Event("input", { bubbles:true }));
    recent = [emoji.id, ...recent.filter(id => id !== emoji.id)].slice(0, 8);
    // Keep the panel open for a run of emoji. Enter in the composer still sends.
    input.focus({ preventScroll:true });
  }

  function popup(panel: HTMLDivElement) {
    // The top layer escapes the narrow call sidebar and the scrolling chat log.
    panel.showPopover?.();
    function position() {
      const rect = trigger.getBoundingClientRect();
      const left = Math.min(rect.right - panel.offsetWidth / 2, innerWidth - panel.offsetWidth - 10);
      panel.style.left = Math.max(10, left) + "px";
      panel.style.bottom = Math.max(8, innerHeight - rect.top + 18) + "px";
      panel.style.maxHeight = Math.max(100, rect.top - 28) + "px";
    }
    function outside(e: Event) {
      const node = e.target as Node;
      if (panel.contains(node) || trigger.contains(node)) return;
      if (e.type === "focusin" && node === input) return;
      open = false;
    }
    function keydown(e: KeyboardEvent) {
      if (e.isComposing) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        open = false;
        input?.focus({ preventScroll:true });
      } else if (e.target === input) {
        open = false;
      } else if (e.target instanceof HTMLButtonElement && results?.contains(e.target)) {
        const step = {ArrowLeft:-1, ArrowRight:1, ArrowUp:-8, ArrowDown:8}[e.key];
        if (!step) return;
        e.preventDefault();
        const buttons = Array.from(results.querySelectorAll("button"));
        const next = buttons.indexOf(e.target) + step;
        if (next < 0) search?.focus();
        else buttons[next]?.focus();
      }
    }
    position();
    window.addEventListener("resize", position);
    document.addEventListener("pointerdown", outside,true);
    document.addEventListener("focusin", outside,true);
    document.addEventListener("keydown", keydown,true);
    return { destroy() {
      window.removeEventListener("resize", position);
      document.removeEventListener("pointerdown", outside,true);
      document.removeEventListener("focusin", outside,true);
      document.removeEventListener("keydown", keydown,true);
    }};
  }
</script>

<button type="button" bind:this={trigger} class="smile" aria-label="Choose emoji" title="Choose emoji"
  {disabled} aria-expanded={open} aria-haspopup="dialog" onclick={toggle}>
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
    <circle cx="12" cy="12" r="9.25"/><path d="M8.5 10v.5m7-.5v.5M8 14a4.6 4.6 0 0 0 8 0"/>
  </svg>
</button>
{#if open}
  <div class="picker" role="dialog" aria-label="Emoji" popover="manual" use:popup>
    <div class="find">
      <input type="search" aria-label="Search emoji" placeholder="Search emoji" bind:this={search}
        bind:value={query} oninput={()=>{if(results)results.scrollTop=0;}}
        onkeydown={e=>{
          if (e.isComposing) return;
          if(e.key==="Enter" && entries.length){e.preventDefault();choose(entries[0]);}
          if(e.key==="ArrowDown"){e.preventDefault();results?.querySelector("button")?.focus();}
        }}/>
      <button type="button" class="glyph" title={"Change skin tone · "+tones[tone]}
        aria-label={"Change skin tone · "+tones[tone]} onclick={()=>tone=(tone+1)%tones.length}>{hands[tone]}</button>
    </div>
    <div class="grid categories">
      {#each categories as cat,i}
        <button type="button" class="glyph" title={cat[2]} aria-label={cat[2]}
          aria-pressed={!term && selected===i} onclick={()=>{selected=i;query="";if(results)results.scrollTop=0;}}>{cat[1]}</button>
      {/each}
    </div>
    <div class="results" bind:this={results}>
      {#if failed}<p>Couldn’t load emoji. Close the picker and try again.</p>
      {:else if !catalog}<p>Loading emoji…</p>
      {:else}
        {#if pinned.length && !term}
          <h4>Recent</h4>
          <div class="grid">
            {#each pinned as id}
              {@render item(catalog.emojis[id])}
            {/each}
          </div>
        {/if}
        <h4>{term?"Search results":categories[selected][2]}</h4>
        <div class="grid">
          {#each entries as emoji (emoji.id)}
            {@render item(emoji)}
          {/each}
        </div>
        {#if !entries.length}<p>No emoji found</p>{/if}
      {/if}
    </div>
  </div>
{/if}

{#snippet item(emoji:Emoji)}
  <button class="glyph" type="button" aria-label={emoji.name} title={emoji.name}
    onclick={()=>choose(emoji)}>{(emoji.skins[tone] ?? emoji.skins[0]).native}</button>
{/snippet}

<style>
  button { display:grid;place-items:center;cursor:pointer;border:0;background:none;padding:0;color:inherit; }
  .smile { flex:none;align-self:center;width:2em;height:2em;color:var(--ink-soft);border-radius:50%;font:inherit; }
  .smile svg { width:1.4em;height:1.4em; }
  .smile:disabled { opacity:.5;cursor:default; }
  .smile:hover,.smile[aria-expanded=true] { background:var(--accent-soft);color:var(--accent-ink); }
  .picker {
    position:fixed;inset:auto;margin:0;z-index:10500;
    display:flex;flex-direction:column;box-sizing:border-box;
    width:min(22em,100vw - 20px);height:22em;
    border-radius:1em;border:1px solid var(--line-strong);background:var(--surface);color:var(--ink);
    box-shadow:0 .8em 3em #0008;padding:.68em;overflow:hidden;
  }
  .find { display:flex;align-items:center;gap:.4em; }
  input { min-width:0;flex:1;border-radius:.65em;border:1px solid var(--line-strong);background:var(--bg);font:inherit;font-size:.92em;padding:.58em .8em;color:var(--ink); }
  input:focus { outline:none;border-color:var(--accent); }
  .results { overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;flex:1;min-height:0; }
  .grid { display:grid;grid-template-columns:repeat(8,minmax(0,1fr)); }
  .categories { padding:.4em 0;border-bottom:1px solid var(--line); }
  .glyph { font:1.42em/1 "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif;min-height:1.65em;border-radius:.45em; }
  .categories .glyph { font-size:1.18em; }
  .glyph:hover,.glyph[aria-pressed=true] { background:var(--accent-soft); }
  .glyph[aria-pressed=true] { box-shadow:inset 0 0 0 1px var(--accent); }
  button:focus-visible { outline:2px solid var(--accent-ink);outline-offset:-2px; }
  h4,p { font-size:.86em;margin:.8em .36em .42em;color:var(--ink-soft); }
</style>

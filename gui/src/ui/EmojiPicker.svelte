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
  import { isMobile } from "../tauri";
  import { watchChatViewport } from "../chat-viewport";

  let { input, avoid, disabled = false }: {
    input: HTMLTextAreaElement | HTMLInputElement | undefined;
    avoid?: HTMLElement;
    disabled?: boolean;
  } = $props();
  const mobile = isMobile();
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

  // Keep a touch on a picker button from blurring the draft or search
  // field and moving the picker between pointerdown and click.
  function keepKeyboard(event: PointerEvent) {
    if (mobile && (event.target as Element).closest("button") &&
        (document.activeElement === input || document.activeElement === search)) {
      event.preventDefault();
    }
  }

  async function toggle() {
    open = !open;
    if (!open) return;
    // Hold the row still until the next opening, so consecutive clicks
    // at the same point always choose the same emoji.
    pinned = recent.slice();
    query = "";
    failed = false;
    await tick();
    if (!mobile) search?.focus({ preventScroll:true });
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
    if (!mobile || document.activeElement === search) input.focus({ preventScroll:true });
  }

  function popup(panel: HTMLDivElement) {
    // The top layer escapes the narrow call sidebar and the scrolling chat log.
    panel.showPopover?.();
    function position(height: number, top: number, layoutHeight: number) {
      const rect = trigger.getBoundingClientRect();
      const anchor = avoid?.getBoundingClientRect() ?? rect;
      const edge = Math.min(top + height - 8, anchor.top - (mobile ? 6 : 18));
      // Allow the panel to overlap the composer only when there isn't
      // space for a search field and at least one row of results.
      const minimum = innerWidth >= 510 ? 96 : 130;
      const bottom = mobile ? Math.min(top + height - 8, Math.max(top + minimum, edge)) : edge;
      const available = Math.max(mobile ? 0 : 100, bottom - top - 10);
      panel.classList.toggle("compact", mobile && available < 205);
      const left = Math.min(rect.right - panel.offsetWidth / 2, innerWidth - panel.offsetWidth - 10);
      panel.style.left = Math.max(10, left) + "px";
      panel.style.bottom = (layoutHeight - bottom) + "px";
      panel.style.maxHeight = available + "px";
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
    const stop = watchChatViewport(position, { anchor: avoid });
    document.addEventListener("pointerdown", outside,true);
    document.addEventListener("focusin", outside,true);
    document.addEventListener("keydown", keydown,true);
    return { destroy() {
      stop();
      document.removeEventListener("pointerdown", outside,true);
      document.removeEventListener("focusin", outside,true);
      document.removeEventListener("keydown", keydown,true);
    }};
  }
</script>

<button type="button" bind:this={trigger} class="smile" aria-label="Choose emoji" title="Choose emoji"
  {disabled} onpointerdown={keepKeyboard} aria-expanded={open} aria-haspopup="dialog" onclick={toggle}>
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
    <circle cx="12" cy="12" r="9.25"/><path d="M8.5 10v.5m7-.5v.5M8 14a4.6 4.6 0 0 0 8 0"/>
  </svg>
</button>
{#if open}
  <div class="picker" role="dialog" tabindex="-1" aria-label="Emoji" popover="manual" use:popup onpointerdown={keepKeyboard}>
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
  :global(.mobile-chat) .find input { font-size:max(1em,16px); }
  input:focus { outline:none;border-color:var(--accent); }
  .results { overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;flex:1;min-height:0; }
  .grid { display:grid;grid-template-columns:repeat(8,minmax(0,1fr)); }
  .categories { padding:.4em 0;border-bottom:1px solid var(--line); }
  .picker:global(.compact) { padding:.32em; }
  .picker:global(.compact) .categories { padding:.1em 0; }
  .picker:global(.compact) .results h4 { display:none; }
  .picker:global(.compact) .find input { padding:.3em .55em; }
  @media (min-width:510px) {
    .picker:global(.compact) { width:min(33em,100vw - 20px);display:grid;grid-template-columns:minmax(0,1fr) auto;
      grid-template-rows:auto minmax(0,1fr);column-gap:.45em; }
    .picker:global(.compact) .categories { grid-template-columns:repeat(8,2.2em);border:0; }
    .picker:global(.compact) .results { grid-column:1/-1; }
  }
  .glyph { font:1.42em/1 "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif;min-height:1.65em;border-radius:.45em; }
  .categories .glyph { font-size:1.18em; }
  .glyph:hover,.glyph[aria-pressed=true] { background:var(--accent-soft); }
  .glyph[aria-pressed=true] { box-shadow:inset 0 0 0 1px var(--accent); }
  button:focus-visible { outline:2px solid var(--accent-ink);outline-offset:-2px; }
  h4,p { font-size:.86em;margin:.8em .36em .42em;color:var(--ink-soft); }
</style>

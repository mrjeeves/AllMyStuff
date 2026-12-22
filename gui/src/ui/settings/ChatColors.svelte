<script lang="ts">
  import { appOptions } from "../../app-options.svelte";
  import { chatColorStyle, chatInk, type ChatColors } from "../../chat-colors";
  import Icon from "../tasks/Icon.svelte";

  const rows = [
    { key: "sent", label: "Sent messages", start: "#b21870" },
    { key: "received", label: "Received messages", start: "#1b1a28" },
    { key: "background", label: "Background", start: "#0a0912" },
  ] as const;
  const themes: { name: string; colors: ChatColors }[] = [
    { name: "Classic", colors: {} },
    { name: "Iris", colors: { sent: "#7545c2", received: "#352b50", background: "#171126" } },
    { name: "Ocean", colors: { sent: "#245fc1", received: "#233954", background: "#081526" } },
    { name: "Grove", colors: { sent: "#107566", received: "#23443d", background: "#0b1d1c" } },
    { name: "Sunset", colors: { sent: "#bc4536", received: "#51303c", background: "#28151d" } },
    { name: "Daylight", colors: { sent: "#c4dcfc", received: "#ffffff", background: "#e5eaf1" } },
  ];
  const colors = $derived(appOptions.chatColors);
  const theme = $derived(themes.find(t => rows.every(({ key }) => t.colors[key] === colors[key])));
</script>

<div class="heading">
  <h3>Chat colors</h3>
  <button class="btn small" disabled={!Object.keys(colors).length}
    onclick={() => appOptions.setChatColors({})}>Reset colors</button>
</div>
<div class="colors">
  <div class="themes" role="group" aria-label="Chat themes">
    {#each themes as t}
      <button class="theme" aria-pressed={theme === t} style={chatColorStyle(t.colors)}
        onclick={() => appOptions.setChatColors(t.colors)}>
        <span class="mini" aria-hidden="true"></span>
        {t.name}
      </button>
    {/each}
  </div>
  <div class="layout">
    <div class="options">
      {#each rows as { key, label, start }}
        {@const selected = colors[key]}
        {@const custom = selected && !themes.some(t => t.colors[key] === selected) ? selected : undefined}
        <div role="group" aria-label={label}>
          <strong>{label}</strong>
          <div class="swatches" style={chatColorStyle({})}>
            {#each themes as t}
              {@const hex = t.colors[key]}
              <button class="swatch" style:background={hex ?? "var(--chat-" + key + ", var(--bg))"}
                style:color={hex && chatInk(hex)}
                title={t.name} aria-label={t.name} aria-pressed={selected === hex}
                onclick={() => appOptions.setChatColors({ ...colors, [key]: hex })}>
                {#if selected === hex}✓{/if}
              </button>
            {/each}
            <label class="swatch" class:custom title="Custom color"
              style:background={custom} style:color={custom ? chatInk(custom) : undefined}>
              <Icon name="edit" size={14}/>
              <input type="color" aria-label={"Custom " + label.toLowerCase()} value={selected ?? start}
                oninput={e => appOptions.setChatColors({ ...colors, [key]: e.currentTarget.value })}/>
            </label>
          </div>
        </div>
      {/each}
    </div>
    <div class="sample" style={chatColorStyle(colors)} role="group" aria-label="Chat color preview">
      <small>Today</small>
      <span>Free for a call?</span>
      <span class="sent">Give me five minutes.</span>
    </div>
  </div>
  <p>Applies to all conversations on this device.</p>
</div>

<style>
  .heading { display:flex; justify-content:space-between; align-items:center; gap:.5rem; flex-wrap:wrap }
  h3 { margin:0; font-size:1.2rem }
  .colors { container-type:inline-size; padding:.95rem; border:1px solid var(--line); border-radius:var(--r-sm); background:var(--surface-2) }
  .themes { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:.6rem; margin-bottom:1rem }
  .theme { padding:.28rem .28rem .42rem; color:var(--ink-soft); background:var(--surface); cursor:pointer;
    border-radius:.8rem; border:1px solid var(--line-strong); font-size:.8rem; font-weight:600; overflow-wrap:anywhere }
  .theme:hover { border-color:var(--ink-soft); color:var(--ink) }
  .theme[aria-pressed=true] { border-color:var(--accent-ink); background:var(--accent-soft); color:var(--accent-ink) }
  .mini { display:flex; flex-direction:column; justify-content:center; gap:.23rem;
    height:3rem; background:var(--chat-background,var(--bg)); padding:0 12%; margin-bottom:.33rem; border-radius:.55rem }
  .mini::before,.mini::after { content:""; height:.69rem; width:57%; border-radius:.5rem .5rem .5rem .13rem; background:var(--chat-received) }
  .mini::after { background:var(--chat-sent); width:70%; align-self:flex-end; border-radius:.5rem .5rem .13rem .5rem }
  .layout { display:grid; grid-template-columns:minmax(0,1fr); gap:1rem }
  .options { display:grid; gap:.7rem; min-width:0 }
  strong { display:block; margin-bottom:.4rem; font-size:.86rem }
  .swatches { display:flex; flex-wrap:wrap; gap:.55rem }
  .swatch { position:relative; display:grid; place-items:center; width:1.8rem; height:1.8rem; padding:0;
    border:1px solid #ffffff3d; border-radius:50%; background:var(--surface); font-weight:700; font-size:.92rem;
    color:var(--ink); cursor:pointer; box-sizing:border-box }
  .swatch:hover { border-color:var(--ink) }
  .swatch[aria-pressed=true], .custom { outline:2px solid var(--accent-ink); outline-offset:2px }
  .swatch:focus-visible, .swatch:focus-within { outline:2px solid var(--ink); outline-offset:2px }
  input { position:absolute; inset:0; width:100%; height:100%; opacity:0; cursor:pointer; margin:0 }
  .sample { display:flex; flex-direction:column; gap:.7rem; padding:1rem; justify-content:center;
    background:var(--chat-background,var(--bg));
    border-radius:var(--r-sm); border:1px solid var(--line); font-size:.92rem; overflow-wrap:anywhere }
  .sample small { align-self:center; font-weight:600; color:var(--chat-caption) }
  .sample span { background:var(--chat-received); color:var(--chat-received-ink);
    padding:.52em .95em; border-radius:1.3em 1.3em 1.3em .38em; align-self:flex-start }
  .sample .sent { align-self:flex-end; background:var(--chat-sent); color:var(--chat-sent-ink);
    border-radius:1.3em 1.3em .38em 1.3em }
  p { color:var(--ink-soft); margin:.85rem 0 0; font-size:.82rem }
  @container (min-width:32rem) { .themes { grid-template-columns:repeat(6,minmax(0,1fr)) } }
  @container (min-width:34rem) { .layout { grid-template-columns:16.5rem minmax(0,1fr) } }
</style>

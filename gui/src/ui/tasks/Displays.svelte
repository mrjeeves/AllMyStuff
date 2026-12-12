<script lang="ts">
  import { app, consoleVideoLayoutKey } from "../../store.svelte";
  import { screenLayout } from "../../quick-access";
  import type { MeshNode } from "../../types";

  let { node, source, choose, compact = false }: {
    node: MeshNode; source?: string; choose: (source: string) => void; compact?: boolean;
  } = $props();
  const inputs = $derived(app.consoleVideoInputs(node.id).filter(c => c.media === "display"));
  const layout = $derived(screenLayout(inputs));
  const current = $derived(inputs.find(c => consoleVideoLayoutKey(c.id) === source) ?? inputs[0]);
  const number = $derived(inputs.indexOf(current) + 1);
  const bounds = $derived(current?.screen_bounds);
  const label = $derived(current?.id.endsWith(":screen") ? "Screen · Primary" : current?.label);
</script>

{#if !compact && inputs.length}
  <div class="landscape">
    {#if layout}
    <div class="map" style:aspect-ratio={layout.aspect} style:width={`min(100%, ${layout.aspect * 100}cqh)`}>
      {#each layout.boxes as rect, i}
        {@const input = inputs[i]}
        <button style:left={rect.left * 100 + "%"} style:top={rect.top * 100 + "%"}
          style:width={rect.width * 100 + "%"} style:height={rect.height * 100 + "%"}
          aria-pressed={current === input} title={input.label} aria-label={`Display ${i+1} · ${input.label}`}
          onclick={() => choose(consoleVideoLayoutKey(input.id))}>
          <span>{i+1}</span>
        </button>
      {/each}
    </div>
    {:else}
      <!-- Older hosts send monitor names only. Offer individual targets
           without implying a spatial relationship or a resolution. -->
      <div class="legacy">
        {#each inputs as input, i}
          <button aria-label={`Display ${i+1} · ${input.label}`} title={input.label} aria-pressed={input === current}
            onclick={() => choose(consoleVideoLayoutKey(input.id))}><span>{i+1}</span></button>
        {/each}
      </div>
    {/if}
  </div>
{/if}
{#if current}
  <div class="readout">
    {#if inputs.length > 1}
      <select aria-label="Display" value={consoleVideoLayoutKey(current.id)} onchange={e => choose(e.currentTarget.value)}>
        {#each inputs as input, i}
          <option value={consoleVideoLayoutKey(input.id)}>{i+1} · {input.id.endsWith(":screen") ? "Primary" : input.label}</option>
        {/each}
      </select>
    {:else}
      <strong>{label}</strong>
    {/if}
    {#if !compact && bounds}<span>{bounds[2]} × {bounds[3]}</span>{/if}
  </div>
  {#if source && source !== consoleVideoLayoutKey(current.id)}
    <small>Saved display unavailable. Using display {number}.</small>
  {/if}
{:else}
  <small>{node.online ? "Default display" : "Displays unavailable"}</small>
{/if}

<style>
  .landscape { flex: 1; min-height: 6rem; display:grid; place-items:center; container-type:size;
    background:radial-gradient(#89719b48 1px, transparent 1px) center / 13px 13px; }
  .map { position:relative; grid-area:1 / 1; }
  .legacy { display:flex; flex-wrap:wrap; width:100%; max-height:100%; overflow:auto; justify-content:center; align-items:center; }
  .legacy button { position:relative; aspect-ratio:16/9; width:min(100%, 8em, 46cqh); }
  .legacy button:only-child { width:min(100%, 168cqh); }
  .landscape { grid-template: 100% / 100%; }
  button { position:absolute; border:0; padding:0; background:none; color:white; font-weight:800; text-shadow:0 1px 4px #000; }
  button::before { content:""; position:absolute; inset:2px; border-radius:5px; border:1px solid #a9a0cc;
    background: url("./sunset.svg") center / cover; box-shadow:inset 0 0 15px #15113250; }
  button:nth-child(3n+2)::before { filter:hue-rotate(-22deg); }
  button:nth-child(3n)::before { filter:brightness(.8); }
  button:is(:hover,[aria-pressed=true])::before { border:2px solid var(--accent-ink); box-shadow:0 0 12px #ff209877; filter:none; }
  button span { position:relative; }
  .readout { display:flex; align-items:center; gap:.4rem; flex-wrap:wrap; min-width:0; }
  select { min-width:0; max-width:100%; color:var(--ink); background:var(--surface); font:inherit; padding:.24rem .42rem;
    border-radius:.38rem; border:1px solid var(--line-strong); cursor:pointer; }
  .readout span,small { color:var(--ink-soft); font-size:.9em; }
</style>

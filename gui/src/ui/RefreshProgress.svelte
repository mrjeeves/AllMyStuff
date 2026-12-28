<script lang="ts">
  import { app } from "../store.svelte";
  import Icon from "./tasks/Icon.svelte";

  const states = { queued: "Waiting", running: "In progress", done: "Complete", failed: "Failed", connecting: "Connecting" };
  let { startup }: { startup?: typeof app.refreshProgress } = $props();
  const progress = $derived(startup ?? app.refreshProgress);
</script>

{#if progress}
  {@const total = progress.total}
  {@const tone = progress.busy ? "busy" : progress.failed ? "failed" : progress.connecting ? "connecting" : "done"}
  <section class="refresh-panel {tone}" role="status" aria-atomic="true">
    <div class="dial" aria-hidden="true">
      <svg viewBox="0 0 88 88" fill="none">
        <defs>
          <linearGradient id="refresh-gradient" x1="0" y1=".9" x2="1" y2=".25">
            <stop stop-color="#60eddb" />
            <stop offset=".48" stop-color="#ae92ff" />
            <stop offset="1" stop-color="var(--accent-ink)" />
          </linearGradient>
        </defs>
        <circle cx="44" cy="44" r="37" stroke="var(--line-strong)" stroke-width="6" />
        <circle class="arc" cx="44" cy="44" r="37" stroke-width="6" pathLength="100"
          stroke-linecap="round" stroke-dasharray="100" stroke-dashoffset={100 - progress.finished * 100 / total}
          visibility={progress.finished ? "visible" : "hidden"} transform="rotate(-90 44 44)" />
      </svg>
      <div class="count"><strong>{progress.finished}</strong><span>/{total}</span></div>
    </div>

    <div class="summary">
      <header>
        <strong>{progress.title}</strong>
        {#if progress.running}<span>{progress.running} running</span>{/if}
      </header>
      <div class="checks">
        {#each progress.checks as item (item.label)}
          <div class="check {item.state}">
            <span class="mark" aria-hidden="true">
              {#if item.state === "running"}
                <i></i><i></i><i></i><i></i>
              {:else if item.state === "done"}
                <svg viewBox="0 0 16 16" fill="none"><path d="M3 8l3.1 3.1L13 4.5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" /></svg>
              {:else if item.state === "failed"}
                <Icon name="alert" size={15} />
              {:else if item.state === "connecting"}
                <Icon name="refresh" size={15} />
              {:else}
                <svg viewBox="0 0 16 16" fill="none"><path d="M4 8h8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /></svg>
              {/if}
            </span>
            <span>{item.label}</span><span class="sr-only">{states[item.state]}</span>
          </div>
        {/each}
      </div>
    </div>
    <footer>
      <Icon name={progress.failed && !progress.busy ? "alert" : "performance"} size={16} />
      {progress.detail}
    </footer>
  </section>
{/if}

<style>
  .refresh-panel {
    --tone: var(--accent-ink);
    width: min(27em, calc(100vw - 1rem));
    display: grid;
    grid-template-columns: 5.3em 1fr;
    align-items: center;
    column-gap: 1em;
    padding: .95em 1.1em 0;
    color: var(--ink);
    border: 1px solid var(--line-strong);
    border-radius: var(--r-lg);
    background:
      radial-gradient(ellipse 45% 110% at 0 0, var(--accent-soft), transparent),
      radial-gradient(ellipse 42% 90% at 10% 100%, #716aff24, transparent),
      linear-gradient(125deg, var(--surface-2), var(--surface));
    box-shadow: inset 0 1px 0 #ffffff0c, 0 10px 34px #0007;
    font-size: var(--ui-font-unit, 1rem);
    animation: rise .19s ease-out;
  }
  .refresh-panel.done { --tone: var(--ok); }
  .refresh-panel.failed { --tone: var(--danger); }
  .refresh-panel.connecting { --tone: var(--warn); }
  .dial {
    display: grid;
    place-items: center;
    background: radial-gradient(circle, #110e20aa 51%, transparent 55%);
    font-variant-numeric: tabular-nums;
  }
  .dial > * { grid-area: 1 / 1; }
  .dial svg { width: 100%; }
  .arc { stroke: var(--tone); transition: stroke-dashoffset .33s cubic-bezier(.22,.7,.24,1); }
  .busy .arc { stroke: url(#refresh-gradient); }
  .count { display: flex; align-items: baseline; gap: .12em; }
  .count strong { font-size: 1.7em; font-weight: 750; }
  .count span { color: var(--ink-soft); font-size: .86em; font-weight: 600; }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: .3em;
    margin-bottom: .52em;
  }
  header strong { font-size: 1.03em; letter-spacing: -.015em; }
  header span {
    color: var(--tone);
    font-size: .72em;
    font-weight: 650;
    font-variant-numeric: tabular-nums;
  }
  .checks { display: grid; grid-template-columns: 1.18fr 1fr; gap: .46em .6em; }
  .check {
    display: flex;
    align-items: center;
    gap: .44em;
    font-size: .78em;
    font-weight: 550;
    line-height: 1.25;
  }
  .mark {
    width: 1.25em;
    height: 1.25em;
    flex: none;
    display: inline-flex;
    justify-content: center;
    align-items: center;
    border-radius: 50%;
  }
  .queued, .check.done { color: var(--ink-soft); }
  .queued .mark { background: var(--line); }
  .done .mark { color: var(--ok); background: var(--ok-soft); }
  .check.failed { color: var(--danger); }
  .check.connecting { color: var(--warn); }
  .running { font-weight: 700; }
  .running .mark { gap: 2px; color: var(--accent-ink); }
  .running i {
    background: currentColor;
    width: 2px;
    height: 90%;
    border-radius: 2px;
    animation: wave .88s ease-in-out infinite alternate;
  }
  .running i:nth-child(2) { animation-delay: -.48s; }
  .running i:nth-child(3) { animation-delay: -.77s; }
  .running i:nth-child(4) { animation-delay: -.25s; }
  footer {
    grid-column: 1 / -1;
    display: flex;
    align-items: center;
    gap: .65em;
    margin-top: 1em;
    border-top: 1px solid #ffffff14;
    padding-block: .77em;
    color: var(--ink-soft);
    font-size: .8em;
    line-height: 1.35;
  }
  footer :global(svg) { color: var(--tone); }
  .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  @keyframes rise { from { transform: translateY(8px); opacity: 0; } }
  @keyframes wave { from { transform: scaleY(.22); } to { transform: scaleY(1); } }
  @media (width < 440px) {
    .refresh-panel { grid-template-columns: 3.9em 1fr; padding: .75em .8em 0; column-gap: .6em; }
    .checks { gap: .38em; }
    .count { font-size: .8em; }
  }
  @media (prefers-reduced-motion: reduce) {
    .refresh-panel, .running i { animation: none; }
    .arc { transition: none; }
    .running i:nth-child(odd) { transform: scaleY(.45); }
  }
</style>

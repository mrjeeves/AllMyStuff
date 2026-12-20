<script lang="ts">
  import { humanBytes } from "../../types";
  import { performanceChartCeiling, performancePreviewWindow, type PerformanceReading } from "../../performance";
  import PerformanceChart from "../PerformanceChart.svelte";

  let { history }: { history: readonly PerformanceReading[] } = $props();
  const lines = [
    { label:"App channels", color:"#f58cc4", rate:(r: PerformanceReading) => r.applicationTraffic },
    { label:"Background", color:"#5fddc7", rate:(r: PerformanceReading) => r.backgroundTraffic },
    { label:"Live media", color:"#a2bcff", rate:(r: PerformanceReading) => r.ams.network },
  ];
  // Keep the same sample timestamps as Performance, including any missing
  // readings. Scrubbing updates the text without rebuilding the graph.
  // The first observation after startup is a counter baseline. Start at
  // the first actual rate, and keep the real spacing between mixed samples.
  const samples = $derived.by(() => {
    const first = history.findIndex(r => r.network != null);
    return first < 0 ? [] : history.slice(first);
  });
  const series = $derived(lines.map(({ label, color, rate }) => ({
    label, color, points:samples.map(r => ({time:r.time, value:rate(r)})),
  })));
  const ceiling = $derived(performanceChartCeiling(series.flatMap(s => s.points), 1));
  let selectedTime = $state<number | null>(null);
  const latest = $derived(samples.at(-1));
  const span = $derived(samples.length > 1 && latest ? latest.time - samples[0].time : performancePreviewWindow);
  const selected = $derived(selectedTime == null ? undefined : samples.find(r => r.time === selectedTime));
  const reading = $derived(selected ?? latest);
  function format(value: number | null) {
    return value == null ? "—" : value > 0 && value < 1 ? "<1 B/s" : humanBytes(value) + "/s";
  }
  const total = $derived(format(reading?.network ?? null).split(" "));
</script>

{#if latest && reading}
  <section aria-label="AMS traffic">
    <div class="heading">
      <h3>AMS traffic <small>Sent + received</small></h3>
      <small>Last 5 minutes</small>
    </div>
    <div class="graph">
      <div>
        <strong>{total[0]}</strong> <b>{total[1] ?? ""}</b>
        <small class="stamp">{selected ? new Date(selected.sampledAt).toLocaleTimeString() : "Latest sample"}</small>
      </div>
      <div class="plot">
        <PerformanceChart compact {series} {ceiling} end={latest.time} {span}
          scrubber={{samples, format}} bind:selectedTime />
      </div>
    </div>
    <div class="legend">
      {#each lines as line}
        <span><i style:background={line.color}></i>{line.label} <b>{format(line.rate(reading))}</b></span>
      {/each}
    </div>
  </section>
{/if}

<style>
  section { margin:.8em 0; }
  .heading,.legend { display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:.5em; }
  h3 { margin:0; font-size:1em; letter-spacing:-.02em; }
  small,.legend { font-size:.82em; color:var(--ink-soft); font-weight:400; }
  h3 small { margin-left:.35em; letter-spacing:0; }
  .graph { display:grid; grid-template-columns:7.8em minmax(0,1fr); gap:.7em; align-items:center; margin:.4em 0 .52em; }
  strong { font-size:1.65em; letter-spacing:-.045em; line-height:1.1; }
  .graph b { font-size:.88em; color:var(--ink-soft); }
  .stamp { display:block; margin-top:.22em; }
  .plot { height:3.2em; }
  .legend span { display:flex; align-items:center; gap:.45em; }
  i { display:block; width:.61em; height:.61em; border-radius:2px; }
  .legend b { color:var(--ink); white-space:nowrap; }
  @container device-side (max-width:32em) {
    .graph { grid-template-columns:6.4em minmax(0,1fr); }
    strong { font-size:1.4em; }
    .legend span { display:grid; grid-template-columns:auto auto; gap:.1em .35em; }
    .legend b { grid-column:2; }
  }
  @container device-side (max-width:22em) {
    h3 small { display:none; }
    .legend { font-size:.8em; display:grid; gap:.3em; }
    .legend span { grid-template-columns:auto 1fr auto; gap:.35em; }
    .legend b { grid-column:3; }
    .graph { grid-template-columns:5.3em minmax(0,1fr); }
  }
</style>

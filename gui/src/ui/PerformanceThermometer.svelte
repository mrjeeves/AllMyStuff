<script lang="ts">
  import { temperatureColor, type PerformanceTemperature, type TemperatureRange } from "../performance";

  let { sensor, range }: { sensor: PerformanceTemperature; range: TemperatureRange } = $props();

  const lower = $derived(range.cool - 10);
  const upper = $derived(range.hot + 10);
  const reading = $derived(Math.round(sensor.celsius));
  const clamped = $derived(Math.max(lower, Math.min(upper, sensor.celsius)));
  function percent(value: number) {
    return 100 * (value - lower) / (upper - lower);
  }
  const gradient = $derived(`linear-gradient(to top,
    ${temperatureColor(range.cool, range)} ${percent(range.cool)}%,
    ${temperatureColor((range.cool + range.hot) / 2, range)} 50%,
    ${temperatureColor(range.hot, range)} ${percent(range.hot)}%)`);
</script>

<div class="thermometer" role="meter" aria-label={`${sensor.label} temperature`}
  aria-valuemin={lower} aria-valuemax={upper} aria-valuenow={clamped}
  aria-valuetext={`${reading} degrees Celsius`}
  title={`${sensor.label} · ${reading} °C · Scale ${lower}–${upper} °C${sensor.source ? ` · ${sensor.source}` : ""}`}
  style:--gradient={gradient} style:--level={`${percent(clamped)}%`}
  style:--reading-ink={temperatureColor(sensor.celsius, range)}>
  <span class="limit" aria-hidden="true">{upper}°</span>
  <span class="track" aria-hidden="true">
    <span class="fill"></span>
    <span class="reading"><span class="marker"></span><strong>{reading}°C</strong></span>
  </span>
  <span class="limit" aria-hidden="true">{lower}°</span>
</div>

<style>
  .thermometer {
    display: grid;
    grid-template-columns: 1.65rem 1fr;
    grid-template-rows: auto minmax(0, 1fr) auto;
    justify-items: center;
    row-gap: 0.22rem;
    height: 100%;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .limit, .track { grid-column: 1; }
  .limit { color: var(--ink-soft); font-size: 0.72rem; line-height: 1; }
  strong { color: var(--reading-ink); font-size: 0.88rem; line-height: 1; }
  .track {
    position: relative;
    width: 0.52rem;
    border-radius: 3px;
    box-shadow: 0 0 0 1px var(--line-strong);
  }
  .track::before, .fill {
    position: absolute;
    inset: 0;
    border-radius: inherit;
    background: var(--gradient);
  }
  .track::before { content: ""; opacity: 0.45; }
  .fill { clip-path: inset(calc(100% - var(--level)) 0 0); }
  .reading {
    position: absolute;
    left: calc(100% + 0.24rem);
    bottom: var(--level);
    transform: translateY(50%);
    display: flex;
    align-items: center;
    gap: 0.27rem;
  }
  .marker {
    flex: none;
    width: 0.44rem;
    height: 0.56rem;
    clip-path: polygon(0 50%, 100% 0, 100% 100%);
    background: var(--ink);
  }
  @media (prefers-reduced-motion: no-preference) {
    .fill, .reading {
      transition-duration: 450ms;
      transition-timing-function: ease-out;
    }
    .fill { transition-property: clip-path; }
    .reading { transition-property: bottom; }
  }
</style>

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
  <span class="tube" aria-hidden="true">
    <span class="fill"></span>
    <span class="marker"></span>
  </span>
  <span class="limit" aria-hidden="true">{lower}°</span>
  <strong aria-hidden="true">{reading}°C</strong>
</div>

<style>
  .thermometer {
    display: grid;
    grid-template-rows: auto minmax(0, 1fr) auto auto;
    justify-items: center;
    gap: 0.12rem;
    height: 100%;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .limit { color: var(--ink-soft); font-size: 0.62rem; line-height: 1; }
  strong { color: var(--reading-ink); font-size: 0.68rem; line-height: 1.25; }
  .tube {
    position: relative;
    width: 0.38rem;
    margin: 0.18rem 0 0.38rem;
    border-radius: 1rem;
    box-shadow: 0 0 0 1px var(--line-strong);
  }
  .tube::before, .fill {
    position: absolute;
    inset: 0;
    border-radius: inherit;
    background: var(--gradient);
  }
  .tube::before { content: ""; opacity: 0.48; }
  .fill { clip-path: inset(calc(100% - var(--level)) 0 0); }
  .tube::after {
    content: "";
    position: absolute;
    bottom: -0.19rem;
    left: 50%;
    transform: translateX(-50%);
    width: 0.65rem;
    height: 0.65rem;
    border-radius: 50%;
    background: var(--reading-ink);
    box-shadow: 0 0 0 1px var(--bg);
  }
  .marker {
    position: absolute;
    z-index: 1;
    left: calc(100% + 0.16rem);
    bottom: var(--level);
    transform: translateY(50%);
    width: 0.44rem;
    height: 0.56rem;
    clip-path: polygon(0 50%, 100% 0, 100% 100%);
    background: var(--ink);
  }
  @media (prefers-reduced-motion: no-preference) {
    .fill, .marker {
      transition-duration: 450ms;
      transition-timing-function: ease-out;
    }
    .fill { transition-property: clip-path; }
    .marker { transition-property: bottom; }
  }
</style>

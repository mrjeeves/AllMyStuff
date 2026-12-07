<script lang="ts">
  import { temperatureColor, temperaturePlotBounds, type PerformanceTemperature, type TemperatureRange } from "../performance";

  let { sensor, range }: { sensor: PerformanceTemperature; range: TemperatureRange } = $props();

  const { lower, upper } = $derived(temperaturePlotBounds(range));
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
  style:--unfilled={1 - percent(clamped) / 100}
  style:--reading-ink={temperatureColor(sensor.celsius, range)}>
  <span class="limit" aria-hidden="true">{upper}°</span>
  <span class="track" aria-hidden="true">
    <span class="shade"></span>
    <span class="cursor">
      <strong class="reading">{reading}°C</strong>
      <span class="marker"></span>
    </span>
  </span>
  <span class="limit" aria-hidden="true">{lower}°</span>
</div>

<style>
  .thermometer {
    display: grid;
    grid-template-columns: 1fr calc(1.55 * var(--performance-font-unit, 1rem)) calc(1.1 * var(--performance-font-unit, 1rem));
    grid-template-rows: auto minmax(0, 1fr) auto;
    justify-items: center;
    row-gap: 0.22rem;
    height: 100%;
    contain: layout paint;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .limit, .track { grid-column: 2; }
  .limit { color: var(--ink-soft); font-size: calc(0.72 * var(--performance-font-unit, 1rem)); line-height: 1; }
  .track {
    position: relative;
    width: 0.52rem;
    border-radius: 3px;
    background: var(--gradient);
    box-shadow: 0 0 0 1px var(--line-strong);
  }
  .shade, .cursor {
    position: absolute;
    inset: 0;
  }
  .shade {
    border-radius: inherit;
    background: var(--surface);
    opacity: 0.55;
    transform: scaleY(var(--unfilled));
    transform-origin: top;
  }
  .cursor { transform: translateY(calc(100% - var(--level))); }
  .reading, .marker {
    position: absolute;
    top: 0;
    transform: translateY(-50%);
  }
  .reading {
    right: calc(100% + 0.18rem);
    color: var(--reading-ink);
    font-size: calc(0.88 * var(--performance-font-unit, 1rem));
    line-height: 1;
  }
  .marker {
    left: calc(100% + 0.24rem);
    width: 0.44rem;
    height: 0.56rem;
    clip-path: polygon(0 50%, 100% 0, 100% 100%);
    background: var(--ink);
  }
  @media (prefers-reduced-motion: no-preference) {
    .shade, .cursor {
      transition: transform 2.4s cubic-bezier(0.6, 0, 0.4, 1);
      will-change: transform;
    }
  }
</style>

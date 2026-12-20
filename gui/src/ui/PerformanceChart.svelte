<script module lang="ts">
  const sampleClock = new Intl.DateTimeFormat(undefined, {
    hour: "numeric", minute: "2-digit", second: "2-digit", fractionalSecondDigits: 1,
  });
</script>

<script lang="ts">
  import {
    nearestPerformanceSample, performanceChartGrid, performanceHistoryWindow, performanceMaxInterval,
    type ChartPoint, type TemperatureChartPoint,
  } from "../performance";

  type Series = { points: readonly ChartPoint[]; color: string; label?: string };
  type Thermal = { points: readonly TemperatureChartPoint[]; lower: number; upper: number };
  type Scrubber = { samples: readonly { time: number; sampledAt: number }[]; format: (value: number | null) => string };

  let {
    series, end, ceiling, compact = false, span = performanceHistoryWindow, thermal, scrubber,
    selectedTime = $bindable<number | null>(null),
  }: {
    series: readonly Series[];
    end: number;
    ceiling: number;
    compact?: boolean;
    span?: number;
    thermal?: Thermal;
    scrubber?: Scrubber;
    selectedTime?: number | null;
  } = $props();

  let canvas = $state<HTMLCanvasElement>();
  let width = $state(0);
  let height = $state(0);
  let queuedX = 0;
  let pointerFrame = 0;
  const inset = $derived(compact ? 2 : performanceChartGrid.inset);
  const samples = $derived(scrubber?.samples ?? []);
  const selectedIndex = $derived(selectedTime === null ? -1 : nearestPerformanceSample(samples, selectedTime));
  const selected = $derived(samples[selectedIndex]?.time === selectedTime ? samples[selectedIndex] : undefined);
  const selectedX = $derived(selected ? inset + (width - 2 * inset) * (selected.time - (end - span)) / span : 0);
  const selectedTemperature = $derived.by(() => {
    if (!selected || !thermal) return undefined;
    const point = thermal.points[nearestPerformanceSample(thermal.points, selected.time)];
    return point?.time === selected.time ? point : undefined;
  });
  const selectedLabel = $derived(selected ? sampleClock.format(selected.sampledAt) : "");
  const usageReadout = $derived(selected && scrubber ? series.map((line) => ({
    label: line.label,
    color: line.color,
    value: scrubber.format(line.points[selectedIndex]?.value ?? null),
  })) : []);
  const temperatureLabel = $derived(selectedTemperature?.sensor ?? "Temperature");
  const temperatureValue = $derived(selectedTemperature?.value == null ? "—"
    : `${Number(selectedTemperature.value.toFixed(1))}°C`);
  const accessibleReadout = $derived(selected ? [
    selectedLabel,
    ...usageReadout.map(({ label, value }) => `${label} ${value}`),
    ...(thermal ? [`${temperatureLabel} ${temperatureValue}`] : []),
  ].join(", ") : undefined);

  function scrub(event: PointerEvent) {
    if (!compact && event.pointerType === "touch") return;
    queuedX = event.offsetX;
    if (pointerFrame) return;
    pointerFrame = requestAnimationFrame(() => {
      pointerFrame = 0;
      const fraction = Math.max(0, Math.min(1, (queuedX - inset) / Math.max(1, width - 2 * inset)));
      const index = nearestPerformanceSample(samples, end - span + fraction * span);
      selectedTime = samples[index]?.time ?? null;
    });
  }

  function clearScrub() {
    cancelAnimationFrame(pointerFrame);
    pointerFrame = 0;
    selectedTime = null;
  }

  $effect(() => () => cancelAnimationFrame(pointerFrame));

  $effect(() => {
    if (!canvas || !width || !height || ceiling <= 0) return;
    // Hover only updates the overlay. Sensor and usage events that land in
    // the same frame share one canvas paint.
    const plot = { canvas, width, height, ceiling, compact, end, span, series, thermal, padding: inset, markers:compact && !!scrubber };
    const frame = requestAnimationFrame(() => paint(plot));
    return () => cancelAnimationFrame(frame);
  });

  function paint({ canvas, width, height, ceiling, compact, end, span, series, thermal, padding, markers }: {
    canvas: HTMLCanvasElement; width: number; height: number; ceiling: number; compact: boolean;
    end: number; span: number; series: readonly Series[]; thermal?: Thermal; padding: number; markers: boolean;
  }) {
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const density = Math.min(window.devicePixelRatio || 1, 2);
    const pixelsWide = Math.round(width * density);
    const pixelsHigh = Math.round(height * density);
    if (canvas.width !== pixelsWide) canvas.width = pixelsWide;
    if (canvas.height !== pixelsHigh) canvas.height = pixelsHigh;
    ctx.setTransform(density, 0, 0, density, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const floor = Math.max(padding, height - padding);
    const innerWidth = Math.max(0, width - padding * 2);
    const innerHeight = floor - padding;
    ctx.strokeStyle = getComputedStyle(canvas).getPropertyValue("--line").trim() || "#343247";
    ctx.lineWidth = 1;
    ctx.beginPath();
    const rows = compact ? 2 : performanceChartGrid.divisions;
    for (let row = 0; row <= rows; row++) {
      const y = padding + innerHeight * row / rows;
      ctx.moveTo(padding, y);
      ctx.lineTo(width - padding, y);
    }
    if (!compact) {
      for (let column = 1; column < 6; column++) {
        const x = padding + innerWidth * column / 6;
        ctx.moveTo(x, padding);
        ctx.lineTo(x, floor);
      }
    }
    ctx.stroke();

    const start = end - span;
    const xAt = (time: number) => padding + innerWidth * (time - start) / span;
    if (thermal && thermal.upper > thermal.lower) {
      const range = thermal.upper - thermal.lower;
      let segment: { x: number; y: number; color: string }[] = [];
      let previousTime = start;
      let previousSensor: string | undefined;
      const drawTemperatures = () => {
        const first = segment[0];
        const last = segment.at(-1);
        if (!first || !last) return;
        ctx.globalAlpha = 0.82;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        if (first.x === last.x) {
          ctx.fillStyle = first.color;
          ctx.arc(first.x, first.y, 1.75, 0, Math.PI * 2);
          ctx.fill();
        } else {
          try {
            const gradient = ctx.createLinearGradient(first.x, 0, last.x, 0);
            for (const point of segment) gradient.addColorStop((point.x - first.x) / (last.x - first.x), point.color);
            ctx.strokeStyle = gradient;
          } catch {
            ctx.strokeStyle = "#e9be81";
          }
          ctx.moveTo(first.x, first.y);
          for (let i = 1; i < segment.length; ++i) ctx.lineTo(segment[i].x, segment[i].y);
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
        segment = [];
      };
      for (const { time, value, color, sensor } of thermal.points) {
        if (time < start || time > end) continue;
        if (value === null || time - previousTime > performanceMaxInterval * 1.5 || sensor !== previousSensor) drawTemperatures();
        if (value !== null && color) segment.push({
          x: xAt(time),
          y: floor - innerHeight * Math.min(1, Math.max(0, (value - thermal.lower) / range)),
          color,
        });
        previousTime = time;
        previousSensor = sensor;
      }
      drawTemperatures();
    }
    for (const { points, color } of series) {
      // In the small interactive plot, leave a quiet channel at zero
      // in the legend rather than covering other low readings at the floor.
      if (markers && !points.some(point => point.value)) continue;
      ctx.strokeStyle = ctx.fillStyle = color;
      ctx.lineWidth = compact ? 1.15 : 1.65;
      ctx.lineJoin = "round";
      let segment: { x: number; y: number }[] = [];
      let previousTime = start;
      const drawSegment = () => {
        if (!segment.length) return;
        const first = segment[0];
        const last = segment[segment.length - 1];
        if (first === last) {
          ctx.beginPath();
          ctx.arc(first.x, first.y, compact ? 1.25 : 2, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.beginPath();
          ctx.moveTo(first.x, first.y);
          for (let i = 1; i < segment.length; ++i) ctx.lineTo(segment[i].x, segment[i].y);
          ctx.stroke();
          ctx.lineTo(last.x, floor);
          ctx.lineTo(first.x, floor);
          ctx.closePath();
          ctx.globalAlpha = compact ? 0.13 : 0.09;
          ctx.fill();
          ctx.globalAlpha = 1;
          if (markers && points.length * 8 < width) {
            for (const point of segment) {
              ctx.beginPath();
              ctx.arc(point.x, point.y, 2, 0, Math.PI * 2);
              ctx.fill();
            }
          }
        }
        segment = [];
      };
      for (const { time, value } of points) {
        if (time < start || time > end) continue;
        // Connect across normal background samples, but leave missed reads visible as gaps.
        if (value === null || time - previousTime > performanceMaxInterval * 1.5) drawSegment();
        if (value !== null) {
          segment.push({
            x: xAt(time),
            y: floor - innerHeight * Math.min(1, Math.max(0, value) / ceiling),
          });
        }
        previousTime = time;
      }
      drawSegment();
    }
  }
</script>

<span class="surface" bind:clientWidth={width} bind:clientHeight={height}>
  <canvas bind:this={canvas} aria-hidden="true"></canvas>
  {#if scrubber && samples.length}
    <span class="scrub-hit" class:compact onpointerdown={scrub} onpointermove={scrub} onpointerleave={clearScrub} aria-hidden="true"></span>
    <input class="scrub-input" type="range" min="0" max={samples.length - 1} step="1"
      value={selected ? selectedIndex : samples.length - 1} aria-label="Inspect graph samples"
      aria-valuetext={accessibleReadout}
      onfocus={() => { selectedTime ??= samples.at(-1)?.time ?? null; }}
      oninput={(event) => { selectedTime = samples[event.currentTarget.valueAsNumber]?.time ?? null; }}
      onblur={clearScrub} />
    {#if selected}
      <i class="scrub-guide" style:left={selectedX + "px"} aria-hidden="true"></i>
      {#if !compact}
        <span class="scrub-readout" class:before={selectedX > width / 2}
          style:--cursor={selectedX + "px"} aria-live="off">
          <time datetime={new Date(selected.sampledAt).toISOString()}>{selectedLabel}</time>
          {#each usageReadout as line}
            <span><i style:background={line.color}></i>{line.label}<b>{line.value}</b></span>
          {/each}
          {#if thermal}
            <span>{temperatureLabel}<b style:color={selectedTemperature?.color}>{temperatureValue}</b></span>
          {/if}
        </span>
      {/if}
    {/if}
  {/if}
</span>

<style>
  .surface { position: relative; display: block; width: 100%; height: 100%; min-width: 0; min-height: 0; overflow: hidden; }
  canvas { position: absolute; inset: 0; display: block; width: 100%; height: 100%; }
  .scrub-hit { position: absolute; inset: 0; cursor: crosshair; }
  .scrub-hit.compact { touch-action:pan-y; }
  .scrub-input { position: absolute; width: 1px; height: 1px; padding: 0; opacity: 0; pointer-events: none; }
  .surface:focus-within { outline: 1px solid var(--accent); outline-offset: -1px; }
  .scrub-guide { position: absolute; inset-block: 0; width: 1px; background: var(--ink-soft); opacity: 0.44; pointer-events: none; }
  .scrub-readout {
    position: absolute;
    top: 0.45rem;
    left: min(calc(var(--cursor) + 0.5rem), 50%);
    display: grid;
    min-width: min(7.5rem, 50%);
    max-width: calc(50% - 0.4rem);
    gap: 0.18rem;
    padding: 0.4rem 0.5rem;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-sm);
    background: var(--surface);
    color: var(--ink);
    font-size: calc(0.73 * var(--performance-font-unit, 1rem));
    overflow-wrap: anywhere;
    pointer-events: none;
  }
  .scrub-readout.before { left: auto; right: min(calc(100% - var(--cursor) + 0.5rem), 50%); }
  .scrub-readout time { color: var(--ink-soft); }
  .scrub-readout > span { display: flex; gap: 0.3rem; align-items: baseline; }
  .scrub-readout i { width: 0.38rem; height: 0.38rem; border-radius: 1px; flex: none; }
  .scrub-readout b { margin-left: auto; white-space: nowrap; }
</style>

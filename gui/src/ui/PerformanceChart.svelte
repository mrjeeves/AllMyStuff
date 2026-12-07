<script lang="ts">
  import { performanceChartGrid, performanceHistoryWindow, performancePreviewInterval, type ChartPoint } from "../performance";

  let {
    series, end, ceiling, compact = false, span = performanceHistoryWindow,
  }: {
    series: readonly { points: readonly ChartPoint[]; color: string }[];
    end: number;
    ceiling: number;
    compact?: boolean;
    span?: number;
  } = $props();

  let canvas = $state<HTMLCanvasElement>();
  let width = $state(0);
  let height = $state(0);

  $effect(() => {
    if (!canvas || !width || !height || ceiling <= 0) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const density = Math.min(window.devicePixelRatio || 1, 2);
    const pixelsWide = Math.round(width * density);
    const pixelsHigh = Math.round(height * density);
    if (canvas.width !== pixelsWide) canvas.width = pixelsWide;
    if (canvas.height !== pixelsHigh) canvas.height = pixelsHigh;
    ctx.setTransform(density, 0, 0, density, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const padding = compact ? 2 : performanceChartGrid.inset;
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
    for (const { points, color } of series) {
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
          for (const point of segment.slice(1)) ctx.lineTo(point.x, point.y);
          ctx.stroke();
          ctx.lineTo(last.x, floor);
          ctx.lineTo(first.x, floor);
          ctx.closePath();
          ctx.globalAlpha = compact ? 0.13 : 0.09;
          ctx.fill();
          ctx.globalAlpha = 1;
        }
        segment = [];
      };
      for (const { time, value } of points) {
        if (time < start || time > end) continue;
        // Connect across normal background samples, but leave missed reads visible as gaps.
        if (value === null || time - previousTime > performancePreviewInterval * 1.5) drawSegment();
        if (value !== null) {
          segment.push({
            x: padding + innerWidth * (time - start) / span,
            y: floor - innerHeight * Math.min(1, Math.max(0, value) / ceiling),
          });
        }
        previousTime = time;
      }
      drawSegment();
    }
  });
</script>

<span class="surface" bind:clientWidth={width} bind:clientHeight={height} aria-hidden="true">
  <canvas bind:this={canvas}></canvas>
</span>

<style>
  .surface { position: relative; display: block; width: 100%; height: 100%; min-width: 0; min-height: 0; overflow: hidden; }
  canvas { position: absolute; inset: 0; display: block; width: 100%; height: 100%; }
</style>

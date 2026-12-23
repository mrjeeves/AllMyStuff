<script lang="ts">
  import { onMount, type Snippet } from "svelte";

  let { src, name, status, loading, close, moveBy, oncontextmenu }: {
    src: string; name: string; status: string; loading?: Snippet; close: () => void; moveBy?: (step:number) => void;
    oncontextmenu?: (event: MouseEvent) => void;
  } = $props();

  let stage: HTMLButtonElement;
  let image = $state<HTMLImageElement>();
  let zoom = $state(1);
  let x = $state(0);
  let y = $state(0);
  const pointers = new Map<number, { x: number; y: number }>();

  function constrain() {
    if (!image?.naturalWidth) return;
    const scale = Math.min(stage.clientWidth / image.naturalWidth, stage.clientHeight / image.naturalHeight) * zoom;
    const dx = Math.max(0, (image.naturalWidth * scale - stage.clientWidth) / 2);
    const dy = Math.max(0, (image.naturalHeight * scale - stage.clientHeight) / 2);
    x = Math.min(dx, Math.max(-dx, x));
    y = Math.min(dy, Math.max(-dy, y));
  }

  function scaleTo(next: number, cx = 0, cy = 0) {
    const before = zoom;
    zoom = Math.max(1, Math.min(8, next));
    x = cx - (cx - x) * zoom / before;
    y = cy - (cy - y) * zoom / before;
    constrain();
  }

  function gesture() {
    const [a,b] = pointers.values();
    const rect = stage.getBoundingClientRect();
    return {
      x: (a.x + (b ?? a).x - rect.width) / 2 - rect.left,
      y: (a.y + (b ?? a).y - rect.height) / 2 - rect.top,
      distance: b ? Math.hypot(a.x - b.x, a.y - b.y) : 0,
    };
  }

  let start: {x:number; y:number} | undefined;
  let moved = false;
  function down(event:PointerEvent) {
    if (event.button !== 0 || pointers.size >= 2) return;
    stage.setPointerCapture(event.pointerId);
    const point = {x:event.clientX, y:event.clientY};
    pointers.set(event.pointerId, point);
    // A pinch, including lifting one finger early, can never become a swipe.
    start = pointers.size === 1 && zoom === 1 ? point : undefined;
    moved = !start;
  }
  function up(event:PointerEvent) {
    if (!pointers.delete(event.pointerId) || !start || zoom !== 1) return;
    const dx = event.clientX - start.x, dy = event.clientY - start.y;
    start = undefined;
    if (Math.hypot(dx,dy) > 9) moved = true;
    if (Math.abs(dx) >= 45 && Math.abs(dx) > 1.5 * Math.abs(dy)) moveBy?.(dx < 0 ? 1 : -1);
  }
  function move(event: PointerEvent) {
    if (!pointers.has(event.pointerId)) return;
    if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 9) moved = true;
    if (zoom === 1 && pointers.size === 1) return;
    const before = gesture();
    pointers.set(event.pointerId, { x:event.clientX, y:event.clientY });
    const after = gesture();
    x += after.x - before.x;
    y += after.y - before.y;
    scaleTo(before.distance ? zoom * after.distance / before.distance : zoom, after.x, after.y);
  }

  onMount(() => {
    const observer = new ResizeObserver(constrain);
    observer.observe(stage);
    function key(event:KeyboardEvent) {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === "+" || event.key === "=") scaleTo(zoom * 1.3);
      else if (event.key === "-") scaleTo(zoom / 1.3);
      else if (event.key === "0") scaleTo(1);
      else return;
      event.preventDefault();
    }
    window.addEventListener("keydown", key);
    return () => { observer.disconnect(); window.removeEventListener("keydown",key); };
  });
</script>

  <button class="stage" class:zoomed={zoom > 1} bind:this={stage} aria-label="Close image" {oncontextmenu}
    onclick={event => { if (!event.detail || (!moved && zoom === 1)) close(); }}
    onwheel={event => {
      event.preventDefault();
      const rect = stage.getBoundingClientRect();
      scaleTo(zoom * (event.deltaY < 0 ? 1.15 : 1/1.15),
        event.clientX - rect.left - rect.width/2, event.clientY - rect.top - rect.height/2);
    }}
    onpointerdown={down} onpointermove={move} onpointerup={up}
    onlostpointercapture={event => pointers.delete(event.pointerId)}>
    {#if src}
      <img bind:this={image} {src} alt={name} draggable="false" onload={constrain}
        style:transform={"translate(" + x + "px," + y + "px) scale(" + zoom + ")"} />
    {/if}
    {@render loading?.()}
    {#if status}<span class="status" role="status">{status}</span>{/if}
  </button>
  <footer>
    <button aria-label="Zoom out" disabled={zoom <= 1} onclick={() => scaleTo(zoom / 1.3)}>−</button>
    <output>{Math.round(zoom * 100)}%</output>
    <button aria-label="Zoom in" disabled={zoom >= 8} onclick={() => scaleTo(zoom * 1.3)}>+</button>
    <button onclick={() => scaleTo(1)}>Fit</button>
  </footer>

<style>
  .stage { position:relative; width:100%; height:100%; min-height:0; display:block; overflow:hidden;
    touch-action:none; user-select:none; -webkit-user-select:none; cursor:zoom-out; border:0;
    background:none; padding:0; color:inherit; font:inherit; }
  .status { position:absolute; left:50%; bottom:.6em; max-width:94%; transform:translateX(-50%);
    padding:.25em .7em; color:#efedf9; background:#10101ec9; font-size:.8em; border-radius:1em; }
  .stage.zoomed { cursor:grab; }
  .stage.zoomed:active { cursor:grabbing; }
  img { display:block; width:100%; height:100%; object-fit:contain; pointer-events:none; }
  footer { display:flex; align-items:center; justify-content:center; gap:clamp(.15rem,1vw,.65rem);
    height:var(--gallery-bar); background:#11111e; }
  footer button { min-width:42px; height:42px; padding:0 .55em; border:1px solid #494658; background:#212132;
    touch-action:manipulation; border-radius:1.4rem; color:inherit; font:inherit; cursor:pointer; }
  footer button:hover:enabled { border-color:var(--accent); }
  button:disabled { opacity:.5; cursor:default; }
  output { text-align:center; min-width:3.4em; font-variant-numeric:tabular-nums; }
  @media(max-width:360px){ output{display:none} }
</style>

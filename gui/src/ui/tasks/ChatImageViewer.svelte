<script lang="ts">
  import { onMount, type Snippet } from "svelte";

  let { src, name, status, loading, close }: {
    src: string; name: string; status: string; loading?: Snippet; close: () => void;
  } = $props();

  let dialog: HTMLDialogElement;
  let stage: HTMLDivElement;
  let image: HTMLImageElement;
  let zoom = $state(1);
  let x = $state(0);
  let y = $state(0);
  const pointers = new Map<number, { x: number; y: number }>();

  function constrain() {
    if (!image.naturalWidth) return;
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

  function move(event: PointerEvent) {
    if (!pointers.has(event.pointerId)) return;
    const before = gesture();
    pointers.set(event.pointerId, { x:event.clientX, y:event.clientY });
    const after = gesture();
    x += after.x - before.x;
    y += after.y - before.y;
    scaleTo(before.distance ? zoom * after.distance / before.distance : zoom, after.x, after.y);
  }

  onMount(() => {
    dialog.showModal();
    const observer = new ResizeObserver(constrain);
    observer.observe(stage);
    return () => { observer.disconnect(); dialog.close(); };
  });
</script>

<dialog bind:this={dialog} aria-label={"Image viewer · " + name} onclose={close}
  onkeydown={event => {
    if (event.key === "+" || event.key === "=") scaleTo(zoom * 1.3);
    else if (event.key === "-") scaleTo(zoom / 1.3);
    else if (event.key === "0") scaleTo(1);
    else return;
    event.preventDefault();
  }}>
  <header>
    <div><strong>{name}</strong><small role="status">{status}</small></div>
    <button aria-label="Close image" onclick={() => dialog.close()}>✕</button>
  </header>
  <div class="stage" class:zoomed={zoom > 1} bind:this={stage} role="group" aria-label="Image"
    onwheel={event => {
      event.preventDefault();
      const rect = stage.getBoundingClientRect();
      scaleTo(zoom * (event.deltaY < 0 ? 1.15 : 1/1.15),
        event.clientX - rect.left - rect.width/2, event.clientY - rect.top - rect.height/2);
    }}
    onpointerdown={event => {
      event.stopPropagation();
      if (event.button !== 0 || pointers.size >= 2) return;
      stage.setPointerCapture(event.pointerId);
      pointers.set(event.pointerId, { x:event.clientX, y:event.clientY });
    }}
    onpointermove={move}
    onlostpointercapture={event => pointers.delete(event.pointerId)}>
    <img bind:this={image} {src} alt={name} draggable="false" onload={constrain}
      style:transform={"translate(" + x + "px," + y + "px) scale(" + zoom + ")"} />
    {@render loading?.()}
  </div>
  <footer>
    <button aria-label="Zoom out" disabled={zoom <= 1} onclick={() => scaleTo(zoom / 1.3)}>−</button>
    <output>{Math.round(zoom * 100)}%</output>
    <button aria-label="Zoom in" disabled={zoom >= 8} onclick={() => scaleTo(zoom * 1.3)}>+</button>
    <button onclick={() => scaleTo(1)}>Fit</button>
  </footer>
</dialog>

<style>
  dialog { width:100vw; top:var(--chat-top,0px); height:var(--chat-height,100dvh); max-width:none; max-height:none; border:0; margin:0;
    padding:var(--safe-top,0) 0 var(--safe-bottom,0); background:#090911; color:#fbf9ff; }
  dialog[open] { display:grid; grid-template-rows:auto minmax(0,1fr) auto; }
  header,footer { display:flex; align-items:center; gap:.65rem; padding:.75rem 1rem; background:#11111e; }
  header div { flex:1; min-width:0; }
  strong, small { display:block; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
  small { color:#c3bfd6; }
  .stage { position:relative; overflow:hidden; touch-action:none; user-select:none; -webkit-user-select:none; }
  .stage.zoomed { cursor:grab; }
  .stage.zoomed:active { cursor:grabbing; }
  img { display:block; width:100%; height:100%; object-fit:contain; pointer-events:none; }
  footer { justify-content:center; }
  button { min-width:2.65rem; height:2.65rem; padding:0 .8rem; border:1px solid #494658; background:#212132;
    border-radius:1.4rem; color:inherit; font:inherit; cursor:pointer; }
  button:hover:enabled { border-color:var(--accent); }
  button:disabled { opacity:.5; cursor:default; }
  output { text-align:center; min-width:4em; font-variant-numeric:tabular-nums; }
</style>

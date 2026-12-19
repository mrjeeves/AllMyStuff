<script lang="ts">
  import { onDestroy } from "svelte";
  import { reverseTouchScroll, setReverseTouchScroll, stickVelocity, type TouchMouse } from "../console-touch";

  let { pad }: { pad: TouchMouse } = $props();
  let open = $state(true);
  let reverse = $state(reverseTouchScroll());
  let stick = $state<number>();
  let held = $state<{ id:number; button:0|2 }>();
  let x = $state(0), y = $state(0);
  let velocity = { x:0, y:0 };
  let frame = 0, last = 0;

  function run(now: number) {
    const dt = Math.min(40, Math.max(0, now - last)) / 1000;
    last = now;
    frame = 0;
    if (stick === undefined || (!velocity.x && !velocity.y)) return;
    pad.steer(velocity.x * dt, velocity.y * dt);
    frame = requestAnimationFrame(run);
  }

  function point(e: PointerEvent & {currentTarget: HTMLButtonElement}) {
    if (stick !== e.pointerId) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const dx = e.clientX - rect.left - rect.width/2;
    const dy = e.clientY - rect.top - rect.height/2;
    const radius = rect.width * .32;
    const scale = Math.max(radius, Math.hypot(dx, dy));
    x = dx / scale * radius;
    y = dy / scale * radius;
    velocity = stickVelocity(dx / scale, dy / scale);
    if (!frame && (velocity.x || velocity.y)) {
      last = performance.now();
      frame = requestAnimationFrame(run);
    }
  }

  function release(id?: number) {
    if (id === undefined || id === stick) {
      cancelAnimationFrame(frame);
      frame = x = y = 0;
      stick = undefined;
    }
    if (held && (id === undefined || id === held.id)) {
      pad.press(held.button, false);
      held = undefined;
    }
  }

  function start(e: PointerEvent & {currentTarget: HTMLButtonElement}, button?: 0 | 2) {
    e.preventDefault();
    if (button === undefined ? stick !== undefined : !!held) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    if (button === undefined) {
      stick = e.pointerId;
      point(e);
    } else {
      held = {id:e.pointerId, button};
      pad.press(button, true);
    }
  }
  onDestroy(() => release());
</script>

<svelte:window onblur={() => release()} onpagehide={() => release()} onstorage={() => reverse = reverseTouchScroll()} />
<svelte:document onvisibilitychange={() => { if (document.hidden) release(); else reverse = reverseTouchScroll(); }} />

<div class="pad" role="group" aria-label="Touch mouse controls" class:open
  onpointerup={e => release(e.pointerId)} onpointercancel={e => release(e.pointerId)}
  onlostpointercapture={e => release(e.pointerId)} oncontextmenu={e => e.preventDefault()}>
  {#if open}
    <button class="stick" aria-label="Move pointer" onpointerdown={e => start(e)} onpointermove={point}
      onkeydown={e => {
        const step:Record<string,[number,number]> = {ArrowLeft:[-5,0],ArrowRight:[5,0],ArrowUp:[0,-5],ArrowDown:[0,5]};
        if (step[e.key]) { e.preventDefault(); pad.steer(...step[e.key]); }
      }}>
      <span style:transform={`translate(${x}px,${y}px)`}></span>
    </button>
    <div class="buttons">
      {#each [0,2] as button}
        <button class:held={held?.button === button} aria-label={button ? "Right click" : "Left click"}
          onpointerdown={e => start(e, button === 0 ? 0 : 2)}
          onclick={e => {
            if (!e.detail && !held) {
              const key = button === 0 ? 0 : 2;
              pad.press(key, true); pad.press(key, false);
            }
          }}>{button ? "Right" : "Left"}</button>
      {/each}
      <label><input type="checkbox" checked={reverse} aria-label="Reverse two-finger scrolling"
        onchange={e => setReverseTouchScroll(reverse = e.currentTarget.checked)} />Reverse scroll</label>
    </div>
  {/if}
  <button class="fold" aria-expanded={open} aria-label={open ? "Hide mouse controls" : "Show mouse controls"}
    onclick={() => { release(); open = !open; }}>{open ? "‹" : "Mouse"}</button>
</div>

<style>
  .pad { position:absolute; z-index:9; bottom:max(10px,env(safe-area-inset-bottom)); left:max(8px,env(safe-area-inset-left));
    display:flex; align-items:center; color:#f9f6ff; background:#121121e8; border:1px solid #ffffff30;
    border-radius:18px; touch-action:none; user-select:none; -webkit-user-select:none; -webkit-touch-callout:none;
    font:600 13px/1.2 system-ui,sans-serif; }
  .open { padding:5px 0 5px 6px; gap:6px; }
  button { display:grid; place-items:center; padding:0; border:1px solid #ffffff24; border-radius:10px;
    background:#2d293f; color:inherit; font:inherit; touch-action:none; min-width:44px; min-height:44px; }
  button.held { background:#70224f; border-color:#ff69b7; }
  .stick { width:clamp(62px,20vw,82px); aspect-ratio:1; border-radius:50%; background:
    radial-gradient(circle,#37344e 45%,#232036 46%); }
  .stick span { width:36%; aspect-ratio:1; border-radius:50%; background:#e6d5ef;
    box-shadow:0 2px 6px #0008; pointer-events:none; }
  .buttons { display:grid; grid-template-columns:repeat(2,minmax(44px,1fr)); column-gap:4px; }
  .buttons button { padding:0 5px; }
  label { grid-column:1/-1; display:flex; align-items:center; gap:4px; min-height:40px; font-size:12px; }
  input { margin:0; accent-color:#dd438e; }
  .fold { background:none; border:none; padding:0 12px; }
  .open .fold { font-size:24px; padding:0; align-self:stretch; }
</style>

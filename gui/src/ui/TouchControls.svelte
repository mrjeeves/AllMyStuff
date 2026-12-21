<script lang="ts">
  import { onDestroy } from "svelte";
  import { reverseTouchScroll, setReverseTouchScroll, type TouchMouse } from "../console-touch";

  let { pad }: { pad: TouchMouse } = $props();
  let open = $state(true);
  let reverse = $state(reverseTouchScroll());
  let held = $state<{ id:number; button:0|2 }>();

  function release(id?: number) {
    if (held && (id === undefined || id === held.id)) {
      pad.press(held.button, false);
      held = undefined;
    }
  }

  function start(e: PointerEvent & {currentTarget: HTMLButtonElement}, button: 0 | 2) {
    e.preventDefault();
    if (held) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    held = { id: e.pointerId, button };
    pad.press(button, true);
  }
  onDestroy(() => release());
</script>

<svelte:window onblur={() => release()} onpagehide={() => release()} onstorage={() => reverse = reverseTouchScroll()} />
<svelte:document onvisibilitychange={() => { if (document.hidden) release(); else reverse = reverseTouchScroll(); }} />

<div class="pad" role="group" aria-label="Touch mouse controls" class:open
  onpointerup={e => release(e.pointerId)} onpointercancel={e => release(e.pointerId)}
  onlostpointercapture={e => release(e.pointerId)} oncontextmenu={e => e.preventDefault()}>
  {#if open}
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
  .buttons { display:grid; grid-template-columns:repeat(2,minmax(44px,1fr)); column-gap:4px; }
  .buttons button { padding:0 5px; }
  label { grid-column:1/-1; display:flex; align-items:center; gap:4px; min-height:40px; font-size:12px; }
  input { margin:0; accent-color:#dd438e; }
  .fold { background:none; border:none; padding:0 12px; }
  .open .fold { font-size:24px; padding:0; align-self:stretch; }
</style>

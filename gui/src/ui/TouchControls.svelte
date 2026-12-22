<script lang="ts">
  import { onDestroy } from "svelte";
  import { SvelteMap } from "svelte/reactivity";
  import { reverseTouchScroll, setReverseTouchScroll, type TouchMouse } from "../console-touch";

  let { pad }: { pad: TouchMouse } = $props();
  let open = $state(true);
  let reverse = $state(reverseTouchScroll());
  const buttons = [0, 2] as const;
  // Only contacts that began on the buttons go here. The picture owns
  // its own pointers, including when they slide across this panel.
  const held = new SvelteMap<number, 0 | 2>();
  const isHeld = (button: 0 | 2) => [...held.values()].includes(button);

  function release(id?: number) {
    for (const [pointer, button] of held) {
      if (id !== undefined && id !== pointer) continue;
      held.delete(pointer);
      if (!isHeld(button)) pad.press(button, false);
    }
  }

  function reset() {
    held.clear();
    pad.reset();
  }

  function start(e: PointerEvent & {currentTarget: HTMLButtonElement}, button: 0 | 2) {
    e.preventDefault();
    if (held.has(e.pointerId) || (!isHeld(button) && !pad.press(button, true))) return;
    held.set(e.pointerId, button);
    try { e.currentTarget.setPointerCapture(e.pointerId); }
    catch { /* Window listeners also handle release without capture. */ }
  }
  onDestroy(() => release());
</script>

<svelte:window onblur={reset} onpagehide={reset} onstorage={() => reverse = reverseTouchScroll()}
  onpointerup={e => release(e.pointerId)} onpointercancel={e => release(e.pointerId)} />
<svelte:document onvisibilitychange={() => { if (document.hidden) reset(); else reverse = reverseTouchScroll(); }} />

<div class="pad" role="group" aria-label="Touch mouse controls" class:open
  onlostpointercapture={e => release(e.pointerId)} oncontextmenu={e => e.preventDefault()}>
  {#if open}
    <div class="buttons">
      {#each buttons as button}
        <button class:held={isHeld(button)} aria-label={button ? "Right click" : "Left click"}
          onpointerdown={e => start(e, button)}
          onclick={e => {
            if (!e.detail && !isHeld(button) && pad.press(button, true)) pad.press(button, false);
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

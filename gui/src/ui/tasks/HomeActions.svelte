<script module lang="ts">
  export type HomeAction = {
    label: string;
    icon: string;
    divider?: boolean;
    remove?: boolean;
    disabled?: boolean;
    run?: () => void;
    choices?: HomeAction[];
  };
</script>

<script lang="ts">
  import { tick } from "svelte";
  import Icon from "./Icon.svelte";
  import AppIcon from "./AppIcon.svelte";

  let panel: HTMLDialogElement;
  let title = $state(""), icon = $state("");
  let actions = $state.raw<HomeAction[]>([]);
  let parent = $state.raw<HomeAction>();
  let anchor = { x: 0, y: 0 };
  let source: HTMLElement;
  const buttons = () => [...panel.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];

  export async function show(element: HTMLElement, name: string, art: string, items: HomeAction[], point?: {x:number; y:number}) {
    const box = element.getBoundingClientRect();
    source = element;
    anchor = point ?? {x: box.left + box.width / 2, y: box.top + box.height / 2};
    title = name;
    icon = art;
    actions = items;
    parent = undefined;
    await tick();
    if (!panel?.isConnected || !element.isConnected) return;
    panel.showModal();
    position();
    buttons()[0]?.focus({preventScroll: true});
  }

  export function close() {
    if (!panel?.open) return;
    panel.close();
    if (source.isConnected) source.focus({preventScroll: true});
  }

  function position() {
    const {width,height} = panel.getBoundingClientRect();
    panel.style.left = Math.max(8, Math.min(anchor.x, innerWidth - width - 8)) + "px";
    const above = anchor.y - height;
    const below = innerHeight - height - 8;
    panel.style.top = Math.max(8, anchor.y <= below ? anchor.y : above >= 8 ? above : below) + "px";
    panel.scrollTop = 0;
  }
  async function level(next?: HomeAction) {
    const index = !next && parent ? actions.indexOf(parent) : 0;
    parent = next;
    await tick();
    if (!panel?.open) return;
    position();
    buttons()[Math.max(0,index)]?.focus();
  }
  function choose(action: HomeAction) {
    if (action.disabled) return;
    if (!source.isConnected) return close();
    if (action.choices) return void level(action);
    close();
    action.run?.();
  }
  function keys(e: KeyboardEvent) {
    if (!panel?.open) return;
    const list = buttons(), index = list.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === "ArrowRight" && list[index]?.hasAttribute("aria-haspopup")) list[index].click();
    else if (e.key === "ArrowLeft" && parent) void level();
    else if (e.key === "Escape" || e.key === "Tab") close();
    else if (e.key === "Home") list[0]?.focus();
    else if (e.key === "End") list.at(-1)?.focus();
    else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      list[(index + (e.key === "ArrowUp" ? -1 : 1) + list.length) % list.length]?.focus();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  }
</script>

<svelte:window onresize={close} onblur={close} onkeydown={keys} />
<dialog bind:this={panel} class="home-actions-menu" aria-label={title + " actions"} closedby="any"
  oncontextmenu={e => e.preventDefault()} oncancel={close}
  onpointerdown={e => {
    if (e.target !== panel) return;
    const box = panel.getBoundingClientRect();
    if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) close();
  }}>
  <div role="menu" aria-label={title}>
    {#if parent}
      <button role="menuitem" class="return" onclick={() => level()}><Icon name="back" size={16}/>{parent.label}</button>
    {:else}
      <div class="identity">
        {#if icon}<AppIcon id={icon} size={28}/>{:else}<Icon name="layouts" size={20}/>{/if}
        <strong>{title}</strong>
      </div>
    {/if}
    {#each parent?.choices ?? actions as action}
      {#if action.divider}<hr/>{/if}
      <button role="menuitem" class:remove={action.remove} disabled={action.disabled}
        aria-haspopup={action.choices ? "menu" : undefined} onclick={() => choose(action)}>
        <Icon name={action.icon} size={17}/><span>{action.label}</span>
        {#if action.choices}<Icon name="next" size={14}/>{/if}
      </button>
    {/each}
  </div>
</dialog>

<style>
  dialog.home-actions-menu {
    position:fixed; inset:auto; margin:0; padding:.34rem; width:min(16rem,calc(100vw - 16px));
    max-height:calc(100dvh - 16px); box-sizing:border-box; overflow:auto; overscroll-behavior:contain;
    background:color-mix(in srgb,var(--surface) 94%,transparent); color:var(--ink);
    border:1px solid var(--line-strong); border-radius:1.1rem; box-shadow:0 12px 42px #0005,0 2px 8px #0002;
    backdrop-filter:blur(22px); font-size:.94rem;
  }
  dialog.home-actions-menu::backdrop { background:transparent; backdrop-filter:none; }
  .identity, button { display:flex; align-items:center; gap:.7rem; padding:.56rem .72rem; }
  .identity { margin:0 0 .22rem; padding-bottom:.68rem; border-bottom:1px solid var(--line); }
  strong, button span { flex:1; min-width:0; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
  button {
    font:inherit; text-align:left; width:100%; cursor:pointer; color:inherit;
    background:none; border:0; border-radius:.72rem; min-height:2.3rem;
  }
  button :global(svg) { flex:none; color:var(--ink-soft); }
  button:enabled:hover, button:focus-visible { background:var(--accent-soft); color:var(--accent-ink); outline:none; }
  button:disabled { opacity:.56; cursor:default; }
  button.remove { color:var(--danger, #ef606a); }
  button.remove:is(:hover,:focus-visible) { background:color-mix(in srgb,currentColor 12%,transparent); }
  button.remove :global(svg),button:is(:hover,:focus-visible) :global(svg) { color:inherit; }
  .return { font-weight:650; }
  hr { border:0; border-top:1px solid var(--line); margin:.28rem .45rem; }
  @media (hover:none) { button { min-height:44px; } }
</style>

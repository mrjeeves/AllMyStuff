<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { inbox } from "../../chat.svelte";
  import { getChatMedia } from "../../chat-media.svelte";
  import type { ChatLine, Conversation } from "../../chat";
  import { videoMime } from "../../chat-video";
  import ChatAttachment from "./ChatAttachment.svelte";
  import ChatImageStage from "./ChatImageStage.svelte";

  let { conversation, draft, close }: {
    conversation?: Conversation; draft?: {name:string; src:string}; close: () => void;
  } = $props();

  const media = getChatMedia();
  let dialog: HTMLDialogElement;
  const current = $derived(media.current);
  const name = $derived(draft?.name ?? current?.attachment?.name ?? "");
  const video = $derived(!draft && !!videoMime(name));
  let older = $state.raw<ChatLine[]>([]);
  let newer = $state.raw<ChatLine[]>([]);
  let error = $state("");
  let retired = false;
  const hidden = $derived(new Set(inbox.messages.filter(m => m.deleted || m.removed || m.withdrawn)
    .map(m => m.withdrawn || m.id)));

  // Seek from this attachment, even when opened from a search result or an
  // older Details page. Only fetch archive metadata, never adjacent files.
  async function page(step: number) {
    const anchor = current;
    if (!anchor || draft) return;
    try {
      const rows = await inbox.library(anchor.thread, "Media",
        step < 0 ? anchor.seq : undefined, step > 0 ? anchor.seq : undefined);
      if (retired || current?.id !== anchor.id) return;
      const available = rows.filter(m => m.thread === anchor.thread && m.attachment &&
        !m.removed && !m.deleted && !m.withdrawn && (m.seq - anchor.seq) * step > 0);
      if (step < 0) older = available;
      else newer = available;
    } catch {
      if (!retired) error = "Couldn’t load nearby media";
    }
  }
  const previous = $derived(older.filter(m => !hidden.has(m.id)));
  const next = $derived(newer.filter(m => !hidden.has(m.id)));
  function moveBy(step:number) {
    const from = current;
    const to = step < 0 ? previous : next;
    if (draft || !from || !to.length) return;
    error = "";
    media.show(to[0]);
    // Keep at most one page in either direction.
    const back = [from, ...(step < 0 ? next : previous)].slice(0,36);
    const rest = to.slice(1);
    older = step < 0 ? rest : back;
    newer = step < 0 ? back : rest;
    if (!rest.length) void page(step);
  }

  $effect(() => {
    if (!draft && current && hidden.has(current.id)) untrack(close);
  });
  onMount(() => {
    dialog.showModal();
    void page(-1);
    void page(1);
    return () => { retired = true; dialog.close(); };
  });

  // Photos own their pinch/pan gestures. For video, leave native transport
  // controls (including the seek bar) alone and swipe on the picture.
  let start: Touch | undefined;
  function begin(event: TouchEvent) {
    start = undefined;
    const target = event.target as Element;
    if (!video || event.touches.length !== 1 || target.closest("button,a,input")) return;
    if (target.matches("video") && event.touches[0].clientY > target.getBoundingClientRect().bottom - 64) return;
    start = event.touches[0];
  }
  function end(event: TouchEvent) {
    if (!start || event.touches.length) return;
    const touch = event.changedTouches[0];
    const dx = touch.clientX - start.clientX, dy = touch.clientY - start.clientY;
    start = undefined;
    if (Math.abs(dx) >= 45 && Math.abs(dx) > 1.5 * Math.abs(dy)) moveBy(dx < 0 ? 1 : -1);
  }
</script>

<!-- The focused arrow can become disabled at either end, moving focus to
     the document. Keep keyboard navigation available while the dialog is open. -->
<svelte:window onkeydown={event => {
    if (!dialog?.open || draft || event.defaultPrevented || event.metaKey || event.altKey ||
      event.ctrlKey || event.target instanceof HTMLVideoElement ||
      (event.target instanceof Element && event.target.closest('[role="menu"]'))) return;
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    moveBy(event.key === "ArrowLeft" ? -1 : 1);
  }}/>

<dialog bind:this={dialog} aria-label={"Media viewer · " + name} onclose={close}>
  <header>
    <strong aria-live="polite">{name}</strong>
    {#if error}<small role="alert">{error}</small>{/if}
    <button aria-label="Close gallery" onclick={close}>✕</button>
  </header>
  <div class="content" role="group" aria-label={name} class:video ontouchstart={begin} ontouchend={end} ontouchcancel={()=>start=undefined}>
    {#if draft}
      <ChatImageStage {...draft} status="Attachment preview" {close}/>
    {:else if current && conversation}
      {#key current.id}
        <ChatAttachment line={current} {conversation} gallery={moveBy}/>
      {/key}
    {/if}
  </div>
  {#if !draft}
    <nav aria-label="Gallery">
      <button aria-label="Previous media" title="Previous media" disabled={!previous.length} onclick={()=>moveBy(-1)}>←</button>
      <button aria-label="Next media" title="Next media" disabled={!next.length} onclick={()=>moveBy(1)}>→</button>
    </nav>
  {/if}
</dialog>

<style>
  dialog { --gallery-bar:60px; box-sizing:border-box; width:100vw; top:var(--chat-top,0px);
    height:var(--chat-height,100dvh); max-width:none; max-height:none; border:0; margin:0;
    padding:var(--safe-top,0px) 0 var(--safe-bottom,0px); background:#090911; color:#fbf9ff;
    overscroll-behavior:contain; overflow:hidden; }
  dialog[open],.content { display:grid; grid-template-columns:minmax(0,1fr); }
  dialog[open] { grid-template-rows:auto minmax(0,1fr); }
  .content { grid-template-rows:minmax(0,1fr) auto; }
  .video { grid-template-rows:auto; overflow:auto; touch-action:pan-y; padding-bottom:var(--gallery-bar); }
  header,nav { display:flex; align-items:center; gap:.65rem; padding:0 max(.7rem,env(safe-area-inset-right)) 0 max(.7rem,env(safe-area-inset-left));
    background:#11111e; min-height:54px; }
  strong { flex:1; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
  nav { position:absolute; bottom:var(--safe-bottom,0px); left:0; right:0; height:var(--gallery-bar);
    pointer-events:none; background:transparent; justify-content:space-between; }
  .video + nav { background:#11111e; }
  button { pointer-events:auto; min-width:44px; height:44px; border:1px solid #494658; background:#212132;
    border-radius:2rem; color:inherit; font:inherit; cursor:pointer; touch-action:manipulation; }
  nav button { width:clamp(44px,12vw,64px); font-size:1.35rem; line-height:1; }
  nav button:enabled { color:#ff9fd7; border-color:#ff79cb66; background:#301d36; }
  button:hover:enabled { border-color:var(--accent); }
  button:disabled { opacity:.4; cursor:default; }
</style>

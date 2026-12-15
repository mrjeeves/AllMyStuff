<script lang="ts">
  import { availabilityHint, availabilityLabel, syncLabel, type Availability } from "../files-availability";
  let {item,compact=false,goal=1}:{item?:Availability;compact?:boolean;goal?:number}=$props();
  const kind=$derived(item?.state);
  const label=$derived(availabilityLabel(item));
  let anchor = $state<HTMLElement>();
  const tooltipId = $props.id();

  function show(event: PointerEvent) {
    if (compact && !event.buttons && event.pointerType !== "touch") {
      anchor = event.currentTarget as HTMLElement;
    }
  }
  function hide() { anchor = undefined; }

  // The canvas is transformed and clipped. Keep the tip in viewport pixels
  // and only observe the one badge being inspected.
  function placeTip(tip: HTMLElement) {
    document.body.append(tip);
    function place() {
      if (!anchor) return;
      const rect = anchor.getBoundingClientRect();
      const {offsetWidth: width, offsetHeight: height} = tip;
      const right = rect.right + width + 16 <= window.innerWidth;
      const beside = right || rect.left >= width + 16;
      const left = right ? rect.right + 8 : beside ? rect.left - width - 8 : (rect.left + rect.right - width) / 2;
      const top = beside ? (rect.top + rect.bottom - height) / 2
        : rect.bottom + height + 16 <= window.innerHeight ? rect.bottom + 8 : rect.top - height - 8;
      tip.style.left = Math.max(8, Math.min(left, window.innerWidth - width - 8)) + "px";
      tip.style.top = Math.max(8, Math.min(top, window.innerHeight - height - 8)) + "px";
    }
    function escape(event: KeyboardEvent) { if (event.key === "Escape") hide(); }
    const observer = new ResizeObserver(place);
    observer.observe(tip);
    place();
    window.addEventListener("resize", place);
    window.addEventListener("blur", hide);
    window.addEventListener("keydown", escape);
    return { destroy() {
      observer.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("blur", hide);
      window.removeEventListener("keydown", escape);
      tip.remove();
    }};
  }
</script>

<span class="availability" class:compact data-state={kind} title={compact ? undefined : item?.issue ?? label}
  role={compact ? "img" : undefined} aria-label={compact ? label : undefined} aria-describedby={anchor ? tooltipId : undefined}
  onpointerenter={show} onpointerleave={hide} onpointerdown={hide} onpointercancel={hide} onwheel={hide}>
  <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    {#if kind==="local" || kind==="pinned"}
      <circle cx="10" cy="10" r="8" fill={kind==="pinned"?"currentColor":"none"}/>
      <path d="m6 10 3 3 5-6" stroke={kind==="pinned"?"#0d2220":"currentColor"}/>
    {:else if kind==="folder"}
      <path d="m10 2 8 4-8 4-8-4zM2 10l8 4 8-4M2 14l8 4 8-4"/>
    {:else if kind==="online" || kind==="unavailable"}
      <path d="M6 15h9a4 4 0 0 0 0-8A6 6 0 0 0 4 8a3.6 3.6 0 0 0 2 7Z"/>
      {#if kind==="unavailable"}<path d="m2 2 16 16"/>{/if}
    {:else if kind==="stored"}
      <path d="M2 12l3-8h10l3 8v4H2zM2 11h16M5 14h1"/>
    {:else if kind==="downloading" || kind==="waiting"}
      <path d="M10 2v11m-4-4 4 4 4-4M3 14v3h14v-3"/>
    {:else}
      <circle cx="10" cy="10" r="8"/><path d="M10 6v4m0 4h.01"/>
    {/if}
  </svg>
  {#if !compact}<span>{label}</span>{/if}
</span>

{#if anchor}
  <div use:placeTip id={tooltipId} role="tooltip" class="sync-tip">
    <strong>{kind === "folder" ? (item?.pinned ? "Keep folder offline" : "Folder availability") : label}</strong>
    <span>{availabilityHint(item)}</span>
    {#if item?.issue}
      <span class="issue">{item.issue}</span>
    {:else if item && kind !== "folder"}
      <small>Fleet sync · {syncLabel(item, goal)}</small>
    {/if}
  </div>
{/if}

<style>
  .availability{display:inline-flex;align-items:center;gap:.42rem;min-width:0;max-width:100%;color:var(--ink);font-weight:550}
  .availability span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  svg{flex:none;color:var(--ink-soft)}
  [data-state="stored"] svg,[data-state="local"] svg,[data-state="pinned"] svg{color:#60e6a6}
  [data-state="online"] svg,[data-state="downloading"] svg{color:var(--m-storage)}
  [data-state="folder"] svg{color:#ba9bf9}
  [data-state="waiting"] svg,[data-state="changed"] svg,[data-state="unavailable"] svg{color:#ffc265}
  .compact{position:absolute;right:-.18rem;bottom:-.1rem;border-radius:50%;padding:2px;background:var(--surface);box-shadow:0 0 0 1px var(--line-strong);cursor:help}
  .sync-tip {
    position:fixed;z-index:10000;pointer-events:none;box-sizing:border-box;
    width:min(16rem, calc(100vw - 16px));display:grid;gap:.25rem;padding:.6rem .75rem;
    background:var(--surface);border:1px solid var(--line-strong);border-radius:var(--r-sm);
    box-shadow:var(--shadow-lg);color:var(--ink-soft);font-size:calc(.8 * var(--ui-font-unit, 1rem));
    line-height:1.4;overflow-wrap:anywhere;
  }
  .sync-tip strong{color:var(--ink);font-size:1.05em}
  .sync-tip small{font-size:.95em;color:var(--ink);margin-top:.15rem}
  .issue{color:#ffc265}
</style>

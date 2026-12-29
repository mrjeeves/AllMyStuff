<script lang="ts">
  import type { Activity } from "../../app-activity";
  let { job, inline = false }: { job: Pick<Activity, "phase" | "percent">; inline?: boolean } = $props();
</script>

<span class="progress" class:inline aria-hidden="true" data-activity={job.phase} data-percent={job.percent}>
  <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="3.5">
    <circle cx="24" cy="24" r="17" opacity=".3"/>
    <circle cx="24" cy="24" r="17" pathLength="100" stroke-linecap="round"
      class:spin={job.percent === undefined} transform="rotate(-90 24 24)"
      stroke-dasharray={(job.percent ?? 32) + ' 100'} />
    {#if job.phase === "Downloading" || job.phase === "Installing" || job.phase === "Updating"}
      <path d="M24 16v15m-6-6 6 6 6-6" stroke-linecap="round" stroke-linejoin="round" stroke-width="2.8"/>
    {:else if job.phase === "Uploading"}
      <path d="M24 32V17m-6 6 6-6 6 6" stroke-linecap="round" stroke-linejoin="round" stroke-width="2.8"/>
    {/if}
  </svg>
</span>

<style>
  .progress {
    position:absolute;
    inset:0;
    display:grid;
    place-items:center;
    border-radius:24%;
    color:white;
    background:#08091f91;
    pointer-events:none;
  }
  .progress svg { width:88%; height:88%; filter:drop-shadow(0 1px 2px #0005); }
  .progress.inline { position:static; width:1.55em; height:1.55em; color:inherit; background:none; flex:none; }
  .inline svg { width:100%; height:100%; filter:none; }
  .spin { transform-origin:center; animation:turn 1.05s linear infinite; }
  @keyframes turn { from { transform:rotate(-90deg) } to { transform:rotate(270deg) } }
  @media (prefers-reduced-motion: reduce) { .spin { animation:none; } }
</style>

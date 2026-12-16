<script lang="ts">
  import { onMount } from "svelte";
  import Icon from "./tasks/Icon.svelte";

  let { label, support = false, choose, decline }: {
    label: string;
    support?: boolean;
    choose: () => Promise<void>;
    decline: () => void;
  } = $props();

  let dialog: HTMLDialogElement;
  onMount(() => {
    dialog.showModal();
    return () => dialog.close();
  });
</script>

<dialog bind:this={dialog} class="screen-request" aria-labelledby="screen-title" aria-describedby="screen-note"
  oncancel={(event) => { event.preventDefault(); decline(); }}>
  <div class="origin"><Icon name="remote" size={19}/> {support ? "Support" : "Remote Control · Your fleet"}</div>
  <h2 id="screen-title">Share your screen?</h2>
  <p id="screen-note"><strong><bdi>{label}</bdi></strong> wants to view your screen.
    You choose what to share. Keyboard and mouse control stay with you.</p>
  <div class="choices">
    <button class="btn" onclick={decline}>Decline</button>
    <button class="btn primary" onclick={() => void choose()}>Choose what to share</button>
  </div>
</dialog>

<style>
  .screen-request {
    width:min(25rem, calc(100vw - 2rem)); padding:1.25rem;
    color:var(--ink); background:var(--surface);
    border:1px solid var(--line-strong); border-radius:var(--r-lg); box-shadow:var(--shadow-lg);
  }
  dialog::backdrop { background:rgba(4,4,12,.68); }
  .origin, .choices { display:flex; align-items:center; gap:.55rem; }
  .origin { color:var(--accent-ink); font-size:.84rem; font-weight:700; }
  h2 { font-size:1.32rem; margin:.8rem 0 .4rem; }
  p { margin:0; line-height:1.5; color:var(--ink-soft); overflow-wrap:anywhere; }
  strong { color:var(--ink); }
  .choices { flex-wrap:wrap; margin-top:1.2rem; justify-content:flex-end; }
  .btn { min-height:2.5rem; justify-content:center; white-space:normal; }
</style>

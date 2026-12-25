<script lang="ts">
  import Icon from "./tasks/Icon.svelte";

  let { code }: { code: string } = $props();
</script>

<div class="verification">
  <Icon name="shield" size={20}/>
  <span>One-time verification code</span>
  <b dir="ltr">{code.replace(/(\d{3})(?=\d)/g, "$1 ")}</b>
</div>

<style>
  .verification {
    display:flex; align-items:center; gap:.5em; flex-wrap:wrap; padding:.75em;
    border:1px solid var(--line-strong); border-radius:11px;
    background:var(--bg); color:var(--ink-soft); font-size:.9em;
  }
  b {
    color:var(--ink); margin-left:auto; font-size:1.2em;
    white-space:nowrap; font-variant-numeric:tabular-nums; letter-spacing:.08em;
  }
</style>

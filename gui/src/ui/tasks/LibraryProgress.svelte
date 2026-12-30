<script lang="ts">
  import { compactLabel, type Activity } from "../../app-activity";
  import IconProgress from "./IconProgress.svelte";
  let { job }: { job?: Activity } = $props();
</script>

<span role="status" aria-busy="true">
  <IconProgress inline job={job ?? {phase:"Verifying"}} />
  {job ? compactLabel(job) : "Checking…"}
</span>

<style>
  span {display:inline-flex;align-items:center;gap:.32em;background:var(--fill);color:var(--link);
    font-size:.86rem;font-weight:680;padding:.46em .8em;border-radius:2em;font-variant-numeric:tabular-nums;white-space:nowrap}
</style>

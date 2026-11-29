<script lang="ts">
  let { name, used, total }: { name: string; used: number; total: number } = $props();
</script>

<meter min={0} max={total} value={used} aria-label={`Storage used on ${name}`}></meter>

<style>
  meter {
    appearance: none; display: block; width: 100%; height: 0.35rem;
    background: var(--bg); border: 1px solid var(--line); border-radius: var(--r-pill); overflow: hidden;
  }
  meter::-webkit-meter-bar { background: transparent; border: 0; }
  meter::-webkit-meter-optimum-value { background: var(--accent); border-radius: var(--r-pill); }
  meter::-moz-meter-bar { background: var(--accent); border-radius: var(--r-pill); }
</style>

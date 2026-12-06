<script lang="ts">
  import type { KvmPowerSignals } from "../types";

  let { signals }: { signals?: Partial<KvmPowerSignals> } = $props();

  const inputs = [["hdmi", "HDMI"], ["usb", "USB"], ["sensor", "Sensor"]] as const;
  const labels = {
    connected: "Connected",
    disconnected: "Not connected",
    error: "Read error",
    unavailable: "Unavailable",
  };
</script>

<dl class="power-inputs" aria-label="Host power signals">
  {#each inputs as [id, label] (id)}
    {@const status = signals?.[id] ?? "unavailable"}
    <div>
      <dt><span class:connected={status === "connected"} class:error={status === "error"} aria-hidden="true"></span>{label}</dt>
      <dd>{status === "disconnected" && id === "sensor" ? "Inactive" : labels[status]}</dd>
    </div>
  {/each}
</dl>

<style>
  .power-inputs { display: grid; min-width: 8.75rem; gap: 0.24rem; margin: 0; font-size: 0.72rem; }
  .power-inputs > div { display: flex; align-items: center; justify-content: space-between; gap: 0.8rem; }
  dt { display: flex; align-items: center; gap: 0.4rem; font-weight: 650; }
  dd { margin: 0; color: var(--ink-soft); }
  span { width: 0.45rem; height: 0.45rem; border-radius: 50%; background: var(--ink-faint); }
  span.connected { background: var(--good, #58dc87); }
  span.error { background: var(--danger, #ff647c); }
</style>

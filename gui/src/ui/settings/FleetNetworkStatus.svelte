<script lang="ts">
  import type { OwnedRoster, OwnedMember } from "../../types";
  import { app } from "../../store.svelte";
  import FleetOption from "./FleetOption.svelte";
  let { fleet, memberName }: { fleet: OwnedRoster; memberName: (m: OwnedMember) => string } = $props();
  const status = $derived(fleet.network_security);
  const links = $derived(fleet.link_protection ??
    (app.fleetLinks && app.fleetLinks.network === fleet.network_id ? app.fleetLinks.links : {}));
  const devices = $derived(fleet.members.filter(m => !app.isMe(m.device)));
  const protection = {
    hybrid_tls: "Hybrid TLS", classical_dtls: "Standard DTLS", negotiating_hybrid: "Connecting"
  };
  const count = $derived(devices.filter(m => ["classical_dtls", "hybrid_tls"].includes(links[m.device])).length);
  const support = (v: boolean | null) => v == null ? "Unknown" : v ? "Supported" : "Unsupported";
</script>

<FleetOption allowMembers icon="shield" tint="#19875b" title="Network status"
  description="Protection on this device’s fleet connections." status={count === 1 ? "1 link" : count + " links"}>
  {#if status}
    <dl>
      <dt>Owner approval</dt><dd>{status.owner_approval ? "On" : "Off"}</dd>
      <dt>Owners able to recover</dt><dd>{status.recovery_owners}</dd>
      <dt>Public discovery fallback</dt><dd>{status.public_fallback ? "On" : "Off"}</dd>
      <dt>Hybrid TLS required</dt><dd>{status.require_hybrid ? "Yes" : "No"}</dd>
    </dl>
  {/if}
  <p>Each link shows the protection negotiated for data. Audio and video use separate connections.</p>
  {#each devices as device (device.device)}
    {@const peer = status?.peers[device.device]}
    {@const label = protection[links[device.device]] ?? "No link reported"}
    {#if peer}
      <details>
        <summary>{memberName(device)} <span>{label}</span></summary>
        <dl>
          <dt>Hybrid TLS</dt><dd>{support(peer.hybrid_capable)}</dd>
          <dt>Private routes</dt><dd>{support(peer.private_routes)}</dd>
          <dt>Roster v2</dt><dd>{support(peer.membership_v2)}</dd>
          {#if device.role === "owner"}
            <dt>Approval key</dt><dd>{peer.approval_key ? "Enrolled" : "None"}</dd>
          {/if}
          <dt>Last matching roster</dt><dd>{peer.last_match ? new Date(peer.last_match * 1000).toLocaleString() : "No match reported"}</dd>
        </dl>
        {#if peer.last_match && !peer.last_report_matched}<p>The latest roster report differs.</p>{/if}
      </details>
    {:else}
      <div>{memberName(device)} <span>{label}</span></div>
    {/if}
  {:else}
    <p>No other fleet devices yet.</p>
  {/each}
</FleetOption>

<style>
  dl { display:grid; grid-template-columns: minmax(0,1fr) minmax(0,1fr); gap:.6rem; margin:.5rem 0; }
  dt, p { color:var(--muted); }
  dd { margin:0; text-align:right; }
  summary, div { padding:.75rem 0; border-top:1px solid var(--line); overflow-wrap:anywhere; }
  summary { cursor:pointer; }
  span { display:inline-block; color:var(--accent); margin-left:.5rem; }
  p, dl { font-size:.875rem; overflow-wrap:anywhere; }
</style>

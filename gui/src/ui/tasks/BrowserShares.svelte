<script lang="ts">
  import { app } from "../../store.svelte";
  import { fleetGroupForDeviceId } from "../../fleet-groups";


  // Browser grants still address one device, even when its fleet has a hint.
  function recipientName(peer: string) {
    const label = app.machineByAnyId(peer)?.label || peer.slice(0, 12);
    const group = fleetGroupForDeviceId(peer);
    if (group.key === "unknown" || group.key.startsWith("device:")) return label;
    return group.label + " · " + label;
  }
  let { peer }: { peer?: string } = $props();
  let selected = $state.raw<File[]>([]);
  let recipient = $state("");
  const recipients = $derived(app.webPeers.filter(peer => !app.isMe(peer) && !app.isFleetMember(peer)));
  let error = $state("");
  let picking = $state(false);
  let applied = $state("");
  $effect(() => {
    if (!peer || applied===peer || selected.length) return;
    const match = recipients.find(id=>app.isSameMachine(id,peer));
    if (match) {
      applied=peer;
      recipient=match;
      picking=true;
    }
  });
  const label = $derived(selected[0]?.webkitRelativePath.split("/")[0] || (selected.length === 1 ? selected[0].name : selected.length + " files"));
  function pick(input: HTMLInputElement) {
    selected = Array.from(input.files || []);
    input.value = "";
    error = "";
  }
  function share() {
    if (!app.webPublisher) return;
    try {
      app.webPublisher.publish(recipient, label, selected);
      selected = [];
      picking = false;
      error = "";
    } catch (e) { error = e instanceof Error ? e.message : String(e); }
  }
</script>

<section class="publisher" aria-label="Shared by this browser">
  <div><strong>Shared by you</strong><button class="btn" aria-expanded={picking} onclick={() => picking = !picking}>{picking ? "Cancel" : "+ New share"}</button></div>
  {#if picking}
    <p>Only this device can read the selected files while this tab stays open. Stopping a share won’t remove downloaded copies.</p>
    <div>
      <select aria-label="Share with device" bind:value={recipient}>
        <option value="">Choose a connected device</option>
        {#each recipients as peer}
          <option value={peer}>{recipientName(peer)} · {peer.slice(0,8)}</option>
        {/each}
      </select>
      <label class="btn">Choose files<input type="file" multiple onchange={e=>pick(e.currentTarget)} /></label>
      <label class="btn">Choose folder<input type="file" multiple webkitdirectory onchange={e=>pick(e.currentTarget)} /></label>
      {#if selected.length}<span>{label} · {selected.length} selected</span>{/if}
      <button class="btn" disabled={!selected.length || !recipients.includes(recipient)} onclick={share}>Share read-only</button>
    </div>
    {#if error}<p role="alert">{error}</p>{/if}
  {/if}
  {#each app.webShares as row (row.key)}
    <div><span>{row.label} → {recipientName(row.peer)} · {row.count} files · {app.webPeers.includes(row.peer) ? "Read-only" : "Offline"}</span>
      <button class="btn small" onclick={()=>app.webPublisher?.revoke(row.key)}>Stop sharing</button></div>
  {/each}
</section>
<style>
  .publisher { padding:.75em 1em; border:1px solid var(--line,#323143); border-radius:12px; background:var(--panel,#121220); margin-bottom:.8em; }
  div { display:flex; align-items:center; gap:.7em; flex-wrap:wrap; }
  div+div { margin-top:.55em; }
  strong,span { margin-right:auto; overflow-wrap:anywhere; }
  select { color:inherit; background:var(--panel,#121220); padding:.45em; border-radius:7px; max-width:100%; }
  label { position:relative; overflow:hidden; }
  input { position:absolute; inset:0; width:100%; opacity:0; cursor:pointer; }
  label:focus-within { outline:2px solid currentColor; }
  p { font-size:.92em; }
  [role=alert] { color:#ffbb90; }
</style>

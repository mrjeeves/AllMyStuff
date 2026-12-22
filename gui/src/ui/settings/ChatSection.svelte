<script lang="ts">
  import ChatDownloads from "./ChatDownloads.svelte";
  import ChatColors from "./ChatColors.svelte";
  import AttachmentStorage from "./AttachmentStorage.svelte";
  import { inbox } from "../../chat.svelte";
  import { app } from "../../store.svelte";

  const canEdit = $derived(app.inFleet && (app.isFleetOwner || app.myFleetRole === "owner"));
  const device = $derived(app.node(app.localId)?.label || "This device");
  let saving = $state(false);
  let error = $state("");

  async function change(input: HTMLInputElement) {
    const next = input.checked;
    // Keep the last confirmed value if the node rejects the change.
    input.checked = inbox.reveal;
    if (!canEdit || saving) return;
    saving = true;
    error = "";
    try {
      await inbox.identify(next);
    } catch (e) {
      error = String(e);
    } finally {
      saving = false;
    }
  }
</script>

<div class="section">
  <ChatColors />
  <h3>Files and identity</h3>
  <p>Manage files on this device and how your fleet appears in conversations.</p>
  <AttachmentStorage />
  <ChatDownloads />
  <div class="block">
    <div class="option">
      <label>
        <input type="checkbox" checked={inbox.reveal} disabled={!canEdit || saving}
          aria-describedby="chat-name-help" onchange={(e) => change(e.currentTarget)} />
        Show my device name alongside my messages
      </label>
      <button class="help" type="button" aria-label="About device names in Chat"
        aria-describedby="chat-name-help" onclick={(e) => e.currentTarget.focus()}
        onkeydown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            e.currentTarget.blur();
          }
        }}>?</button>
      <div id="chat-name-help" role="tooltip">
        Leave this off to use one name across your fleet. Turn it on to show
        which device sent each new message. Everyone in the conversation still receives it.
      </div>
    </div>
    {#if !app.inFleet}
      <p>Start or join a fleet to use this setting.</p>
    {:else}
      <p class="preview">Others see <strong>{app.fleetName || (app.browserWorkspace ? "My fleet" : "Your fleet")}{#if inbox.reveal} · {device}{/if}</strong></p>
      {#if !canEdit}<p>Only a fleet owner can change this setting.</p>{/if}
    {/if}
    {#if error}<p role="alert">{error}</p>{/if}
  </div>
</div>

<style>
  .section, .block { display: grid; gap: .9rem; }
  h3 { margin: 0; font-size: 1.2rem; }
  p { margin: 0; color: var(--ink-soft); font-size: .82rem; line-height: 1.5; overflow-wrap: anywhere; }
  .block { padding: .95rem; border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--surface-2); }
  .option, label { display: flex; align-items: center; gap: .65rem; }
  .option { position: relative; justify-content: space-between; }
  label { font-size: .9rem; font-weight: 650; line-height: 1.4; cursor: pointer; }
  label:has(:disabled) { cursor: default; }
  input { margin: 0; width: 1rem; height: 1rem; accent-color: var(--accent); flex: none; }
  .preview { padding-left: 1.65rem; }
  strong { margin-left: .3em; color: var(--ink); }
  [role="alert"] { color: var(--danger); }
  .help {
    width: 1.42rem; height: 1.42rem; flex: none; border-radius: 50%; padding: 0;
    background: var(--surface); border: 1px solid var(--line-strong); color: var(--accent-ink);
    font-size: .88rem; font-weight: 750; cursor: help;
  }
  .help:hover, .help:focus { border-color: var(--accent); background: var(--accent-soft); }
  [role="tooltip"] {
    visibility: hidden; position: absolute; z-index: 1; top: calc(100% + .45rem); right: 0;
    box-sizing: border-box; width: min(100%, 22rem); padding: .8rem .9rem;
    border: 1px solid var(--line-strong); background: var(--surface); border-radius: var(--r-sm);
    box-shadow: 0 .5rem 1.3rem #0005; font-size: .83rem; line-height: 1.5;
  }
  .help:hover + [role="tooltip"], .help:focus + [role="tooltip"] { visibility: visible; }
</style>

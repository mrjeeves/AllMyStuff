<script lang="ts">
  import { tick } from "svelte";
  import { app } from "../store.svelte";

  let editing = $state(false);
  let draftName = $state("");
  let editor = $state<HTMLInputElement>();
  let nameButton = $state<HTMLButtonElement>();

  async function editName() {
    draftName = app.cecAgentName;
    editing = true;
    await tick();
    editor?.focus();
    editor?.select();
  }

  async function finishEditing(save: boolean) {
    if (save) app.setCecAgentName(draftName.trim());
    editing = false;
    await tick();
    nameButton?.focus();
  }
</script>

<form aria-label="Connect to a device by support number" onsubmit={(event) => {
  event.preventDefault();
  if (editing) void finishEditing(true);
  else void app.dialCec();
}}>
  {#if editing}
    <input class="name-input" aria-label="Support name" autocomplete="name" placeholder="Your name" bind:this={editor} bind:value={draftName}
      onkeydown={(event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        void finishEditing(false);
      }} />
  {:else}
    <button type="button" class="inline-name" class:unset={!app.cecAgentName.trim()}
      title="Edit support name" aria-label="Edit support name" bind:this={nameButton} onclick={() => void editName()}>
      {app.cecAgentName.trim() || "Set your name"}
    </button>
  {/if}
  <input type="text" inputmode="numeric" autocomplete="off" spellcheck="false"
    placeholder="Support number" aria-label="Support number" bind:value={app.cecNumberDraft} disabled={editing} />
  <button type="submit" class="btn primary"
    disabled={app.cecDialing || (!editing && (!app.cecNumberDraft.trim() || !app.cecAgentName.trim()))}>
    {editing ? "Save" : app.cecDialing ? "Connecting…" : "Connect"}
  </button>
</form>

<style>
  form { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 0.4rem; }
  input {
    width: 100%; min-width: 0; padding: 0.48rem 0.55rem;
    border: 1px solid var(--line-strong); border-radius: var(--r-sm); background: var(--bg);
    color: var(--ink); font: inherit; font-size: 0.82rem; font-variant-numeric: tabular-nums;
  }
  input:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
  button { font-size: 0.8rem; }
  .name-input, .inline-name { grid-column: 1 / -1; }
  .inline-name {
    justify-self: start; max-width: 100%; min-width: 0; padding: 0.18rem 0;
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    background: transparent; border: 0; border-bottom: 1px dashed var(--ink-faint);
    color: var(--ink); font-weight: 600; text-align: left;
  }
  .inline-name.unset { color: var(--ink-faint); font-weight: normal; font-style: italic; }
  .inline-name:hover, .inline-name:focus-visible { border-color: var(--accent); color: var(--accent-ink); }
  @container (width < 12.75rem) {
    form { grid-template-columns: minmax(0, 1fr); }
    button[type="submit"] { justify-self: end; }
  }
</style>

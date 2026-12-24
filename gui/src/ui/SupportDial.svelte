<script lang="ts">
  import InviteCode, {connectDigits} from "./tasks/InviteCode.svelte";
  import Icon from "./tasks/Icon.svelte";
  import { tick } from "svelte";
  import { app } from "../store.svelte";

  let editing = $state(false);
  let draftName = $state("");
  let editor = $state<HTMLInputElement>();
  let saveButton = $state<HTMLButtonElement>();
  let nameButton = $state<HTMLButtonElement>();
  const nameId = $props.id();
  const supportName = $derived(app.cecAgentName.trim());

  async function editName() {
    draftName = app.cecAgentName;
    editing = true;
    await tick();
    editor?.focus();
    editor?.select();
  }

  async function finishEditing(save: boolean, restoreFocus = true) {
    if (!editing) return;
    editing = false;
    const name = draftName.trim();
    if (save && name !== app.cecAgentName) app.setCecAgentName(name);
    if (!restoreFocus) return;
    await tick();
    nameButton?.focus();
  }

  function saveOnBlur(event: FocusEvent) {
    // Tabbing between the editor and Save keeps the edit open.
    if (event.relatedTarget === editor || event.relatedTarget === saveButton) return;
    void finishEditing(true, false);
  }

  function cancelOnEscape(event: KeyboardEvent) {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    void finishEditing(false);
  }
</script>

<form aria-label="Offer support using a Connect Number" onsubmit={(event) => {
  event.preventDefault();
  if (editing) void finishEditing(true);
  else void app.dialCec();
}}>
  {#if editing}
    <div class="name-row name-editor">
      <label for={nameId} class="name-label">Your Name:</label>
      <input id={nameId} class="name-input" autocomplete="name" placeholder="Your name" bind:this={editor} bind:value={draftName}
        onblur={saveOnBlur} onkeydown={cancelOnEscape} />
    </div>
    <button type="submit" class="btn primary dial-action" bind:this={saveButton} onblur={saveOnBlur} onkeydown={cancelOnEscape}>Save</button>
  {:else}
    <button type="button" class="name-row inline-name" class:unset={!supportName}
      title="Edit support name" aria-label={`Your Name: ${supportName || "Not set"}. Edit support name`}
      bind:this={nameButton} onclick={() => void editName()}>
      <span class="name-label">Your Name:</span>
      <span class="name-value">{supportName || "Set your name"}</span>
      <span class="edit-pencil" aria-hidden="true"><Icon name="edit" size={14}/></span>
    </button>
  {/if}
  <input class="support-number" type="text" inputmode="numeric" autocomplete="off" spellcheck="false"
    placeholder="Connect Number" aria-label="Connect Number" bind:value={app.cecNumberDraft} />
  {#if !editing}
    <button type="submit" class="btn primary dial-action"
      disabled={app.cecDialing || !app.cecNumberDraft.trim() || !supportName}>
      {app.cecDialing ? "Connecting…" : "Connect"}
    </button>
  {/if}
</form>
{#if !editing}
  <InviteCode scan="Scan Connect Number" accept={text=>{
    app.cecNumberDraft = connectDigits(text);
  }}/>
{/if}

<style>
  form { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 0.4rem; }
  input {
    width: 100%; min-width: 0; padding: 0.48rem 0.55rem;
    border: 1px solid var(--line-strong); border-radius: var(--r-sm); background: var(--bg);
    color: var(--ink); font: inherit; font-size: 0.82rem; font-variant-numeric: tabular-nums;
  }
  input:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
  button { font-size: 0.8rem; }
  .name-row {
    grid-column: 1 / -1; display: grid; grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: center; gap: 0.45rem; min-height: 2.15rem; min-width: 0;
    padding: 0.25rem 0.35rem; border: 1px solid transparent; border-radius: var(--r-sm);
  }
  .inline-name {
    width: 100%; background: transparent; color: var(--ink); text-align: left;
  }
  .name-label { color: var(--ink-soft); font-size: 0.8rem; font-weight: 550; white-space: nowrap; }
  .name-value {
    justify-self: start; max-width: 100%;
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    border-bottom: 1px dashed var(--ink-faint); font-size: 0.9rem; font-weight: 600;
  }
  .unset .name-value { color: var(--ink-faint); font-weight: normal; font-style: italic; }
  .edit-pencil {
    display: grid; place-items: center; width: 1.45rem; height: 1.45rem;
    border: 1px solid var(--line); border-radius: var(--r-sm);
    color: var(--ink-soft); font-size: 0.96rem; line-height: 1;
  }
  .inline-name:hover, .inline-name:focus-visible {
    border-color: var(--line-strong); background: var(--surface-2);
  }
  .inline-name:hover .name-value, .inline-name:focus-visible .name-value,
  .inline-name:hover .edit-pencil, .inline-name:focus-visible .edit-pencil {
    border-color: var(--accent); color: var(--accent-ink);
  }
  .name-editor { grid-template-columns: auto minmax(0, 1fr); }
  .name-input { padding: 0.29rem 0.4rem; font-size: 0.9rem; }
  .support-number { grid-area: 2 / 1; }
  .dial-action { grid-area: 2 / 2; }
  @container (width < 12.75rem) {
    form { grid-template-columns: minmax(0, 1fr); }
    .dial-action { grid-area: 3 / 1; justify-self: end; }
  }
</style>

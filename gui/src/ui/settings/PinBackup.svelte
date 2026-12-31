<script lang="ts">
  import { onDestroy } from "svelte";
  import { browserSavePicker } from "../../browser/browser-file-save";
  import { isMobile, isTauri, savePinBackup } from "../../tauri";

  let { file, filename, owner = false, existing, busy = $bindable(), confirm, cancel }: {
    file: string;
    filename: string;
    owner?: boolean;
    existing: boolean;
    busy: boolean;
    confirm: (contents: string) => Promise<void>;
    cancel: () => void;
  } = $props();

  const native = isTauri() && !isMobile();
  const picker = native ? undefined : browserSavePicker();
  let manual = $state(!native && !picker);
  let downloaded = $state(false);
  let message = $state("");
  let problem = $state("");
  let live = true;
  onDestroy(() => { live = false; });

  function download() {
    const url = URL.createObjectURL(new Blob([file], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    link.click();
    downloaded = true;
  }

  async function save(selected?: File) {
    if (busy) return;
    const expected = file;
    busy = true;
    message = problem = "";
    let verifying = false;
    let writer: FileSystemWritableFileStream | undefined;
    try {
      let saved = selected;
      if (!saved) {
        if (manual) {
          download();
          return;
        }
        if (native) {
          // The shell reads back and compares the file without exposing its path or contents.
          if (!await savePinBackup(expected)) {
            message = "Save cancelled. Your PIN settings haven’t changed.";
            return;
          }
        } else if (picker) {
          const handle = await picker({ suggestedName: filename });
          if (!live || file !== expected) return;
          if ((await handle.getFile()).size) {
            problem = "Choose a new filename to keep the existing backup.";
            return;
          }
          writer = await handle.createWritable();
          await writer.write(expected);
          await writer.close();
          writer = undefined;
          saved = await handle.getFile();
        } else return;
      }
      verifying = true;
      if (saved && (saved.size > 2048 || await saved.text() !== expected)) {
        problem = selected
          ? "Choose the " + (owner ? "Owner PIN " : "") + "recovery file you just saved."
          : "Couldn’t verify the saved file. Save a new copy.";
        return;
      }
      if (live && file === expected) await confirm(expected);
    } catch (error) {
      await writer?.abort().catch(() => {});
      if (error instanceof DOMException && error.name === "AbortError") {
        message = "Save cancelled. Your PIN settings haven’t changed.";
      } else if (verifying || (native && typeof error === "string")) {
        problem = String(error).replace(/^Error: /, "");
      } else {
        problem = "Couldn’t save the recovery file. Try again.";
        if (!native) manual = true;
      }
    } finally {
      busy = false;
    }
  }
</script>

<div class="backup" aria-busy={busy}>
  <strong>{existing ? "PIN changes pending" : "PIN not active yet"}</strong>
  <p>{owner ? "This file can reset the Owner PIN on an enrolled owner device." : "Anyone with this file can unlock AMS."} Keep it private.</p>
  {#if manual}
    <p>Download the recovery file, then select that same file to finish.</p>
  {:else}
    <p>Choose where to save your recovery file. AMS will verify it and apply your settings.</p>
  {/if}
  {#if !downloaded}
    <button class="btn primary" type="button" disabled={busy} onclick={() => save()}>
      {busy ? "Saving…" : manual ? (owner ? "Download Owner PIN recovery file" : "Download recovery file")
      : existing ? "Save file & change PIN" : "Save file & activate PIN"}
    </button>
  {:else}
    <p role="status">Download started. Look for <b>{filename}</b> in Downloads or the folder you chose.</p>
    <label>
      {owner ? "Choose the saved file to activate your Owner PIN" : "Choose the saved file to activate your PIN"}
      <input type="file" disabled={busy} accept=".json,application/json" onchange={(e) => {
        const selected = e.currentTarget.files?.[0];
        e.currentTarget.value = "";
        if (selected) void save(selected);
      }} />
    </label>
    <button class="btn small" type="button" disabled={busy} onclick={() => save()}>Download again</button>
  {/if}
  {#if message}<p role="status">{message}</p>{/if}
  {#if problem}<p role="alert">{problem}</p>{/if}
  <button class="btn" type="button" disabled={busy} onclick={cancel}>Cancel</button>
</div>

<style>
  .backup {display:grid;grid-template-columns:minmax(0,1fr);gap:.75rem;overflow-wrap:anywhere}
  strong {color:var(--tone, var(--ink));font-size:1.1rem}
  p {margin:0;line-height:1.4}
  [role="alert"] {color:var(--warn)}
  label {display:grid;gap:.5rem;font-weight:600}
  input {max-width:100%;min-width:0;color:var(--ink-soft);font:inherit}
  input::file-selector-button {border:0;border-radius:1rem;padding:.7rem 1rem;color:white;background:var(--accent);font:inherit;cursor:pointer}
  .btn {justify-self:start;min-height:42px}
</style>

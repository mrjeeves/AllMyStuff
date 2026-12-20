<script lang="ts">
  import { onMount } from "svelte";
  import { humanBytes } from "../../types";
  import { app } from "../../store.svelte";
  import {
    askForFolder, chooseChatFolder, downloadFolder, previewSettings, setAsk, setFolder,
    type PreviewLimits, type PreviewUsage,
  } from "../../chat-previews";

  let folder = $state(downloadFolder());
  let ask = $state(askForFolder());
  let cache = $state<PreviewUsage>();
  let busy = $state(false);
  let error = $state("");
  const fields = [
    {key:"count", label:app.browserWorkspace ? "Files" : "Photos", options:[10,25,50,100,200,500,1000], unit:""},
    {key:"mib", label:"Space", options:[64,128,256,384,512,1024,2048,4096], unit:" MiB"},
    {key:"days", label:"Keep for", options:[1,3,7,14,30,60,90], unit:" days"},
  ] as const;
  onMount(() => { void refresh(); });

  async function refresh(limits?: PreviewLimits, clear = false) {
    busy = true;
    error = "";
    try { cache = await previewSettings(limits, clear); }
    catch (e) { error = String(e); }
    finally { busy = false; }
  }

  async function changeFolder(reset = false) {
    error = "";
    try {
      const chosen = reset ? "" : await chooseChatFolder("Choose a folder for Chat downloads");
      if (chosen === null) return;
      setFolder(chosen);
      folder = chosen;
    } catch (e) { error = String(e); }
  }
</script>

<section>
  <strong>Downloads</strong>
  {#if app.browserWorkspace}
    <p>Your browser chooses where to save files when you tap Download.</p>
  {:else}
    <div class="row">
      <span class="path">{folder || "System Downloads folder"}</span>
      <button class="btn small" onclick={() => changeFolder()}>Change folder…</button>
      {#if folder}<button class="btn small" onclick={() => changeFolder(true)}>Reset</button>{/if}
    </div>
    <label class="ask"><input type="checkbox" checked={ask}
      onchange={e => { setAsk(e.currentTarget.checked); ask = e.currentTarget.checked; }} />
      Ask where to save each download
    </label>
  {/if}
  <div class="row divider">
    <strong>{app.browserWorkspace ? "Media" : "Photo"} preview cache</strong>
    {#if cache}<span role="status">{cache.count} {cache.count === 1 ? "file" : "files"} · {humanBytes(cache.bytes)}</span>{/if}
  </div>
  <p>{app.browserWorkspace ? "This browser keeps temporary copies of enlarged photos and downloaded videos." : "Enlarging a photo keeps a temporary copy here."} Download reuses it. Older previews go first when either limit is reached.</p>
  {#if cache}
    <div class="limits">
      {#each fields as field}
        <label>{field.label}
          <select disabled={busy} value={cache.limits[field.key]}
            onchange={e => { if (cache) void refresh({...cache.limits, [field.key]: +e.currentTarget.value}); }}>
            {#each field.options as value}
              <option {value}>{value}{field.key === "days" && value === 1 ? " day" : field.unit}</option>
            {/each}
          </select>
        </label>
      {/each}
    </div>
    <div class="row">
      <button class="btn small" disabled={busy || !cache.count} onclick={() => refresh(undefined, true)}>Clear preview cache</button>
      <span>Keeps sent files and downloads.</span>
    </div>
  {/if}
  {#if error}<p role="alert">{error}</p>{/if}
</section>

<style>
  section { display:grid; gap:.65rem; min-width:0; padding:.95rem; border:1px solid var(--line); border-radius:var(--r-sm); background:var(--surface-2); }
  .row, .ask { display:flex; gap:.6rem; align-items:center; flex-wrap:wrap; }
  .divider { margin-top:.3rem; padding-top:.85rem; border-top:1px solid var(--line); justify-content:space-between; }
  .path { flex:1 1 12rem; overflow-wrap:anywhere; color:var(--ink); }
  p, span { color:var(--ink-soft); margin:0; font-size:.82rem; line-height:1.5; }
  .ask { font-size:.9rem; cursor:pointer; }
  input { margin:0; accent-color:var(--accent); }
  .limits { display:grid; grid-template-columns:repeat(auto-fit,minmax(7.4rem,1fr)); gap:.7rem; }
  .limits label { display:grid; gap:.3rem; font-size:.82rem; font-weight:600; }
  select { font:inherit; padding:.42rem; border:1px solid var(--line-strong); color:var(--ink); background:var(--surface); border-radius:.45rem; }
  [role="alert"] { color:var(--danger); }
</style>

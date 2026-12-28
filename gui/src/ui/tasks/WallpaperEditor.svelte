<script lang="ts">
  import {backgrounds, artwork, classicScenes, liveScenes, motionScenes, sceneArtwork} from "../../app-layout";
  import type {AppLibrary} from "../../app-library.svelte";
  import {
    approve, cardText, dayKey, defaultFeed, describe, fetchSchedule, frameAt,
    loadFrame, originOf, parseSchedule, publicURL, readSource,
    type Display, type Schedule, type Source,
  } from "../../wallpaper-feed";
  import MovieWallpaper from "./MovieWallpaper.svelte";
  import AppWallpaper from "./AppWallpaper.svelte";
  import Icon from "./Icon.svelte";

  let {library, fleet, applied}: {library: AppLibrary; fleet: boolean; applied?: () => void} = $props();
  type Destination = {title:string; send:(text:string)=>Promise<void>};
  type Row = {choice:string; image:string; date:string};
  let dialog: HTMLDialogElement;
  let mode = $state<"rotate" | "calendar" | "url">("rotate");
  let name = $state(""), url = $state(""), minutes = $state(60);
  let rows = $state<Row[]>([]);
  let target = $state.raw<ReturnType<AppLibrary["editBackground"]>>();
  let recipient = $state.raw<Destination>();
  let busy = $state(false), error = $state(""), note = $state("");
  let loaded = $state.raw<{key:string; schedule:Schedule; still:Display}>();
  let request: AbortController | undefined;

  function dateAfter(day?:string) {
    const date = day ? new Date(day+"T12:00") : new Date();
    if (day) date.setDate(date.getDate()+1);
    return dayKey(date);
  }

  function edit(schedule:Schedule) {
    mode = schedule.mode;
    minutes = schedule.minutes ?? 60;
    name = schedule.name;
    let last = "";
    rows = schedule.items.map(frame=>{
      last = frame.date ?? dateAfter(last);
      return {choice:"preset" in frame ? frame.preset : "movie" in frame ? "movie" : "image", image:"image" in frame ? frame.image : "movie" in frame ? frame.movie : "", date:last};
    });
  }

  export function open(id = library.activeLayout, shared?:Source, destination?:Destination) {
    target = library.editBackground(id);
    recipient = destination;
    loaded = undefined;
    url = error = note = "";
    let source = shared;
    if (!source && "feed" in target.value) {
      try { source = readSource(target.value.feed); } catch { error = "The current feed is unavailable."; }
    }
    if (!source && "preset" in target.value && sceneArtwork(target.value.preset) && destination) {
      source = {...defaultFeed, name:target.value.preset, items:[target.value]};
    }
    source ??= defaultFeed;
    if ("url" in source) {
      edit(defaultFeed);
      url = source.url;
      mode = "url";
    } else edit(source);
    dialog.showModal();
  }

  const draft = $derived.by(() => {
    try {
      const source:Source = mode === "url" ? {url:publicURL(url.trim())} : parseSchedule(JSON.stringify({
        kind:"ams.wallpaper/v1", name, mode, minutes,
        items: rows.map(row=>({...(row.choice==="movie" || row.choice==="image" ? {[row.choice]:row.image.trim()} : {preset:row.choice}),
          date:mode==="calendar" ? row.date : undefined})),
      }));
      const key = JSON.stringify(source);
      const origin = originOf(source);
      return {source, key, origin, problem:""};
    } catch (e) { return {problem:e instanceof TypeError ? "Check the HTTPS address." : String(e).replace(/^Error: /,"")}; }
  });
  const preview = $derived(loaded && loaded.key === draft.key ? loaded : undefined);
  const schedule = $derived(preview?.schedule ?? (draft.source && "items" in draft.source ? draft.source : undefined));
  const current = $derived(schedule && frameAt(schedule));
  const still = $derived(preview?.still ?? (current && "preset" in current ? {preset:current.preset} : undefined));
  const needsPreview = $derived(!!draft.origin && !preview);

  async function load() {
    if (!draft.source || busy) return;
    const {source, key} = draft;
    request = new AbortController();
    const signal = request.signal;
    const timer = setTimeout(()=>request?.abort(), 60000);
    error = note = "";
    busy = true;
    try {
      const schedule = await fetchSchedule(source, signal);
      const still = await loadFrame(frameAt(schedule), signal, true);
      if (!signal.aborted) loaded = {key,schedule,still};
    } catch (e) {
      error = signal.aborted ? "Preview timed out." : "Couldn’t load this feed. Check the URL and cross-origin access. " + String(e);
    } finally {
      clearTimeout(timer);
      busy = false;
    }
  }
  function download() {
    if (!schedule) return;
    const link = document.createElement("a");
    link.download = "wallpaper-feed.json";
    link.href = URL.createObjectURL(new Blob([JSON.stringify(schedule,null,2)+"\n"],{type:"application/json"}));
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),30000);
    note = "Download requested. Publish the file at a public HTTPS address.";
  }
  async function submit() {
    if (!draft.source || busy || !target) return;
    const {source,key} = draft;
    error = note = "";
    busy = true;
    try {
      if (recipient) {
        await recipient.send(cardText(source));
      } else {
        if (needsPreview) throw Error("Load the preview first.");
        await target.save({feed:key});
        approve(source);
        applied?.();
      }
      dialog.close();
    } catch (e) {
      error = String(e).replace(/^Error: /,"");
    } finally { busy = false; }
  }
</script>

<dialog bind:this={dialog} aria-label="Wallpaper feed" oncancel={e=>{if(busy)e.preventDefault()}}
  onclose={()=>{request?.abort();target=recipient=loaded=undefined;rows=[];}}>
  {#if target}
    <header>
      <div><small>{recipient ? "Send to "+recipient.title : "Background for "+target.name}</small>
        <h2>Wallpaper feed</h2></div>
      <button type="button" class="btn small" disabled={busy} onclick={()=>dialog.close()}>Cancel</button>
    </header>
    <div class="scroll">
      <div class="preview">
        {#if still}
          <AppWallpaper value={still} miniature preview />
          {#if "movie" in still}<MovieWallpaper movie={still.movie}/>{/if}
        {:else}<Icon name="picture" size={38}/>{/if}
        {#if schedule}<span>{schedule.name} · {describe(schedule)}</span>{/if}
      </div>
      <fieldset disabled={busy}>
        <div class="tabs">
          {#each ["rotate","calendar","url"] as choice}
            <button aria-pressed={choice===mode} onclick={()=>{mode=choice as typeof mode; error=note="";}}>
              {choice==="url" ? "Feed URL" : choice==="rotate" ? "Rotate" : "Calendar"}
            </button>
          {/each}
        </div>
        {#if mode==="url"}
          <label>Public feed URL<input type="url" placeholder="https://example.com/wallpapers.json" bind:value={url} /></label>
          <p>Follow changes from the publisher. AMS checks the list hourly while open.</p>
        {:else}
          <div class="fields">
            <label>Feed name<input maxlength="64" bind:value={name}/></label>
            {#if mode==="rotate"}
              <label>Every (minutes)<input type="number" min="1" max="525600" step="1" bind:value={minutes}/></label>
            {/if}
          </div>
          <p>{mode==="rotate" ? "Repeats in order. Devices follow the same clock." : "Changes at local midnight. Sunset appears until the first date."}</p>
          <div class="items">
            {#each rows as row, i}
              <div class="item">
                <div class="line">
                  {#if mode==="calendar"}
                    <input aria-label={"Date "+(i+1)} type="date" bind:value={row.date}/>
                  {:else}
                    <button aria-label={"Move wallpaper "+(i+1)+" up"} disabled={!i} onclick={()=>{
                      [rows[i-1],rows[i]]=[rows[i],rows[i-1]];
                    }}><Icon name="up" size={16}/></button>
                  {/if}
                  {#if mode === "rotate"}
                    <span class="sample">
                      {#if row.choice === "movie"}<Icon name="film" size={18}/>
                      {:else if row.choice === "image"}<Icon name="picture" size={18}/>
                      {:else}<AppWallpaper value={{preset:backgrounds.find(p=>p===row.choice) ?? "Sunset"}} miniature />{/if}
                    </span>
                  {/if}
                  <select aria-label={"Wallpaper "+(i+1)} bind:value={row.choice}>
                    <optgroup label="Artwork">
                      {#each [...artwork,...motionScenes] as preset}<option value={preset}>{preset}</option>{/each}
                    </optgroup>
                    <optgroup label="Motion">
                      {#each liveScenes as preset}<option value={preset}>{preset}</option>{/each}
                    </optgroup>
                    <optgroup label="Classic">
                      {#each classicScenes as preset}<option value={preset}>{preset}</option>{/each}
                    </optgroup>
                    <option value="image">Image URL</option>
                    <option value="movie">Movie URL</option>
                  </select>
                  <button aria-label={"Remove wallpaper "+(i+1)} disabled={rows.length===1} onclick={()=>rows.splice(i,1)}>
                    <Icon name="trash" size={16}/>
                  </button>
                </div>
                {#if row.choice==="movie"}
                  <input aria-label={"Movie URL "+(i+1)} type="url" placeholder="https://example.com/sky.mp4" bind:value={row.image}/>
                  <small>Muted MP4 or WebM · Up to 64 MiB</small>
                {:else if row.choice==="image"}
                  <input aria-label={"Image URL "+(i+1)} type="url" placeholder="https://example.com/sky.jpg" bind:value={row.image}/>
                {/if}
              </div>
            {/each}
          </div>
          <button class="btn small" disabled={rows.length>=1000} onclick={()=>{
            rows.push({choice:"Sunset",image:"",date:dateAfter(rows.at(-1)?.date)});
          }}>+ Add wallpaper</button>
          <details>
            <summary>Publish a feed</summary>
            <p>Download the JSON and host it beside your images and movies on a public HTTPS site that allows cross-origin reads. Share the URL to keep subscribers up to date.</p>
            <button class="btn small" disabled={!schedule} onclick={download}><Icon name="download" size={15}/>Download JSON</button>
            {#if note}<p role="status">{note}</p>{/if}
          </details>
        {/if}
      </fieldset>
    </div>
    <footer>
      {#if draft.problem}<p role="alert">{draft.problem}</p>
      {:else if draft.source}
        {#if draft.origin}
          <p>Loading contacts <bdi>{draft.origin}</bdi>. Each device approves external downloads separately.</p>
          {#if needsPreview && recipient}<button class="btn small" disabled={busy} onclick={load}>Load preview</button>{/if}
        {/if}
        <p>{recipient ? mode==="url" ? "Everyone in this chat receives the full URL." : "Sends this list as a copy. Later edits stay yours."
          : fleet ? "Applies to every device using this layout." : "Applies to this layout on this device."}</p>
      {/if}
      {#if error}<p role="alert">{error}</p>{/if}
      {#if needsPreview && !recipient}
        <button class="btn primary" disabled={busy} onclick={load}>{busy ? "Loading…" : "Load preview"}</button>
      {:else}
        <button class="btn primary" disabled={busy || !draft.source} onclick={submit}>
          {busy ? "Working…" : recipient ? "Send card ↑" : mode==="url" ? "Follow on this layout" : "Apply to layout"}
        </button>
      {/if}
    </footer>
  {/if}
</dialog>

<style>
  dialog { color:var(--ink); background:var(--surface); border:1px solid var(--line-strong); border-radius:1.35rem; margin:auto; width:min(30rem,95vw); padding:0; }
  dialog[open] { display:flex; flex-direction:column; max-height:92dvh; }
  dialog::backdrop { background:#060514ba; }
  header,.fields,.line,.tabs { display:flex; align-items:center; gap:.5rem; }
  header { justify-content:space-between; padding:.9rem 1.1rem; }
  h2 { margin:.12rem 0 0; font-size:1.25rem; }
  small,p { color:var(--ink-soft); font-size:.84rem; line-height:1.4; overflow-wrap:anywhere; }
  p { margin:.5rem 0; }
  .scroll { min-height:0; overflow:auto; padding:0 1.1rem .6rem; }
  fieldset { min-width:0; padding:0; margin:0; border:none; }
  .preview { height:clamp(5rem,16dvh,9rem); position:relative; display:grid; place-items:center; background:var(--surface-2); border-radius:.9rem; overflow:hidden; }
  .preview span { position:absolute; bottom:.5rem; left:.5rem; margin-right:.5rem; padding:.3rem .5rem; font-size:.78rem; color:white; background:#090817bf; border-radius:.6rem; overflow-wrap:anywhere; }
  .tabs { margin:.9rem 0; padding:.2rem; border-radius:.8rem; background:var(--surface-2); }
  button:not(.btn) { background:none; color:var(--ink); font:inherit; font-size:.9rem; border:0; padding:.55rem .35rem; border-radius:.65rem; cursor:pointer; }
  button:disabled { opacity:.45; }
  .tabs button { flex:1; }
  .tabs button[aria-pressed=true] { color:var(--accent-ink); background:var(--surface); }
  label { display:grid; gap:.24rem; font-size:.84rem; min-width:0; flex:1; }
  label + label { flex:0 0 38%; }
  input,select { font:inherit; font-size:1rem; min-width:0; width:100%; box-sizing:border-box; color:var(--ink); background:var(--surface-2); padding:.55rem; border:1px solid var(--line-strong); border-radius:.65rem; }
  .line select { flex:1; }
  .line input { flex:none; width:min(52%,9.6rem); padding-inline:.25rem; color-scheme:dark; }
  .sample { display:grid; place-items:center; flex:none; width:2.5rem; height:2rem; position:relative; overflow:hidden; border-radius:.55rem; }
  @media(max-width:360px) {
    .line { gap:.25rem; }
    .line input,.line select { font-size:.88rem; }
  }
  .line button { flex:none; display:grid; place-items:center; }
  .items { display:grid; gap:.4rem; margin:.5rem 0; }
  .item { min-width:0; }
  .item > input { margin-top:.3rem; }
  summary { color:var(--accent-ink); font-size:.9rem; cursor:pointer; padding-top:.7rem; }
  footer { padding:.55rem 1.1rem 1rem; border-top:1px solid var(--line-strong); max-height:42dvh; overflow:auto; }
  footer .primary { width:100%; justify-content:center; }
  [role=alert] { color:var(--warn); }
</style>

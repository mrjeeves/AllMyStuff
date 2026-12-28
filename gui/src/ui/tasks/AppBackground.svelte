<script lang="ts">
  import { artwork, classicScenes, liveScenes, sceneArtwork, preparePhoto, type Background, type Scene } from "../../app-layout";
  import type { AppLibrary } from "../../app-library.svelte";
  import AppWallpaper from "./AppWallpaper.svelte";
  import MovieWallpaper from "./MovieWallpaper.svelte";
  import { localMovie, prepareMovie } from "../../movie-wallpaper";
  import WallpaperEditor from "./WallpaperEditor.svelte";
  import { approved, feedTitle, readSource } from "../../wallpaper-feed";
  function feedLabel(feed:string) {
    try {
      const source = readSource(feed);
      return feedTitle(source) + (approved(source) ? "" : " · Preview to enable on this device");
    } catch { return "Unsupported feed"; }
  }
  let editor: ReturnType<typeof WallpaperEditor>;
  let layout = "";
  import Icon from "./Icon.svelte";
  let { library, fleet, trigger = true }: { library: AppLibrary; fleet: boolean; trigger?: boolean } = $props();
  let dialog = $state<HTMLDialogElement>(),
    picker = $state<HTMLInputElement>();
  let draft = $state.raw<Background>({ preset: "Default" }),
    busy = $state(false),
    error = $state("");
  let moviePicker: HTMLInputElement;
  let clip = $state.raw<Blob>();
  const categories = { Artwork:artwork, Motion:liveScenes, Classic:classicScenes };
  const groups = Object.keys(categories) as (keyof typeof categories)[];
  let group = $state<keyof typeof categories>("Artwork");
  const current = $derived("preset" in draft ? sceneArtwork(draft.preset) : undefined);
  function select(preset:Scene) {
    clip = undefined;
    draft = {preset};
    error = "";
  }
  let revision = 0;
  let target = $state.raw<ReturnType<AppLibrary["editBackground"]>>();
  export function open(id = library.activeLayout) {
    layout = id;
    target = library.editBackground(id);
    draft = target.value;
    group = "preset" in draft && sceneArtwork(draft.preset)?.motion ? "Motion" : "Artwork";
    error = "";
    dialog?.showModal();
  }
  async function choose(input: HTMLInputElement, movie = false) {
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    const token = ++revision;
    busy = true;
    error = "";
    try {
      if (movie) {
        const value = await prepareMovie(file);
        if (token !== revision) return;
        clip = value.movie;
        draft = {photo:value.photo, localMovie:crypto.randomUUID()};
      } else {
        const value = await preparePhoto(file);
        if (token !== revision) return;
        clip = undefined;
        draft = value;
      }
    } catch (err) {
      if (token === revision)
        error = err instanceof DOMException ? "Couldn’t open this file. Try another." : String(err);
    } finally {
      if (token === revision) busy = false;
    }
  }
  async function apply() {
    if (busy || !target) return;
    busy = true;
    const id = "photo" in draft && clip ? draft.localMovie : undefined;
    try {
      if (id && clip) await localMovie(id,clip.slice(0,clip.size,clip.type));
      await target.save(draft);
      dialog?.close();
    } catch (err) {
      if (id) await localMovie(id,null).catch(()=>{});
      error = String(err);
    } finally {
      busy = false;
    }
  }
</script>

{#if trigger}
  <button class="btn small" disabled={!library.ready} aria-label="Background" title="Background" onclick={() => open()}
    ><Icon name="picture" size={17} /><span>Background</span></button
  >
{/if}
<dialog
  bind:this={dialog}
  aria-label="AllMyStuff background"
  oncancel={event=>{if (busy) event.preventDefault()}}
  onclose={() => {
    revision++;
    clip = undefined;
    busy = false;
    target = undefined;
    draft = { preset: "Default" };
  }}
>
  <h2>Background for <bdi>{target?.name}</bdi></h2>
  <div class="content">
    <div class="preview">
      <AppWallpaper value={draft} miniature preview />
      {#if clip}<MovieWallpaper movie={clip}/>{/if}
      {#if "feed" in draft}<span class="caption"><bdi>{feedLabel(draft.feed)}</bdi></span>
      {:else if "preset" in draft}<span class="caption">{current?.title ?? draft.preset}</span>{/if}
      {#if current?.motion}
        {@const name = current.motion}
        <button class="toggle" disabled={busy} aria-pressed={current.live} onclick={()=>
          select(current?.live ? name : `${name} Live`)}>
          <Icon name={current.live?"film":"picture"} size={16}/>{current.live?"Motion on":"Still"}
        </button>
      {/if}
    </div>
    <div class="groups" role="group" aria-label="Wallpaper collection">
      {#each groups as category}
        <button disabled={busy} aria-pressed={group===category} onclick={()=>group=category}>{category}</button>
      {/each}
    </div>
    <div class="options">
      {#each categories[group] as preset (preset)}
        {@const image=sceneArtwork(preset)}
        <button disabled={busy}
          aria-pressed={"preset" in draft && (draft.preset===preset || !!image?.motion && current?.motion===image.motion)}
          onclick={() => select(preset)}>
          <span class="sample">
            <AppWallpaper value={{preset}} miniature/>
            {#if image?.live}<span class="film"><Icon name="film" size={14}/></span>{/if}
          </span>
          {image?.title ?? preset}
        </button>
      {/each}
    </div>
    <div class="sources">
      <input hidden bind:this={picker} type="file" accept="image/jpeg,image/png,image/webp" onchange={e=>choose(e.currentTarget)}/>
      <button class="btn small" disabled={busy} onclick={() => picker?.click()}>
        <Icon name="photos" size={16}/>Photo
      </button>
      <input hidden bind:this={moviePicker} type="file" accept="video/mp4,video/webm" onchange={e=>choose(e.currentTarget,true)}/>
      <button class="btn small" disabled={busy} onclick={()=>moviePicker.click()}>
        <Icon name="film" size={16}/>Movie
      </button>
      {#if !("feed" in draft)}
        <button class="btn small" disabled={busy} onclick={()=>editor.open(layout)}>
          <Icon name="picture" size={16}/>Wallpaper feed
        </button>
      {/if}
    </div>
    <p>
      {#if "photo" in draft && draft.localMovie}
        Movies play muted on the device that saved them.
        {#if fleet}Your fleet gets a still frame. Use a movie URL in a feed for playback across devices.{/if}
      {:else}
        {fleet
          ? "Applies to every device using this layout. Other layouts keep their own backgrounds."
          : "Applies only to this layout on this device."}
        {#if "photo" in draft}
          {fleet
            ? "Your fleet receives a resized copy without the original file name or photo metadata."
            : "A resized copy stays on this device."}
        {/if}
      {/if}
    </p>
    {#if error}<p role="alert">{error}</p>{/if}
  </div>
  <div class="buttons">
    <button class="btn" onclick={() => dialog?.close()} disabled={busy}>Cancel</button>
    <button class="btn primary" disabled={busy} onclick={()=>"feed" in draft ? editor.open(layout) : apply()}
      >{busy ? "Working…" : "feed" in draft ? "Manage feed" : "Apply to layout"}</button
    >
  </div>
</dialog>
<WallpaperEditor bind:this={editor} {library} {fleet} applied={()=>dialog?.close()} />

<style>
  dialog {
    color: var(--ink);
    background: var(--surface);
    border: 1px solid var(--line-strong);
    border-radius: 1.35rem;
    margin: auto;
    width: min(33rem, 95vw);
    box-sizing:border-box;
    padding:1.15rem;
    max-height:94dvh;
    overflow:hidden;
  }
  dialog[open] { display:flex; flex-direction:column; }
  .content { min-height:0; overflow:auto; padding:0 .2rem; margin:0 -.2rem; }
  .caption,.toggle,.film {
    display:flex; align-items:center; gap:.35rem; color:white; background:#06051bbd;
    position:absolute; bottom:.55rem; left:.55rem; padding:.36rem .65rem; border-radius:1rem;
    font-size:.84rem; max-width:94%; overflow-wrap:anywhere;
  }
  .toggle { left:auto; right:.55rem; cursor:pointer; border:1px solid #ffffff46; }
  .film { left:auto; right:.28rem; bottom:.28rem; padding:.2rem; border-radius:.3rem; }
  .groups { display:flex; gap:.25rem; margin-top:.8rem; border-radius:.8rem; padding:.23rem; background:var(--surface-2); }
  .groups button {
    flex:1; font:inherit; font-size:.9rem; border:none; cursor:pointer;
    background:none; color:var(--ink-soft); padding:.5rem 0; border-radius:.65rem;
  }
  .groups button[aria-pressed=true] { background:var(--surface); color:var(--accent-ink); }
  .sources { display:flex; gap:.4rem; flex-wrap:wrap; }
  .sources .btn {flex:auto; justify-content:center}
  .options button:hover {color:var(--ink)}
  @media(max-width:440px) {
    dialog { padding:1rem; }
    .sources .btn { font-size:.78rem; padding-inline:.46em; }
  }
  dialog::backdrop {
    background: #060514aa;
  }
  .preview,
  .sample {
    display: block;
    position: relative;
    overflow: hidden;
    border-radius: 0.7rem;
  }
  .preview {
    height:clamp(7rem,24dvh,13.5rem);
    border: 1px solid var(--line-strong);
  }
  h2 {
    margin: 0 0 0.8rem;
    overflow-wrap: anywhere;
    font-size: 1.25rem;
  }
  .options {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap:.42rem;
    margin:.72rem 0;
  }
  .sample {
    height:clamp(2.8rem,8.4dvh,5rem);
    margin: 0.22rem;
    border: 1px solid #ffffff30;
  }
  .options button {
    min-width:0; cursor:pointer;
    background: none;
    border: 0;
    color: var(--ink-soft);
    padding: 0;
    font-size: 0.86rem;
  }
  .options button[aria-pressed="true"] {
    color: var(--ink);
  }
  [aria-pressed="true"] .sample {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .buttons {
    padding-top:.6rem;
    display: flex;
    justify-content: flex-end;
    gap: 0.6rem;
    flex-wrap: wrap;
  }
  p {
    margin:.66rem 0 .1rem;
    color: var(--ink-soft);
    line-height: 1.4;
    font-size: 0.9rem;
  }
  [role="alert"] {
    color: var(--warn);
  }
  @container tasks (max-width:49em) {
    button.btn.small > span {
      display: none;
    }
  }
</style>

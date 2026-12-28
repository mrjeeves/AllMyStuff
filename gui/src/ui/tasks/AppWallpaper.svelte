<script lang="ts">
  import { sceneArtwork, type Background } from "../../app-layout";
  import MovieWallpaper from "./MovieWallpaper.svelte";
  import { localMovie } from "../../movie-wallpaper";
  import { type Display, readSource, localPreview, watchWallpaper } from "../../wallpaper-feed";
  let { value: background, miniature = false, preview = false }:
    { value: Background; miniature?: boolean; preview?: boolean } = $props();
  let frame = $state.raw<Display>({preset:"Sunset"});
  const source = $derived("feed" in background ? background.feed : "");
  const value = $derived("feed" in background ? frame : background);
  const collection = import.meta.env.AMS_WALLPAPERS ?? "/wallpapers";
  const scene = $derived("preset" in value ? sceneArtwork(value.preset) : undefined);
  const movie = $derived(scene?.live && (!miniature || preview) ? scene.file : undefined);
  let builtIn = $state.raw<Blob>();
  $effect(()=>{
    builtIn=undefined;
    if (!movie) return;
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    const request = new AbortController();
    const url = collection+"/"+movie+".mp4";
    let started=false;
    async function load() {
      if (motion.matches || started) return;
      started=true;
      try {
        const response = await fetch(url,{signal:request.signal});
        if (!response.ok) return;
        const bytes = await response.blob();
        if (!request.signal.aborted) builtIn=bytes.slice(0,bytes.size,"video/mp4");
      } catch { /* The poster stays visible if a movie is unavailable. */ }
    }
    void load();
    motion.addEventListener("change",load);
    return ()=>{request.abort();motion.removeEventListener("change",load)};
  });
  let clip = $state.raw<Blob>();
  const movieId = $derived("photo" in background ? background.localMovie : undefined);
  $effect(() => {
    clip = undefined;
    if (miniature || !movieId) return;
    let active = true;
    localMovie(movieId).then(blob=>{if (active) clip=blob}).catch(()=>{ /* keep the fleet poster */ });
    return ()=>{active=false};
  });
  $effect(() => {
    if (!source) return;
    if (miniature) {
      try { frame = localPreview(readSource(source)); } catch { frame = {preset:"Sunset"}; }
      return;
    }
    return watchWallpaper(source, still => { frame = still; });
  });
</script>

{#if "photo" in value}
  <img alt="" src={"data:image/jpeg;base64," + value.photo} draggable="false" />
  {#if !miniature && "movie" in value}<MovieWallpaper movie={value.movie}/>
  {:else if !miniature && movieId && clip}<MovieWallpaper movie={clip}/>{/if}
{:else if scene}
  <div class="landscape" data-art={miniature ? undefined : scene.file}>
    <div class="picture">
      <img alt="" data-preset={value.preset} src={collection+(miniature && !preview ? "/thumbs/" : "/")+scene.file+".webp"} draggable="false"/>
      {#if movie && builtIn}<MovieWallpaper movie={builtIn} motionStart={scene.motionStart}/>{/if}
    </div>
  </div>
{:else}
  <div class="scene" data-preset={value.preset} aria-hidden="true">
    {#if value.preset === "Sunset" || value.preset === "Iris"}
      <svg viewBox="0 0 1000 640" preserveAspectRatio="none">
        <path
          fill="#342042"
          opacity=".44"
          d="M0 315 Q95 360 208 359 T456 338 L560 332 L679 363 L835 348 L1000 376 V640H0Z"
        />
        <path fill="#25203e" opacity=".65" d="M0 366 Q148 326 258 380 T636 397 Q757 338 1000 282 V640H0Z" />
        <path fill="#191736" opacity=".8" d="M0 510 Q244 362 435 427 T790 426 T1000 391 V640H0Z" />
        <path fill="#111129" d="M0 455 Q120 420 290 510 T702 508 Q890 431 1000 490 V640H0Z" />
      </svg>
    {/if}
  </div>
{/if}
{#if !miniature}<div class="shade" class:photo={"photo" in value} class:art={!!scene}></div>{/if}

<style>
  div,
  img,
  svg {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
  }
  img {
    object-fit: cover;
  }
  /* Frame both layers as one, including Beacon's thin water overlay.
     Tall Home screens need sky behind the controls, rather than a tight
     center crop that cuts the subject in half under the app labels. */
  .landscape {
    container-type:size;
    overflow:hidden;
    background:var(--sky,transparent);
  }
  [data-art="first-snow"] { --sky:linear-gradient(#101e43,#454678 64%,#8c819a); --rise:14%; }
  [data-art="night-ferry"] { --sky:linear-gradient(#050e29,#142f5c 63%,#345d8c); }
  [data-art="beacon"] { --sky:linear-gradient(#091426,#21354a 61%,#c87864); --rise:14%; }
  [data-art="sky-port"] { --sky:linear-gradient(#0d122a,#503d72 62%,#cc7772); --rise:12%; }
  [data-art="blue-hour"] { --sky:linear-gradient(#0e193b,#384d83 62%,#a37d8f); }
  [data-art="badlands"] { --sky:linear-gradient(#231836,#824050 62%,#ec9863); }
  [data-art="tideline"] { --sky:linear-gradient(#0a2634,#235b63 67%,#537b75); }
  [data-art="mosslight"] { --sky:linear-gradient(#09191f,#1a443a 68%,#747342); }
  [data-art="stillwater"] { --sky:linear-gradient(#101530,#444877 65%,#cc8c83); }
  @container (aspect-ratio < 4/5) {
    :is([data-art="night-ferry"],[data-art="beacon"],[data-art="first-snow"],
      [data-art="sky-port"],[data-art="stillwater"],[data-art="mosslight"],[data-art="tideline"],
      [data-art="blue-hour"],[data-art="badlands"]) .picture {
      top:44%;
      height:56%;
      mask-image:linear-gradient(transparent,#000 32%);
    }
    [data-art="night-ferry"] .picture { top:34%; height:66%; }
    [data-art="sky-port"] .picture { top:55%; height:45%; }
  }
  @container (4/5 <= aspect-ratio <= 19/10) and (height >= 620px) {
    :is([data-art="first-snow"],[data-art="beacon"],[data-art="sky-port"]) .picture {
      top:var(--rise);
      mask-image:linear-gradient(transparent,#000 25%);
    }
  }
  .scene {
    background: radial-gradient(ellipse at 40% 0%, #382137, transparent 80%), #100f1b;
  }
  [data-preset="Aurora"] {
    background:
      radial-gradient(ellipse 60% 42% at 25% 0%, #398897aa, transparent),
      radial-gradient(
        ellipse 110% 78% at 105% 107%,
        #0a112e 34%,
        #135a68 65%,
        #4cbba7 70%,
        #12374f 80%,
        transparent 94%
      ),
      radial-gradient(ellipse at 0% 90%, #5957a7, transparent 68%), #081e37;
  }
  [data-preset="Sunset"] {
    background:
      radial-gradient(circle at 71% 43%, #ffe0a6 0 5%, transparent 5.2%),
      radial-gradient(ellipse 60% 52% at 70% 49%, #ff9e65, transparent 91%),
      linear-gradient(#432566, #de597d 59%, #8c4082);
  }
  [data-preset="Iris"] {
    background:
      radial-gradient(ellipse at 12% 42%, #cd94fe, transparent 54%),
      linear-gradient(#292471, #8564cd 45%, #a8c6fc);
  }
  [data-preset="Lagoon"] {
    background:
      radial-gradient(ellipse at 0 0, #50cfb4, transparent 67%),
      radial-gradient(ellipse at 100% 70%, #1c97cc, transparent 70%), linear-gradient(160deg, #003c47, #041334);
  }
  [data-preset="Midnight"] {
    background:
      radial-gradient(ellipse at 75% -20%, #365ea0, transparent 76%), linear-gradient(170deg, #18274d, #050817);
  }
  .shade {
    background: linear-gradient(180deg, #05051952, #0708218c 65%, #08081c30);
  }
  .shade.art {
    background:linear-gradient(#05051b54,#08091f54 54%,#06071e78);
  }
  .shade.photo {
    background: #05051a9e;
  }
</style>

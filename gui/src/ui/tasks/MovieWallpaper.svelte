<script lang="ts">
  import { playWallpaper } from "../../movie-wallpaper";
  let {movie, lowerHalf = false}:{movie:Blob; lowerHalf?:boolean} = $props();
  let element:HTMLDivElement;
  let portrait = $state(false);
  $effect(()=>{
    function resize() {
      if (element.clientHeight) portrait = element.clientWidth < element.clientHeight*.8;
    }
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    resize();
    return ()=>observer.disconnect();
  });
  $effect(()=>playWallpaper(element,movie,portrait,lowerHalf));
</script>

<div class="movie" class:lowerHalf bind:this={element} aria-hidden="true"></div>

<style>
  .movie, .movie :global(video), .movie :global(canvas) {
    position:absolute;
    inset:0;
    width:100%;
    height:100%;
    object-fit:cover;
    pointer-events:none;
  }
  /* For scenes split at the horizon the poster supplies the upper half.
     Centered cover keeps the horizon halfway down even in a wide window.
     The cached strip starts there and crops only at the bottom. */
  .lowerHalf :global(video) {
    clip-path: inset(50% 0 0);
  }
  .lowerHalf :global(canvas) {
    top: 50%;
    height: 50%;
    object-position: center top;
  }
</style>

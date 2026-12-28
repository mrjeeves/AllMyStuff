<script lang="ts">
  import { playWallpaper } from "../../movie-wallpaper";
  let {movie}:{movie:Blob} = $props();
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
  $effect(()=>playWallpaper(element,movie,portrait));
</script>

<div class="movie" bind:this={element} aria-hidden="true"></div>

<style>
  .movie, .movie :global(video), .movie :global(canvas) {
    position:absolute;
    inset:0;
    width:100%;
    height:100%;
    object-fit:cover;
    pointer-events:none;
  }
</style>

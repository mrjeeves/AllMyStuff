<script lang="ts">
  import { playWallpaper } from "../../movie-wallpaper";
  let {movie}:{movie:Blob} = $props();
  let element:HTMLDivElement;
  $effect(()=>playWallpaper(element,movie));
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

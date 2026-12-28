<script lang="ts">
  import { playWallpaper } from "../../movie-wallpaper";
  let {movie, motionStart = 0}:{movie:Blob; motionStart?:number} = $props();
  let element:HTMLDivElement;
  let portrait = $state(false);
  let waterTop = $state(0);
  $effect(()=>{
    function resize() {
      const {clientWidth:w, clientHeight:h} = element;
      if (!h) return;
      portrait = w < h*.8;
      // Beacon's 16:10 frame is centered with object-fit: cover. A wide
      // window crops the sky and water equally, lowering the visible shore.
      waterTop = motionStart ? h/2 + (motionStart-.5)*Math.max(h,w*5/8) : 0;
    }
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    resize();
    return ()=>observer.disconnect();
  });
  $effect(()=>playWallpaper(element,movie,portrait,motionStart));
</script>

<div class="movie" class:water={motionStart>0} style:--water-top={waterTop+"px"} bind:this={element} aria-hidden="true"></div>

<style>
  .movie, .movie :global(video), .movie :global(canvas) {
    position:absolute;
    inset:0;
    width:100%;
    height:100%;
    object-fit:cover;
    pointer-events:none;
  }
  .water {
    overflow: hidden;
  }
  .water :global(video) {
    clip-path: inset(var(--water-top) 0 0);
  }
  .water :global(canvas) {
    top: var(--water-top);
    height: max(0px, 100% - var(--water-top));
    object-position: center top;
  }
</style>

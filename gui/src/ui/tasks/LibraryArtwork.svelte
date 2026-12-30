<script lang="ts">
  import AppIcon from "./AppIcon.svelte";
  let {icons}:{icons:string[]}=$props();
</script>

{#if icons.length>1}
  <span class="quad" aria-hidden="true">
    {#each [0,1,2,3] as i}
      {#if icons[i]}<AppIcon id={icons[i]} size={21}/>{:else}<span></span>{/if}
    {/each}
  </span>
{:else}
  <AppIcon id={icons[0]??"library"} size={54}/>
{/if}

<style>
  .quad{display:grid;grid-template:repeat(2,21px)/repeat(2,21px);gap:3px;padding:4.5px;flex:none;
    border-radius:24%;background:linear-gradient(145deg,#53649377,#2e355980);
    box-shadow:inset 0 1px 2px #fff3}
  .quad>span{border-radius:24%;background:#ffffff14}
</style>

<script lang="ts">
  import type { Snippet } from "svelte";
  import { appIcon, type Installation } from "../../fleet-apps";
  import type { AppLibrary } from "../../app-library.svelte";
  import { followCard } from "../../widget-snapshot";
  import type { CardPreview } from "../../widget-card";
  import CardFace from "./CardFace.svelte";
  let { record, library, enabled, large, open, children }: {
    record:Installation; library:AppLibrary; enabled:boolean; large:boolean; open:()=>void; children:Snippet;
  }=$props();
  let preview=$state.raw<CardPreview>();
  $effect(()=>{
    void record;
    void library.activeLayout;
    preview=undefined;
    if(!enabled || !record.app.page)return;
    return followCard(record,library,next=>preview=next);
  });
</script>

{#if enabled && preview}
  <CardFace {preview} title={record.app.name} icon={appIcon(record.app)} {large} {open}/>
{:else}
  {@render children()}
{/if}

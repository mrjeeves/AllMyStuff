<script lang="ts">
  import { untrack } from "svelte";
  import type { AppLibrary } from "../../app-library.svelte";
  import type { Pin } from "../../domain-format";
  import { libraryIcons } from "../../domain-library";
  import { onAmsRefresh } from "../../window-refresh";
  import LibraryArtwork from "./LibraryArtwork.svelte";
  let { library, pin }:{ library:AppLibrary; pin:Pin }=$props();
  let icons=$state.raw<string[]>([]), generation=0;
  const identity=$derived(JSON.stringify([library.securityScope,pin.url,pin.key,pin.digest]));
  async function load(refresh=false){
    const id=++generation;
    const current=()=>id===generation;
    try{
      const result=await libraryIcons(library,pin,current,refresh);
      if(current())icons=result;
    }catch{ /* Keep the last verified art or the default library glyph. */ }
  }
  $effect(()=>{
    void identity;
    icons=[];
    untrack(()=>void load());
    return ()=>{generation++;};
  });
  onAmsRefresh(()=>load(true));
</script>

<LibraryArtwork {icons}/>

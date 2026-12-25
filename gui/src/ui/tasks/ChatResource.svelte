<script lang="ts">
  import { formatConnectNumber } from "../../connect-number";
  import { app } from "../../store.svelte";
  import { resourceKinds, type ResourceCard } from "../../chat";
  import Icon from "./Icon.svelte";

  let { card }:{ card: ResourceCard } = $props();
  const spec = $derived(resourceKinds[card.kind]);
  const node = $derived(app.machineByAnyId(card.device));
  const self = $derived(app.isMe(card.device));
  const access = $derived(app.consoleAccess(node));
  const folder = $derived(app.sharedFoldersFrom(node).find(f=>f.id===card.item));
  const site = $derived(node && app.visibleSitesFrom(node).find(s=>s.id===card.item));
  const mapped = $derived(node && app.siteMappingFor(node.id,card.item));
  const support = $derived(card.kind==="support" && /^\d{9}$/.test(card.item));
  const action = $derived.by(()=>{
    if (support) return self ? "Open Support" : "Review request";
    if (!node) return "";
    if (self || card.kind==="device") return "Show device";
    if (!node.online) return "";
    switch(card.kind){
      case "terminal": return access.terminal ? "Open terminal" : "";
      case "control": return access.remote && access.control ? "Connect" : "";
      case "screen": return access.remote ? "View screen" : "";
      case "site": return site && app.siteAllowed(node,site) ? app.browserWorkspace ? "View services" : mapped ? "Open Site" : "Map Site" : "";
      case "drive":
      case "folder": return folder ? app.browserWorkspace ? "Browse folder" : "Mount…" : access.files && !card.item ? "Browse files" : "";
      default: return "";
    }
  });
  let busy=$state(false);
  let error=$state("");
  async function open(){
    if(!action || busy)return;
    // Treat a card as an identifier, never a grant, path, command or URL.
    if(support){
      if(!self) app.cecNumberDraft=card.item;
      app.openTask("support");
      return;
    }
    if(!node)return;
    if(self || card.kind==="device")return app.focusNode(node.id);
    busy=true;error="";
    try{
      switch(card.kind){
        case "terminal": app.openTerminal(node.id);break;
        case "screen":
        case "control": app.openConsole(node.id,undefined,card.kind==="screen");break;
        case "site":
          if(site && app.siteAllowed(node,site)){
            if(app.browserWorkspace)app.openTask("sites");
            else if(mapped)app.openSite(mapped);
            else await app.mapSite(node.id,site);
          }
          break;
        case "drive":
        case "folder":
          if(folder && app.browserWorkspace)app.openBrowserFolder(node.id,folder);
          else if(folder)await app.mountSharedFolderFrom(node.id,folder);
          else if(access.files && !card.item)app.openFiles(node.id);
          break;
      }
    }catch(e){error=String(e);}
    finally{busy=false;}
  }
</script>
<div class="link">
  <div class="symbol"><Icon name={spec.icon} size={21}/></div>
  <div>
    <small>{support ? "Connect Number" : spec.title} · {self?"This device":node?.label??"Device unavailable"}</small>
    <strong>{support ? formatConnectNumber(card.item) : card.title}</strong>
  </div>
  {#if error}<small role="alert">{error}</small>{/if}
  {#if action}
    <button class="btn small" disabled={busy} onclick={open}>{busy?"Opening…":action} ↗</button>
  {:else}
    <small>{node?.online?"Access unavailable. Ask the sender to review Sharing.":"Waiting for this device to reconnect."}</small>
  {/if}
  {#if node && !self && !app.isMyDevice(node.id) && !support && spec.cap}
    <button class="btn small" onclick={()=>app.reviewShare({peer:card.device,source:card.device,direction:"inc",
      choice:card.kind==="site" ? "site:"+card.item : folder ? "folder:"+folder.id : spec.cap ?? undefined})}>View sharing</button>
  {/if}
</div>
<style>
  .link{display:grid;grid-template-columns:2.7em minmax(0,1fr);gap:.7em;align-items:center;min-width:min(14em,45vw);padding:.2em;white-space:normal;text-align:left}
  .symbol{display:grid;place-items:center;border-radius:.85em;background:#8486bc26;color:inherit;aspect-ratio:1}
  small,strong{display:block;overflow-wrap:anywhere}
  small{font-size:.84em;opacity:.88}
  strong{margin-top:.2em}
  button,.link>small{grid-column:1/-1}
</style>

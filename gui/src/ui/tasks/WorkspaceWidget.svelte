<script lang="ts">
  import { app, type SettingsTab } from "../../store.svelte";
  import { graphFleetDevices } from "../../fleet-groups";
  import { displayName } from "../../types";
  import { appIcon } from "../../fleet-apps";
  import type { Item } from "./catalog";
  import AppIcon from "./AppIcon.svelte";
  import Icon from "./Icon.svelte";

  let { item, items, large, go }: {
    item:Item; items:Item[]; large:boolean; go:(item:Item,direct:boolean)=>void;
  }=$props();
  const id=$derived(item.shortcut!.id);
  const settings:[SettingsTab,string,string][]=[
    ["device","This device","devices"],["networking","Networking","mesh"],
    ["notifications","Notifications","bell"],["apps","Apps","library"],
    ["fleet","Fleet","sharing"],["files","Storage","files"],
  ];
  type Row={label:string; icon:string; detail?:string; online?:boolean; run:()=>void};
  const onlineFirst=(a:Row,b:Row)=>Number(!!b.online)-Number(!!a.online) || a.label.localeCompare(b.label);
  const rows=$derived.by(():Row[]=>{
    if(id==="settings")return settings.map(([tab,label,icon])=>({label,icon,run:()=>app.openSettings(tab)}));
    if(id==="devices")return graphFleetDevices().map(n=>({
      label:displayName(n),icon:"devices",online:n.kind==="this"?app.backendConnected:n.online,
      detail:n.kind==="this"?"This device":undefined,run:()=>app.openTask("devices",undefined,n.id)
    })).sort(onlineFirst);
    if(id==="library")return items.filter(t=>t.userApp).map(t=>({
      label:t.title,icon:appIcon(t.userApp!.app),detail:"v"+t.userApp!.app.version,run:()=>go(t,true)
    })).sort(onlineFirst);
    const candidates=items.filter(t=>id==="remote-control" ? t.page==="remote" && t.node :
      id==="files" ? t.key.startsWith("browse:") : id==="sites" && t.site);
    return candidates.map(t=>({
      label:t.title,icon:id==="remote-control"?"remote":id,detail:t.site?t.node?.label:undefined,
      online:t.live??t.node?.online,
      // Remote control opens the chooser. Connecting or choosing a display
      // remains an explicit action there.
      run:()=>go(t,id==="files")
    })).sort(onlineFirst);
  });
  const summary=$derived(id==="settings" ? "Preferences" : id==="library" ? rows.length+" installed"
    : rows.filter(r=>r.online).length+" of "+rows.length+(id==="sites"?" available":" online"));
  let page=$state(0), width=$state(0),height=$state(0);
  const wide=$derived(large && width>=330 && height<180);
  const count=$derived(wide?2:Math.max(1,Math.min(large?5:2,Math.floor((height-56)/38))));
  const last=$derived(Math.max(0,Math.ceil(rows.length/count)-1));
  const current=$derived(Math.min(page,last));
</script>

<div class="workspace" class:wide class:large data-section={id} bind:clientWidth={width} bind:clientHeight={height}>
  <div class="head">
    <button class="open" onclick={()=>go(item,true)} aria-label={"Open "+item.title+", "+summary}>
      <AppIcon id={id==="remote-control"?"remote":id} size={large && width>210?29:23}/>
      <span><strong>{width<=215 && id==="remote-control"?"Remote":width<=215 && id==="files"?"Files":width<=215 && id==="library"?"Library":item.title}</strong>
        <small>{width<=215 ? id==="library"?rows.length+" apps":id==="settings"?"":rows.filter(r=>r.online).length+" online" :summary}</small></span>
    </button>
    {#if last>0}
      <button aria-label={"Previous "+item.title+" page"} onclick={()=>page=current?current-1:last}>‹</button>
      <button aria-label={"Next "+item.title+" page"} onclick={()=>page=current<last?current+1:0}>›</button>
    {/if}
  </div>
  {#if rows.length}
    <div class="list">
      {#each rows.slice(current*count,(current+1)*count) as row}
        <button class="row" title={row.label} onclick={row.run}>
          {#if id==="library"}<AppIcon id={row.icon} size={23}/>
          {:else}<Icon name={row.icon} size={16}/>{/if}
          <strong>{row.label}</strong>
          {#if row.detail}<small>{row.detail}</small>{/if}
          {#if row.online!==undefined}
            <span class="dot" class:on={row.online} aria-label={row.online?"Online":"Offline"} role="img"></span>
          {:else}<Icon name="next" size={13}/>{/if}
        </button>
      {/each}
    </div>
  {:else}
    <button class="empty" onclick={()=>go(item,true)}>Open {item.title} <Icon name="next" size={15}/></button>
  {/if}
</div>

<style>
  .workspace { --tint:#69baff; padding:clamp(6px,4cqw,13px); flex:1; display:flex; flex-direction:column;
    min-height:0; gap:clamp(3px,2cqh,8px); background:linear-gradient(135deg,color-mix(in srgb,var(--tint) 14%,transparent),transparent 76%); }
  [data-section=library] { --tint:#b992ff; }
  [data-section=remote-control] { --tint:#ff78b7; }
  [data-section=sites] { --tint:#63ebca; }
  [data-section=files] { --tint:#ffca70; }
  .head,button { display:flex; align-items:center; }
  button { font:inherit; text-align:left; gap:.5em; min-width:0; cursor:pointer; color:inherit; border:0;
    background:none; padding:0; border-radius:10px; }
  button:hover,button:focus-visible { background:color-mix(in srgb,var(--tint) 16%,transparent); }
  button:focus-visible { outline:2px solid var(--tint); outline-offset:-2px; }
  .head { gap:.15em; }
  .head button:not(.open) { justify-content:center; width:1.45em; height:1.5em; font-size:1.3em; color:var(--tint); }
  .open { flex:1; }
  .open span { min-width:0; }
  strong,small { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; display:block; min-width:0; }
  .open strong { font-size:clamp(12px,6.4cqw,17px); }
  small { font-size:.74em; color:var(--ink-soft); }
  .list { display:flex; flex-direction:column; flex:1; min-height:0; gap:3px; }
  .row,.empty { background:color-mix(in srgb,var(--ink) 5%,transparent); flex:1; padding:0 .5em; min-height:0; max-height:56px; }
  .row strong { flex:1; font-weight:600; font-size:clamp(12px,5.6cqw,15px); }
  .row small { max-width:38%; }
  .row :global(svg) { flex:none; color:var(--tint); }
  .empty { justify-content:center; font-weight:600; color:var(--tint); font-size:.85em; }
  .dot { flex:none; width:.54em; height:.54em; border:1px solid var(--ink-soft); border-radius:50%; }
  .on { border-color:#54e9b7; background:#54e9b7; box-shadow:0 0 .5em #54e9b755; }
  .wide .list { flex-direction:row; }
  .wide .row small { display:none; }
  @container widget (max-width:215px) {
    .row small { display:none; }
    .head button:not(.open) { width:1.33em; flex:none; }
    .open { gap:.32em; }
  }
  @container widget (max-height:100px) { .workspace { padding:5px 8px; } .open small { display:none; } }
</style>

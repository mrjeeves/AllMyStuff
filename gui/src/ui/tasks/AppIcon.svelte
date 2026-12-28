<script lang="ts">
  import {customIcon,iconStyle} from "../../fleet-apps";
  import Icon from "./Icon.svelte";
  let { id, size = 52 }: { id:string; size?:number } = $props();
  const art=$derived(iconStyle(id));
</script>

{#if customIcon(id)}
  <img alt="" draggable="false" data-app-icon="custom" src={id} width={size} height={size} />
{:else if art}
  <span aria-hidden="true" data-app-icon={id} style:width={size+"px"} style:height={size+"px"} style:background={art.background}>
    <Icon name={art.symbol} size={size*.65}/>
  </span>
{:else if id === "devices" || id === "sharing" || id === "settings"}
  {@const symbol = id === "devices" ? "monitorPhone" : id === "sharing" ? "people" : "settings"}
  {@const colors = id === "devices" ? "#37cefb,#1863d1" : id === "sharing" ? "#8e83ff,#4936c5" : "#94a6bd,#42506a"}
  <span aria-hidden="true" style:width={size+"px"} style:height={size+"px"} style:background={"linear-gradient(150deg,"+colors+")"}>
    <Icon name={symbol} size={size*.66}/>
  </span>
{:else if id === "browser"}
  <span aria-hidden="true" data-app-icon="browser" style:width={size+"px"} style:height={size+"px"} style:background="linear-gradient(150deg,#34ded2,#1674df 55%,#4336b9)">
    <svg viewBox="0 0 48 48" fill="none">
      <circle cx="24" cy="24" r="18" stroke="white" stroke-width="2.6"/>
      <circle cx="24" cy="24" r="14" stroke="white" stroke-opacity=".75" stroke-width="2.5" stroke-dasharray="1.1 4.4"/>
      <path d="M34 12 20 21 28 27Z" fill="#ff779b"/><path d="M14 36 20 21 28 27Z" fill="white"/>
    </svg>
  </span>
{:else if id === "library"}
  <span aria-hidden="true" style:width={size+"px"} style:height={size+"px"} style:background="linear-gradient(145deg,#6279ff,#5423ac)">
    <svg viewBox="0 0 48 48" fill="white">
      <rect x="8" y="8" width="14" height="14" rx="4"/>
      <rect x="26" y="8" width="14" height="14" rx="4" fill="#87f0ee"/>
      <rect x="8" y="26" width="14" height="14" rx="4" fill="#ffb2df"/>
      {#each [26,34] as x}{#each [26,34] as y}<rect {x} {y} width="6" height="6" rx="2"/>{/each}{/each}
    </svg>
  </span>
{:else if id === "security"}
  <span aria-hidden="true" style:width={size+"px"} style:height={size+"px"} style:background="linear-gradient(150deg,#23c3f4,#304bd5)">
    <Icon name="shield" size={size*.72}/>
  </span>
{:else if id === "agents"}
  <span aria-hidden="true" style:width={size+"px"} style:height={size+"px"} style:background="linear-gradient(150deg,#da82ff,#7328cc)">
    <Icon name="agents" size={size*.68}/>
  </span>
{:else if id === "rooms"}
  <span style:width={size+"px"} style:height={size+"px"} style:background="linear-gradient(150deg,#5da6ff,#1a54cf)">
    <svg viewBox="0 0 48 48" fill="none" stroke="white" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path fill="white" stroke="none" d="M6 19C6 10 14 5 23 5s17 5 17 14-8 15-17 15l-6-1-9 5 1-10c-2-2-3-5-3-9Z"/><path d="M37 30q5 6 3 12l-8-5-5 1" stroke="white" stroke-width="3"/><path stroke="#3e7ce6" d="M15 17h16M15 23h10"/></svg>
  </span>
{:else if id === "files"}
  <span style:width={size+"px"} style:height={size+"px"} style:background="linear-gradient(150deg,#23cabb,#008782)">
    <svg viewBox="0 0 48 48" fill="none" stroke="white" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path fill="#acfff3" stroke="none" d="M3 12q0-4 4-4h10l6 5h17q4 0 4 4v18H3Z"/><path fill="white" stroke="none" d="M3 21q0-3 4-3h34q4 0 4 4l-2 14q0 4-5 4H9q-4 0-4-4Z"/><path stroke="#129994" d="M27 33h9"/></svg>
  </span>
{:else if id === "sites"}
  <span style:width={size+"px"} style:height={size+"px"} style:background="linear-gradient(150deg,#b385ff,#633acc)">
    <svg viewBox="0 0 48 48" fill="none" stroke="white" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="7" width="36" height="14" rx="4" fill="white" stroke="none"/><rect x="6" y="26" width="36" height="14" rx="4" fill="white" stroke="none"/><path d="M13 14h1m-1 19h1m12-19h9m-9 19h9" stroke="#8856e6"/></svg>
  </span>
{:else if id === "support"}
  <span style:width={size+"px"} style:height={size+"px"} style:background="linear-gradient(150deg,#ffa25a,#e44b32)">
    <svg viewBox="0 0 48 48" fill="none" stroke="white" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="24" cy="24" r="14" stroke-width="10"/><path stroke="#ffac83" stroke-width="10" d="M14 14l1-1m18 0 1 1m-1 20 1-1m-20 1-1-1" stroke-linecap="butt"/><circle cx="24" cy="24" r="15" stroke="#ff7953" stroke-width="10" stroke-dasharray="9 14.56" transform="rotate(28 24 24)" stroke-linecap="butt"/></svg>
  </span>
{:else if id === "terminal"}
  <span style:width={size+"px"} style:height={size+"px"} style:background="linear-gradient(150deg,#47475e,#181825)">
    <svg viewBox="0 0 48 48" fill="none" stroke="white" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 13 11 11L9 35" stroke-width="4"/><path d="M24 35h15" stroke="#70edc5" stroke-width="4"/></svg>
  </span>
{:else if id === "performance"}
  <span style:width={size+"px"} style:height={size+"px"} style:background="linear-gradient(150deg,#60d994,#008765)">
    <svg viewBox="0 0 48 48" fill="none" stroke="white" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 26h9l6-15 9 26 6-15 3 4h7" stroke-width="3.6"/></svg>
  </span>
{:else if id === "remote"}
  <span style:width={size+"px"} style:height={size+"px"} style:background="linear-gradient(150deg,#ff70bc,#cc166e)">
    <svg viewBox="0 0 48 48" fill="none" stroke="white" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 34H8q-3 0-3-3V12q0-3 3-3h32q3 0 3 3v14M14 39h8"/><path fill="white" stroke="none" d="m24 19 18 13-8 1 5 8-5 2-5-8-5 6Z"/></svg>
  </span>
{:else if id === "room"}
  <span style:width={size+"px"} style:height={size+"px"} style:background="linear-gradient(150deg,#26bcdc,#2260b5)">
    <svg viewBox="0 0 48 48" fill="none" stroke="white" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="8" width="38" height="28" rx="6"/><path d="m20 15 11 7-11 7Z" fill="white" stroke="none"/><path d="m16 36-3 6 12-6"/></svg>
  </span>
{:else if id === "browser" || id === "browser-server" || id === "connection"}
  <span style:width={size+"px"} style:height={size+"px"} style:background="linear-gradient(145deg,#1dc7b6,#1062ba)">
    <svg viewBox="0 0 48 48" fill="none" stroke="white" stroke-width="2.6" aria-hidden="true"><circle cx="24" cy="24" r="17"/><ellipse cx="24" cy="24" rx="8" ry="17"/><path d="M8 18h32M8 30h32"/></svg>
  </span>
{:else if id === "binary" || id === "binary-server"}
  <span style:width={size+"px"} style:height={size+"px"} style:background="linear-gradient(145deg,#b279ff,#5944c1)">
    <svg viewBox="0 0 48 48" fill="none" stroke="white" stroke-width="3" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="9" width="36" height="30" rx="5"/><path d="M6 17h36M18 23l-5 5 5 5m12-10 5 5-5 5"/></svg>
  </span>
{:else if id === "checklist"}
  <span style:width={size+"px"} style:height={size+"px"} style:background="linear-gradient(150deg,#fbc259,#cc6800)">
    <svg viewBox="0 0 48 48" fill="none" stroke="white" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="5" width="30" height="38" rx="4"/><path d="M16 16h16M16 23h16M16 30h9"/></svg>
  </span>
{:else}
  <span style:width={size+"px"} style:height={size+"px"}><Icon name="sites" size={size*.62} /></span>
{/if}

<style>
  img {display:block;flex:none;border-radius:24%;}
  span { display:inline-grid; place-items:center; color:white; flex:none; border-radius:24%;
    background:linear-gradient(150deg,#6371ee,#4736ac);
    box-shadow:inset 0 1.5px 1px #ffffff45,inset 0 -1px 2px #14113425,0 3px 6px #18103d20; }
  svg { width:74%; height:74%; }
</style>

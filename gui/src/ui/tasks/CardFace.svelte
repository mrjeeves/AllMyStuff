<script lang="ts">
  import { onMount } from "svelte";
  import { calendarGrid, formatTemp, type CardPreview } from "../../widget-card";
  import AppIcon from "./AppIcon.svelte";
  let { preview, title, icon, open, large }:{
    preview:CardPreview; title:string; icon:string; open:()=>void; large:boolean;
  }=$props();
  const card=$derived(preview.card);
  let now=$state.raw(new Date()), offset=$state(0), hours=$state(0);
  let units=$state<boolean>(), selectedDay=$state("");
  const calendar=$derived(calendarGrid(now,offset));
  const at=$derived(new Date(now.getTime()+hours*3600000));
  const time=(timeZone?:string)=>at.toLocaleTimeString(undefined,{hour:"numeric",minute:"2-digit",timeZone});
  const weekday=(date:string)=>new Date(date+"T12:00:00").toLocaleDateString(undefined,{weekday:"short"});
  const updated=$derived(new Date(preview.at).toLocaleString(undefined,{weekday:"short",hour:"numeric",minute:"2-digit"}));
  onMount(()=>{
    let timer:ReturnType<typeof setTimeout>;
    function refresh(){
      clearTimeout(timer);
      if(document.hidden)return;
      now=new Date();
      timer=setTimeout(refresh,60050-Date.now()%60000);
    }
    refresh();
    document.addEventListener("visibilitychange",refresh);
    return ()=>{clearTimeout(timer);document.removeEventListener("visibilitychange",refresh);};
  });
  // Only the local app that supplied this exact score can accept a tap.
  // Never replay or queue a point after the game goes away.
  let live=$state(false), sending=$state(false), bus:BroadcastChannel|undefined;
  $effect(()=>{
    const key=preview.channel;
    live=sending=false;
    if(!large || !key || typeof BroadcastChannel==="undefined")return;
    const channel=bus=new BroadcastChannel(key);
    let replied=false;
    const ping=()=>{
      if(!replied || document.hidden)live=false;
      replied=false;
      if(!document.hidden)channel.postMessage("ping");
    };
    channel.onmessage=({data})=>{replied=live=data==="online";};
    ping();
    window.addEventListener("focus",ping);
    document.addEventListener("visibilitychange",ping);
    const timer=setInterval(ping,4000);
    return ()=>{
      clearInterval(timer);
      channel.close();bus=undefined;
      window.removeEventListener("focus",ping);
      document.removeEventListener("visibilitychange",ping);
    };
  });
  function point(team:number){
    if(!live || sending || !bus)return;
    sending=true;
    const channel=bus;
    channel.postMessage(team);
    setTimeout(()=>{if(bus===channel){sending=false;live=false;}},1500);
  }
</script>

{#snippet step(minus:string, plus:string, text:string, change:(by:number)=>void, reset:string)}
  <div class="step">
    <button aria-label={minus} onclick={()=>change(-1)}>‹</button>
    <button aria-label={reset} onclick={()=>change(0)}>{text}</button>
    <button aria-label={plus} onclick={()=>change(1)}>›</button>
  </div>
{/snippet}
{#snippet sky(code:number)}
  <svg class="sky" viewBox="0 0 60 50" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" aria-hidden="true">
    {#if code<3}
      <g stroke="#ffc766" transform={code ? "translate(22 1) scale(.72)" : "translate(7 2)"}>
        <circle cx="23" cy="23" r="11" fill="#ffe088"/>
        <path d="M23 2v5m0 32v5M2 23h5m32 0h5M8 8l4 4m22 22 4 4M8 38l4-4m22-22 4-4"/>
      </g>
    {/if}
    {#if code>0}
      <path d="M16 35a9 9 0 1 1 1-18 13 13 0 0 1 25 3 8 8 0 1 1 2 15Z" fill="#aff0ff" stroke="#d4f7ff"/>
      {#if code>=95}<path d="m30 27-6 11h8l-4 10 12-14h-9l3-7Z" stroke="#ffdb70" fill="#ffdb70"/>
      {:else if code>=51}<path d="m20 40-3 6m14-6-3 6m14-6-3 6" stroke="#83d6ff"/>
      {:else if code>3}<path d="M12 42h34M20 48h20"/>{/if}
    {/if}
  </svg>
{/snippet}

<div class="card-face" class:large data-face={card.kind}>
  <button class="open" aria-label={"Open "+title} onclick={open}></button>
  <header><AppIcon id={icon} size={21}/><strong>{title}</strong></header>
  {#if card.kind==="calendar"}
    <div class="date-line">
      <b>{now.getDate()}</b>
      <div><strong>{now.toLocaleDateString(undefined,{weekday:"long"})}</strong>
        <small>{now.toLocaleDateString(undefined,{month:"long",year:"numeric"})}</small></div>
    </div>
    {#if large}
      <div class="month">
        {@render step("Previous month","Next month",calendar.first.toLocaleDateString(undefined,{month:"short",year:"numeric"}),
          by=>offset=by?Math.max(-120,Math.min(120,offset+by)):0,"Return to this month")}
        <div class="grid">
          {#each ["S","M","T","W","T","F","S"] as label}<small>{label}</small>{/each}
          {#each calendar.days as date,i}
            <span class:today={!offset && i+1===now.getDate()} class:event={card.dates.includes(date)}
              style:grid-column={i===0 ? calendar.first.getDay()+1 : undefined}>{i+1}</span>
          {/each}
        </div>
      </div>
    {/if}
  {:else if card.kind==="clock"}
    <div class="dial">
      <svg viewBox="0 0 80 80" stroke-linecap="round" aria-hidden="true">
        <circle cx="40" cy="40" r="39" fill="#f8f5ec"/>
        {#each Array(12) as _,i}<path d="M40 6v4" stroke="#45566c" stroke-width="2" transform={"rotate("+i*30+" 40 40)"}/>{/each}
        <path d="M40 40V21" stroke="#141928" stroke-width="5" transform={"rotate("+(at.getHours()*30+at.getMinutes()/2)+" 40 40)"}/>
        <path d="M40 40V14" stroke="#141928" stroke-width="3" transform={"rotate("+at.getMinutes()*6+" 40 40)"}/>
        <circle cx="40" cy="40" r="3" fill="#ee8925"/>
      </svg>
      <div><strong>{time()}</strong><small>{at.toLocaleDateString(undefined,{weekday:"short",month:"short",day:"numeric"})}</small></div>
    </div>
    {#if large}
      <div class="cities">
        {#each card.zones.slice(0,3) as zone}
          <div><span>{zone.split("/").at(-1)?.replaceAll("_"," ")}</span><b>{time(zone)}</b></div>
        {/each}
      </div>
      {@render step("One hour earlier","One hour later",hours ? (hours>0?"+":"")+hours+" h":"Now",
       by=>hours=by?Math.max(-24,Math.min(24,hours+by)):0,"Return to now")}
    {/if}
  {:else if card.kind==="weather"}
    {@const day=card.days.find(d=>d.date===selectedDay)}
    {@const f=units??card.fahrenheit}
    <div class="weather">
      <div class="place"><strong>{card.place}</strong>
        <small>{day?weekday(day.date)+" · "+day.summary:card.summary}</small></div>
      {@render sky(day?.code??card.code)}
      <button class="degrees" aria-label={"Switch to "+(f?"Celsius":"Fahrenheit")} onclick={()=>units=!f}>
        {formatTemp(day?.high??card.now,f)}<sup>{f?"F":"C"}</sup>
      </button>
    </div>
    {#if large}
      <div class="days">
        {#each card.days.slice(0,5) as d}
          <button aria-label={weekday(d.date)+" "+d.summary} aria-pressed={day===d}
            onclick={()=>selectedDay=day===d?"":d.date}>
            <small>{weekday(d.date)}</small>{@render sky(d.code)}
            <b>{formatTemp(d.high,f)}</b><small>{formatTemp(d.low,f)}</small>
          </button>
        {/each}
      </div>
    {/if}
    <small class="forecast">Open-Meteo · {new Date(card.at).toLocaleString(undefined,{month:"short",day:"numeric",hour:"numeric",minute:"2-digit"})}</small>
  {:else}
    <div class="teams">
      {#each card.teams as team,i}
        <div><strong>{team.name}</strong><b>{team.score}</b>
          {#if large && live}
            <button disabled={sending || team.score===999} aria-label={"Add a point to "+team.name} onclick={()=>point(i)}>+1</button>
          {/if}
        </div>
      {/each}
    </div>
    <small class="period" title={"Last update "+updated}>Period {card.period} · {live?"Live":large?"Open to score":updated}</small>
  {/if}
</div>

<style>
  .card-face {
    --tone:#ff8d96; --tint:color-mix(in srgb,var(--tone) 17%,transparent);
    background:radial-gradient(ellipse at top right,var(--tint),transparent 80%);
    position:relative; display:flex; flex-direction:column; flex:1; gap:clamp(3px,2cqh,9px);
    padding:clamp(7px,5cqw,15px); min-height:0; line-height:1.18; font-variant-numeric:tabular-nums;
    color:var(--ink); pointer-events:none;
  }
  .card-face[data-face=weather] { --tone:#8be5ff; color:white; background:linear-gradient(150deg,#227499,#16446b 58%,#1d2849); }
  .card-face[data-face=clock] { --tone:#ffbe65; }
  .card-face[data-face=score] { --tone:#83c2ff; }
  button { cursor:pointer; pointer-events:auto; color:inherit; background:none; position:relative; border:none;
    font:inherit; border-radius:10px; padding:0; min-width:0; }
  button:hover,button:focus-visible { background:#ffffff20; }
  button:focus-visible { outline:2px solid currentColor; outline-offset:-2px; }
  button.open { position:absolute; inset:0; width:100%; height:100%; border-radius:1.25em; }
  button.open:hover { background:#ffffff06; }
  header,.dial,.date-line,.weather,.cities>div,.step { display:flex; align-items:center; gap:.55em; }
  header { gap:.44em; font-size:.88em; margin-right:2.25rem; }
  strong,span,small,.cities b { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; min-width:0; display:block; }
  small { font-size:.78em; opacity:.8; }
  .date-line,.dial { justify-content:center; gap:6cqw; flex:1; min-height:0; }
  .date-line b { font-size:clamp(1.6em,min(29cqw,45cqh),4em); color:var(--tone); letter-spacing:-.05em; }
  .date-line div,.dial div,.place { min-width:0; }
  .month { flex:1; display:flex; flex-direction:column; gap:1.8cqh; min-height:0; }
  .large .date-line { display:none; }
  .step { background:color-mix(in srgb,currentColor 6%,transparent); border-radius:12px; gap:0; }
  .step button { font-weight:700; font-size:.84em; min-height:30px; flex:1; white-space:nowrap; }
  .step button:first-child,.step button:last-child { flex:0 0 24%; font-size:1.4em; color:var(--tone); }
  .grid { flex:1; display:grid; grid-template-columns:repeat(7,1fr); grid-template-rows:repeat(7,1fr);
    text-align:center; align-items:center; font-size:clamp(11px,min(5.8cqw,5.8cqh),16px); }
  .grid span { position:relative; justify-self:center; height:100%; display:grid; place-items:center;
    width: min(100%,9cqh); border-radius:40%; }
  .grid small { font-weight:700; opacity:.65; }
  .grid .today { color:#260914; background:var(--tone); font-weight:800; }
  .grid .event::after { content:""; position:absolute; bottom:0; width:4px; height:4px; border-radius:50%; background:var(--tone); }
  .grid .today.event::after { background:#530a1a; }
  .dial svg { width:min(32cqw,48cqh); max-height:100%; filter:drop-shadow(0 3px 7px #0004); }
  .dial strong { font-size:clamp(1em,8.4cqw,2em); letter-spacing:-.04em; }
  .cities { font-size:.86em; }
  .cities>div { justify-content:space-between; min-height:clamp(22px,10cqh,36px); border-top:1px solid var(--line); }
  .cities b { flex:none; }
  .weather { flex:1; min-height:0; gap:2cqw; }
  .place { flex:1; }
  .sky { width:20cqw; max-height:100%; flex:none; }
  .degrees { font-size:clamp(1.2em,min(13cqw,34cqh),3.1em); font-weight:650; letter-spacing:-.05em; padding:.12em; }
  sup { font-size:.48em; }
  .days { display:flex; gap:1cqw; }
  .days button { flex:1; display:grid; place-items:center; gap:3px; padding:.42em 0; background:#041e3c40; font-size:.9em; }
  .days button:hover,.days button[aria-pressed=true] { background:#fff3; }
  .days .sky { width:85%; max-height:12cqh; }
  .forecast,.period { text-align:center; font-size:clamp(10px,4.45cqw,13px); }
  .teams { display:grid; flex:1; grid-template-columns:1fr 1fr; gap:3cqw; min-height:0; }
  .teams>div { display:flex; flex-direction:column; justify-content:center; min-width:0;
    align-items:center; background:var(--tint); color:var(--tone); border-radius:13px; padding:.25em; gap:1cqh; }
  .teams>div+div { --tone:#ffad83; background:#ff976219; }
  .teams strong { max-width:100%; font-size:.85em; }
  .teams b { font-size:clamp(1.15em,min(17cqw,24cqh),3.4em); letter-spacing:-.05em; line-height:1; }
  .teams button { font-weight:750; padding:.35em; width:90%; background:var(--tone); color:#08132c; min-height:32px; }
  .teams button:hover { filter:brightness(1.12); }
  .teams button:disabled { opacity:.55; }
  @container widget (max-height:215px) {
    .card-face { padding:8px 10px; }
    .cities>div:nth-child(n+3) { display:none; }
    .days button { font-size:.79em; gap:1px; padding:.2em 0; }
    .days .sky { max-height:10cqh; }
    .step { max-width:15em; }
    .grid { font-size:11px; }
    .grid .event::after { width:3px; height:3px; }
  }
  @container widget (max-height:175px) {
    .large .date-line { display:flex; }
    .month,.cities,.days { display:none; }
  }
  @container widget (max-height:145px) {
    .step { display:none; }
    .teams>div { flex-direction:row; gap:.3em; padding:.18em; }
    .teams button { max-width:35px; flex:none; }
    .teams strong { font-size:.75em; }
    .teams b { font-size:1.15em; }
    .teams { gap:.35em; }
    .teams>div:has(button) { flex-wrap:wrap; }
    .teams>div:has(button) button { display:none; }
  }
  @container widget (max-width:200px) {
    .weather>.sky { display:none; }
    .card-face { padding:8px; }
    .dial { gap:3cqw; }
    .teams b { font-size:min(15cqw,22cqh); }
    .cities { font-size:.77em; }
  }
  @container widget (max-height:175px) and (min-width:325px) {
    .card-face.large { display:grid; grid-template-columns:1fr 1fr; grid-template-rows:auto 1fr; align-items:center; }
    .large .dial,.large .date-line,.large .weather,.large .teams { grid-area:2/1; }
    .large .dial svg { width:min(13cqw,46cqh); }
    .large .dial strong { font-size:4cqw; }
    .large .step { display:flex; grid-area:2/2; }
    .large .month { display:flex; grid-area:1/2/3/3; margin-right:1.8rem; gap:1px; }
    .large .month .step { max-width:none; }
    .large .grid { grid-template-rows:repeat(7,1fr); font-size:10px; }
    .large .grid span { width:100%; }
    .large .days { display:flex; grid-area:2/2; }
    .large .days .sky,.large .weather>.sky { display:none; }
    .large .degrees { font-size:6cqw; }
    .large .period,.large .forecast { grid-area:1/2; margin-right:2rem; }
    .large .teams { grid-column:1/-1; height:100%; }
    .large .teams>div { flex-direction:row; gap:.55em; flex-wrap:nowrap; }
    .large .teams>div:has(button) button { display:block; max-width:36px; }
    .large .teams b { font-size:min(6cqw,24cqh); }
    .large .forecast { font-size:10px; }
  }
  @container widget (max-height:135px) and (min-width:325px) {
    .large .month { display:none; }
    .large .date-line { grid-column:1/-1; }
  }
</style>

<script lang="ts">
  import Icon from "./Icon.svelte";
  import { playFriends } from "../../play-together";
  import { opponents } from "../../turn-session.svelte";
  import type { Installation } from "../../fleet-apps";
  let {record,invite,turns,initial="",excluded=[],busy=false}:{
    record:Installation;invite?:(key:string)=>void;turns?:(key:string)=>void;
    initial?:string;excluded?:string[];busy?:boolean;
  }=$props();
  let all=$state(false), query=$state("");
  let selected=$derived(initial);
  const live=$derived(invite ? playFriends(record) : []);
  const asyncFriends=$derived(turns ? opponents() : []);
  const list=$derived([...new Map([...live,...asyncFriends].map(t=>[t.key,t])).values()]
    .filter(t=>!excluded.includes(t.key)).map(t=>({...t,online:t.peers.some(p=>p.online),
      live:live.some(f=>f.key===t.key), turns:asyncFriends.some(f=>f.key===t.key)}))
    .sort((a,b)=>Number(b.online)-Number(a.online)));
  const target=$derived(list.find(t=>t.key===selected));
  const shown=$derived(all ? list.filter(t=>t.title.toLowerCase().includes(query.trim().toLowerCase())) : list.slice(0,4));
</script>
{#if target}
  <div class="pick">
    <button class="back" onclick={()=>selected=""}><Icon name="back" size={14}/>{target.title}</button>
    {#if target.live}<button class="choice" disabled={busy} onclick={()=>invite?.(target.key)}>
      <Icon name="game"/><span>Play now<small>Send a live game invite</small></span><Icon name="next" size={16}/>
    </button>{/if}
    {#if target.turns}<button class="choice" disabled={busy} onclick={()=>turns?.(target.key)}>
      <Icon name="rooms"/><span>Play by turns<small>Everyone in the chat sees the board</small></span><Icon name="next" size={16}/>
    </button>{/if}
  </div>
{:else if list.length}
  {#if all}<input type="search" placeholder="Find a friend or group" aria-label="Find a friend" bind:value={query}/>{/if}
  <div class="people">
    {#each shown as row (row.key)}
      <button class="choice" disabled={busy} onclick={()=>{
        if(row.live && row.turns) selected=row.key;
        else if(row.live) invite?.(row.key);
        else turns?.(row.key);
      }}>
        <span class="face" class:online={row.online} aria-label={row.online?"Online":"Offline"}>{Array.from(row.title)[0]?.toUpperCase()}</span>
        <span>{row.title}</span><b>{row.live ? row.turns ? "Play" : "Invite" : "Play by turns"}</b>
      </button>
    {:else}<small>No matching friends</small>{/each}
  </div>
  {#if list.length>4 && !all}<button class="more" onclick={()=>all=true}>More friends <Icon name="next" size={14}/></button>{/if}
  {#if !invite && turns}<small>Everyone in the chat sees the board.</small>{/if}
{:else if !invite}
  <small>Connect a friend’s fleet in Chat first.</small>
{:else}
  <small>No other friends available in Chat.</small>
{/if}
<style>
  .people,.pick{display:grid;gap:.38rem}
  .people{max-height:min(38dvh,18rem);overflow:auto}
  button,input{border:0;background:none;font:inherit;color:inherit;min-height:42px;display:flex;align-items:center;gap:.7rem;cursor:pointer;text-align:left}
  button:disabled{opacity:.6;cursor:wait}
  .choice,input{width:100%;border-radius:.9rem;background:var(--surface-2);padding:.55rem .75rem;box-sizing:border-box;font-weight:600}
  .choice:hover,.choice:focus-visible{background:#8888cc24}
  input{margin-bottom:.5rem;border:1px solid var(--line);font-size:1rem}
  span{min-width:0;overflow-wrap:anywhere;flex:1}
  .face{position:relative;flex:0 0 2.1rem;height:2.1rem;display:grid;place-items:center;border-radius:50%;background:#9775f133;color:#d9cbff}
  .face::after{content:"";position:absolute;right:0;bottom:0;width:.52rem;height:.52rem;border-radius:50%;background:#9696a9;border:2px solid var(--surface-2)}
  .face.online::after{background:#60e9b6}
  b,.more{font-size:.9rem;color:var(--accent-ink)}
  small{display:block;font-weight:400;color:var(--ink-soft);font-size:.82rem}
  .back{font-weight:600;overflow-wrap:anywhere}
</style>

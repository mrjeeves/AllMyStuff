<script lang="ts">
  import { choices, type Answer, type Review } from "../../app-permissions";
  import { recipes } from "../../app-feeds";
  import Icon from "./Icon.svelte";

  let { request, respond }:{request:Review; respond:(choice:Answer)=>void}=$props();
  const p=$derived(request.permission);
  const feed=$derived(p.kind==="feed" ? recipes.get(p.feed) : undefined);
</script>

<article aria-label={"Permission for "+request.name+" on "+request.device}>
  <div class="source">
    <Icon name={p.kind==="camera"?"camera":p.kind==="microphone"?"mic":p.kind==="documents"?"folder":p.kind==="agent"?"code":"apps"} size={17}/>
    <strong><bdi>{request.name}</bdi></strong> on <bdi>{request.device}</bdi>
  </div>
  {#if p.kind==="copy"}
    <h3>Send one copy to <bdi>{p.requester}</bdi>?</h3>
    <p>Version {p.version} · Includes no saved data, service or drive access.</p>
  {:else if p.kind==="agent"}
    <h3>Let a local agent use this app?</h3>
    <p>One connection on <bdi>{request.device}</bdi>. Changes can sync to everyone editing.</p>
    <div class="tools">{p.actions.join(" · ")}</div>
  {:else if p.kind==="documents"}
    <h3>Allow Fleetfiles access?</h3>
    <p>The app can save work and read originals added to it.</p>
  {:else if p.kind==="feed"}
    <h3>Allow the {feed?.label} feed?</h3>
    <p>{feed?.disclosure}</p>
  {:else if p.use==="live"}
    <h3>Allow live {p.kind} access?</h3>
    <p>The app can save or share live {p.kind==="camera"?"video":"audio"} until someone stops input or leaves the app.</p>
  {:else}
    <h3>Allow {p.kind==="camera"?"photos":"recordings"}?</h3>
    <p>Each capture needs a final review on <bdi>{request.device}</bdi> before it reaches the app.</p>
  {/if}
  {#if p.kind!=="copy" && p.kind!=="agent"}
    <small>Applies only on <bdi>{request.device}</bdi>.</small>
  {/if}
  {#if request.sending}
    <p role="status">Sending to <bdi>{request.device}</bdi>…</p>
  {:else}
    <div class="answers">
      {#each choices(p) as [choice,label],i}
        <button class="btn small" class:primary={i===0} onclick={()=>respond(choice)}>{label}</button>
      {/each}
    </div>
  {/if}
</article>

<style>
  article { padding:1em; margin:.65em 0; background:var(--accent-soft); border:1px solid var(--line-strong);
    border-radius:var(--r-lg); overflow-wrap:anywhere; color:var(--ink); }
  .source { display:flex; align-items:center; gap:.35em; flex-wrap:wrap; color:var(--accent-ink); font-size:.92em; }
  h3 { margin:.5em 0 .2em; font-size:1.06em; }
  p,small,.tools { color:var(--ink-soft); font-size:.9em; line-height:1.4; margin:.3em 0; }
  .tools { max-height:5.6em; overflow:auto; font-family:monospace; }
  .answers { display:flex; flex-wrap:wrap; gap:.45em; margin-top:.7em; }
  button { min-height:2.35rem; }
</style>

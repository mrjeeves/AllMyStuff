<script lang="ts">
  import { onDestroy } from "svelte";
  import { deviceLock } from "../../device-lock.svelte";
  import { desk } from "../../owner-desk.svelte";
  import { app } from "../../store.svelte";
  import { agentAccess, eligiblePins, liveHost, type PinKind } from "../../app-session";
  let { name }: { name:string } = $props();
  const labels = {fleet:"Fleet PIN", owner:"Owner PIN", manager:"Manager PIN"};
  let agent = $state<"off"|"pending"|"active">("off");
  let actions = $state.raw<string[]>([]);
  let askEveryTime = $state(false), agentError = $state("");
  let host: ReturnType<typeof liveHost> | undefined;
  let prompt = $state.raw<{ reason:string; require:string; finish:(ok:boolean)=>void }>();
  let pin = $state(""), kind = $state<PinKind>("fleet"), busy = $state(false), error = $state("");
  const choices = $derived(eligiblePins(prompt?.require, !!deviceLock.policy, desk.appPins));
  let retryAt = 0;
  function finish(ok=false) {
    const prior = prompt;
    pin = error = "";
    prompt = undefined;
    busy = false;
    if (prior && !ok) retryAt = Date.now()+1500;
    prior?.finish(ok);
  }
  export function cancel() {
    finish();
    host?.stop();
  }
  export function reset() {
    finish();
    host?.close();
    host = undefined;
  }
  onDestroy(reset);
  function decide(allow:boolean) {
    try { host?.decide(allow); }
    catch { agentError = "Couldn’t save your choice on this computer. Try again or close this request."; }
  }
  export function receive(data:any, port:MessagePort, scope:string, key:string, available:()=>boolean) {
    if (data?.unlock && Number.isSafeInteger(data.id)) {
      const {require,reason} = data.unlock;
      const answer = (ok:boolean)=>port.postMessage({reply:data.id,value:ok && available()});
      const pins = eligiblePins(require, !!deviceLock.policy, desk.appPins);
      if (prompt || Date.now()<retryAt || !available() || typeof reason!=="string") {
        answer(false);
        return;
      }
      host?.stop();
      kind = pins[0] ?? "fleet";
      prompt = {require, reason:reason.slice(0,120), finish:answer};
    } else if (Array.isArray(data?.agentActions)) {
      host?.close();
      host = undefined;
      actions = data.agentActions.slice(0,32).filter((a:unknown)=>typeof a==="string" && /^[a-z][a-z0-9_-]{0,39}$/.test(a));
      if (!actions.length || app.browserWorkspace || typeof BroadcastChannel === "undefined") return;
      const generation = data.agentGeneration;
      host = liveHost(scope, key, actions, ()=>available() && !prompt,
        call=>port.postMessage({agentCall:{...call,generation}}), next=>{
          if (next === "pending") {
            agentError = "";
            askEveryTime = agentAccess(key).mode === "ask";
          }
          agent = next;
        }, data.agentTools);
    } else if (typeof data?.agentResult==="string") host?.answer(data.agentResult,data.json);
  }
  async function verify(event:SubmitEvent) {
    event.preventDefault();
    const previous = prompt;
    if (busy || !previous || !choices.includes(kind) || !pin) return;
    busy = true;
    error = "";
    const input = pin;
    pin = "";
    try {
      if (kind === "fleet") await deviceLock.authenticate(input,false,"app");
      else await desk.checkAppPin(kind,input);
      if (previous === prompt) finish(choices.includes(kind) && !deviceLock.locked);
    } catch (e) {
      if (previous === prompt) error = e instanceof Error ? e.message : "Couldn’t verify the PIN.";
    } finally { if (previous === prompt) busy = false; }
  }
  function show(dialog:HTMLDialogElement) {
    dialog.showModal();
    const timer = setTimeout(()=>{ if (prompt) finish(); else host?.stop(); },60000);
    return {destroy(){clearTimeout(timer);dialog.close();}};
  }
</script>

{#if prompt}
  <dialog use:show aria-labelledby="unlock-title" oncancel={()=>finish()}>
    <small>AllMyStuff · AMS Unlock</small>
    <h3 id="unlock-title">Unlock {name}</h3>
    {#if prompt.reason}<p dir="auto">{prompt.reason}</p>{/if}
    {#if choices.length}
      <form onsubmit={verify}>
        {#if choices.length > 1}
          <select class="input" aria-label="Use a PIN" bind:value={kind} disabled={busy} onchange={()=>{pin=error="";}}>
            {#each choices as choice}<option value={choice}>{labels[choice]}</option>{/each}
          </select>
        {/if}
        <label>{labels[kind]}<input class="input" type="password" autocomplete="off" inputmode="numeric"
            disabled={busy} maxlength="64" bind:value={pin}/></label>
        <p>AMS checks the PIN here. The app only learns whether you unlocked it.</p>
        {#if error}<p role="alert">{error}</p>{/if}
        <footer>
          <button class="btn" type="button" onclick={()=>finish()}>Cancel</button>
          <button class="btn primary" disabled={busy || !pin || !choices.includes(kind)}>{busy?"Checking…":"Unlock"}</button>
        </footer>
      </form>
    {:else}
      <p>{prompt.require==="owner"?"An Owner PIN":prompt.require==="manager"?"A registered Manager PIN":prompt.require==="fleet"?"A Fleet PIN":"An AMS PIN"} is required and unavailable here. Check Security on this device.</p>
      <button class="btn" onclick={()=>finish()}>Close</button>
    {/if}
  </dialog>
{:else if agent==="pending"}
  <dialog use:show aria-labelledby="agent-title" oncancel={()=>host?.stop()}>
    <small>AllMyStuff · Local agent</small>
    <h3 id="agent-title">Allow agents to use {name}?</h3>
    <p>Local agents can use these actions while the app is open. Changes can sync to everyone editing.</p>
    <p class="actions">{#each actions as action}<span>{action}</span>{/each}</p>
    <p>{askEveryTime ? "Ask every time is on. This choice applies to this connection only."
      : "AMS remembers your choice on this computer. Change it in App Settings."}</p>
    {#if agentError}<p role="alert">{agentError}</p>{/if}
    <footer>
      {#if agentError}<button class="btn" onclick={()=>host?.stop()}>Close</button>{/if}
      <button class="btn" onclick={()=>decide(false)}>Deny</button>
      <button class="btn primary" onclick={()=>decide(true)}>Allow</button>
    </footer>
  </dialog>
{:else if agent==="active"}
  <aside aria-label="Live agent"><strong role="status">Agent connected</strong>
    <button class="btn small" title="End this connection. Change saved access in App Settings." onclick={()=>host?.stop()}>Stop</button>
  </aside>
{/if}

<style>
  dialog, aside { color:var(--text); background:var(--panel,#141322); border:1px solid var(--line); box-shadow:0 8px 36px #0005; }
  dialog { padding:1.25rem; width:min(26rem,92vw); border-radius:1.2rem; overflow-wrap:anywhere; }
  dialog::backdrop { background:#040511ad; }
  h3 { margin:.35rem 0; }
  p { font-size:.9rem; line-height:1.4; }
  small { color:var(--accent); font-weight:700; }
  .input { display:block; width:100%; margin:.5rem 0; }
  footer,aside { display:flex; gap:.6rem; align-items:center; justify-content:flex-end; }
  .actions { display:flex; flex-wrap:wrap; gap:.4rem; }
  .actions span { padding:.22rem .55rem; border-radius:.45rem; background:#8882; }
  /* AMS draws Stop above the sandbox without resizing the app. */
  aside { position:absolute; z-index:30; left:50%; transform:translateX(-50%);
    bottom:calc(.75rem + env(safe-area-inset-bottom)); border-radius:2rem;
    width:max-content; max-width:calc(100% - 1rem); padding:.28rem .3rem .28rem 1rem;
    font-size:.85rem; background:var(--surface); color:var(--ink); }
  aside .btn { min-height:2.2rem; padding-inline:1rem; color:var(--accent); }
  [role="alert"] {color:var(--warn)}
  strong { display:flex; align-items:center; gap:.55rem; }
  strong::before { content:""; width:.5rem; height:.5rem; border-radius:50%;
    background:var(--accent); box-shadow:0 0 0 4px #fb419324; }
</style>

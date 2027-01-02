<script lang="ts">
  import type {AppLibrary} from "../../app-library.svelte";
  import type {Installation} from "../../fleet-apps";
  import {feedScope,permission,recipes,setPermission} from "../../app-feeds";
  import {agentScope,changed,decision,inputs,mediaScope,remember,type Input,type Use} from "../../app-media";
  import {agentAccess,agentChanged,saveAgentAccess} from "../../app-session";
  import {documentAccess,documentScope,setDocumentAccess} from "../../app-media";
  import {sourceOf} from "../../domain-library";
  import Icon from "../tasks/Icon.svelte";
  import {app} from "../../store.svelte";
  let {library,record}:{library:AppLibrary;record:Installation}=$props();
  const scope=$derived(feedScope(record,app.fleetNetworkId,app.localId));
  let revision=$state(0);
  const mediaKey=$derived(mediaScope(record,app.fleetNetworkId,app.localId,sourceOf(library,record)?.pin));
  const agentKey=$derived(agentScope(record,app.fleetNetworkId,app.localId,sourceOf(library,record)?.pin));
  const agent=$derived.by(()=>{ void revision; return agentAccess(agentKey); });
  const documents=$derived(documentScope(record,app.fleetNetworkId,app.localId,sourceOf(library,record)?.pin));
  const autosave=$derived.by(()=>{ void revision; return documentAccess(documents); });
  let fileError=$state("");
  let agentError=$state("");
  function setAgentMode(select:HTMLSelectElement) {
    const mode=select.value;
    if (mode!=="allow" && mode!=="ask" && mode!=="deny") return;
    agentError="";
    try { saveAgentAccess(agentKey,{mode}); }
    catch {
      select.value=agent.mode;
      agentError="Couldn’t change agent access on this computer.";
      revision++;
    }
  }
  const permissions=$derived.by(()=>{
    void revision;
    return (["microphone","camera"] as const).flatMap(input=>
      (["live","capture"] as const).map(use=>({input,use,info:inputs[input],choice:decision(mediaKey,input,use)})));
  });
  let permissionError=$state("");
  function update(input:Input,use:Use,value:string){
    permissionError="";
    if (value!=="allow" && value!=="ask" && value!=="block") return;
    try{ remember(mediaKey,input,use,value); }
    catch{ permissionError="Couldn’t save this choice on this device."; revision++; }
  }
  const feeds=$derived.by(()=>{
    void revision;
    return [...recipes].map(([id,provider])=>({id,provider,state:permission(scope,id)})).filter(row=>row.state!=="ask");
  });
  $effect(()=>{
    const refresh=()=>revision++;
    window.addEventListener("storage",refresh);
    window.addEventListener(changed,refresh);
    window.addEventListener(agentChanged,refresh);
    window.addEventListener("focus",refresh);
    return ()=>{
      window.removeEventListener("storage",refresh);
      window.removeEventListener("focus",refresh);
      window.removeEventListener(changed,refresh);
      window.removeEventListener(agentChanged,refresh);
    };
  });
</script>
{#if !app.browserWorkspace}
  <div class="agent">
    <label class="access">
      <span>
        <strong>Agent access</strong>
        <small>{agent.mode==="allow" ? "Local agents can use this app’s live commands while it’s open."
          : agent.mode==="ask" ? "Review each connection to this app on this computer."
          : "Local agents can’t use this app’s live commands on this computer."}</small>
      </span>
      <select aria-label="Agent access" value={agent.mode} onchange={e=>setAgentMode(e.currentTarget)}>
        <option value="allow">Allow</option>
        <option value="ask">Ask every time</option>
        <option value="deny">Deny</option>
      </select>
    </label>
    {#if agentError}<p role="alert">{agentError}</p>{/if}
  </div>
{/if}
<div class="agent">
  <label>
    <span>Save work to Fleetfiles
      <small>Create working files and read originals added to this app. Blocking access leaves your files in Fleetfiles.</small>
    </span>
    <select aria-label="Save work to Fleetfiles" value={autosave} onchange={e=>{
      const value=e.currentTarget.value;
      if(value!=="ask" && value!=="block" && value!=="allow")return;
      fileError="";
      try{setDocumentAccess(documents,value)}
      catch{fileError="Couldn’t save this choice.";revision++}
    }}>
      <option value="ask">Ask</option><option value="allow">Allow</option><option value="block">Block</option>
    </select>
  </label>
  {#if fileError}<p role="alert">{fileError}</p>{/if}
</div>
<details class="permissions">
  <summary>Microphone &amp; camera <span>This device only</span></summary>
  <div class="controls">
    <small>Live input stops when you leave. You review each photo or recording before sending it to the app.</small>
    {#each permissions as row}
      <label>
        <span><Icon name={row.info.icon}/>{row.use==="live" ? "Live "+row.input : row.input==="camera" ? "Photos" : "Recordings"}</span>
        <select value={row.choice} onchange={e=>update(row.input,row.use,e.currentTarget.value)}>
          <option value="ask">Ask</option>
          <option value="allow">Always allow</option>
          <option value="block">Block</option>
        </select>
      </label>
    {/each}
    {#if permissionError}<p role="alert">{permissionError}</p>{/if}
  </div>
</details>

{#if feeds.length}
  <div class="box">
    {#each feeds as feed}
      <label>
        <span>{feed.provider.label} feed on this device<small>{feed.provider.disclosure}</small></span>
        <select aria-label={feed.provider.label+" feed"} value={feed.state}
          onchange={e=>{
            const choice=e.currentTarget.value;
            if(choice==="allow" || choice==="off" || choice==="ask") {
              setPermission(scope,feed.id,choice);
              revision++;
            }
          }}>
          <option value="ask">Ask</option>
          <option value="allow">Always allow</option>
          <option value="off">Block</option>
        </select>
      </label>
    {/each}
  </div>
{/if}
<style>
  .agent{border-bottom:1px solid var(--line)}
  .agent small{display:block;margin-top:.2rem;line-height:1.4}
  .access{flex-wrap:wrap;border-top:0}
  .access>span{flex:1 1 13rem}
  summary,label{padding:.85rem 1rem}
  summary{cursor:pointer;font-weight:650}
  summary span,small{font-weight:400;color:var(--ink-soft);font-size:.88em}
  summary span{margin-left:.4em}
  .controls>small{display:block;padding:0 1rem .7rem}
  label{display:flex;gap:.75rem;align-items:center;justify-content:space-between;border-top:1px solid var(--line)}
  label small{display:block}
  p{color:var(--warn);padding:.5rem 1rem}
  .permissions label{flex-wrap:wrap;gap:.35rem}
  .permissions label span{display:flex;align-items:center;gap:.5rem}
  select{background:var(--surface);color:inherit;border:1px solid var(--line);border-radius:.7em;font-size:1rem;padding:.45rem}
</style>

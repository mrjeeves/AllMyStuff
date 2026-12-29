<script lang="ts">
  import { onMount } from "svelte";
  import { startActivity } from "../app-activity";
  import { agentHarnesses, agentSetupPrompt, agentSkillSource, type AgentHarnessId, type AgentSkillIntegration } from "../agent-skills";
  import { agentSkillIntegrations, clipboardWrite, installAgentSkill, isMobile, isTauri, openExternal } from "../tauri";

  let { settings = false }: { settings?: boolean } = $props();
  const desktop = isTauri() && !isMobile();
  let integrations = $state<AgentSkillIntegration[]>([]);
  let checking = $state(false);
  let installing = $state<AgentHarnessId | null>(null);
  let notice = $state("");
  let error = $state("");
  let version = 0;
  const byId = $derived(new Map(integrations.map((entry) => [entry.id, entry])));

  async function detect() {
    if (!desktop || checking || installing) return;
    const request = ++version;
    checking = true;
    error = "";
    try {
      const entries = await agentSkillIntegrations();
      if (request === version) integrations = entries;
    } catch {
      if (request === version) error = "Couldn’t check this device. Try again or open a setup guide.";
    } finally {
      if (request === version) checking = false;
    }
  }

  async function install(id: AgentHarnessId, name: string) {
    if (checking || installing) return;
    const request = ++version;
    installing = id;
    const job = startActivity("agents", "Installing");
    notice = "";
    error = "";
    try {
      const installed = await installAgentSkill(id);
      if (request !== version) return;
      integrations = integrations.map((entry) => entry.id === id ? installed : entry);
      notice = `AllMyStuff skill ready for ${name}.`;
      const entries = await agentSkillIntegrations().catch(() => null);
      if (request === version && entries) integrations = entries;
    } catch (reason) {
      if (request === version) error = String(reason);
    } finally {
      job.end();
      if (request === version) installing = null;
    }
  }

  async function copyPrompt() {
    try {
      await clipboardWrite(agentSetupPrompt);
      notice = "Setup prompt copied.";
      error = "";
    } catch {
      error = "Couldn’t copy the prompt. You can select it below.";
    }
  }

  onMount(() => {
    void detect();
    return () => { version += 1; };
  });
</script>

<div class="agents" aria-label="Agents workspace">
  {#if !settings}
  <section class="setup">
    <header>
      <div>
        <h2>AllMyStuff skill</h2>
        <p>{desktop ? "Install the skill on this device or copy the prompt to set up an agent elsewhere." : "Copy the prompt into your agent or follow a setup guide below."}</p>
      </div>
      <div class="actions">
        <button class="btn small" onclick={() => void openExternal(agentSkillSource)}>View skill</button>
        <button class="btn primary small" onclick={() => void copyPrompt()}>Copy setup prompt</button>
      </div>
    </header>
    <code class="prompt">{agentSetupPrompt}</code>
  </section>

  {/if}
  <div class="harness-heading">
    <h2>{desktop ? "Agents on this device" : "Setup guides"}</h2>
    {#if desktop}
      <button class="btn small" disabled={checking || installing !== null} onclick={() => void detect()}>{checking ? "Checking…" : "Check again"}</button>
    {/if}
  </div>
  {#if notice}<p class="notice" role="status">{notice}</p>{/if}
  {#if error}<p class="error" role="alert">{error}</p>{/if}
  <div class="harnesses">
    {#each agentHarnesses as harness (harness.id)}
      {@const local = byId.get(harness.id)}
      <section class="harness">
        <header>
          <h3>{harness.name}</h3>
          {#if local}
            <span class:ready={local.installed || local.detected}>
              {local.installed ? "Skill installed" : local.detected ? "Detected" : "Not detected"}
            </span>
          {/if}
        </header>
        {#if local}
          {@const displayPath = /^(?:[A-Za-z]:[\\/]|\\\\)/.test(local.path) ? local.path.replaceAll("/", "\\") : local.path}
          <code class="path" title={displayPath}>{displayPath}</code>
        {/if}
        {#if local?.installed}<p>{harness.next}</p>{/if}
        <div class="actions">
          {#if local && !local.installed}
            <button class="btn primary small" disabled={checking || installing !== null} onclick={() => void install(harness.id, harness.name)}>
              {installing === harness.id ? "Installing…" : "Install skill"}
            </button>
          {/if}
          <button class="btn small" onclick={() => void openExternal(harness.guide)}>Setup guide</button>
        </div>
      </section>
    {/each}
  </div>
</div>

<style>
  .agents { display: grid; gap: 0.85rem; grid-template-columns:minmax(0,1fr); }
  .setup, .harness {
    min-width: 0; display: grid; align-content: start; gap: 0.65rem; padding: 0.9rem;
    background: var(--surface); border: 1px solid var(--line); border-radius: var(--r-md);
  }
  .setup { border-top-color: var(--accent); }
  .harnesses { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 16rem), 1fr)); gap: 0.65rem; }
  header, .harness-heading { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 0.5rem; }
  .actions { display: flex; align-items: center; flex-wrap: wrap; gap: 0.4rem; }
  h2, h3, p { margin: 0; }
  h2 { font-size: calc(1 * var(--ui-font-unit, 1rem)); }
  h3 { font-size: calc(0.92 * var(--ui-font-unit, 1rem)); }
  p, .harness header span { font-size: calc(0.78 * var(--ui-font-unit, 1rem)); color: var(--ink-soft); line-height: 1.45; }
  .setup p { margin-top: 0.2rem; }
  .prompt, .path { display: block; overflow-wrap: anywhere; font: 0.72rem/1.5 var(--mono); }
  .prompt { user-select: text; padding: 0.7rem; border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--bg); }
  .path { color: var(--ink-soft); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .harness header .ready, .notice { color: var(--ok); }
  .error { color: var(--danger); overflow-wrap: anywhere; }
</style>

<script lang="ts">
  import { onDestroy } from "svelte";
  import { app } from "../../store.svelte";
  import { isTauri } from "../../tauri";
  import type { Item } from "./catalog";
  import { companionState, launchSuggestion, readLink, type Installation } from "../../fleet-apps";
  import { preparation, prepareConnections, prepared } from "../../app-preparation";
  import { resolveAppService, serviceEndpoint } from "../../app-host";
  import type { Permission } from "../../app-permissions";
  import type { AppLibrary } from "../../app-library.svelte";
  import { launchUserApp } from "../../user-app-launch";
  let {
    record,
    library,
    resources,
    permitted,
    suggestion = $bindable(""),
  }: {
    record: Installation;
    library: AppLibrary;
    resources: Item[];
    permitted: (p: Permission) => boolean;
    suggestion?: string;
  } = $props();
  const setup = $derived(record.app.setup!);
  const steps = $derived(preparation(record, resources, library.installed, permitted));
  const ready = $derived(prepared(steps));
  const done = $derived(steps.filter((s) => s.ready && !s.optional).length);
  const count = $derived(steps.filter((s) => !s.optional).length);
  const endpoint = $derived(permitted("service.use") ? serviceEndpoint(record, resources) : undefined);
  const stage = $derived(setup.launch === "service" ? suggestion : setup.launch);
  const controller = new AbortController();
  onDestroy(() => controller.abort());
  let busy = $state(false),
    error = $state("");
  const current = () => !controller.signal.aborted && library.ready && library.installed.includes(record);
  async function run(fn: () => Promise<unknown>) {
    if (!current() || busy) return;
    busy = true;
    error = "";
    try {
      await fn();
    } catch (e) {
      error = String(e);
    } finally {
      busy = false;
    }
  }
  async function install(index: number) {
    const c = setup.apps[index];
    if (companionState(library.installed, c.app) !== "missing")
      throw Error("The app changed. Check the installed version.");
    await library.install({
      app: c.app,
      source: "copy",
      mode: c.app.network.preferred ?? c.app.network.supported[0],
    });
  }
  async function recommend() {
    if (!ready || !permitted("service.use")) return;
    let data: unknown;
    const target = resolveAppService(record, resources);
    const address = endpoint?.address;
    if (app.browserWorkspace && target?.site?.scheme === "http" && app.webSites && record.binding) {
      const result = await app.webSites.read(record.binding.host, target.site, "launcher", controller.signal);
      if (!/^HTTP\/1\.[01] 200\b/.test(result.status) || result.bytes > 1024)
        throw Error("Invalid launcher response.");
      data = JSON.parse(result.preview);
    } else if (!endpoint || endpoint.scheme !== "http") throw Error("This launcher needs a mapped HTTP service.");
    else if (isTauri()) {
      const { invoke } = await import("@tauri-apps/api/core");
      data = await invoke("app_launch_hint", { port: endpoint.port });
    } else {
      const response = await fetch(address + "/.well-known/ams-launch.json", {
        credentials: "omit",
        redirect: "error",
        referrerPolicy: "no-referrer",
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]),
      });
      if (!response.ok || Number(response.headers.get("content-length")) > 1024)
        throw Error("Launcher unavailable.");
      const body = await response.text();
      if (body.length > 1024) throw Error("Invalid launcher response.");
      data = JSON.parse(body);
    }
    if (current() && ready && permitted("service.use") && address === endpoint?.address)
      suggestion = launchSuggestion(record, data);
  }
  function follow() {
    if (!ready || stage !== "link" || !setup.link) return;
    const target = library.installed.find((r) => readLink(setup.link!, r.app));
    return target ? launchUserApp(library, target, () => resources, setup.link) : undefined;
  }
</script>

<div class="preparation">
  <div class="summary" role="status">
    <strong>{ready ? "Ready to launch" : "Preparing " + record.app.name}</strong><small
      >{count ? done + " of " + count + " required items ready" : "No required connections"}</small
    >
  </div>
  <progress value={done || (!count ? 1 : 0)} max={count || 1} aria-label="Required connections"></progress>
  {#if ready && setup.instructions}<p>{setup.instructions}</p>{/if}
  {#if steps.length}
    <details open={!ready}>
      <summary
        >{ready
          ? "Connections and apps"
          : "Setup progress"}{#if ready && steps.some((s) => s.optional && !s.ready)}
          · Optional items available{/if}</summary
      >
      {#each steps as step}
        <div class="step">
          <span class:ok={step.ready} aria-hidden="true">{step.ready ? "✓" : step.optional ? "–" : "○"}</span>
          <div>
            <strong>{step.name}</strong>{#if step.optional}<small>Optional</small>{/if}
            {#if step.detail}<small>{step.detail}</small>{/if}
          </div>
          {#if step.action === "install"}
            <button class="btn small" disabled={busy} onclick={() => run(() => install(step.index!))}
              >Install {step.name}</button
            >
          {:else}<small class:ok={step.ready}>{step.status}</small>{/if}
        </div>
      {/each}
    </details>
  {/if}
  {#if steps.some((s) => s.action === "map" || s.action === "mount")}
    <button
      class="btn"
      disabled={busy}
      onclick={() => run(() => prepareConnections(record, () => resources, permitted, current, true))}
      >Connect approved resources</button
    >
  {/if}
  {#if ready && setup.launch === "service" && !suggestion}
    <button class="btn primary" disabled={busy} onclick={() => run(recommend)}>Check launch method</button>
    <button class="btn" onclick={() => (suggestion = "manual")} disabled={busy}>Open manually</button>
  {/if}
  {#if ready && stage === "manual"}<p>
      Open {record.app.client?.program ?? record.app.name} yourself. Leave these connections in place while you work.
    </p>
  {:else if ready && stage === "link"}<button
      class="btn primary"
      onclick={() => run(async () => follow())}
      disabled={busy}>Open {setup.apps.find((c) => readLink(setup.link!, c.app))?.app.name}</button
    >
  {/if}
  {#if error}<p role="alert">{error}</p>{/if}
</div>

<style>
  .preparation {
    margin: 1em 0;
    border-radius: 1.1rem;
    border: 1px solid var(--line);
    padding: 1.1rem;
    background: var(--bg);
    overflow-wrap: anywhere;
  }
  .summary,
  .step {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.65em;
  }
  .summary {
    flex-wrap: wrap;
  }
  .summary small {
    color: var(--ink-soft);
  }
  summary {
    cursor: pointer;
    font-weight: 600;
    color: var(--accent-ink);
    padding: 0.6em 0;
  }
  p {
    line-height: 1.5;
    margin: 0.3em 0 0.5em;
  }
  .summary strong {
    font-size: 1.12em;
  }
  progress {
    width: 100%;
    accent-color: #52dab6;
    height: 0.5em;
    margin: 0.65em 0;
  }
  .step {
    padding: 0.68em 0;
    border-bottom: 1px solid var(--line);
  }
  .step div {
    flex: 1;
    min-width: 0;
  }
  .step small {
    display: block;
    line-height: 1.35;
    color: var(--ink-soft);
  }
  .step > small {
    text-align: right;
    max-width: 40%;
  }
  .step span {
    display: grid;
    place-items: center;
    font-weight: bold;
    border: 1px solid var(--line);
    border-radius: 50%;
    width: 1.55em;
    height: 1.55em;
    flex: none;
  }
  .step .ok {
    color: #54d9b0;
  }
  .step span.ok {
    background: #1a805533;
  }
  .preparation > button {
    margin-top: 0.8em;
  }
  .step button {
    max-width: 48%;
    white-space: normal;
  }
</style>

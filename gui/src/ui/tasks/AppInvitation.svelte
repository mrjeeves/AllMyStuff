<script lang="ts">
  import type { Snippet } from "svelte";
  import { appIcon, readLink, visibilityLabel, type Invitation, type Share } from "../../fleet-apps";
  import AppIcon from "./AppIcon.svelte";
  import AppBadge from "./AppBadge.svelte";
  import Icon from "./Icon.svelte";

  let { entry, type, installed = false, outgoing = false, children }: {
    entry: Omit<Invitation, "format" | "type">; type: Share; installed?: boolean; outgoing?: boolean; children: Snippet;
  } = $props();
  const def = $derived(entry.app);
  const program = $derived(type !== "hosted" && def.client?.program);
  const drives = $derived(def.setup?.drives ?? []);
</script>

<div class="invitation app-invite">
  <div class="banner">
    <span class="art"><AppIcon id={appIcon(def)} size={44}/>
      {#if type !== "copy"}<AppBadge kind={outgoing ? "out" : "inc"} corner size={19}/>{/if}
    </span>
    <div><strong>{def.name}</strong> <span class="version">v{def.version}</span>
      <small>{type === "copy" ? (def.client?.url ? "Website" : "Independent copy") : type === "hosted" ? "Hosted app" :
        entry.binding ? "Connected client" : "Shared connections"}{installed ? " · Installed" : ""}</small>
    </div>
  </div>
  <div class="body">
    {#if def.page && entry.link}
      <span><Icon name="rooms" size={15}/>Join room {readLink(entry.link)?.path.split("/")[1]}</span>
    {:else if entry.link}<span><Icon name="next" size={15}/>Open at {readLink(entry.link)?.path}</span>{/if}
    {#if def.page}<span><Icon name="code" size={15}/>Self-contained app · No fleet access</span>{/if}
    {#if type === "copy" && def.client?.url && !drives.length && !def.setup?.services.length}
      <span><Icon name="sites" size={15}/>{def.client.url}</span>
    {:else if type === "copy"}
      <span><Icon name="copy" size={15}/>{def.client?.server || def.view === "service" || drives.length || def.setup?.services.length
        ? "Set up with your own resources" : "Install for your fleet"}</span>
    {:else if entry.binding}
      <span><Icon name="server" size={15}/>Connect to the shared server</span>
    {/if}
    {#if program}
      <span><Icon name="remote" size={15}/>{def.client?.alternative ? "Browser or " + program : "Requires " + program + " on your computer"}</span>
    {:else if !def.client?.url && (def.client?.kind === "browser" || def.client?.alternative)}
      <span><Icon name="sites" size={15}/>{def.client.desktopOnly ? "Web app for desktop" : "Open as a web app"}</span>
    {/if}
    {#if def.client?.hardware}<span><Icon name="devices" size={15}/>{def.client.hardware}</span>{/if}
    {#if entry.folder}<span><Icon name="files" size={15}/>Shared folder</span>{/if}
    {#each drives as drive}<span><Icon name="files" size={15}/>{drive.name} · {drive.optional ? "Optional drive" : "Mapped drive"}</span>{/each}
    {#each def.setup?.services ?? [] as service}<span><Icon name="server" size={15}/>{service.name} · {service.optional ? "Optional service" : "Service"}</span>{/each}
    {#each def.setup?.apps ?? [] as companion}<span><Icon name="apps" size={15}/>{companion.app.name} · {companion.optional ? "Optional app" : "Companion app"}</span>{/each}
    <small>{visibilityLabel(def)} · {def.visibility==="public"?"Can be shared":"By invitation only"} · Unsigned</small>
    {@render children()}
  </div>
</div>

<style>
  .version {font-size:.8em;color:var(--ink-soft);}
  .invitation { display:grid; white-space:normal; overflow-wrap:anywhere; text-align:left;
    border-radius:1.1rem; overflow:hidden; color:var(--ink); background:var(--surface);
    border:1px solid var(--line-strong); width:100%; max-width:22rem; min-width:0; }
  .banner, .body { padding:.9rem; }
  .banner { display:flex; align-items:center; gap:.95em;
    background:linear-gradient(135deg,color-mix(in srgb,#c48aff 29%,var(--surface)),var(--surface-2)); }
  .art { position:relative; display:flex; flex:none; }
  strong { font-size:1.08em; }
  small { display:block; color:var(--ink-soft); font-size:.85em; margin-top:.18rem; }
  .body { display:grid; gap:.55rem; line-height:1.35; font-size:.92em; }
  .body span { display:flex; align-items:center; gap:.55rem; }
  .body :global(svg) { flex:none; color:var(--accent-ink); }
  .body :global(.btn) { justify-content:center; color:var(--accent-ink); background:var(--accent-soft); }
</style>

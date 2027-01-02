<script lang="ts">
  import type { AttentionList } from "../attention";
  import { onMount, tick } from "svelte";
  import { app } from "../store.svelte";
  import { notifications as alerts } from "../notifications.svelte";
  import { appPermissions } from "../app-permissions.svelte";
  import AppPermissionCard from "./tasks/AppPermissionCard.svelte";
  import { fleetLibrary } from "../fleet-library.svelte";
  import { notificationGroups, pageSize, redact } from "../notifications";
  import Icon from "./tasks/Icon.svelte";
  import BrowserNotificationAccess from "./BrowserNotificationAccess.svelte";

  let { attention, compact = false, close = () => {} }: { attention: AttentionList; compact?: boolean; close?: () => void } = $props();
  const rows = $derived(attention.rows);
  onMount(() => alerts.fleet.refreshUpdates());
  const unseen = $derived(rows.filter(row => !attention.marks.has(row.token)));
  function mark(tokens: string[], seen = true) {
    if (!attention.marks.mark(tokens, seen)) app.toast("warn", "Seen status will only last for this session.");
  }
  let panel: HTMLElement;
  let list = $state<HTMLDivElement>();
  let clearing = $state(false);
  let expanded = $state(false);
  const previewLimit = 3;
  const log = $derived(alerts.log);
  const entries = $derived(compact ? log.recent : log.rows);
  const permissions = $derived(alerts.prefs.previews ? entries.flatMap(item=>{
    if (item.appEvent!=="permission" || item.appHidden) return [];
    const request=appPermissions.requests.find(r=>r.ref===item.appRef);
    return request ? [request] : [];
  }) : []);
  const groups = $derived(notificationGroups(entries.filter(item=>!permissions.some(r=>r.ref===item.appRef))));
  let openBursts = $state<string[]>([]);
  async function act(fn:()=>unknown) {
    try {await fn();}
    catch (e) {app.toast("warn",e instanceof Error?e.message:String(e));}
  }
  const pages = $derived(Math.ceil(log.total / pageSize));
  const stamp = new Intl.DateTimeFormat(undefined, { month:"short", day:"numeric", hour:"numeric", minute:"2-digit" });

  $effect(() => {
    if (!compact && app.settingsOpen && app.settingsTab === "device" && app.deviceSettingsTarget === "notifications") {
      void tick().then(() => {
        panel?.focus({ preventScroll:true });
        panel?.scrollIntoView({ block:"nearest" });
      });
    }
  });

  async function changePage(index: number) {
    await alerts.page(index);
    await tick();
    if (list) list.scrollTop = 0;
  }

  function clear(action: "clear" | "clearRead") {
    clearing = false;
    void alerts.change({ action });
  }
</script>

<section class:compact bind:this={panel} tabindex="-1" aria-label={compact ? "Recent notifications" : "Notification history"}>
  <header>
    <h2>
      {#if !compact}<Icon name="bell" size={19}/>{/if}
      {compact ? "Notifications" : "Notification history"}
      {#if log.unread}<span class="badge">{log.unread.toLocaleString()} unread</span>{/if}
    </h2>
    <div class="actions">
      <button class="btn small" disabled={!log.unread} title="Mark all notifications as read"
        onclick={() => { clearing = false; void alerts.change({action:"readAll"}); }}>All Read</button>
      <button class="btn small" disabled={!log.total} aria-expanded={clearing} onclick={() => clearing = !clearing}>Clear…</button>
      <button class="icon" title="Notification settings" aria-label="Notification settings"
        onclick={() => { close(); app.openSettings("notifications"); }}><Icon name="settings" size={17}/></button>
    </div>
  </header>

  {#if clearing && log.total}
    <div class="confirm">
      <span>Clear notification history on this device? Chats and Support requests stay in place.</span>
      <div class="actions">
        <button class="btn small" onclick={() => clearing = false}>Cancel</button>
        {#if log.total > log.unread}<button class="btn small" onclick={() => clear("clearRead")}>Clear read</button>{/if}
        <button class="btn small danger" onclick={() => clear("clear")}>Clear all</button>
      </div>
    </div>
  {/if}

  {#each permissions as request (request.ref)}
    <AppPermissionCard {request} respond={choice=>act(()=>appPermissions.respond(request.ref,choice))}/>
  {/each}

  {#if rows.length}
    <div class="attention" role="group" aria-label="Needs attention">
      <div class="attention-head">
        <h3 class:quiet={!unseen.length}>Needs attention <span class="badge">{rows.length}</span></h3>
        <button class="btn small" disabled={!unseen.length}
          title="Mark every current status as seen on this device, including collapsed items"
          onclick={() => mark(unseen.map(item => item.token))}>Mark all seen</button>
      </div>
      {#each compact && !expanded ? rows.slice(0,previewLimit) : rows as item}
        {@const seen = attention.marks.has(item.token)}
        <div class="row">
          <button class="open" title={item.detail ?? item.message} onclick={() => { close(); item.run(); }}>
            <span class="glyph" class:chat={!!item.icon}><Icon name={item.icon ?? "alert"} size={17}/></span>
            <span class="message"><strong>{item.title}</strong><span>{item.message}</span></span>
            <Icon name="next" size={15}/>
          </button>
          <button class="mark" class:seen
            title={seen ? "Mark unseen to restore the yellow dot" : "Keep this status in the list and clear its yellow dot"}
            aria-label={item.title + (seen ? " · Mark unseen" : " · Mark seen")}
            onclick={() => mark([item.token], !seen)}>
            {#if !seen}<i aria-hidden="true"></i>{/if}{seen ? "✓ Seen" : "Mark seen"}
          </button>
        </div>
      {/each}
      {#if compact && rows.length > previewLimit}
        <button class="all" aria-expanded={expanded} onclick={() => expanded = !expanded}>
          {expanded ? "Show fewer" : "Show " + (rows.length - previewLimit) + " more"}
        </button>
      {/if}
    </div>
  {/if}

  {#if app.browserWorkspace}
    <BrowserNotificationAccess workspace={app.browserWorkspace} {close} />
  {/if}

  {#if alerts.storageError}
    <p role="alert">Couldn’t update local notification history. Check available storage.</p>
  {:else if !groups.length}
    {#if !rows.length && !permissions.length}<p class="empty">{alerts.loading ? "Loading notifications…" : "No notifications yet."}</p>{/if}
  {:else}
    <div class="list" bind:this={list} class:archive={!compact}>
      {#each groups as group (group[0].id)}
        {@const burst = group[0].securityBurst ?? ""}
        {@const show = group.length < 2 || openBursts.includes(burst)}
        {#if group.length > 1}
          <button class="row burst" class:unread={group.some(r=>!r.read)} aria-expanded={show}
            onclick={()=>openBursts=show ? openBursts.filter(v=>v!==burst) : [...openBursts,burst]}>
            <Icon name="shield" size={18}/>
            <span class="message"><strong>{group.length} {group[0].title === "Failed unlock" ? "failed unlocks" : "failed PIN checks"}</strong>
            <span class="body">{group[0].body} · {stamp.format(group[0].at)}</span></span>
            <span>{show ? "Hide" : "Show all"}</span>
          </button>
        {/if}
        {#each show ? group : [] as entry (entry.id)}
        {@const item = alerts.prefs.previews ? entry : redact(entry)}
        {@const chat = item.kind === "chat"}
        {@const library = item.kind==="app"}
        {@const request = library && item.appEvent==="request" && fleetLibrary.requests.find(r=>r.ref===item.appRef)}
        {@const failed = library && item.appEvent==="failed" && fleetLibrary.jobs.find(j=>j.ref===item.appRef && j.state==="Failed")}
        <div class="row" class:library class:unread={!item.read}>
          <button class="open" onclick={() => { close(); alerts.open(item); }}>
            <span class="glyph" class:chat class:test={item.kind === "test"}>
              <Icon name={library ? "apps" : chat ? "rooms" : item.kind === "test" ? "bell" : item.kind === "security" ? "shield" : "support"} size={17}/>
            </span>
            <span class="message">
              <span class="meta">
                {#if !item.read}<i aria-label="Unread"></i>{/if}
                <strong>{item.title}</strong>
                <time datetime={new Date(item.at).toISOString()} title={new Date(item.at).toLocaleString()}>{stamp.format(item.at)}</time>
              </span>
              <span class="body">{item.body}</span>
            </span>
          </button>
          {#if !compact}
            <button class="icon dismiss" aria-label={"Dismiss notification from " + item.title}
              title="Dismiss notification" onclick={() => alerts.change({action:"remove",id:item.id})}>×</button>
          {/if}
          {#if library && item.appEvent!=="declined"}
            <div class="choices">
              {#if request && !item.appHidden}
                <button class="btn small" onclick={()=>act(()=>fleetLibrary.decide(request,false))}>Decline</button>
                <button class="btn small primary" onclick={()=>act(()=>fleetLibrary.decide(request,true))}>Approve</button>
              {:else if failed && !item.appHidden}
                <button class="btn small" onclick={()=>act(()=>fleetLibrary.request(fleetLibrary.retryOffer(failed.nonce)))}>Retry</button>
              {:else}
                <button class="btn small" onclick={()=>{close();alerts.open(item);}}>{item.appEvent==="updates"?"View updates":"Review"}</button>
              {/if}
            </div>
          {/if}
        </div>
        {/each}
      {/each}
    </div>
  {/if}

  {#if compact}
    <button class="all" onclick={() => {
      close();
      void alerts.page(0);
      app.openTask("device", undefined, "notifications");
    }}>View all notifications <Icon name="next" size={15}/></button>
  {:else if pages > 1}
    <footer>
      <span>{(log.page * pageSize + 1).toLocaleString()}–{Math.min((log.page+1)*pageSize,log.total).toLocaleString()} of {log.total.toLocaleString()}</span>
      <button class="btn small" disabled={!log.page} onclick={() => changePage(log.page-1)}>Newer</button>
      <button class="btn small" disabled={log.page+1 >= pages} onclick={() => changePage(log.page+1)}>Older</button>
    </footer>
  {/if}
</section>

<style>
  button.row.burst { box-sizing:border-box; display:flex; align-items:center; text-align:left; color:var(--ink); gap:.65em; font:inherit; padding:.7em; width:100%; }
  .burst > span:last-child { margin-left:auto; color:var(--accent-ink); white-space:nowrap; font-size:.82em; }
  .attention { margin-top:.85em; padding-bottom:.55em; border-bottom:1px solid var(--line); }
  .attention-head { display:flex; align-items:center; flex-wrap:wrap; justify-content:space-between; gap:.4em; margin-bottom:.35em; }
  .attention h3 { margin:0 0 0 .5em; font-size:.95em; color:var(--warn); }
  .attention h3.quiet, .mark.seen { color:var(--ink-soft); }
  .mark { background:none; border:0; border-radius:var(--r-sm); font:inherit; font-size:.86em; font-weight:600;
    min-height:2.5rem; padding:.45em; white-space:nowrap; color:var(--accent-ink); }
  .mark:hover { background:var(--accent-soft); }
  .mark i { display:inline-block; width:.6em; height:.6em; margin-right:.45em; border-radius:50%; background:#ffd044; }
  .attention .message { color:var(--ink-soft); overflow-wrap:anywhere; }
  .attention strong { color:var(--ink); }
  section { min-width:0; padding:1.12em 1.3em; background:var(--surface); border:1px solid var(--line-strong);
    border-radius:1.1em; outline:none; }
  section:focus-visible { border-color:var(--accent); }
  section.compact { padding:.9em; font-size:.93em; border-radius:var(--r-lg); }
  header,h2,.actions,.row,.open,.meta,.confirm,.all,footer { display:flex; align-items:center; gap:.65em; }
  header,h2,.actions,.confirm,footer { flex-wrap:wrap; }
  header,.confirm,.all { justify-content:space-between; }
  h2 { font-size:1.16em; letter-spacing:-.02em; margin:0; gap:.48em; }
  .compact h2 { font-size:1.05em; }
  .badge { color:var(--accent-ink); background:var(--accent-soft); font-size:.72em; border-radius:1em;
    padding:.25em .6em; letter-spacing:0; font-weight:650; }
  button { cursor:pointer; color:inherit; }
  .icon,.open,.all { background:none; border:0; padding:0; font:inherit; }
  .all { color:var(--accent-ink); font-size:.91em; font-weight:600; }
  .all:hover { text-decoration:underline; }
  .icon { flex:none; width:1.85em; height:1.85em; display:grid; place-items:center; color:var(--ink-soft); border-radius:50%; }
  .dismiss { font-size:1.22em; }
  .icon:hover { background:var(--surface-2); color:var(--ink); }
  .confirm,p { font-size:.91em; line-height:1.5; margin:.8em 0 0; color:var(--ink-soft); }
  .confirm { background:var(--surface-2); padding:.8em; border-radius:var(--r-sm); }
  .confirm>span { flex:1 1 16em; }
  .list { margin-top:.72em; max-height:min(26em,54dvh); overflow:auto; overscroll-behavior:contain; }
  .compact .list { max-height:none; }
  .archive .body { white-space:normal; overflow-wrap:anywhere; }
  .row { gap:.18em; padding:0 .22em; border-radius:var(--r-sm); }
  .row.library {flex-wrap:wrap}
  .library .body {white-space:normal;overflow-wrap:anywhere}
  .choices {display:flex;flex:1 0 100%;justify-content:flex-end;gap:.5em;padding:0 .4em .6em;box-sizing:border-box}
  .row + .row { margin-top:.22em; }
  .unread { background:color-mix(in srgb, var(--accent-soft) 55%,transparent); }
  .row:hover,.row:focus-within { background:var(--surface-2); }
  .open { padding:.7em .4em; min-width:0; flex:1; text-align:left; gap:.8em; }
  .glyph { display:grid; place-items:center; flex:none; width:2.2em; height:2.2em; border-radius:.7em;
    color:var(--ok); background:var(--ok-soft); }
  .glyph.chat { color:var(--accent-ink); background:var(--accent-soft); }
  .glyph.test { color:var(--ink-soft); background:var(--surface-2); }
  .message { display:grid; grid-template-columns:minmax(0,1fr); gap:.2em; flex:1; min-width:0; }
  .meta { gap:.45em; min-width:0; }
  .meta i { width:.47em; height:.47em; flex:none; border-radius:50%; background:var(--accent); }
  strong,.body { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  time { margin-left:auto; white-space:nowrap; color:var(--ink-soft); font-size:.8em; }
  .body { color:var(--ink-soft); font-size:.92em; }
  .all,footer { margin-top:.6em; padding-top:.9em; border-top:1px solid var(--line); }
  .all { width:100%; padding-inline:.45em; }
  footer span { margin-right:auto; color:var(--ink-soft); font-size:.88em; }
  @container tasks (width < 32em) {
    section { padding:1em; }
    .meta { flex-wrap:wrap; }
    time { width:100%; }
    .glyph { display:none; }
  }
</style>

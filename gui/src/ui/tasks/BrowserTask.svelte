<script lang="ts">
  import { onMount, tick, untrack } from "svelte";
  import { app } from "../../store.svelte";
  import { deviceLock } from "../../device-lock.svelte";
  import { openExternal } from "../../tauri";
  import { siteIsWeb } from "../../types";
  import { onAmsRefresh } from "../../window-refresh";
  import type { AppLibrary } from "../../app-library.svelte";
  import {
    address,
    browserClient,
    browserDevices,
    clean,
    deviceId,
    entries,
    forget,
    nativeBrowser,
    preferred,
    remember,
    saveEntry,
    setPreferred,
    setSync,
    syncEnabled,
  } from "../../fleet-browser";
  import type { Download, Tab, TabAction } from "../../browser-stream";
  import type { Item } from "./catalog";
  import Icon from "./Icon.svelte";
  import WebInstall from "./WebInstall.svelte";
  import PersonalBrowser from "./PersonalBrowser.svelte";
  import AppIcon from "./AppIcon.svelte";
  let { library, resources, destination }: { library: AppLibrary; resources: Item[]; destination?: string } =
    $props();
  const native = nativeBrowser();
  const client = browserClient();
  const devices = $derived(browserDevices());
  let hosts = $state<string[]>([]);
  let desktops = $state<string[]>([]);
  let personal = $state("");
  let desktopView = $state<PersonalBrowser>();
  const available = $derived(devices.filter((d) => d.online && hosts.includes(d.id)));
  let scan = 0;
  function discover() {
    const generation = ++scan;
    hosts = [];
    desktops = [];
    if (native && app.fleetNetworkId) {
      void client.call("host", { action:"probe" }).then(reply=>{
        if (live && generation === scan && reply.desktop) desktops=[...desktops,"host"];
      }).catch(()=>{});
    }
    void client.discover(devices, (id, desktop) => {
      if (live && generation === scan) {
        hosts = [...hosts, id];
        if (desktop) desktops=[...desktops,id];
      }
    });
  }
  const services = $derived(
    resources.filter((r) => r.kind === "Services" && r.mapping && r.live && siteIsWeb(r.mapping))
  );
  const records = $derived(entries(library));
  const locations = $derived([
    { id: "local", name: native ? "This computer" : "This browser", online: true },
    ...(native && app.fleetNetworkId ? [{ id: "host", name: "Host on this computer", online: true }] : []),
    ...devices.filter((d) => d.computer),
  ]);
  let target = $state("local"),
    current = $state(""),
    addressBar = $state(""),
    last = $state(""),
    problem = $state("");
  let title = $state(""),
    image = $state(""),
    tabs = $state<Tab[]>([]),
    downloads = $state<Download[]>([]);
  let typing = $state(false),
    waiting = $state(false),
    busy = $state(false),
    screen = $state<HTMLDivElement>();
  let install: WebInstall;
  let panel = $state("Tabs"),
    filter = $state(""),
    sync = $state(syncEnabled()),
    defaultBrowser = $state(preferred());
  let clear = $state(false),
    keyboard = $state(false),
    keyInput = $state<HTMLTextAreaElement>();
  let live = true,
    revision = 0,
    inflight = false,
    timer: ReturnType<typeof setTimeout>,
    lastCheck = 0,
    prevCount = 0,
    lastMove = 0;
  const external = $derived(!native && target === "local");
  const location = $derived(locations.find((d) => d.id === target)?.name ?? "Unavailable host");
  const privateMode = $derived(target === "private");
  const hosted = $derived(!privateMode && target !== "local");
  const fleetHosts = $derived(locations.filter((d) => d.id === "host" || available.some((h) => h.id === d.id)));
  const desktopHosts = $derived(locations.filter(d => d.online && desktops.includes(d.id)));
  const choices = $derived(locations.filter((d) => d.id === "local" || d.id === target || fleetHosts.some((h) => h.id === d.id)));
  let field = $state<HTMLInputElement>();
  const book = $derived(records.find((e) => e.kind === "bookmark" && e.url === last));
  const tabsPanel = $derived(panel === "Tabs");
  const channels = $derived([
    "Tabs",
    "Bookmarks",
    "History",
    "Services",
    ...(external ? [] : ["Downloads"]),
    "Settings",
  ]);
  const listed = $derived(
    records.filter(
      (e) =>
        e.kind === (tabsPanel ? "tab" : panel === "Bookmarks" ? "bookmark" : "history") &&
        (e.kind !== "tab" || e.device !== deviceId() || !tabs.some((t) => t.id === e.tab)) &&
        e.url.toLowerCase().includes(filter.trim().toLowerCase())
    )
  );
  function fail(e: unknown) {
    problem = e instanceof Error ? e.message : String(e);
  }
  function settings() {
    sync = syncEnabled();
    defaultBrowser = preferred();
  }
  function update(f: () => void) {
    try {
      f();
      settings();
      problem = "";
    } catch (e) {
      fail(e);
    }
  }
  function reset() {
    revision++;
    current = "";
    image = "";
    title = "";
    last = "";
    addressBar = "";
    keyboard = false;
    typing = false;
    problem = "";
    panel = "Tabs";
    waiting = false;
    busy = false;
    filter = "";
    clear = false;
  }
  function goHome() {
    reset();
    void refresh();
  }
  async function refresh() {
    if (external || !live) return;
    const seq = revision;
    try {
      const data = await client.call(target, { action: "list" });
      if (seq !== revision || !live) return;
      tabs = (Array.isArray(data.tabs) ? data.tabs : [])
        .filter(
          (t) => t && typeof t.title === "string" && typeof t.url === "string" && /^[a-f0-9]{32}$/i.test(t.id)
        )
        .slice(0, 12);
      downloads = Array.isArray(data.downloads) ? data.downloads.slice(0, 16) : [];
      lastCheck = Date.now();
    } catch (e) {
      if (seq === revision) fail(e);
    }
  }
  async function choose(id: string, select?: string) {
    if (target === "private" && id !== "private") void client.call("private", { action: "stop" }).catch(() => {});
    const draft = !current && target !== "private" && id !== "private" && !select ? addressBar : "";
    reset();
    addressBar = draft;
    target = id;
    if (!select && hosted) field?.focus();
    tabs = [];
    downloads = [];
    waiting = !external;
    const seq = revision;
    await refresh();
    if (seq !== revision) return;
    waiting = false;
    if (select && tabs.some((t) => t.id === select)) resume(select);
    else if (select && !problem) problem = "That tab has closed.";
  }
  function resume(id: string) {
    reset();
    current = id;
    const tab = tabs.find((t) => t.id === id);
    addressBar = tab?.url || "";
    void tick().then(() => {
      screen?.focus();
      schedule(0);
    });
  }
  async function visit(value: string, newTab = false) {
    problem = "";
    let url: string;
    try {
      url = address(value);
    } catch (e) {
      fail(e);
      return;
    }
    if (external) {
      await openExternal(url).catch(fail);
      void remember(library, url).catch(fail);
      return;
    }
    const seq = revision;
    busy = true;
    try {
      if (current && !newTab) {
        await client.call(target, { action: "navigate", url, id: current });
        if (seq === revision) resume(current);
      } else {
        const result = await client.call(target, { action: "new", url });
        if (seq === revision && result.id) {
          resume(result.id);
          addressBar = clean(url);
          void refresh();
        }
      }
    } catch (e) {
      if (seq === revision) fail(e);
    } finally {
      if (seq === revision) busy = false;
    }
  }
  async function closeTab(id: string) {
    const seq = revision;
    try {
      await client.call(target, { action: "close", id });
      if (seq !== revision) return;
      const old = records.find((r) => r.kind === "tab" && r.tab === id && r.device === deviceId());
      if (old) await forget(library, "tab", old.id);
      if (current === id) reset();
      await refresh();
    } catch (e) {
      fail(e);
    }
  }
  async function saveFile(id: string) {
    try {
      const result = await client.call(target, { action: "save", id });
      app.toast("ok", "Saved to Fleetfiles · Desktop · " + result.saved);
      await refresh();
    } catch (e) {
      fail(e);
    }
  }
  function schedule(ms = 130) {
    clearTimeout(timer);
    if (current && live) timer = setTimeout(() => void frame(), ms);
  }
  async function frame() {
    if (!current || !live) return;
    if (document.hidden || inflight || !screen || deviceLock.locked || problem) {
      schedule(400);
      return;
    }
    const seq = revision;
    inflight = true;
    try {
      const view = await client.call(target, {
        action: "frame",
        id: current,
        width: screen.clientWidth,
        height: screen.clientHeight,
      });
      if (seq !== revision || !live || deviceLock.locked) return;
      if (!view.data?.startsWith("/9j/")) throw Error("Invalid browser frame.");
      const url = view.url ? clean(view.url) : "";
      title = view.title ?? "";
      if (url !== last) {
        last = url;
        if (!typing) addressBar = url;
        tabs = tabs.map((t) => (t.id === current ? { id: current, url, title } : t));
        if (url && target === "local") void remember(library, url, current).catch(fail);
      }
      image = "data:image/jpeg;base64," + view.data;
      if (typeof view.downloads === "number" && view.downloads !== prevCount) {
        prevCount = view.downloads;
        if (prevCount) app.toast("ok", "Open Browser → Downloads to save to Fleetfiles.");
      }
      if (Date.now() - lastCheck > 6000) {
        lastCheck = Date.now();
        void refresh();
      }
    } catch (e) {
      if (seq === revision) {
        image = "";
        fail(e);
      }
    } finally {
      inflight = false;
      schedule();
    }
  }
  let queue = Promise.resolve(),
    queued = 0;
  function send(action: string, params: Record<string, unknown> = {}) {
    if (!current || !live || deviceLock.locked || (!image && !["take", "reload"].includes(action))) return;
    if (queued > 2 && ["scroll", "move"].includes(action)) return;
    const seq = revision,
      id = current;
    queued++;
    queue = queue
      .then(async () => {
        if (seq !== revision || !live || deviceLock.locked) return;
        await client.call(target, { action, id, ...params } as TabAction);
        if (seq === revision) {
          if (action === "take") problem = "";
          schedule(0);
        }
      })
      .catch((e) => {
        if (seq === revision) {
          image = "";
          fail(e);
        }
      })
      .finally(() => queued--);
  }
  function point(e: MouseEvent) {
    const r = screen!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  }
  let touch: { x: number; y: number; scroll: boolean } | undefined;
  function press(e: PointerEvent) {
    if (!e.isPrimary) return;
    screen?.focus();
    screen?.setPointerCapture(e.pointerId);
    if (e.pointerType === "touch") touch = { x: e.clientX, y: e.clientY, scroll: false };
    else send("down", point(e));
  }
  function move(e: PointerEvent) {
    if (!e.isPrimary) return;
    if (touch) {
      const dy = touch.y - e.clientY,
        dx = touch.x - e.clientX;
      if (Math.abs(dy) + Math.abs(dx) > 5) {
        touch = { x: e.clientX, y: e.clientY, scroll: true };
        send("scroll", { ...point(e), dx, dy });
      }
    } else if (e.buttons === 1) send("move", { ...point(e), drag: true });
    else if (e.pointerType === "mouse" && performance.now() - lastMove > 75) {
      lastMove = performance.now();
      send("move", point(e));
    }
  }
  function release(e: PointerEvent) {
    if (!e.isPrimary) return;
    if (touch && e.type === "pointercancel") {
      touch = undefined;
      return;
    }
    if (touch && !touch.scroll) send("down", point(e));
    if (!touch?.scroll) send("up", point(e));
    touch = undefined;
  }
  function key(e: KeyboardEvent) {
    if (e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key.length === 1 && e.target !== keyInput) send("text", { text: e.key });
    else if (
      /^(Backspace|Tab|Enter|Escape|PageUp|PageDown|End|Home|ArrowLeft|ArrowUp|ArrowRight|ArrowDown|Delete)$/.test(
        e.key
      )
    )
      send("key", { key: e.key, shift: e.shiftKey });
    else return;
    e.preventDefault();
  }
  function mobileText(e: Event) {
    const el = e.target as HTMLTextAreaElement;
    if ((e as InputEvent).isComposing) return;
    if (el.value) send("text", { text: el.value });
    el.value = "";
  }
  function star(value: string) {
    try {
      void saveEntry(library, "bookmark", clean(value)).catch(fail);
    } catch (e) {
      fail(e);
    }
  }
  function review(value: string) {
    try {
      void install.open(value ? clean(value) : "", undefined, !!value);
    } catch (e) {
      fail(e);
    }
  }
  function openService(item: Item) {
    if (item.mapping && native && target === "local") void visit(app.siteUrl(item.mapping), true);
    else if (item.open) item.open();
    else app.openTask("sites", "Available", item.key);
  }
  onAmsRefresh(async () => {
    if (personal) { desktopView?.reload(); return; }
    if (current) {
      problem = "";
      send("reload");
      await queue;
    } else {
      discover();
      await refresh();
    }
  });
  // Refresh host choices as computers come online and when a phone returns to Browser.
  const candidates = $derived(devices.filter((d) => d.online && d.computer).map((d) => d.id).sort().join(","));
  $effect(() => {
    void candidates;
    untrack(discover);
  });
  onMount(() => {
    const resumeScan = () => {
      if (!document.hidden && !current) {
        discover();
        void refresh();
      }
    };
    document.addEventListener("visibilitychange", resumeScan);
    const [place, id] = untrack(() => destination?.split(":") ?? []);
    if (id === "desktop" && place && locations.some(t=>t.id===place)) personal=place;
    else void choose(place && locations.some((t) => t.id === place) ? place : "local", id);
    window.addEventListener("storage", settings);
    window.addEventListener("ams-browser-settings", settings);
    return () => {
      if (target === "private") void client.call("private", { action: "stop" }).catch(() => {});
      live = false;
      revision++;
      clearTimeout(timer);
      client.close();
      document.removeEventListener("visibilitychange", resumeScan);
      window.removeEventListener("storage", settings);
      window.removeEventListener("ams-browser-settings", settings);
    };
  });
</script>

<WebInstall bind:this={install} {library} />
<section class="web" aria-label="Browser">
  {#if personal}
    {#each [personal] as computer (computer)}
      <PersonalBrowser bind:this={desktopView}
        name={computer==="host" ? "Chrome" : locations.find(d=>d.id===computer)?.name ?? "Chrome"}
        call={request=>client.call(computer,request)}
        leave={()=>{personal="";discover();goHome();}} />
    {/each}
  {:else}
  <div class="toolbar">
    {#if current}
      <button title="All tabs" aria-label="All tabs" onclick={goHome}><Icon name="apps" /></button>
      <button title="Previous page" aria-label="Previous page" onclick={() => send("back")}
        ><Icon name="back" /></button
      >
      <button class="forward" title="Next page" aria-label="Next page" onclick={() => send("forward")}
        ><Icon name="back" /></button
      >
    {:else}
      <label class="host"
        ><Icon name={privateMode ? "shield" : hosted ? "devices" : "browser"} />
        <select aria-label="Browse on" value={target} onchange={(e) => void choose(e.currentTarget.value)}>
          <option value="local">{native ? "This computer" : "This browser"}</option>
          {#if native}<option value="private">Private</option>{/if}
          {#if choices.length > 1}
            <optgroup label="Fleet hosts">
              {#each choices.filter((d) => d.id !== "local") as d}
                <option value={d.id} disabled={!d.online}>{d.name}{d.online ? "" : " · Offline"}</option>
              {/each}
            </optgroup>
          {/if}
        </select>
      </label>
    {/if}
    <form
      onsubmit={(e) => {
        e.preventDefault();
        typing = false;
        void visit(addressBar);
      }}
    >
      <input
        placeholder="Enter a web address"
        type="text"
        inputmode="url"
        aria-label="Website address"
        bind:this={field}
        bind:value={addressBar}
        autocomplete="off"
        autocapitalize="off"
        spellcheck="false"
        onfocus={(e) => {
          typing = true;
          e.currentTarget.select();
        }}
        onblur={() => (typing = false)}
      />
      <button title="Go" aria-label="Go" disabled={busy || !addressBar.trim()}>→</button>
    </form>
    {#if current}
      <button title="Reload tab" aria-label="Reload tab" onclick={() => send("reload")}
        ><Icon name="refresh" /></button
      >
      {#if !privateMode}
        <button
          title="Bookmark"
          aria-label="Bookmark"
          class:marked={!!book}
          onclick={() => (book ? forget(library, "bookmark", book.id).catch(fail) : star(last))}
          disabled={!last}>{book ? "★" : "☆"}</button
        >
      {/if}
      <button
        title="Show keyboard"
        aria-label="Show keyboard"
        onclick={async () => {
          keyboard = !keyboard;
          await tick();
          keyInput?.focus();
        }}>⌨</button
      >
    {/if}
    {#if !privateMode}
      <button
        class="install"
        title="Install to Fleet"
        aria-label="Install to Fleet"
        disabled={!!current && !last}
        onclick={() => review(current ? last : addressBar)}
      >
        <Icon name="download" /><span>Install to Fleet</span>
      </button>
    {/if}
  </div>
  {#if problem}
    <div class="warning" role="alert">
      {problem}
      {#if current && problem.includes("Another device")}<button onclick={() => send("take")}>Take over</button
        >{/if}
      <button
        onclick={() => {
          problem = "";
          if (current) schedule(0);
          else void refresh();
        }}>Retry</button
      >
      {#if !current && addressBar && !privateMode}<button
          onclick={() => {
            try {
              void openExternal(address(addressBar)).catch(fail);
            } catch (e) {
              fail(e);
            }
          }}>Open externally</button
        >{/if}
    </div>
  {/if}
  {#if current}
    <div class="identity">
      <span class="dot"></span><b>{privateMode ? "Private" : hosted ? "Fleet · " + (target === "host" ? "This computer" : location) : location}</b><span>{title || "Connecting…"}</span>
      <button onclick={() => closeTab(current)}>Close tab</button>
    </div>
    <!-- The pixel surface is an interactive remote viewport with its own keyboard handling. -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
    <div
      class="screen"
      bind:this={screen}
      role="application"
      tabindex="0"
      aria-label="Browser page"
      onkeydown={key}
      onpointerdown={press}
      onpointermove={move}
      onpointerup={release}
      onpointercancel={release}
      onwheel={(e) => {
        e.preventDefault();
        send("scroll", { ...point(e), dx: e.deltaX, dy: e.deltaY });
      }}
    >
      {#if image}<img src={image} alt="Current page" draggable="false" />{:else if !problem}Opening…{/if}
    </div>
    {#if keyboard}<div class="keys">
        <textarea
          bind:this={keyInput}
          rows="1"
          autocomplete="off"
          autocapitalize="off"
          spellcheck="false"
          aria-label="Type into this tab"
          placeholder="Type into this tab"
          oninput={mobileText}
          onkeydown={key}
        ></textarea>
        <button onclick={() => send("key", { key: "Backspace" })}>⌫</button>
        <button onclick={() => send("key", { key: "Enter" })}>Return</button>
      </div>{/if}
  {:else}
    <div class="shelf">
      <div class="lead">
        <AppIcon id="browser" size={46} />
        <div>
          <strong>{privateMode ? "Private browsing" : location}</strong>
          <small
            >{privateMode
              ? "Temporary tabs close when you leave Browser."
              : external
                ? "Sites open in a new browser tab. Choose a fleet computer for a live session."
                : hosted
                  ? "Your fleet can use these tabs and sign-ins. Close the last tab to clear the session and unsaved downloads."
                  : "Your AMS browser on this computer."}</small
          >
        </div>
      </div>
      {#if !privateMode && desktopHosts.length}
        <div class="desktops">
          <strong>Chrome desktop</strong>
          <small>Your fleet can resume the same signed-in window. Closing the last Chrome tab clears this session.</small>
          {#each desktopHosts as computer}
            <button class="row" onclick={()=>{reset();personal=computer.id;}}>
              <Icon name="browser"/><span>{computer.id==="host" ? "This computer" : computer.name}</span><Icon name="next"/>
            </button>
          {/each}
        </div>
      {/if}
      {#if !privateMode}<nav aria-label="Browser collections">
          {#each channels as name}
            <button
              aria-pressed={panel === name}
              onclick={() => {
                panel = name;
                filter = "";
                clear = false;
                if (name === "Downloads" || name === "Tabs") void refresh();
              }}
            >
              <Icon
                name={name === "Tabs"
                  ? "apps"
                  : name === "History"
                    ? "refresh"
                    : name === "Bookmarks"
                      ? "book"
                      : name === "Downloads"
                        ? "download"
                        : name === "Services"
                          ? "sites"
                          : "settings"}
                size={16}
              />
              {name}
            </button>
          {/each}
        </nav>{/if}
      {#if waiting}<p role="status">Looking for tabs…</p>
      {:else if panel === "Settings"}
        <div class="settings">
          <label
            >Open installed websites with
            <select
              aria-label="Open installed websites with"
              value={defaultBrowser}
              onchange={(e) => update(() => setPreferred((e.target as HTMLSelectElement).value))}
            >
              <option value="system">System browser</option>
              {#each locations.filter((d) => d.id === defaultBrowser || fleetHosts.some((h) => h.id === d.id) || (native && d.id === "local")) as d}<option value={d.id}>{d.name}</option
                >{/each}
            </select>
          </label>
          {#if app.fleetNetworkId}
            <label
              >Sync tabs and history<input
                type="checkbox"
                checked={sync}
                onchange={() => update(() => setSync(!sync))}
              /></label
            >
            <small
              >Share page addresses across your fleet, without query strings or fragments. Bookmarks always sync.
              Private tabs stay here.</small
            >
            {#if native}
              <h3>Fleet tabs on this computer</h3>
              <small>While AMS is unlocked, your fleet can browse through this computer. Ending the session closes all fleet tabs and clears their sign-ins and unsaved downloads.</small>
              <button
                onclick={async () => {
                  try {
                    await client.call("host", { action: "stop" });
                    if (target === "host") await refresh();
                    app.toast("ok", "Closed hosted tabs");
                  } catch (e) {
                    fail(e);
                  }
                }}>End fleet session here</button
              >
            {/if}
          {/if}
        </div>
      {:else if panel === "Services"}
        {#each services as service}<button class="row" onclick={() => openService(service)}
            ><Icon name="sites" /><span>{service.title}</span><small>{service.detail}</small></button
          >{/each}
        <button class="row" onclick={() => app.openTask("sites", "Available")}
          ><Icon name="add" />Browse fleet services</button
        >
      {:else if panel === "Downloads"}
        {#each downloads as file}<div class="row">
            <span>{file.name}</span><button
              disabled={!file.ready || !app.fleetNetworkId}
              onclick={() => saveFile(file.id)}>{file.ready ? "Save to Fleetfiles" : "Downloading…"}</button
            >
          </div>
        {:else}<p>Downloads appear here until you save them to Fleetfiles or end the session.</p>{/each}
      {:else}
        {#if tabsPanel}
          {#if target === "local" && fleetHosts.length}
            <h3>Browse on a fleet computer</h3>
            <div class="computers">
              {#each fleetHosts as device}
                <button onclick={() => choose(device.id)}
                  ><Icon name="devices" />{device.name}<span>›</span></button
                >
              {/each}
            </div>
          {/if}
          {#each tabs as tab}
            <div class="row">
              <button class="item" onclick={() => resume(tab.id)}
                ><Icon name="browser" /><span>{tab.title || tab.url || "Open tab"}<small>{tab.url}</small></span
                ></button
              >
              <button title="Close tab" aria-label="Close tab" onclick={() => closeTab(tab.id)}
                ><Icon name="close" /></button
              >
            </div>
          {:else}
            <div class="empty">
              <Icon name="browser" size={32} /><strong>Start with a website</strong>
              <small>Enter an address above{!privateMode ? " or install it on your fleet" : ""}.</small>
            </div>
          {/each}
          {#if !privateMode && listed.length}<h3>From your fleet</h3>{/if}
        {:else}
          <div class="tools">
            <input type="search" aria-label="Filter addresses" placeholder="Find a page" bind:value={filter} />
            {#if panel === "History" && listed.length}<button
                onclick={() =>
                  clear
                    ? forget(library, "history")
                        .then(() => (clear = false))
                        .catch(fail)
                    : (clear = true)}>{clear ? "Clear fleet history" : "Clear…"}</button
              >{/if}
            {#if panel === "Bookmarks"}<button disabled={!addressBar.trim()} onclick={() => star(addressBar)}
                >Add bookmark</button
              >{/if}
          </div>
        {/if}
        {#if !privateMode}
          {#each listed as row}
            <div class="row">
              <button class="item" onclick={() => visit(row.url, true)}
                ><Icon name="sites" /><span
                  >{row.url}<small
                    >{devices.find((d) => d.id === row.device)?.name ??
                      (row.device === deviceId() ? "This device" : "Fleet")} · {new Date(
                      row.at
                    ).toLocaleString()}</small
                  ></span
                ></button
              >
              <button
                aria-label="Remove saved address"
                onclick={() => forget(library, row.kind, row.id).catch(fail)}><Icon name="close" /></button
              >
            </div>
          {:else}{#if !tabsPanel}<p>
                {filter
                  ? "No matches."
                  : panel === "History" && !sync
                    ? "Enable sync in Browser settings to save history."
                    : "No saved pages yet."}
              </p>{/if}{/each}
        {/if}
      {/if}
    </div>
  {/if}
  {/if}
</section>

<style>
  .desktops { display:grid;gap:.45rem;padding:.8rem 1rem;border:1px solid #9e83ff52;background:#8566f512;border-radius:1rem }
  .desktops small {color:var(--muted);line-height:1.4}
  .desktops .row span {flex:1;text-align:left}
  .web {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
    color: var(--text, #f6f6ff);
    overflow: hidden;
  }
  .toolbar,
  .keys,
  .tools,
  .lead,
  .row,
  .item,
  .host,
  form,
  .identity,
  .warning,
  nav,
  .settings label {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-width: 0;
  }
  .toolbar,
  .keys,
  .identity,
  .warning {
    padding: 8px 12px;
    background: #10101fdb;
  }
  .toolbar {
    border-block: 1px solid #ffffff12;
    flex-wrap: wrap;
  }
  .identity {
    font-size: 0.83em;
    padding-block: 3px;
    color: #d5cff4;
  }
  .identity b {
    max-width: 46%;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .identity span:last-of-type {
    opacity: 0.75;
    text-align: center;
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .dot {
    width: 8px;
    height: 8px;
    background: #6edcc4;
    border-radius: 50%;
  }
  button,
  select,
  input,
  textarea {
    color: inherit;
    font: inherit;
    min-width: 0;
    border: 1px solid #ffffff19;
    background: #18182a;
    border-radius: 12px;
    padding: 0.58em 0.8em;
  }
  button {
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.4em;
    font-weight: 600;
  }
  button:hover,
  button:focus-visible,
  button[aria-pressed="true"] {
    background: #353355;
    border-color: #8a83be;
  }
  button:disabled {
    opacity: 0.48;
    cursor: default;
  }
  .toolbar button,
  .keys button {
    padding: 0.48rem;
    min-height: 36px;
    min-width: 36px;
  }
  .toolbar form button {
    flex: 0 0 38px;
  }
  .computers {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    margin-bottom: 1rem;
  }
  .computers button {
    border: 1px solid #58b9e14a;
    background: #1d2341;
    color: #a1d5ff;
    overflow-wrap: anywhere;
    gap: 0.65rem;
  }
  .computers button:hover {
    background: #263b5a;
  }
  form {
    flex: 1;
    background: #090915;
    border-radius: 22px;
    padding: 2px 4px 2px 12px;
    border: 1px solid #ffffff25;
  }
  form:focus-within {
    border-color: #b09bff;
  }
  form input,
  form button,
  .item,
  .identity button {
    background: none;
    border: 0;
  }
  form input {
    flex: 1;
    font-size: 16px;
    padding: 0.35rem 0;
    outline: none;
  }
  form button,
  .marked {
    font-size: 1.13em;
    color: #ff87c6;
  }
  .host {
    color: #94ddff;
    max-width: 26%;
  }
  .host select {
    max-width: 100%;
    padding: 0.5rem;
  }
  .forward :global(svg) {
    transform: rotate(180deg);
  }
  .toolbar .install {
    background: #353364;
    color: #ebe4ff;
    padding-inline: 0.8rem;
  }
  .screen {
    flex: 1;
    min-height: 0;
    display: grid;
    place-items: center;
    position: relative;
    touch-action: none;
    user-select: none;
    outline: none;
    overflow: hidden;
    background: #0b0b17;
  }
  .screen img {
    width: 100%;
    height: 100%;
    position: absolute;
    inset: 0;
    pointer-events: none;
  }
  .shelf {
    overflow: auto;
    padding: clamp(12px, 3cqw, 32px);
    width: 100%;
    max-width: 870px;
    box-sizing: border-box;
    align-self: center;
  }
  .lead {
    gap: 1rem;
    margin: 0.45rem 0 1.4rem;
  }
  .lead strong {
    font-size: 1.4em;
  }
  .lead div {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  small,
  p {
    display: block;
    color: #bdbad2;
    line-height: 1.4;
    font-weight: 400;
  }
  small {
    font-size: 0.88em;
    margin-top: 3px;
  }
  nav {
    flex-wrap: wrap;
    gap: 0.32rem;
    margin-bottom: 1.25rem;
  }
  nav button {
    padding: 0.48rem 0.8rem;
    font-size: 0.93em;
    border-radius: 99px;
  }
  nav button[aria-pressed="true"] {
    background: #68305773;
    color: #ff93ce;
    border-color: #ff76bc72;
  }
  .empty {
    border: 1px dashed #ada4de57;
    border-radius: 22px;
    display: grid;
    text-align: center;
    justify-items: center;
    padding: clamp(18px, 7cqw, 52px) 12px;
    gap: 0.3rem;
    background: #151527a8;
  }
  .empty :global(svg) {
    color: #94ddff;
    margin-bottom: 0.42rem;
  }
  .row,
  .settings {
    box-sizing: border-box;
    background: #171727e8;
    border: 1px solid #ffffff19;
    border-radius: 16px;
    padding: 0.65rem;
    margin: 0.5rem 0;
    width: 100%;
  }
  .row span,
  .item,
  .tools input,
  .keys textarea {
    flex: 1;
    text-align: left;
    overflow-wrap: anywhere;
  }
  .item {
    justify-content: start;
    padding: 0.3rem;
    gap: 0.85rem;
  }
  .item :global(svg) {
    color: #94ddff;
    flex-shrink: 0;
  }
  .settings {
    padding: 1rem;
  }
  .settings label {
    justify-content: space-between;
    flex-wrap: wrap;
    margin: 0.6rem 0;
  }
  .settings select {
    max-width: 100%;
  }
  .settings h3 {
    margin: 1.8rem 0 0.35rem;
  }
  .settings input {
    width: 20px;
    height: 20px;
    accent-color: #ff54a6;
  }
  .warning {
    color: #ffcf99;
    flex-wrap: wrap;
  }
  .keys textarea {
    font-size: 16px;
    resize: none;
  }
  @container tasks (max-width:700px) {
    .toolbar {
      gap: 4px;
      padding: 6px;
    }
    .toolbar:has(.forward) .install span,
    .forward {
      display: none;
    }
    .host {
      max-width: 68%;
      flex: 1;
    }
    .host select {
      flex: 1;
    }
    .toolbar form {
      order: -1;
      flex-basis: 100%;
    }
    .toolbar > button {
      flex: 1;
    }
    .toolbar:not(:has(.forward)) .install {
      flex: 0 0 auto;
    }
    nav {
      display: grid;
      grid-template-columns: repeat(5, minmax(0, 1fr));
      gap: 0.2rem;
    }
    nav:has(button:nth-child(6)) {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }
    nav button {
      flex-direction: column;
      gap: 0.32rem;
      padding: 0.6rem 0;
      font-size: clamp(10px, 2.85cqw, 13px);
      border-radius: 12px;
    }
    .identity {
      font-size: 0.78rem;
    }
  }
</style>

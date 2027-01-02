<script lang="ts">
  import { onDestroy, tick, type Snippet } from "svelte";
  import { isMobile } from "../../tauri";
  import {
    footprint,
    origin,
    placeWidget,
    type Cell,
    type Widget,
    type WidgetBoard,
  } from "../../widget-grid";
  import type { AppLibrary } from "../../app-library.svelte";
  import type { RecoveryGroup } from "../../fleet-recovery";
  import { appIcon, appKey, mayShare, type Installation } from "../../fleet-apps";
  import { isBuiltIn, type BuiltIn } from "../../task-navigation";
  import { builtInKey } from "../../app-options.svelte";
  import { app } from "../../store.svelte";
  import { validGroupName, pageLayout, type AppGroup } from "../../app-layout";
  import AppIcon from "./AppIcon.svelte";
  import IconProgress from "./IconProgress.svelte";
  import { activities, activityLabel, compactLabel, previews } from "../../app-activity";
  import Icon from "./Icon.svelte";
  import SyncPage from "./SyncPage.svelte";
  import SavedLayouts from "./SavedLayouts.svelte";
  import AppBackground from "./AppBackground.svelte";
  import QuickLaunch from "./QuickLaunch.svelte";
  import HomeLibrary from "./HomeLibrary.svelte";
  import AppBadge from "./AppBadge.svelte";
  import DownloadBadge from "./DownloadBadge.svelte";
  import HomeActions, { type HomeAction } from "./HomeActions.svelte";
  import { appDrag, type Drag, type Side } from "./app-drag";
  import { positionFolder } from "./folder-panel";
  import type { AppTile as Tile } from "./catalog";
  type Folder = {
    key: string;
    title: string;
    detail: string;
    group: AppGroup;
    local?: boolean;
    items: Tile[];
    badge: number;
  };
  let {
    library,
    tiles,
    fleet,
    show,
    canShare,
    editApp,
    shareApp,
    shareShortcut,
    overview,
    recover,
    actions,
    utilities,
    board,
  }: {
    utilities?: Snippet<[boolean]>;
    board?: WidgetBoard;
    library: AppLibrary;
    tiles: Tile[];
    fleet: boolean;
    show: (action: "Install app" | "Create app" | "Share app") => void;
    canShare: boolean;
    editApp: (id: string) => void;
    shareApp: (id:string, details?:boolean) => void;
    shareShortcut: (id: BuiltIn) => void;
    overview: () => void;
    recover: (group: RecoveryGroup, entry: Installation) => void;
    actions?: Snippet<[boolean]>;
  } = $props();
  let dialog = $state<HTMLDialogElement>(),
    input = $state<HTMLInputElement>();
  let opened = $state(""),
    editing = $state(false),
    naming = $state(false),
    name = $state(""),
    selection = $state<string[]>([]);
  let original = $state.raw<AppGroup>(),
    drag = $state.raw<Drag | null>(null),
    busy = $state(false),
    error = $state("");
  let appLibrary: ReturnType<typeof HomeLibrary>;
  let quickLaunch: ReturnType<typeof QuickLaunch>;
  let homeActions: ReturnType<typeof HomeActions>;
  const unpinned = $derived(tiles.filter(t => !library.shortcuts.includes(t.key) && !library.hidden.has(t.key)));
  const byKey = $derived(new Map(tiles.map((t) => [t.key, t])));
  const grouped = $derived(new Map(library.groups.flatMap((g) => g.members.map((key) => [key, g] as const))));
  const naturalCards = $derived.by(() => {
    const result: (Tile | Folder)[] = [];
    for (const t of unpinned) {
      const group = grouped.get(t.key);
      if (!group) result.push(t);
      else if (group.members[0] === t.key) {
        const items = library.arrange(
          group.members.map((k) => byKey.get(k)!),
          true
        );
        result.push({
          key: group.id,
          title: group.name,
          detail: items.length === 1 ? "1 app" : items.length + " apps",
          badge: items.reduce((n, i) => n + (i.badge ?? 0), 0),
          group,
          items,
        });
      }
    }
    return result;
  });
  // These folders belong only to this device. They are outside the
  // sortable fleet grid, including its order, drag targets and dock.
  const previous = $derived(library.previousFleets.map((group,i): Folder => {
    const id="recovery-"+i;
    const name="Fleet: "+group.name;
    const items=group.entries.map((entry,index)=>({
      key:id+"-"+index, title:entry.app.name, icon:appIcon(entry.app), run:()=>recover(group,entry)
    }));
    return {key:id, title:name, detail:"On this device", badge:0, local:true,items,
      group:{id,name,members:items.map(item=>item.key)}};
  }));
  const ordered = $derived(library.arrange(naturalCards));
  // Only project a new installation into the display. It cannot be launched,
  // arranged, pinned or included in a synced page before the commit succeeds.
  const installing = $derived.by(() => {
    const items: Tile[] = [];
    for (const [key, preview] of previews) {
      if (!byKey.has(key)) items.push({ key, ...preview, run:() => {} });
    }
    return items;
  });
  const cards = $derived([...ordered,...previous,...installing]);
  const free = $derived(unpinned.filter((t) => !grouped.has(t.key)));
  const folder = $derived(cards.find((t): t is Folder => "group" in t && t.key === opened));
  const current = $derived(folder?.group);
  let strip = $state<HTMLDivElement>();
  let width = $state(0);
  let stripHeight = $state(0);
  // Fit complete rows between the header and pager, even on a short phone.
  const frameHeight = $derived(Math.max(1, stripHeight - 8));
  let area = $state<DOMRectReadOnly>();
  let page = $state(0);
  let showOnShortScreen = $state(false);
  const shortScreen = $derived((area?.height ?? 0) < 570);
  const wide = $derived(!shortScreen && (area?.width ?? 0) >= 660);
  let toolbarHeight = $state(0);
  const appHeight = $derived((area?.height ?? 0) - toolbarHeight);
  const landscape = $derived((area?.width ?? 0) >= 500 && (area?.height ?? 0) < 550);
  const layout = $derived(pageLayout(area?.width ?? 0, appHeight, landscape ? stripHeight : undefined));
  const rows = $derived(layout.size / layout.columns);
  const frameRow = $derived(landscape
    ? Math.floor(frameHeight / rows)
    : Math.max(108, Math.floor(frameHeight / Math.max(1, Math.floor(frameHeight / 108)))));
  // Leave one label line and its spacing. Folders and badges scale with the icon.
  const artScale = $derived(landscape ? Math.min(1, Math.max(42, frameRow - 26) / 58) : 1);
  const packed = $derived(library.pack(layout, cards, board?.pins ?? [], board?.starter));
  let sync: ReturnType<typeof SyncPage>;
  function syncCurrentPage() {
    const visible = packed[page];
    if (!visible) return;
    sync.open({
      index: page,
      frame: visible.frame,
      apps: visible.apps.filter(item => "group" in item || byKey.has(item.key)),
      natural: naturalCards,
      widgets: visible.widgets,
      pins: board?.pins ?? [],
    });
  }
  const visibleGrid = $derived({
    columns: layout.columns,
    size: layout.columns * (packed[page]?.rows ?? rows),
  });
  let moreBelow = $state(false),
    overflow = $state(false);
  function updateScrollCue() {
    const grid = strip?.querySelector<HTMLElement>(".frame:not([inert])");
    overflow = !!grid && grid.scrollHeight > grid.clientHeight + 4;
    moreBelow = !!grid && grid.scrollHeight - grid.clientHeight - grid.scrollTop > 4;
  }
  $effect(() => {
    if (!strip || !packed[page]?.frame) {
      moreBelow = overflow = false;
      return;
    }
    if (!stripHeight) return;
    const request = requestAnimationFrame(updateScrollCue);
    return () => cancelAnimationFrame(request);
  });
  function scrollFrame() {
    const grid = strip?.querySelector<HTMLElement>(".frame:not([inert])");
    if (grid)
      grid.scrollBy({
        top: moreBelow
          ? Math.max(frameRow, frameRow * (Math.floor(frameHeight / frameRow) - 1))
          : -grid.scrollHeight,
        behavior: "smooth",
      });
  }
  let pending = $state.raw<Widget | null>(null);
  let moving = $state("");
  let relocating = $state(false);
  const dragging = $derived(board?.pins.find((w) => drag?.key === "widget:" + w.id));
  const placing = $derived(dragging ?? pending);
  const positioning = $derived(!opened && !placing && !library.automatic && (drag?.key || moving));
  const extra = $derived({
    apps: [],
    widgets: [],
    slots: new Map<Tile | Folder, number>(),
    occupied: new Set<number>(),
    frame: "",
    rows,
    normal: Math.max(-1, ...packed.map((p) => p.normal)) + 1,
  });
  // The extra page exists only while an item is in hand.
  const pages = $derived(
    placing || positioning ? [...packed, extra] : packed
  );
  const count = $derived(pages.length);
  const positions = $derived(
    Array.from({ length: visibleGrid.size }, (_, i) => ({
      row: Math.floor(i / layout.columns),
      column: i % layout.columns,
    }))
  );
  let hover = $state<Cell | null>(null);
  function dropCell(key: string): Cell | null {
    const cells = /^cell:(\d+):(\d+):(\d+)$/.exec(key);
    return cells ? { page: +cells[1], row: +cells[2], column: +cells[3] } : null;
  }
  const targetCell = $derived(drag ? dropCell(drag.over) : hover);
  const preview = $derived(
    placing &&
      targetCell && {
        ...origin(placing, targetCell, visibleGrid),
        ...footprint(placing, visibleGrid),
      }
  );
  function rememberPage(index: number) {
    const visible = packed[index];
    if (!visible) return;
    library.launcherFrame = visible.frame;
    library.launcherWidget = visible.widgets[0]?.id ?? "";
    library.launcherOffset = cards.indexOf(visible.apps[0]);
  }
  function startPlacement(w: Widget) {
    notice = moving = "";
    hover = null;
    relocating = !!board?.pins.some(pin=>pin.id===w.id);
    pending = w;
    void tick().then(() => strip?.querySelector<HTMLButtonElement>(".spot")?.focus({ preventScroll: true }));
  }
  function addWidget() {
    board?.configure(null, startPlacement);
  }
  function cancelMove() {
    moving = "";
    pending = hover = null;
    if (page >= packed.length) goTo(packed.length - 1);
  }
  async function put(w: Widget, cell: Cell, editing=false) {
    if (!board || busy) return;
    const exists = board.pins.find((pin) => pin.id === w.id);
    if (!exists && (editing || (pending && relocating))) {
      cancelMove();
      notice="Widget removed on another device";
      return;
    }
    if (exists && !editing) w=exists;
    busy = true;
    try {
      const target = packed[cell.page] ?? (cell.page === packed.length ? extra : undefined);
      if (!target) return;
      const dest = { ...cell, page: Math.max(0, target.normal) };
      if (
        !(await board.save(placeWidget(board.pins, w, dest, visibleGrid), { id: w.id, frame: target.frame }))
      )
        return;
    } finally {
      busy = false;
    }
    library.launcherFrame = "";
    library.launcherWidget = w.id;
    pending = hover = null;
    notice = exists ? "Widget moved" : "Widget added";
    await tick();
    goTo(cell.page, true);
  }
  function widgetName(w: Widget) {
    return board?.name(w) ?? w.pin.title;
  }
  function editWidget(w: Widget) {
    const original = board?.pins.find((p) => p.id === w.id);
    if (!original || !board) return;
    board.configure(original, (value) => {
      void put(value, {...w,page}, true);
      notice = "Widget updated";
    });
  }
  let background: ReturnType<typeof AppBackground>;
  let menuHost = $state<HTMLDivElement>();
  let menuButton = $state<HTMLButtonElement>();
  let menuOpen = $state(false);
  let menuPanel = $state<HTMLDivElement>();
  let opensRight = $state(false);
  let anchor = $state.raw<{ x: number; y: number } | null>(null);
  function launchActions(tile: Tile): HomeAction[] {
    const {key, sharing} = tile;
    const items: HomeAction[] = [{label:"Open", icon:"popout", run:() => activate(tile)}];
    if (sharing && canShare && (sharing.record.source === "own" || sharing.record.source === "copy")) items.push({label:"Edit app", icon:"edit",
      run:() => { dialog?.close(); editApp(sharing.record.app.id); }});
    if (sharing && canShare && mayShare(sharing.record))
      items.push({label:"Share app", icon:"sharing", run:() => openShare(key)});
    if (sharing?.kind && canShare)
      items.push({label:"Shared connections", icon:"mesh", run:() => openShare(key, true)});
    if (isBuiltIn(key) && canShare)
      items.push({label:"Share shortcut", icon:"sharing", run:() => { dialog?.close(); shareShortcut(key); }});
    const settings = sharing ? appKey(sharing.record.app.id) : builtInKey(key);
    items.push({label:"App settings", icon:"settings", run:() => { dialog?.close(); app.openAppSettings(settings); }});
    return items;
  }
  function tileActions(tile: Tile): HomeAction[] {
    const items = launchActions(tile);
    if (board) items.push({label:"Make Widget", icon:"add", run:() => {
      dialog?.close();
      const key = tile.sharing ? appKey(tile.sharing.record.app.id) : builtInKey(tile.key);
      board?.configure(null, startPlacement, { key, title: tile.title, pinned: true });
    }});
    const index = library.shortcuts.indexOf(tile.key);
    const slots = library.shortcuts.map((key, i): HomeAction => ({
      label:(i + 1) + " · " + (byKey.get(key)?.title ?? "Empty slot"),
      icon:key ? "transfer" : "add", disabled:index === i,
      run:() => { dialog?.close(); pin(i, tile.key); }
    }));
    if (index >= 0) {
      items.push(
        {label:"Move in Quick launch", icon:"transfer", divider:true, choices:slots},
        {label:"Replace shortcut", icon:"apps", run:() => quickLaunch.replace(index)},
        {label:"Remove from Quick launch", icon:"exclude", divider:true, remove:true,
          run:() => update(() => library.pin(index, ""), "Shortcut removed")}
      );
    } else {
      const empty = library.shortcuts.indexOf("");
      items.push({label:"Pin to Quick launch", icon:"pin", divider:true,
        ...(empty < 0 ? {choices:slots} : {run:() => { dialog?.close(); pin(empty,tile.key); }})});
      if (opened) {
        items.push({label:"Move to Home", icon:"home", run:() => outsideFolder(tile.key)});
      } else {
        if (free.length)
          items.push({label:"New group with this app", icon:"newFolder", run:() => edit(undefined, [tile.key])});
        items.push({label:"Arrange Home", icon:"apps", run:startArranging});
        items.push({label:"Remove from Home", icon:"exclude", divider:true, remove:true, run:() => appLibrary.show(tile)});
      }
    }
    return items;
  }
  function widgetActions(w: Widget, tile?: Tile): HomeAction[] {
    const items = tile ? launchActions(tile) : [];
    if (w.pin.key === "feature:app-sharing")
      items.push({label:"View app sharing", icon:"sharing", run:overview});
    const large = w.size === "large";
    items.push(
      {label:"Edit widget", icon:"edit", divider:!!items.length, run:() => editWidget(w)},
      {label:large ? "Make smaller" : "Make larger", icon:"layouts",
        run:() => put({...w, size:large ? "small" : "large"}, {...w, page}, true)},
      {label:"Move widget", icon:"transfer", run:() => startPlacement(w)},
      {label:"Remove widget", icon:"trash", remove:true, divider:true, run:() => {
        if (board) void board.save(board.pins.filter(pin => pin.id !== w.id));
      }}
    );
    return items;
  }
  function itemMenu(event: MouseEvent | KeyboardEvent) {
    if (event.defaultPrevented || active || arranging || busy || !library.ready || folder?.local ||
        !(event.target instanceof Element) || event.target.closest("input,textarea,select,[contenteditable=true]")) return false;
    const source = event.target.closest<HTMLElement>("[data-home-widget],.tile[data-app],.dock [data-app]");
    if (!source || (!source.closest(".launcher") && !dialog?.contains(source))) return false;
    const point = event instanceof MouseEvent && (event.clientX || event.clientY)
      ? {x:event.clientX, y:event.clientY} : undefined;
    const widget = packed[page]?.widgets.find(w => w.id === source.dataset.homeWidget);
    const key = source.dataset.app;
    const tile = key ? byKey.get(key) : undefined;
    const group = cards.find((t): t is Folder => "group" in t && t.key === key && !t.local);
    if (widget) {
      const target = tiles.find(t => (t.sharing ? appKey(t.sharing.record.app.id) : builtInKey(t.key)) === widget.pin.key);
      void homeActions.show(source, widgetName(widget), target?.icon ?? "", widgetActions(widget,target), point);
    } else if (tile) {
      void homeActions.show(source, tile.title, tile.icon, tileActions(tile), point);
    } else if (group) {
      void homeActions.show(source, group.title, "files", [
        {label:"Open group", icon:"files", run:() => open(group.group)},
        {label:"Edit group", icon:"edit", run:() => edit(group.group)},
        {label:"Arrange Home", icon:"apps", run:startArranging},
        {label:"Ungroup", icon:"exclude", divider:true, remove:true, run:() => appLibrary.show(group)}
      ], point);
    } else return false;
    event.preventDefault();
    return true;
  }
  function backgroundMenu(event: MouseEvent) {
    if (itemMenu(event)) return;
    if (active || event.defaultPrevented || !(event.target instanceof Element) ||
        !event.target.matches(".canvas, .launcher, .launcher > .head, .pages, .pages > .grid, .pager")) return;
    event.preventDefault();
    submenu = null;
    anchor = isMobile() ? null : { x: event.clientX, y: event.clientY };
    menuOpen = true;
    menuButton?.focus({ preventScroll: true });
  }
  $effect(() => {
    const panel = menuPanel, host = menuHost, point = anchor;
    if (!panel || !host || !point || !area) return;
    // The scrollable (inline) menu always stays under the hamburger. On
    // desktop reserve room for the wider Layouts panel before choosing a side.
    const style = getComputedStyle(panel);
    if (style.overflowX !== "visible") return;
    const canvas = host.closest(".canvas")!.getBoundingClientRect();
    const origin = host.getBoundingClientRect();
    const box = panel.getBoundingClientRect();
    const left = Math.max(0, canvas.left) + 8, right = Math.min(innerWidth, canvas.right) - 8;
    const top = Math.max(0, canvas.top) + 8, bottom = Math.min(innerHeight, canvas.bottom) - 8;
    const reserve = Math.min(20 * parseFloat(getComputedStyle(document.documentElement).fontSize) + 6,
      area.width * 0.94 - box.width);
    if (box.height > bottom - top || box.width + reserve > right - left) return;
    const x = Math.max(left, Math.min(point.x, right - box.width));
    const y = Math.max(top, Math.min(point.y, bottom - box.height));
    const toRight = x - left < reserve;
    const placedX = toRight ? Math.min(x, right - box.width - reserve) : x;
    panel.style.left = (placedX - origin.left) + "px";
    panel.style.top = (y - origin.top) + "px";
    panel.style.setProperty("--flyout-height", (bottom - y) + "px");
    opensRight = toRight;
    return () => {
      panel.style.removeProperty("left");
      panel.style.removeProperty("top");
      panel.style.removeProperty("--flyout-height");
      opensRight = false;
    };
  });
  type Submenu = "apps" | "layouts";
  let submenu = $state<Submenu | null>(null);
  let leaveTimer: ReturnType<typeof setTimeout> | undefined;
  onDestroy(() => clearTimeout(leaveTimer));
  function showSubmenu(id: Submenu, focus = false) {
    clearTimeout(leaveTimer);
    submenu = id;
    if (focus) void tick().then(() => {
      if (submenu !== id) return;
      const panel = menuHost?.querySelector(".flyout");
      (panel?.querySelector<HTMLButtonElement>("button[aria-pressed=true]") ??
        panel?.querySelector<HTMLButtonElement>("button:enabled"))?.focus();
    });
  }
  function leaveSubmenu(event: PointerEvent, id: Submenu) {
    if (event.pointerType !== "mouse" || submenu !== id) return;
    clearTimeout(leaveTimer);
    // Allow diagonal travel into the panel. Keep a layout editor open while typing.
    leaveTimer = setTimeout(() => {
      if (submenu === id && !menuHost?.querySelector(".flyout:is(:hover,:focus-within), .flyout form")) submenu = null;
    }, 200);
  }
  function outsideMenu(event: Event) {
    if (!menuOpen || !menuHost) return;
    if (!event.composedPath().includes(menuHost)) {
      // Touch browsers hit-test again for the synthetic click. Keep the
      // icon surfaces inert through that click, including on Quick launch.
      if (event.target instanceof Element && event.target.closest(".launcher")) {
        if (event.type === "pointerdown") return;
        if (event.type === "click") {
          event.preventDefault();
          event.stopImmediatePropagation();
        }
      }
      menuOpen = false;
      submenu = null;
    } else if (event.type === "focusin" && event.target instanceof Element &&
      event.target.matches(":focus-visible") && !event.target.closest(".branch")) {
      // Tab left the branch. A tap must finish before the inline menu changes height.
      submenu = null;
    }
  }
  function choose(action?: () => void) {
    clearTimeout(leaveTimer);
    submenu = null;
    menuOpen = false;
    menuButton?.focus({ preventScroll: true });
    action?.();
  }
  function goTo(index: number, restore = false) {
    if (!strip || !width || strip.clientWidth !== Math.round(width)) return;
    const next = Math.max(0, Math.min(count - 1, index));
    if (!restore || next !== index) rememberPage(next);
    page = next;
    strip.scrollLeft = next * strip.getBoundingClientRect().width;
  }
  function scrolled() {
    // Ignore scroll events from the previous orientation until the grid
    // has reflowed. They can otherwise overwrite the visible app's index.
    if (!strip || !width || strip.clientWidth !== Math.round(width)) return;
    const next = Math.max(
      0,
      Math.min(count - 1, Math.round(strip.scrollLeft / strip.getBoundingClientRect().width))
    );
    if (next !== page) {
      rememberPage(next);
      page = next;
    }
  }
  // Keep the same app in view across rotation and when returning from an app.
  $effect(() => {
    if (!width || !area || !library.ready) return;
    const key = library.reveal;
    const target = key ? cards.findIndex((t) => t.key === key) : -1;
    if (target >= 0) {
      library.launcherFrame = "";
      library.launcherOffset = target;
      library.launcherWidget = "";
      library.reveal = "";
    }
    const framePage = library.launcherFrame ? packed.findIndex((p) => p.frame === library.launcherFrame) : -1;
    if (framePage >= 0) {
      goTo(framePage, true);
      return;
    }
    const widgetPage = library.launcherWidget
      ? packed.findIndex((p) => p.widgets.some((w) => w.id === library.launcherWidget))
      : -1;
    const index =
      widgetPage >= 0
        ? widgetPage
        : library.launcherOffset < 0
          ? 0
          : packed.findIndex((p) => p.apps.includes(cards[library.launcherOffset]));
    goTo(index < 0 ? packed.length - 1 : index, index >= 0);
    library.launcherFrame = packed[index]?.frame ?? "";
  });
  // Keep native horizontal swipes and zoom. Coalesce vertical trackpad
  // momentum into one page turn, but allow an immediate change of direction.
  let wheelAt = -Infinity, wheelDistance = 0, wheelTurned = false;
  function pageWheel(e: WheelEvent) {
    if (isMobile() || count < 2 || drag || opened || menuOpen || dialog?.open || e.defaultPrevented ||
        e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || Math.abs(e.deltaY) <= Math.abs(e.deltaX) ||
        !(e.target instanceof Element) || e.target.closest("input,textarea,select,dialog,[contenteditable]")) return;
    const direction = Math.sign(e.deltaY);
    if (e.timeStamp - wheelAt > 160 || Math.sign(wheelDistance) !== direction) {
      wheelDistance = 0;
      wheelTurned = false;
    }
    wheelAt = e.timeStamp;
    // A tall frame or widget should scroll to its own edge first.
    for (let el: Element | null = e.target; el && el !== e.currentTarget; el = el.parentElement) {
      if (el.scrollHeight > el.clientHeight + 1 && /^(auto|scroll)$/.test(getComputedStyle(el).overflowY) &&
          (direction < 0 ? el.scrollTop > 0 : el.scrollTop + el.clientHeight < el.scrollHeight - 1)) {
        wheelDistance = direction;
        wheelTurned = true;
        return;
      }
    }
    e.preventDefault();
    if (wheelTurned) return;
    wheelDistance += e.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? e.deltaY : direction * 32;
    if (Math.abs(wheelDistance) < 32) return;
    wheelTurned = true;
    goTo(page + direction);
  }
  function pageKey(e: KeyboardEvent) {
    if (e.key === "Escape" && previewing) {
      dialog?.close();
      return;
    }
    if ((e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) && itemMenu(e)) return;
    if (
      e.key === "Escape" &&
      (arranging || pending) &&
      !opened &&
      !(e.target instanceof Element && e.target.closest("dialog"))
    ) {
      if (moving || pending) cancelMove();
      else setArranging(false);
      return;
    }
    if (menuOpen && submenu && (e.key === "Escape" ||
      (e.key === "ArrowLeft" && !(e.target instanceof HTMLInputElement)))) {
      e.preventDefault();
      menuHost?.querySelector<HTMLButtonElement>(".branch > button[aria-expanded=true]")?.focus({ preventScroll: true });
      submenu = null;
      return;
    }
    if (menuOpen && e.key === "Escape") {
      choose();
      return;
    }
    if (
      count < 2 ||
      dialog?.open ||
      !strip ||
      !(e.target instanceof Element) ||
      e.target.closest("select,input,textarea") ||
      !e.target.closest(".page-controls,.pages")
    )
      return;
    const delta = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!delta || e.altKey || e.metaKey || e.ctrlKey) return;
    e.preventDefault();
    const tile = e.target.closest(".tile,.spot,.widget-move");
    goTo(page + delta);
    if (tile)
      void tick().then(() =>
        strip
          ?.querySelectorAll<HTMLElement>(".grid")
          [page]?.querySelector<HTMLButtonElement>(pending ? ".spot" : ".tile, .widget-move, article button")
          ?.focus({ preventScroll: true })
      );
  }
  const edge = $derived.by(() => {
    if (!drag || !strip || opened || count < 2) return 0;
    const r = strip.getBoundingClientRect();
    if (drag.y < r.top || drag.y > r.bottom) return 0;
    return drag.x < r.left + 22 && page > 0 ? -1 : drag.x > r.right - 22 && page < count - 1 ? 1 : 0;
  });
  $effect(() => {
    if (!edge) return;
    const next = page + edge;
    const timer = setTimeout(() => goTo(next), 550);
    return () => clearTimeout(timer);
  });

  $effect(() => {
    if (!drag || opened || edge || !packed[page]?.frame) return;
    const grid = strip?.querySelector<HTMLElement>(".frame:not([inert])");
    if (!grid) return;
    const box = grid.getBoundingClientRect();
    const step = drag.y < box.top + 36 ? -9 : drag.y > box.bottom - 36 ? 9 : 0;
    if (!step || drag.y < box.top || drag.y > box.bottom) return;
    const timer = setInterval(() => grid.scrollBy(0, step), 24);
    return () => clearInterval(timer);
  });

  const custom = $derived(library.customBackground);
  let arranging = $state(false),
    notice = $state("");
  const contents = $derived(folder?.items ?? []);
  const selected = $derived((opened ? contents : cards).find((t) => t.key === moving));
  const active = $derived(!opened && (arranging || !!drag || !!pending));
  const movingCard = $derived(drag ? cards.find((c) => c.key === drag?.key) ?? byKey.get(drag.key) : selected);
  const dropTarget = $derived(drag?.over && cards.find((c) => c.key === drag?.over));
  const grouping = $derived(!!dropTarget && !drag?.side && free.some(t => t.key === drag?.key));
  const shortcutTarget = $derived(
    drag?.over.startsWith("dock:") ? byKey.get(library.shortcuts[Number(drag.over.slice(5))]) : undefined
  );
  const hint = $derived.by(() => {
    if (busy) return "Saving…";
    if (placing) {
      if (edge) return "Hold to turn the page";
      return drag ? "Drop to place" : "Tap a spot or turn page";
    }
    if (shortcutTarget) return (drag && library.shortcuts.includes(drag.key) ? "Swap with " : "Replace ") + shortcutTarget.title;
    if (edge) return "Hold to turn the page";
    if (grouping && dropTarget)
      return "group" in dropTarget ? "Add to " + dropTarget.title : "Group with " + dropTarget.title;
    if (drag?.side && dropTarget) return "Move " + drag.side + " " + dropTarget.title;
    if (drag && library.shortcuts.includes(drag.key)) return "Drag to Home or a shortcut";
    if (targetCell) return "Drop to place";
    if (movingCard) {
      if ("group" in movingCard) return "Choose a new spot";
      return drag ? "Drop to move or pin" : "Tap a spot or shortcut";
    }
    if (library.automatic) return "Choose Manual to move icons";
    return "Drag or tap an icon";
  });

  function pin(index: number, key: string) {
    const tile = byKey.get(key);
    if (!tile || busy) return;
    void update(() => library.pin(index, key), tile.title + " pinned");
  }
  function setArranging(on: boolean) {
    moving = notice = error = "";
    cancelMove();
    arranging = on;
  }
  async function update(change: () => Promise<void>, message: string) {
    if (busy) return;
    busy = true;
    error = moving = notice = "";
    try {
      await change();
      notice = message;
    } catch (err) {
      error = String(err);
    } finally {
      busy = false;
    }
  }
  function move(from: string, to: string, side?: Side) {
    const entries = opened ? contents : ordered;
    const source = entries.find((t) => t.key === from);
    if (!source || from === to || library.automatic) {
      moving = notice = "";
      return;
    }
    const keys = entries.map((t) => t.key);
    if (!keys.includes(to)) return;
    void update(
      () => library.move(keys, from, to, !!opened, current ? current.members.map(key => ({key})) : naturalCards, side),
      source.title + " moved"
    );
  }
  function openShare(key: string, details = false) {
    const entry = byKey.get(key)?.sharing;
    if (!entry || !canShare || busy || (!entry.kind && !mayShare(entry.record))) return;
    if (opened) dialog?.close();
    if (arranging) setArranging(false);
    shareApp(entry.record.app.id, !!entry.kind && (details || !mayShare(entry.record)));
  }
  function heldApp(key: string, source: HTMLElement) {
    const tile = byKey.get(key);
    if (!tile?.sharing || !canShare || busy) return;
    setArranging(false);
    void homeActions.show(source, tile.title, tile.icon, tileActions(tile));
  }
  function activate(card: Tile | Folder) {
    if (menuOpen || pending || drag || editing || naming) return;
    if (arranging) {
      if (busy || library.automatic) return;
      if (selected) move(selected.key, card.key);
      else {
        notice = "";
        moving = card.key;
      }
    } else if ("group" in card) open(card.group);
    else {
      if (opened) dialog?.close();
      card.run();
    }
  }
  function startArranging() {
    moving = notice = error = "";
    arranging = true;
  }
  let previewing = false;
  let hoverTimer: ReturnType<typeof setTimeout> | undefined;
  function cancelHover() {
    clearTimeout(hoverTimer);
    hoverTimer = undefined;
  }
  onDestroy(cancelHover);
  function hoverFolder(e: PointerEvent, group: AppGroup) {
    if (e.pointerType !== "mouse" || e.buttons || hoverTimer || opened || active || menuOpen || busy ||
        !matchMedia("(any-hover: hover)").matches) return;
    const tile = e.currentTarget as HTMLElement;
    hoverTimer = setTimeout(() => {
      cancelHover();
      if (tile.querySelector(".tile-face:hover") && !opened && !active && !menuOpen && !busy &&
          !document.querySelector("dialog[open]") && !document.activeElement?.matches("input,textarea,[contenteditable]"))
        open(group, true);
    }, 350);
  }
  function leaveFolder() {
    cancelHover();
    if (!previewing) return;
    hoverTimer = setTimeout(() => {
      cancelHover();
      if (previewing && !dialog?.matches(":hover")) dialog?.close();
    }, 140);
  }
  function pinFolder() {
    cancelHover();
    if (!previewing || !dialog) return;
    previewing = false;
    // An intentional interaction gets normal dialog focus and dismissal.
    dialog.open = false;
    dialog.showModal();
  }
  function open(group: AppGroup, preview = false) {
    cancelHover();
    error = "";
    editing = false;
    opened = group.id;
    if (previewing && !preview) return pinFolder();
    previewing = preview;
    // Hover must not steal keyboard focus or make the rest of Home inert.
    if (preview && dialog) dialog.open = true;
    else dialog?.showModal();
  }
  const expanded = $derived(!!opened && !editing && !naming);
  const folderSize = $derived(contents.length);
  $effect(() => {
    if (!expanded || !dialog || !strip) return;
    const icon = strip.querySelector<HTMLElement>(`[data-folder="${CSS.escape(opened)}"] .folder`);
    if (!icon || !folderSize) {
      dialog.close();
      return;
    }
    return positionFolder(dialog, strip, icon, folderSize, previewing);
  });
  async function edit(group?: AppGroup, members?: string[]) {
    original = group;
    name = group?.name ?? "New group";
    selection = members ?? group?.members.slice() ?? [];
    editing = true;
    error = "";
    dialog?.showModal();
    await tick();
    input?.select();
  }
  async function save(group: AppGroup | undefined, title: string, members: string[]) {
    if (busy) return;
    busy = true;
    error = "";
    try {
      await library.saveGroup(group, title, members);
      dialog?.close();
    } catch (err) {
      error = String(err);
    } finally {
      busy = false;
    }
  }
  function place(from: string, cell: Cell, displaced?: string) {
    const target = packed[cell.page] ?? (cell.page === packed.length ? extra : undefined);
    if (!target || !from || library.automatic) return;
    const dest = { ...cell, page: Math.max(0, target.normal) };
    void update(async () => {
      await library.place(from, dest, target.frame, naturalCards, displaced);
      library.reveal = from;
    }, "Moved");
  }
  async function makeFolder(to: string, from: string) {
    let title = "Folder";
    for (let i = 2; library.groups.some(g => g.name === title); i++) title = "Folder " + i;
    await update(async () => {
      const id = await library.saveGroup(undefined, title, [to, from], naturalCards);
      const created = library.groups.find(g => g.id === id);
      if (!created) return;
      library.reveal = id;
      setArranging(false);
      open(created);
      name = created.name;
      naming = true;
    }, "");
    await tick();
    if (naming) input?.select();
  }
  function outsideFolder(key: string) {
    const group = current;
    if (!group || folder?.local || !group.members.includes(key)) return;
    void update(async () => {
      await library.saveGroup(group, group.name, group.members.filter(k => k !== key), naturalCards);
      library.reveal = key;
      dialog?.close();
    }, "Moved to Home");
  }
  function drop(from: string, to: string, side?: Side) {
    if (from.startsWith("widget:")) {
      const widget = board?.pins.find((w) => "widget:" + w.id === from);
      const cell = dropCell(to);
      if (widget && cell) void put(widget, cell);
      return;
    }
    if (arranging && to.startsWith("dock:")) return pin(Number(to.slice(5)), from);
    if (library.automatic) return;
    const cell = dropCell(to);
    if (cell) return place(from, cell);
    const destination = ordered.find(t => t.key === to);
    if (!destination) return;
    const shortcut = library.shortcuts.includes(from);
    if (shortcut || side) {
      const i = packed.findIndex(p => p.slots.has(destination));
      const target = packed[i];
      const slot = target?.slots.get(destination);
      if (slot === undefined) return;
      const at = (n: number) => ({ page: i, row: Math.floor(n / layout.columns), column: n % layout.columns });
      // Prefer an actual gap beside a deliberately spaced icon. A rank
      // change alone could put the dragged app on a different page.
      if (side) {
        const neighbor = slot + (side === "before" ? -1 : 1);
        if (neighbor >= 0 && neighbor < target.rows * layout.columns &&
            !target.occupied.has(neighbor) && ![...target.slots.values()].includes(neighbor))
          return place(from, at(neighbor));
      }
      if (shortcut) return place(from, at(slot), to);
    }
    if (side || !free.some(t => t.key === from)) return move(from, to, side);
    if ("group" in destination) {
      const group = destination.group;
      void save(group, group.name, [...group.members, from]);
    } else void makeFolder(to, from);
  }
  function dismiss() {
    if (dialog?.open) return;
    cancelHover();
    previewing = false;
    if (arranging) setArranging(false);
    opened = "";
    editing = false;
    naming = false;
    original = undefined;
    selection = [];
    error = "";
  }
</script>

<svelte:window onkeydown={pageKey} onpointerdown={outsideMenu} onclickcapture={outsideMenu} onfocusin={outsideMenu} />
{#snippet branch(id: Submenu, label: string, title: string, disabled: boolean, children: Snippet)}
  <div class="branch" role="group" aria-label={id === "apps" ? "App actions" : "Layout actions"}
    onpointerenter={e => {
      if (!disabled && e.pointerType === "mouse" && !menuHost?.querySelector(".flyout form")) showSubmenu(id);
    }}
    onpointerleave={e => leaveSubmenu(e, id)}>
    <button class="btn small" {disabled} {title} aria-expanded={submenu === id}
      onkeydown={e => {
        if (e.key === "ArrowRight") { e.preventDefault(); showSubmenu(id, true); }
      }}
      onclick={e => {
        const mouse = e instanceof PointerEvent ? e.pointerType === "mouse" : matchMedia("(hover: hover)").matches;
        if (submenu === id && e.detail && !mouse) submenu = null;
        else showSubmenu(id, !e.detail);
      }}>
      <Icon name={id} size={18} />{label} <span class="chevron"><Icon name="next" size={15}/></span>
    </button>
    {#if submenu === id}
      <div class="flyout" class:layouts={id === "layouts"}>
        <div class="panel">{@render children()}</div>
      </div>
    {/if}
  </div>
{/snippet}
<SyncPage bind:this={sync} {library} layouts={() => { menuOpen = true; showSubmenu("layouts", true); }} />
<AppBackground bind:this={background} {library} {fleet} trigger={false} />
<HomeLibrary bind:this={appLibrary} {library} {tiles} {fleet} {shareApp} {editApp} open={show} />
<HomeActions bind:this={homeActions} />
<div class="canvas" class:custom role="region" aria-label="Home workspace" bind:contentRect={area} oncontextmenu={backgroundMenu} onwheel={pageWheel}
  data-home-moving={arranging || !!drag || !!pending ? "" : undefined}>
  <div
    class="launcher"
    class:arranging={arranging && !opened && !placing}
    use:appDrag={{
      enabled: (key) => !menuOpen && !dialog?.open && !pending && library.ready && !busy &&
        (!key || (key.startsWith("widget:") ? arranging : !arranging || !library.automatic || library.shortcuts.includes(key))),
      editing: () => arranging,
      arrange: startArranging,
      held: heldApp,
      wallpaper: () => { if (arranging && !pending && !busy) setArranging(false); },
      paint: (v) => (drag = v),
      drop,
    }}
  >
    <div class="head" class:active data-pull-refresh>
      <h1>Home</h1>
      <div class="actions home-actions" role="group" aria-label="Home actions" inert={active || menuOpen}>
        {@render actions?.(wide)}
      </div>
      {#if !active}
        <div class="more" bind:this={menuHost}>
          <button
            bind:this={menuButton}
            class="btn menu-toggle"
            aria-label="Launcher menu"
            title="Manage apps, arrange Home or switch layouts"
            aria-expanded={menuOpen}
            onclick={() => { anchor = null; submenu = null; menuOpen = !menuOpen; }}
          >
            <Icon name={menuOpen ? "close" : "menu"} size={21} />
          </button>
          {#if menuOpen}
            <div class="tools" bind:this={menuPanel} class:opens-right={opensRight}
              class:layoutsOpen={submenu === "layouts"} role="group" aria-label="Launcher controls">
              {#snippet appActions()}
                <button class="btn small" title="Open an app file or paste an invitation to review and install it"
                  onclick={() => choose(() => show("Install app"))}>
                  <Icon name="download" size={18} />Install app
                </button>
                <button class="btn small" title="Start from a template or turn a website, program or service into an app"
                  onclick={() => choose(() => show("Create app"))}>
                  <Icon name="add" size={18} />Create app
                </button>
                <button class="btn small" disabled={!canShare} title="Choose an app to send in Chat and review what the recipient gets"
                  onclick={() => choose(() => show("Share app"))}>
                  <Icon name="sharing" size={18} />Share app
                </button>
                {#if tiles.some(tile => tile.sharing)}
                  <button class="btn small" disabled={!canShare} title="Review connections for your apps"
                    onclick={() => choose(overview)}>
                    <Icon name="users" size={18} />App sharing
                  </button>
                {/if}
                <button class="btn small" title="Open any app or restore an icon to Home"
                  onclick={() => choose(() => app.openTask("library"))}>
                  <Icon name="apps" size={18} />App Library
                </button>
              {/snippet}
              {@render branch("apps", "Apps", "Install, create or share an app", false, appActions)}
              <hr />
              {@render arrangeButton()}
              <button class="btn small" disabled={!library.ready || !free.length || busy}
                title={!free.length ? "Leave an app outside groups and Quick launch to create a group" : "Create a folder on Home"}
                onclick={() => choose(() => edit())}>
                <Icon name="newFolder" size={18} />New group
              </button>
              {#if board}
                <button class="btn small" title="Pin a widget to see updates or use shortcuts on Home"
                  disabled={!library.ready || busy} onclick={() => choose(addWidget)}>
                  <Icon name="add" size={18} />Add widget
                </button>
              {/if}
              <button class="btn small" title="Change the background for every device using this layout"
                disabled={!library.ready} onclick={() => choose(() => background.open())}>
                <Icon name="picture" size={18} />Background
              </button>
              <hr />
              {#snippet layoutActions()}
                <SavedLayouts {library} dismiss={() => choose()}
                  editBackground={id => choose(() => background.open(id))} />
              {/snippet}
              {@render branch("layouts", "Layouts", "Switch layouts, save this one or manage saved layouts", !library.ready || busy, layoutActions)}
            </div>
          {/if}
        </div>
      {/if}
      {#if active}
        {#if placing}
          <div class="move-title">
            <Icon name="transfer" size={20} />
            <strong>{widgetName(placing)} · {placing.size === "small" ? "Small" : "Large"}</strong>
            {#if !drag}
              <button class="btn small" aria-label="Cancel move" onclick={cancelMove}>Cancel</button>
            {/if}
          </div>
        {:else if movingCard}
          <div class="move-title">
            {#if "group" in movingCard}<Icon name="newFolder" size={22} />
            {:else}<AppIcon id={movingCard.icon} size={30} />{/if}
            <strong>{movingCard.title}</strong>
            {#if !drag}
              <button class="btn small" aria-label="Cancel move" onclick={() => (moving = "")}>Cancel</button>
            {/if}
          </div>
        {:else}
          {@render orderBar()}
        {/if}
      {/if}
    </div>
    <div
      class="widgets"
      hidden={shortScreen && !showOnShortScreen}
      bind:offsetHeight={toolbarHeight}
      inert={active || menuOpen}
    >
      {@render utilities?.(wide)}
      {@render board?.results()}
    </div>
    {#if error && !dialog?.open}<p role="alert">{error}</p>{/if}
    {#if library.error}<p role="alert">{library.error}</p>
    {:else if !library.ready}<p role="status">Loading apps…</p>{/if}
    <!-- A click behind the menu only dismisses it, even over an app. -->
    <div
      class="pages"
      inert={menuOpen}
      style:--page-rows={rows}
      class:compact={appHeight < 550}
      class:landscape
      style:--art-scale={artScale}
      role="region"
      aria-label="App pages"
      bind:this={strip}
      bind:clientWidth={width}
      bind:clientHeight={stripHeight}
      style:--frame-row={frameRow + "px"}
      onscroll={scrolled}
    >
      {#each pages as items, i}
        <div
          class="grid"
          style:--columns={layout.columns}
          style:--rows={items.rows}
          class:frame={!!items.frame}
          onscroll={updateScrollCue}
          class:placing={!!placing}
          role="group"
          aria-label={"Page " + (i + 1) + " of " + count + (items.frame ? ", scrollable frame" : "")}
          inert={i !== page}
        >
          {#if board}
            {#each items.widgets as widget (widget.id)}
              <div
                class="widget"
                data-home-widget={widget.id}
                aria-keyshortcuts="Shift+F10"
                class:lifted={placing?.id === widget.id}
                style:grid-column={widget.column + 1 + " / span " + widget.width}
                style:grid-row={widget.row + 1 + " / span " + widget.height}
                data-size={widget.size}
              >
                <div class="widget-content" inert={active}>
                  {@render board.render(widget, widget.height === 1)}
                </div>
                <!-- Long press must keep its original touch target mounted until touchend. -->
                {#if arranging && !pending}
                  <button
                    class="widget-move"
                    aria-label={"Move " + widgetName(widget) + " widget"}
                    data-app={"widget:" + widget.id}
                    disabled={busy}
                    onclick={() => startPlacement(widget)}
                  >
                    <span><Icon name="transfer" size={15} /> Move</span>
                  </button>
                  <button
                    class="widget-edit"
                    aria-label={"Edit " + widgetName(widget) + " widget"}
                    title="Edit widget"
                    disabled={busy}
                    onclick={() => editWidget(widget)}
                  >
                    <Icon name="edit" size={17} />
                  </button>
                {/if}
              </div>
            {/each}
          {/if}
          {@render icons(items.apps, items.slots)}
          {#if !cards.length && !items.widgets.length && !active && library.hidden.size}
            <button class="btn library-link" onclick={() => app.openTask("library")}>App Library</button>
          {/if}
          {#if positioning && i === page}
            {@const occupied = new Set([...items.occupied, ...items.slots.values()])}
            {#each positions as pos, index}
              {#if !occupied.has(index)}
                {@const key = "cell:" + i + ":" + pos.row + ":" + pos.column}
                <button
                  class="empty-slot"
                  class:over={drag?.over === key}
                  data-drop={key}
                  style:grid-column={pos.column + 1}
                  style:grid-row={pos.row + 1}
                  aria-label={"Move to row " + (pos.row + 1) + ", column " + (pos.column + 1)}
                  onclick={() => place(moving, { page: i, ...pos })}
                ></button>
              {/if}
            {/each}
          {/if}
          {#if placing && i === page}
            {@const w = placing}
            <div class="targets" role="group" aria-label="Choose widget position">
              {#each positions as pos}
                {@const cell = { page: i, ...pos }}
                <button
                  class="spot"
                  data-drop={"cell:" + i + ":" + pos.row + ":" + pos.column}
                  aria-label={"Place at row " + (pos.row + 1) + ", column " + (pos.column + 1)}
                  onpointerenter={() => (hover = cell)}
                  onpointerleave={() => (hover = null)}
                  onfocus={() => (hover = cell)}
                  onblur={() => (hover = null)}
                  onclick={() => put(w, cell)}
                >
                  <Icon name="add" size={18} />
                </button>
              {/each}
              {#if preview && preview.page === i}
                <div
                  class="footprint"
                  style:grid-column={preview.column + 1 + " / span " + preview.width}
                  style:grid-row={preview.row + 1 + " / span " + preview.height}
                ></div>
              {/if}
            </div>
          {/if}
        </div>
      {/each}
    </div>
    <div class="pager">
      {#if shortScreen && !active}
        <button
          class="btn widgets-toggle"
          aria-label="Search"
          title="Search"
          aria-expanded={showOnShortScreen}
          onclick={async () => {
            showOnShortScreen = !showOnShortScreen;
            await tick();
            if (showOnShortScreen) strip?.closest(".launcher")?.scrollIntoView({ block: "start" });
          }}
        >
          <Icon name="search" size={16} />
        </button>
      {/if}
      <div class="page-controls" class:guidance={active} role="group" aria-label="Change app page">
        <button class="previous" aria-label="Previous page" disabled={page === 0} onclick={() => goTo(page - 1)}
          ><Icon name="next" size={16} /></button
        >
        {#if active}
          <div class="hint" role="status" aria-atomic="true">
            <span>
              {#if count > 1}{page + 1}/{positioning && page < packed.length ? packed.length : count} ·
              {/if}{placing
                ? page === packed.length
                  ? "New page"
                  : "Place widget"
                : page === packed.length
                  ? "New page"
                  : movingCard
                    ? "Move"
                    : notice || (library.automatic ? "Auto A–Z" : "Arrange apps")}</span
            >
            <strong>{hint}</strong>
          </div>
        {:else if count <= Math.min(7, Math.floor((width - 172) / 20)) || count === 1}
          {#each pages as _, i}
            <button
              class="dot"
              aria-current={i === page ? "page" : undefined}
              aria-label={"Go to page " + (i + 1)}
              onclick={() => goTo(i)}
            ></button>
          {/each}
        {:else}
          <span>{page + 1} / {count}</span>
        {/if}
        <button
          aria-label="Next page"
          title={(placing || positioning) && page === packed.length - 1 ? "New page" : undefined}
          disabled={page === count - 1}
          onclick={() => goTo(page + 1)}><Icon name="next" size={16} /></button
        >
      </div>
      {#if packed[page]?.frame && !active}
        <button class="frame-cue" class:moreBelow
          aria-label={moreBelow?"Scroll down for more apps":overflow?"Top of page":"Page sync settings"}
          onclick={overflow?scrollFrame:syncCurrentPage}>
          {#if moreBelow}More ↓{:else if overflow}Top ↑{:else}Frame{/if}
        </button>
      {/if}
    </div>
    <QuickLaunch
      bind:this={quickLaunch}
      blocked={menuOpen || !!placing || (!!drag && !arranging)}
      {tiles}
      {library}
      editing={arranging && !opened}
      {pin}
      {busy}
      selected={movingCard && !opened && arranging ? movingCard.key : ""}
      over={drag?.over ?? ""}
    />
  </div>
</div>

{#snippet arrangeButton()}
  <button
    class="btn small"
    title={opened ? "Reorder the apps in this group" : "Move apps, groups and widgets or change your Quick launch shortcuts"}
    aria-label="Arrange"
    disabled={!library.ready || busy}
    onclick={() => (opened ? setArranging(true) : choose(() => setArranging(true)))}
  >
    <Icon name="transfer" size={16} /><span>Arrange</span>
  </button>
{/snippet}

{#snippet orderBar()}
  <div class="order">
    <div class="actions">
      <div class="modes" role="group" aria-label="App order">
        {#each [false, true] as automatic}
          <button
            class="btn small"
            aria-pressed={automatic === library.automatic}
            disabled={busy}
            onclick={() => {
              if (automatic !== library.automatic) void update(() => library.setAutomatic(automatic), "");
            }}
          >
            {automatic ? "Auto A–Z" : "Manual"}
          </button>
        {/each}
      </div>
      {#if board && !opened}<button
          class="btn small"
          title="Add widget"
          aria-label="Add widget"
          disabled={busy}
          onclick={addWidget}><Icon name="add" size={17} /></button
        >{/if}
      <button class="btn primary small" disabled={busy} onclick={() => setArranging(false)}>Done</button>
    </div>
    {#if opened}
      <p role="status">
        {#if library.automatic}Switch to Manual to move apps.
        {:else if notice}{notice}
        {:else if selected}Choose a new spot for <strong>{selected.title}</strong> or tap it again to cancel.
        {:else}Drag to move, or tap two icons to reorder.{/if}
      </p>
    {/if}
  </div>
{/snippet}

{#snippet folderItem(item: Tile, size: number)}
  {@const job = activities.get(item.key)}
  <span class="mini-art">
    <AppIcon id={item.icon} {size}/>
    {#if job}<IconProgress {job}/>{/if}
  </span>
{/snippet}

{#snippet folderArt(card: Folder)}
  {@const many = card.items.length >= 8}
  {@const corner = card.items.length >= 5 && !many}
  <span class="folder" class:many>
    {#each card.items.slice(0, corner ? 3 : 9) as item}
      {@render folderItem(item, many ? 14 : 21)}
    {/each}
    {#if corner}
      <span class="folder-corner">
        {#each card.items.slice(3) as item}
          {@render folderItem(item, 10)}
        {/each}
      </span>
    {/if}
  </span>
{/snippet}

{#snippet icons(items: (Tile | Folder)[], slots: Map<Tile | Folder, number>)}
  {#each items as card (card.key)}
    {@const local = "group" in card && card.local}
    {@const pending = !("group" in card) && !byKey.has(card.key)}
    {@const job = "group" in card
      ? card.items.map(item => activities.get(item.key)).find(Boolean)
      : activities.get(card.key)}
    {@const slot = slots.get(card)!}
    <button
      class="tile"
      style:grid-column={slot % layout.columns + 1}
      style:grid-row={Math.floor(slot / layout.columns) + 1}
      class:over={drag?.over === card.key && !drag.side}
      class:combine={drag?.over === card.key && grouping}
      class:before={drag?.over === card.key && drag.side === "before"}
      class:after={drag?.over === card.key && drag.side === "after"}
      class:held={drag?.key === card.key}
      aria-label={"group" in card ? card.title + " group" : card.title}
      aria-haspopup={"group" in card ? "dialog" : undefined}
      aria-expanded={"group" in card ? opened === card.key : undefined}
      data-folder={"group" in card ? card.key : undefined}
      onpointermove={"group" in card ? e => hoverFolder(e, card.group) : undefined}
      onpointerleave={"group" in card ? leaveFolder : undefined}
      onpointerdown={"group" in card ? cancelHover : undefined}
      aria-busy={job ? true : undefined}
      aria-describedby={"app-detail-" + card.key}
      data-app={local || pending ? undefined : card.key}
      inert={!!placing}
      disabled={pending || (arranging && !opened && (local || library.automatic || busy))}
      aria-pressed={arranging && !opened && !library.automatic ? selected?.key === card.key : undefined}
      data-drop={local || pending ? undefined : card.key}
      onclick={() => activate(card)}
      aria-keyshortcuts={local || pending ? undefined : "Shift+F10"}
      title={job ? card.title + " · " + activityLabel(job) : "sharing" in card && !active ? card.sharing?.caption || undefined : undefined}
    >
      <span class="tile-face">
        <span class="art">
          {#if "group" in card}
            {@render folderArt(card)}
            {#if job}<span class="group-progress"><IconProgress {job}/></span>{/if}
          {:else}
            <AppIcon id={card.icon} size={58} />
            {#if job}<IconProgress {job}/>
            {:else if card.bundle}<DownloadBadge bundle={card.bundle}/>{/if}
            {#if card.sharing?.kind}
              <AppBadge kind={card.sharing.kind} caption={card.sharing.caption} corner />
            {/if}
          {/if}
          {#if card.badge}
            {#if card.key==="security"}<b class="alert-dot" aria-label="Needs attention"></b>
            {:else}<b>{card.badge}</b>{/if}
          {/if}
        </span>
        <strong>{#if job && !("group" in card)}
          <span class="full-name">{card.title}</span><span class="short-phase">{compactLabel(job)}</span>
        {:else}{card.title}{/if}</strong>
        <small id={"app-detail-" + card.key}>{job ? activityLabel(job) : card.detail}</small>
      </span>
    </button>
    {#if arranging && !opened && !local && !pending && !placing && !moving && !drag}
      <button
        class="minus"
        style:grid-column={slot % layout.columns + 1}
        style:grid-row={Math.floor(slot / layout.columns) + 1}
        disabled={busy}
        aria-label={"group" in card ? "Ungroup " + card.title : "Remove " + card.title + " from Home"}
        onclick={() => appLibrary.show(card)}
      ><span aria-hidden="true">−</span></button>
    {/if}
  {/each}
{/snippet}

{#snippet ghost()}
  {#if drag}
    {@const tile = byKey.get(drag.key) ?? cards.find((t) => t.key === drag?.key)}
    <div class="ghost" style:left={drag.x + "px"} style:top={drag.y + "px"}>
      {#if dragging}<span class="widget-ghost"><Icon name="transfer" size={23} />{widgetName(dragging)}</span>
      {:else if tile}{#if "group" in tile}{@render folderArt(tile)}{:else}<AppIcon
            id={tile.icon}
            size={64}
          />{/if}{/if}
    </div>
  {/if}
{/snippet}
{#if !opened}{@render ghost()}{/if}

<dialog bind:this={dialog} aria-labelledby="group-title" onclose={dismiss} closedby="any"
  class:expanded onpointerenter={cancelHover} onpointerleave={leaveFolder} onpointerdown={pinFolder}
  onfocusin={pinFolder}>
  <div class="head">
    {#if naming && current}
      <form class="rename" onsubmit={e => {
        e.preventDefault();
        if (current && validGroupName(name)) void save(current, name, current.members);
      }}>
        <input id="group-title" type="text" aria-label="Group name" bind:this={input} bind:value={name} maxlength="40" required />
        <button class="btn primary small" disabled={busy || !validGroupName(name)}>Done</button>
      </form>
    {:else}
      <h2 id="group-title" title={expanded ? current?.name : undefined}>
        {editing ? (original ? "Edit group" : "New group") : (current?.name ?? "App group")}
      </h2>
    {/if}
    <div class="actions">
      {#if current && !folder?.local && !editing && !arranging && !naming}{@render arrangeButton()}<button
          class="btn small" aria-label="Edit" title="Edit group"
          onclick={() => edit(current)}><Icon name="edit" size={16} /></button
        >{/if}
      <button class="btn small close" aria-label="Close group" onclick={() => dialog?.close()}>×</button>
    </div>
  </div>
  {#if editing}
    <form
      onsubmit={(e) => {
        e.preventDefault();
        if (validGroupName(name) && selection.length) void save(original, name, selection);
      }}
    >
      <input
        type="text"
        aria-label="Group name"
        bind:this={input}
        bind:value={name}
        maxlength="40"
        placeholder="Group name"
        required
      />
      <p>
        {original
          ? "Uncheck an app to move it out."
          : "Choose one or more apps. You can add more later."}
        {fleet ? "Groups sync with this fleet." : "Groups stay on this device."}
      </p>
      <div class="options">
        {#each unpinned.filter((t) => !grouped.has(t.key) || original?.members.includes(t.key)) as t (t.key)}
          <label
            ><AppIcon id={t.icon} size={32} /><span>{t.title}</span><input
              type="checkbox"
              bind:group={selection}
              value={t.key}
            /></label
          >
        {/each}
      </div>
      {#if original}<p>
          Ungroup keeps every app and its data.
        </p>{/if}
      <div class="buttons">
        {#if original}<button
            type="button"
            class="btn"
            disabled={busy}
            onclick={() => original && save(original, original.name, [])}>Ungroup</button
          >{/if}
        <button class="btn primary" disabled={busy || !validGroupName(name) || !selection.length}
          >{original ? "Save" : "Create group"}</button
        >
      </div>
    </form>
  {:else if current}
    {#if folder?.local}<p>Saved on this device. Choose an app to review its connections or remove the shortcut.</p>{/if}
    {#if arranging && !drag}{@render orderBar()}{/if}
    <div
      class="grid inside"
      class:arranging
      class:pair={contents.length === 2}
      use:appDrag={{
        enabled: () => !folder?.local && !naming && !busy && !library.automatic && library.ready,
        editing: () => arranging,
        arrange: startArranging,
        held: heldApp,
        paint: v => drag = v,
        drop: (from, to) => to === "outside" ? outsideFolder(from) : move(from, to)
      }}
    >
      {#each contents as tile (tile.key)}
        {@const job = activities.get(tile.key)}
        <button
          class="tile"
          class:over={drag?.over === tile.key}
          class:held={drag?.key === tile.key}
          data-app={tile.key}
          data-drop={tile.key}
          disabled={naming || (arranging && (library.automatic || busy))}
          aria-pressed={arranging && !library.automatic ? selected?.key === tile.key : undefined}
          aria-label={job ? tile.title + ", " + activityLabel(job) : tile.title}
          aria-busy={job ? true : undefined}
          title={job && tile.title + " · " + activityLabel(job)}
          onclick={() => activate(tile)}
          aria-keyshortcuts={folder?.local ? undefined : "Shift+F10"}
          oncontextmenu={itemMenu}
        >
          <span class="tile-face">
            <span class="art"
              ><AppIcon id={tile.icon} size={52} />{#if job}<IconProgress {job}/>
              {:else if tile.bundle}<DownloadBadge bundle={tile.bundle}/>{/if}
              {#if tile.badge}<b>{tile.badge}</b>{/if}
              {#if tile.sharing?.kind}
                <AppBadge kind={tile.sharing.kind} caption={tile.sharing.caption} corner size={22} />
              {/if}</span
            ><strong class:working={!!job}>{tile.title}</strong>
            {#if job}<span class="job-label">{activityLabel(job)}</span>{/if}
          </span>
        </button>
      {/each}
    </div>
    {#if arranging && !drag && !folder?.local && !library.automatic}
      {#if selected}
        <button class="btn small" disabled={busy} onclick={() => outsideFolder(moving)}>Move to Home</button>
      {:else}
        <p>Drag an app outside this folder to move it to Home.</p>
      {/if}
    {/if}
    {@render ghost()}
  {:else if opened}<p>This group is no longer available.</p>{/if}
  {#if error}<p role="alert">{error}</p>{/if}
</dialog>

<style>
  @media (min-height: 580px) {
    .order {
      position: sticky;
      top: 0.4rem;
      z-index: 2;
      box-shadow: 0 3px 12px #0002;
    }
    .tile[aria-pressed] {
      scroll-margin-top: 10rem;
    }
  }
  .order {
    background: var(--surface);
    color: var(--ink);
    text-shadow: none;
    border-radius: 1rem;
    border: 1px solid var(--line-strong);
    padding: 0.8rem;
    margin: 0 0 1rem;
  }
  .order .actions {
    justify-content: space-between;
    gap: 0.35rem;
  }
  .modes {
    display: flex;
    padding: 3px;
    border-radius: 2rem;
    background: var(--bg);
  }
  .modes button {
    background: none;
    border-color: transparent;
    box-shadow: none;
    padding-inline: 0.75em;
  }
  .modes button[aria-pressed="true"] {
    background: var(--accent-soft);
    color: var(--accent-ink);
  }
  .order p,
  .custom .order p {
    color: var(--ink-soft);
    text-shadow: none;
    font-size: 0.9rem;
    margin: 0.6rem 0 0;
    overflow-wrap: anywhere;
  }
  .arranging .tile[data-app],
  .widget-move {
    cursor: grab;
    touch-action: none;
  }
  .library-link {
    grid-area: 1 / 1 / -1 / -1;
    place-self: center;
  }
  .minus {
    place-self: center;
    position: relative;
    translate: -25px -49px;
    width: 34px;
    height: 34px;
    display: grid;
    place-items: center;
    background: none;
    border: 0;
    padding: 0;
    border-radius: 50%;
    z-index: 1;
  }
  .minus span {
    display: grid;
    place-items: center;
    width: 22px;
    height: 22px;
    font: 700 19px/1 system-ui;
    border-radius: 50%;
    color: #171820;
    background: #f1f1f4ed;
    box-shadow: 0 1px 4px #0004;
  }
  .minus:hover span { background: white; }
  .tile.before, .tile.after {
    position: relative;
  }
  .tile.before::before, .tile.after::after {
    content: "";
    position: absolute;
    inset-block: 14%;
    width: 4px;
    border-radius: 8px;
    background: var(--accent-ink);
    box-shadow: 0 0 0 1px var(--surface);
  }
  .tile.before::before { left: 0; }
  .tile.after::after { right: 0; }
  .tile.combine .art {
    scale: 1.08;
    border-radius: 24%;
    box-shadow: 0 0 0 6px color-mix(in srgb, var(--accent-ink) 25%, transparent);
  }
  .empty-slot {
    background: none;
    border: none;
    padding: 0;
    display: grid;
    place-items: center;
    cursor: crosshair;
  }
  .empty-slot::before {
    content: "";
    width: min(58px, 85%);
    aspect-ratio: 1;
    translate: 0 -22px;
    border-radius: 24%;
    border: 1px dashed color-mix(in srgb, currentColor 38%, transparent);
  }
  .empty-slot:is(.over, :focus-visible, :hover)::before {
    background: var(--accent-soft);
    border: 2px solid var(--accent-ink);
  }
  @media (prefers-reduced-motion: no-preference) {
    .arranging .grid:not([inert]) .tile[data-app]:enabled:not(.held,.over) .art,
    .inside.arranging .tile:enabled:not(.held,.over) .art,
    .arranging :global(.dock.editing button:not(.over,.held) .image) {
      animation: jiggle 145ms ease-in-out var(--phase, 0ms) infinite alternate;
    }
    .arranging :global(button:nth-child(2n)) { --phase: -115ms; }
    .arranging :global(button:nth-child(3n)) { --phase: -70ms; }
    .arranging .tile[data-app] .art,
    .arranging :global(.dock.editing button .image) {
      transition: scale 140ms;
    }
  }
  @keyframes jiggle {
    from { rotate: -1.8deg; }
    to { rotate: 1.8deg; }
  }
  .tile[aria-pressed="true"] .tile-face,
  .tile.over .tile-face {
    outline: 2px solid var(--accent-ink);
    background: var(--accent-soft);
  }
  .tile:disabled {
    opacity: 1;
    cursor: default;
  }
  /* Measure the available content box independently of the page count.
     The workspace can still scroll for larger text or arrangement controls. */
  .canvas {
    container: launcher / size;
    height: 100%;
    padding-bottom: env(safe-area-inset-bottom, 0px);
    position: relative;
    isolation: isolate;
  }
  .launcher {
    position: relative;
    display: flex;
    flex-direction: column;
    height: 100%;
    max-width: 82em;
    margin: auto;
    padding: clamp(12px, 2cqh, 28px) clamp(1em, 4cqw, 2.6em);
  }
  .head,
  .actions,
  .buttons {
    display: flex;
    align-items: center;
    gap: 0.7em;
    flex-wrap: wrap;
  }
  .head {
    position: relative;
    min-height: 44px;
    justify-content: space-between;
    margin-bottom: 0.75em;
  }
  /* The original controls keep their dimensions while editing. The
     overlay uses exactly that space, so targets stay under the finger. */
  .head.active > h1,
  .head.active > .home-actions {
    visibility: hidden;
  }
  .head .order,
  .move-title {
    position: absolute;
    inset: 0;
    min-height: 40px;
    padding: 0 3px;
    margin: 0;
    border-radius: 2rem;
    background: var(--surface);
    color: var(--ink);
    text-shadow: none;
    border: 1px solid var(--line-strong);
    box-shadow: var(--shadow-sm);
  }
  .move-title,
  .head .order .actions {
    display: flex;
    align-items: center;
    gap: 0.45em;
    flex-wrap: nowrap;
  }
  .move-title {
    padding-left: 6px;
  }
  .move-title strong {
    flex: 1;
    white-space: nowrap;
    text-overflow: ellipsis;
    overflow: hidden;
  }
  .head .order .actions {
    height: 100%;
  }
  .head .modes {
    padding: 0;
    background: none;
  }
  .head .order button,
  .move-title button {
    height: 36px;
    padding-block: 0;
  }
  .head h2 {
    flex: 1;
    min-width: 4em;
    overflow-wrap: anywhere;
  }
  .buttons {
    justify-content: space-between;
    margin-top: 1rem;
  }
  .buttons .primary {
    margin-left: auto;
  }
  h1,
  h2 {
    margin: 0;
    letter-spacing: -0.035em;
  }
  h1 {
    font-size: 1.95em;
  }
  h2 {
    font-size: 1.42em;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 1em 0.35em;
  }
  /* Keep the entire cell available for taps and drops. The visual state
     follows the content even when the grid stretches a row to fill space. */
  .tile {
    display: flex;
    flex-direction: column;
    align-items: center;
    background: none;
    border: none;
    padding: 0;
    color: var(--ink);
    min-width: 0;
    font: inherit;
    overflow-wrap: anywhere;
    user-select: none;
    -webkit-user-select: none;
    -webkit-touch-callout: none;
    touch-action: manipulation;
  }
  .tile-face {
    display: flex;
    flex-direction: column;
    align-items: center;
    flex: 1 0 auto;
    width: 100%;
    border-radius: 1em;
    padding: 1.15em 0.35em;
    gap: 0.25em;
  }
  .tile strong {
    font-size: 1.08em;
  }
  .short-phase { display:none; white-space:nowrap; }
  .pages.compact .full-name { display:none; }
  .pages.compact .short-phase { display:inline; }
  @container app-cell (height < 132px) {
    .full-name { display:none; }
    .short-phase { display:inline; }
  }
  .tile:focus-visible {
    outline: none;
  }
  .tile:focus-visible .tile-face {
    outline: 2px solid var(--accent-ink);
    outline-offset: 1px;
  }
  @media (hover: hover) {
    .tile:enabled:hover:where(:not([aria-pressed="true"], .over)) .tile-face {
      background: var(--tile-hover, var(--surface-2));
    }
  }
  .options label:hover {
    background: var(--surface-2);
  }
  .tile.held {
    opacity: 0.4;
  }
  .folder {
    display: grid;
    box-sizing: border-box;
    padding: 6px;
    gap: 2px;
    align-content: start;
    justify-content: center;
    grid-template-columns: repeat(2, 21px);
    height: 58px;
    width: 58px;
    border-radius: 24%;
    background: linear-gradient(145deg, #b5c4ff50, #b0a7ce35);
    box-shadow:
      inset 0 1px 1px #fff4,
      inset 0 -1px 2px #0003,
      0 3px 8px #09062130;
  }
  .folder.many {
    grid-template-columns: repeat(3, 14px);
  }
  .folder-corner {
    display: grid;
    grid-template-columns: repeat(2, 10px);
    gap: 1px;
    align-content: start;
  }
  .folder :global(svg) {
    pointer-events: none;
  }
  .mini-art { display:flex; position:relative; }
  .group-progress {
    position:absolute; width:25px; height:25px; right:-6px; bottom:-5px;
    border-radius:50%; background:var(--surface); overflow:hidden; pointer-events:none;
  }
  .ghost {
    position: fixed;
    transform: translate(-50%, -74%) rotate(5deg);
    filter: drop-shadow(0 6px 12px #0009);
    pointer-events: none;
    z-index: 55;
  }
  .art {
    position: relative;
    display: flex;
    margin-bottom: 0.65em;
  }
  .art b {
    position: absolute;
    top: -0.45em;
    right: -0.6em;
    min-width: 1.8em;
    border-radius: 1em;
    padding: 0.28em 0.4em;
    background: #bf1466;
    color: white;
    font-size: 0.92em;
    border: 2px solid var(--bg);
  }
  .pages {
    display: flex;
    flex: 1 0 0;
    min-height: calc(104px * var(--page-rows) + 8px);
    overflow-x: auto;
    overscroll-behavior-x: contain;
    scroll-snap-type: x mandatory;
    scrollbar-width: none;
    margin-inline: -0.25rem;
  }
  .pages::-webkit-scrollbar {
    display: none;
  }
  .pages .grid {
    -webkit-touch-callout: none;
    user-select: none;
    flex: 0 0 100%;
    box-sizing: border-box;
    scroll-snap-align: start;
    scroll-snap-stop: always;
    position: relative;
    grid-template-columns: repeat(var(--columns), minmax(0, 1fr));
    grid-template-rows: repeat(var(--rows), minmax(0, 1fr));
    row-gap: 4px;
    align-content: start;
    padding: 0.25rem;
    min-width: 0;
  }

  .pages .tile {
    container: app-cell / size;
    justify-content: center;
  }
  .pages .tile-face {
    flex: 0 1 auto;
    padding: 0.6em 0.4em;
    width: fit-content;
    max-width: 100%;
  }
  .tile-face small {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    overflow: hidden;
  }
  @container app-cell (height < 145px) {
    .tile-face small {
      -webkit-line-clamp: 1;
      line-clamp: 1;
    }
  }
  @container app-cell (height < 132px) {
    .tile-face small {
      display: none;
    }
  }
  @container app-cell (height < 116px) {
    .pages .tile-face {
      padding-block: 4px;
    }
  }
  .widget {
    position: relative;
    min-height: 0;
    min-width: 0;
    margin: 3px;
    color: var(--ink);
    text-shadow: none;
    isolation: isolate;
  }
  .widget-content {
    position: absolute;
    inset: 0;
  }
  .widget-move,
  .widget-edit,
  .widget-move span,
  .widget-ghost {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 0.4em;
    font: inherit;
    color: var(--ink);
    border: 1px solid var(--line-strong);
    background: var(--surface);
    border-radius: 2em;
    box-shadow: var(--shadow-sm);
  }
  .widget-move {
    position: absolute;
    inset: 0;
    width: 100%;
    border-radius: 1.3em;
    background: #10092159;
    border: 1px dashed var(--accent-ink);
    cursor: grab;
    user-select: none;
    -webkit-user-select: none;
    -webkit-touch-callout: none;
  }
  .widget-move span,
  .widget-ghost {
    padding: 0.45em 0.8em;
  }
  .widget-edit {
    position: absolute;
    top: -0.35em;
    right: -0.2em;
    width: 36px;
    height: 36px;
  }
  .widget-edit:hover,
  .widget-move:hover span {
    border-color: var(--accent);
    color: var(--accent-ink);
  }
  .widget-ghost {
    max-width: 12em;
    overflow: hidden;
    white-space: nowrap;
  }
  .placing > .tile,
  .placing > .widget {
    opacity: 0.48;
    pointer-events: none;
  }
  .placing .widget-move,
  .placing .widget-edit {
    opacity: 0;
  }
  .placing > .lifted {
    opacity: 0.15;
  }
  .targets {
    position: absolute;
    inset: 0;
    z-index: 1;
    display: grid;
    grid-template-columns: inherit;
    grid-template-rows: inherit;
    padding: inherit;
    gap: inherit;
  }
  .spot {
    grid-area: auto;
    min-width: 0;
    border: 1px dashed color-mix(in srgb, var(--ink) 55%, transparent);
    background: color-mix(in srgb, var(--surface) 35%, transparent);
    border-radius: 1em;
    color: var(--ink);
    padding: 0;
    margin: 2px;
    cursor: crosshair;
  }
  .custom .spot {
    color: white;
    border-color: #fffb;
    background: #0d071e55;
  }
  .spot :global(svg) {
    padding: 4px;
    width: 28px;
    height: 28px;
    border-radius: 50%;
    background: var(--surface);
    color: var(--ink);
  }
  .footprint {
    pointer-events: none;
    position: absolute;
    inset: 2px;
    border-radius: 1.1em;
    border: 2px solid var(--accent);
    background: color-mix(in srgb, var(--accent) 24%, transparent);
  }
  .pager {
    display: grid;
    grid-template-columns: 1fr auto 1fr;
    align-items: center;
    margin-top: 6px;
    min-height: 44px;
  }
  .more {
    position: relative;
    flex: none;
  }
  .widgets-toggle,
  .menu-toggle {
    width: 44px;
    height: 44px;
    padding: 0;
    justify-content: center;
  }
  .menu-toggle[aria-expanded="true"] {
    color: var(--accent-ink);
    border-color: var(--accent);
  }
  .tools {
    position: absolute;
    top: calc(100% + 6px);
    right: 0;
    z-index: 4;
    display: grid;
    padding: 5px;
    border-radius: 1rem;
    width: min(13rem, 94cqw);
    max-height: max(8rem, calc(100cqh - 6rem));
    overflow: auto;
    background: var(--surface);
    border: 1px solid var(--line-strong);
    box-shadow: var(--shadow-lg);
  }
  .art b.alert-dot { width:14px; min-width:14px; height:14px; padding:0; background:var(--accent); border:2px solid var(--surface); }
  .tools.layoutsOpen { width: min(20rem, 91cqw); }
  .branch, .panel {
    display: grid;
    min-width: 0;
  }
  .chevron {
    display: flex;
    margin-inline-start: auto;
  }
  .flyout {
    min-width: 0;
    margin: 3px 0 3px 1.25em;
    padding-left: 4px;
    border-left: 1px solid var(--line-strong);
  }
  .branch > button[aria-expanded="true"] .chevron {
    transform: rotate(90deg);
  }
  /* Home's menu is anchored at the right edge. Fly into the open space
     on the left, or expand in the scrollable menu on small screens. */
  @container launcher (width >= 31rem) and (height >= 30em) {
    .tools, .tools.layoutsOpen {
      width: 13rem;
      overflow: visible;
      max-height: none;
    }
    .flyout {
      position: absolute;
      top: -1px;
      right: 100%;
      width: calc(13rem + 6px);
      margin: 0;
      /* Keep the pointer inside the branch while crossing the gap. */
      padding: 0 6px 0 0;
      border: 0;
    }
    .flyout.layouts {
      display: grid;
      align-items: end;
      min-height: 100%;
      width: min(calc(20rem + 6px), calc(94cqw - 13rem));
      /* The blank area above a short list still belongs to Home. */
      pointer-events: none;
    }
    .flyout.layouts::after {
      content: "";
      position: absolute;
      inset: 0 0 0 auto;
      width: 6px;
      pointer-events: auto;
    }
    .panel {
      pointer-events: auto;
      max-height: var(--flyout-height, max(8rem, calc(100cqh - 6rem)));
      overflow: auto;
      padding: 5px;
      background: var(--surface);
      border: 1px solid var(--line-strong);
      border-radius: 1rem;
      box-shadow: var(--shadow-lg);
    }
    .branch > button[aria-expanded="true"] .chevron {
      transform: rotate(180deg);
    }
    .opens-right .flyout {
      left: 100%;
      right: auto;
      padding: 0 0 0 6px;
    }
    .opens-right .flyout.layouts::after { left: 0; right: auto; }
    .opens-right .branch > button[aria-expanded="true"] .chevron { transform: none; }
  }
  .tools button {
    background: none;
    color: var(--ink);
    font-size: 1em;
    border: 0;
    box-shadow: none;
    min-height: 44px;
    text-align: left;
    gap: 0.75em;
    padding: 0.65em 0.85em;
    border-radius: 0.75rem;
  }
  .tools button[aria-expanded="true"],
  .tools button:enabled:hover,
  .tools button:focus-visible {
    background: var(--surface-2);
    color: var(--accent-ink);
  }
  .page-controls {
    grid-column: 2;
    display: flex;
    align-items: center;
    justify-content: center;
    white-space: nowrap;
    border-radius: 2rem;
    padding: 0 0.25rem;
    color: var(--ink);
    background: var(--surface);
    font-size: 0.85rem;
  }
  .page-controls button {
    width: 40px;
    height: 40px;
    display: grid;
    place-items: center;
    background: none;
    border: 0;
    border-radius: 50%;
    cursor: pointer;
    color: inherit;
    padding: 0;
  }
  .page-controls.guidance {
    padding-inline: 0;
    grid-column: 1/-1;
    width: min(100%, 23rem);
    justify-self: center;
    height: 44px;
    border: 1px solid var(--line-strong);
    background: var(--surface);
    box-shadow: var(--shadow-sm);
  }
  .guidance button {
    flex: none;
  }
  .hint {
    flex: 1;
    min-width: 0;
    display: grid;
    text-align: center;
    gap: 2px;
    text-shadow: none;
    font-size: clamp(11px, 4.8cqw, 14px);
    line-height: 1.15;
  }
  .hint span,
  .hint strong {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .hint span {
    font-size: 0.92em;
    color: var(--accent-ink);
    font-weight: 650;
  }
  .page-controls button:disabled {
    opacity: 0.35;
    cursor: default;
  }
  .page-controls .previous {
    transform: rotate(180deg);
  }
  .page-controls .dot {
    width: 20px;
  }
  .dot::after {
    content: "";
    width: 7px;
    height: 7px;
    background: var(--ink-soft);
    opacity: 0.5;
    border-radius: 50%;
  }
  .dot[aria-current]::after {
    opacity: 1;
    background: var(--accent-ink);
    width: 10px;
    height: 10px;
  }
  .home-actions {
    flex: 1;
    min-width: 0;
    justify-content: flex-end;
    flex-wrap: nowrap;
    gap: 0.55rem;
  }
  .tools hr {
    width: calc(100% - 1.2em);
    margin: 0.3em auto;
    border: none;
    border-top: 1px solid var(--line);
  }
  small,
  p {
    display: block;
    color: var(--ink-soft);
    line-height: 1.45;
  }
  small {
    font-size: 0.93em;
  }
  .custom .launcher {
    color: white;
    text-shadow: 0 1px 4px #0009;
  }
  .custom .tile,
  .custom .tile small,
  .custom p {
    color: white;
    text-shadow: 0 1px 4px #000a;
  }
  .custom .tile {
    --tile-hover: #18152a70;
  }
  [role="alert"] {
    color: var(--warn);
  }
  dialog {
    margin: auto;
    max-height: 90dvh;
    width: min(32rem, 94vw);
    padding: 1.2rem;
    color: var(--ink);
    background: var(--surface);
    border: 1px solid var(--line-strong);
    border-radius: 1.35rem;
  }
  dialog::backdrop {
    background: #060514ac;
    backdrop-filter: blur(7px);
  }
  .inside {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    font-size: 0.83rem;
  }
  dialog.expanded {
    position: fixed;
    inset: var(--folder-y) auto auto var(--folder-x);
    z-index: 50;
    margin: 0;
    box-sizing: border-box;
    width: var(--folder-width);
    max-width: none;
    max-height: var(--folder-height);
    overflow: auto;
    overscroll-behavior: contain;
    scrollbar-width: thin;
    padding: 0 8px 8px;
    border-color: #ffffff35;
    /* A backdrop filter here would clip and displace the fixed drag preview. */
    background: linear-gradient(150deg, #9891ff13, transparent 75%), var(--surface);
    box-shadow: inset 0 1px 0 #ffffff13, 0 10px 32px #08071466, 0 2px 8px #08071430;
  }
  dialog.expanded::backdrop {
    background: transparent;
    backdrop-filter: none;
  }
  dialog.expanded[open]:not(:has(.order)) {
    display: flex;
    flex-direction: column;
  }
  .expanded .inside:not(.arranging) {
    overflow-y: auto;
    overscroll-behavior: contain;
    scrollbar-width: thin;
  }
  .expanded .head {
    min-height: 48px;
    margin: 0 0 0 6px;
    gap: 4px;
    flex-wrap: nowrap;
  }
  .expanded h2 {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 1rem;
    margin: 0;
  }
  .expanded .head .actions {
    flex-wrap: nowrap;
    gap: 3px;
  }
  .expanded .head .btn {
    width: 32px;
    height: 32px;
    padding: 0;
    justify-content: center;
  }
  .expanded .head .btn span { display: none; }
  .expanded .inside {
    grid-template-columns: repeat(var(--folder-columns), minmax(0, 1fr));
    gap: 0;
  }
  .expanded .tile-face {
    box-sizing: border-box;
    padding: 6px 2px 0;
    gap: 6px;
    min-height: 98px;
  }
  .expanded .art { margin: 0; }
  .expanded .tile strong.working { -webkit-line-clamp:1; line-clamp:1; }
  .expanded .job-label {
    color:var(--ink-soft); font-size:.78em; line-height:1.15; margin-top:-4px;
    overflow:hidden; white-space:nowrap; max-width:100%; text-overflow:ellipsis;
  }
  .expanded:global(.short-folder) .job-label { display:none; }
  .expanded .tile strong {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    overflow: hidden;
    line-height: 1.2;
    font-size: 1em;
  }
  dialog.expanded:global(.short-folder) { padding-bottom: 2px; }
  .expanded:global(.short-folder) .head { min-height: 38px; }
  .expanded:global(.short-folder) .tile-face { min-height: 68px; gap: 3px; padding-top: 2px; }
  .expanded:global(.short-folder) .art { zoom: 0.8; }
  .expanded:global(.short-folder) .tile strong { -webkit-line-clamp: 1; line-clamp: 1; }
  dialog:not(.expanded) .inside.pair {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  @media (max-width: 445px) {
    dialog:not(.expanded) .inside { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  }
  .close {
    font-size: 1.2rem;
    height: 2.05rem;
    width: 2.05rem;
    padding: 0;
    justify-content: center;
  }
  dialog h2 {
    font-size: 1.3rem;
  }
  .rename {
    display: flex;
    flex: 1;
    align-items: center;
    min-width: 0;
    gap: 0.5rem;
  }
  .rename input { min-width: 0; }
  dialog p {
    font-size: 0.9rem;
  }
  input[type="text"] {
    width: 100%;
    font: inherit;
    font-size: 1rem;
    padding: 0.7rem;
    background: var(--bg);
    border: 1px solid var(--line-strong);
    border-radius: 0.75rem;
    color: inherit;
  }
  .options {
    max-height: 41dvh;
    overflow: auto;
    border-radius: 0.9rem;
    background: var(--bg);
  }
  .options label {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    padding: 0.55rem 0.8rem;
    cursor: pointer;
    border-bottom: 1px solid var(--line);
  }
  .options label span {
    flex: 1;
    overflow-wrap: anywhere;
  }
  .options input {
    accent-color: var(--accent);
    width: 1.1rem;
    height: 1.1rem;
  }
  @container launcher (width < 500px) or (height < 550px) {
    .launcher {
      --gutter: clamp(4px, 2cqh, 10px);
      padding: var(--gutter) clamp(8px, 3.5cqw, 16px);
    }
    .launcher .order button {
      padding: 4px 7px;
      font-size: clamp(12px, 4.9cqw, 1em);
      min-height: 36px;
    }
    .launcher .head {
      flex-wrap: nowrap;
      margin-bottom: min(8px, var(--gutter));
      gap: 8px;
    }
    h1 {
      font-size: clamp(20px, 14cqw - 14px, 1.95em);
    }
  }
  .pages.compact .grid {
    gap: 0 4px;
  }
  .pages.compact .tile small {
    display: none;
  }
  .pages.compact .tile-face {
    padding: 6px 0.25em;
  }

  @container launcher (width < 500px) or (height < 550px) {
    .full-name { display:none; }
    .short-phase { display:inline; }
    .pages .grid {
      grid-template-rows: repeat(var(--rows), minmax(104px, 1fr));
      min-height: 0;
      max-height: calc(158px * var(--rows));
      gap: 0 4px;
      padding-block: 4px;
    }
    .pager {
      margin-top: 2px;
    }
    .tile-face {
      padding: 0.85em 0.25em;
    }
    .tile small {
      display: none;
    }
    .pages .tile strong {
      max-width: 100%;
      text-wrap: balance;
      font-size: 0.92em;
      line-height: 1.2;
    }
    /* Give labels the cell width before breaking a word. The grid already
       supplies a gap between columns. Keep wrapping for custom app names. */
    @container app-cell (width < 96px) {
      .pages .tile strong {
        letter-spacing: -0.018em;
      }
    }
    .pages .tile {
      justify-content: flex-start;
    }
    .minus {
      align-self: start;
      translate: -24px -5px;
    }
    .empty-slot::before {
      align-self: start;
      translate: 0 6px;
    }
    .pages .tile-face {
      flex: none;
      width: fit-content;
      min-width: min(100%, 78px);
      max-width: 100%;
      padding: 6px 1px;
      gap: 6px;
    }
    .pages .art {
      margin-bottom: 0;
    }
    .art {
      margin-bottom: 0.35em;
    }
  }
  @container launcher (width < 256px) {
    .page-controls button:not(.dot) {
      width: 34px;
    }
    .page-controls {
      font-size: 0.72rem;
    }
  }
  @container launcher (height < 350px) {
    .launcher .head {
      margin: 0;
    }
    .pages .tile-face {
      padding-block: 2px;
    }
    .pages .grid {
      padding-block: 0;
    }
  }
  /* Keep the measured strip independent of its row count on rotation. */
  .pages.landscape {
    min-height: 112px;
  }
  .pages.landscape .grid {
    grid-template-rows: repeat(var(--rows), minmax(0, 1fr));
    padding-block: 4px;
  }
  @container app-cell (height < 104px) {
    .pages.landscape .tile-face {
      padding-block: 3px;
      gap: 3px;
    }
    .pages.landscape .tile strong {
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .pages.landscape .art {
      zoom: var(--art-scale);
    }
  }
  .pages.landscape .empty-slot::before {
    zoom: var(--art-scale);
  }
  .pages .grid.frame {
    min-height: 0;
    overflow-y: auto;
    overflow-x: hidden;
    overscroll-behavior-y: contain;
    scrollbar-width: thin;
    scrollbar-color: var(--accent) transparent;
    grid-template-rows: repeat(var(--rows), minmax(var(--frame-row), 1fr));
    border-radius: 1.3rem;
    box-shadow: inset 0 0 0 1px #ffffff24;
    background: #100c221c;
    gap: 0 4px;
  }
  .frame .targets {
    min-height: calc(var(--rows) * var(--frame-row) + 8px);
  }
  .frame-cue {
    grid-column: 3;
    justify-self: end;
    background: var(--surface);
    border: 1px solid var(--line-strong);
    color: var(--ink);
    border-radius: 1.5rem;
    font-weight: 700;
    font-size: 0.8rem;
    padding: 0.65em 0.75em;
    cursor: pointer;
  }
  .frame-cue.moreBelow {
    color: var(--accent-ink);
  }
  @container launcher (width < 335px) {
    .pager:has(.frame-cue) .page-controls button:not(.dot) {
      width: 30px;
    }
    .frame-cue {
      padding-inline: 0.55em;
    }
  }
</style>

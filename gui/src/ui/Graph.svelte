<script lang="ts">
  import { onAmsRefresh } from "../window-refresh";
  import Icon from "./tasks/Icon.svelte";
  import ClaimDiscovery from "./tasks/ClaimDiscovery.svelte";
  import NodeDrawer from "./NodeDrawer.svelte";
  import FleetChoices from "./FleetChoices.svelte";
  import FleetSetup from "./tasks/FleetSetup.svelte";
  import { nearbyDirectory, type Candidate } from "../nearby-directory";
  import { PUBLIC_VENUE_ID } from "../venues";
  import { useSupportNumber } from "../support-number.svelte";
  import { formatConnectNumber } from "../connect-number";
  import FleetOption from "./settings/FleetOption.svelte";
  import { tick } from "svelte";
  import { controlForDevice, type FleetRole } from "../fleet-controls";
  import { createControls } from "../managed-controls.svelte";
  import FleetGear from "./FleetGear.svelte";
  import { canonicalNodeId, localGraphNodes } from "../device-presence";
  import { MediaQuery, SvelteMap, SvelteSet } from "svelte/reactivity";
  import { actionLabels } from "../device-map";
  import { deviceActions } from "../device-actions";
  import DeviceMenus, { cicon } from "./DeviceMenus.svelte";
  import { appearance, deviceArt, importAppearance } from "../device-appearance.svelte";
  import { systemLabel } from "../device-map";
  import FleetCards from "./FleetCards.svelte";
  import { deviceBands, fleetColor, fleetGrid, gridMargin as GRID_MARGIN } from "../fleet-grid";
  import { deviceMeshes, filterMeshes, meshArrangement, type MeshRegion } from "../device-mesh-filter";
  import MeshFootprints from "./MeshFootprints.svelte";
  import MeshRegionHeader from "./MeshRegionHeader.svelte";
  import DeviceMeshFilter from "./DeviceMeshFilter.svelte";
  import FleetSection from "./FleetSection.svelte";
  import FleetBand from "./FleetBand.svelte";
  import DevicePicker from "./DevicePicker.svelte";
  import DeviceCardFace from "./DeviceCardFace.svelte";
  import { compareFleetDevices, fleetGroupForDevice, graphFleetDevices, groupFleetRows, type FleetGroup } from "../fleet-groups";
  import { app } from "../store.svelte";
  import { performancePreferences } from "../performance-settings.svelte";
  import { isMobile } from "../tauri";
  import { displayName, mediaColor, deviceTotals, isAppNode, MEDIA, type MediaKind } from "../types";
  import type { MeshNode } from "../types";
  import KvmPowerTooltip from "./KvmPowerTooltip.svelte";
  import { instantTips } from "./instant-tips";

  // Phone/tablet shell: a finger drag only ever pans/scrolls the view — it
  // never marquees and never starts the drag-to-share gesture. Taps still
  // select (the device drawer opens from that). Everything below that touches
  // pointer behaviour is gated on this so desktop stays exactly as it was.
  const graphId = $props.id();
  const mobile = isMobile();
  const coarsePointer = new MediaQuery("(pointer: coarse)");
  const menuOnly = $derived(mobile || coarsePointer.current);
  let claimingOpen = $state(false);
  let nearbyNumber = $state("");
  let startingFleet = $state(false);

  // Viewport size tracked via ResizeObserver so the layout fits its container
  // (same approach as the MyOwnMesh NodeMap). We OBSERVE the outer canvas —
  // whose size is fixed by the surrounding flex layout and never depends on the
  // graph's own scroll content — so the observer can't feed back into itself.
  // (Observing the inner scroller instead lets a sub-pixel horizontal-scrollbar
  // toggle change the observed box and re-fire the observer inside its own
  // delivery: "ResizeObserver loop completed with undelivered notifications".)
  // We READ the scroll viewport's client box, though, so `width` is the space
  // actually available inside any reserved scrollbar gutter and the grid never
  // spills a stray horizontal scrollbar. Integers only (clientWidth/Height are
  // integers; floor guards against a fractional fallback) so the stage lands
  // exactly on the client width with no sub-pixel overflow.
  let width = $state(1000);
  let height = $state(700);
  let canvas = $state<HTMLDivElement | null>(null);

  onAmsRefresh(async () => {
    measureViewport();
    if (reviewUpdates) await app.loadLatestRelease(true);
  });
  function measureViewport() {
    // In list mode the scroll viewport is display:none, so its client box reads
    // 0 and would collapse the measurement to the floor — measure the canvas
    // itself there (it's always laid out). Graph views keep reading the
    // scroller so `width` accounts for any reserved scrollbar gutter.
    const box = isList ? canvas : (scroller ?? canvas);
    // Covered workspaces hide the graph without resetting its viewport.
    if (!box?.clientWidth || !box.clientHeight) return;
    width = Math.max(224, Math.floor(box.clientWidth));
    height = Math.max(320, Math.floor(box.clientHeight));
  }

  $effect(() => {
    if (!canvas) return;
    const ro = new ResizeObserver(() => measureViewport());
    ro.observe(canvas);
    measureViewport();
    return () => ro.disconnect();
  });

  const settings = $derived(performancePreferences.current);
  // The action buttons scale with the app font even at a smaller graph font.
  const cardScale = $derived(Math.max(1, settings.overallFontScale / 100,
    settings.overallFontScale * settings.graphFontScale / 10_000));
  type Placed = { node: MeshNode; x: number; y: number; top?: number; width?: number };
  const folded = new SvelteSet<string>();
  const expandedOffline = new SvelteSet<string>();
  const statusHeight = $derived(Math.ceil(30 * cardScale));

  // ---- what the graph draws ---------------------------------------------
  //
  // The graph is the WORKING SET, not the archive: every machine that's
  // reachable now or within the reconnect grace, plus your own devices
  // even when they're off. Keeping a recently disconnected card in the
  // layout lets its status change without moving its neighbors. Older
  // offline peers remain available in Settings → Devices and mesh rosters. Ownership reads the same roster-authoritative
  // `standing()` as everything else, so an evicted device doesn't cling to
  // the graph on a stale advert.
  type ViewMode = "grid" | "list" | "venn";
  // Remember the phone layout separately from the desktop default.
  const VIEW_STORE_KEY = mobile ? "allmystuff.graphView.mobile.v1" : "allmystuff.graphView.v1";
  let view = $state<ViewMode>(loadView());
  // A temporary view leaves the user's mesh filters, search and folds intact.
  const reviewUpdates = $derived(app.taskLocation.filter === "fleet-updates");
  const isVenn = $derived(!reviewUpdates && view === "venn");
  const local = $derived(app.meshRows.find(row => row.local));
  const discover = $derived(local?.on && app.backendConnected && app.isVenueActive(PUBLIC_VENUE_ID)
    && (!app.browserWorkspace || app.browserReceivingSupport.online));
  const mine = useSupportNumber(() => !!discover);
  let hints = $state.raw<Candidate[]>([]);
  $effect(() => {
    hints = [];
    return discover ? nearbyDirectory.subscribe(rows => hints = rows) : undefined;
  });
  const devices = $derived(localGraphNodes(graphFleetDevices(), local,
    discover ? hints.filter(h => h.number !== mine.raw).map(h => ({ ...h, label: formatConnectNumber(h.number) })) : [],
    id => app.isMe(id) || app.isFleetMember(id) || !!app.machineByAnyId(id)));
  const sortedDevices = $derived([...devices].sort(compareFleetDevices));
  const allFleets = $derived(groupFleetRows(sortedDevices, n => fleetGroupForDevice(n, devices)));
  const meshOptions = $derived(deviceMeshes(allFleets, app.meshRows, app.inFleet, fleetColor));
  let meshKeys = $state<string[]>([]);
  let exact = $state<string[]>([]);
  let highlight = $state("");
  let mapHeight = $state(540);
  const filter = $derived(filterMeshes(meshOptions, meshKeys, exact));
  const filtered = $derived(!reviewUpdates && filter.selected.length > 0);
  const graphNodes = $derived(filtered ? devices.filter(n => filter.includes(n.id)) : devices);

  function filterBy(keys: string[], region: string[] = []) {
    meshKeys = keys;
    exact = region;
    highlight = "";
    if (listScroll) listScroll.scrollTop = 0;
    if (scroller) scroller.scrollTop = 0;
  }
  // Discard a vanished mesh instead of silently reapplying a stale selection
  // if it later reappears. A filter is local to this Devices view.
  $effect(() => {
    if (filter.selected.length !== meshKeys.length) filterBy(filter.selected.map(m => m.key));
    else if (exact.length && !filter.region) exact = [];
  });
  $effect(() => {
    if (app.deviceStyles) for (const node of devices) importAppearance(node);
  });

  type DeviceFleet = FleetGroup<MeshNode>;
  const fleetGroups = $derived(!filtered ? allFleets : allFleets
    .map(group => ({ ...group, rows: group.rows.filter(n => filter.includes(n.id)) }))
    .filter(group => group.rows.length));
  const orderedDevices = $derived(filtered ? sortedDevices.filter(n => filter.includes(n.id)) : sortedDevices);
  // Venn can show every overlap without turning on any filter switches.
  const memberships = $derived(isVenn && !filtered
    ? filterMeshes(meshOptions, meshOptions.filter(m => m.devices.size).map(m => m.key))
    : filter);
  const diagram = $derived(meshArrangement(orderedDevices, memberships, !filtered));
  function focusRegion(part: MeshRegion) {
    filterBy(memberships.selected.map(m => m.key), filter.region ? [] : part.meshes.map(m => m.key));
  }
  const kvmHosts = $derived(new Set(graphNodes.flatMap(n =>
    app.isKvm(n) && n.kvm?.attachedTo ? [canonicalNodeId(n.kvm.attachedTo)] : [])));
  const hasKvm = (n: MeshNode) => kvmHosts.has(canonicalNodeId(app.isMe(n.id) ? app.localId : n.id));
  const isOnline = (n: MeshNode) => n.online;
  const attachedTo = (n: MeshNode) => app.isKvm(n) ? app.kvmTargetNode(n)?.id : undefined;

  // Remote roles label the roster. They never grant local fleet membership.
  const controls = createControls("devices", () => allFleets.map(g => ({
    key: g.key, ids: g.rows.filter(n => !n.localNumber).map(n => canonicalNodeId(n.id)),
  })));
  const managed = $derived(controls());
  function roleFor(node: MeshNode): FleetRole | undefined {
    const standing = app.standingOf(node);
    if (standing.inFleet) return standing.role ?? "member";
    return managed.get(fleetGroupForDevice(node, devices).key)?.roles.get(canonicalNodeId(node.id));
  }

  const nodeW = $derived(Math.max(136, Math.min(width - 56, Math.round(151 * cardScale))));
  const isList = $derived(reviewUpdates || view === "list");
  const nodeH = $derived(Math.ceil(104 * cardScale));

  function loadView(): ViewMode {
    try {
      const stored = localStorage.getItem(VIEW_STORE_KEY);
      if (stored === "grid" || stored === "list" || stored === "venn") return stored;
    } catch {
      /* Private browsing can disable storage. */
    }
    return mobile ? "list" : "grid";
  }

  async function setView(v: ViewMode) {
    highlight = "";
    view = v;
    zoom = 1;
    scrollLeft = 0;
    scrollTop = 0;
    try {
      localStorage.setItem(VIEW_STORE_KEY, v);
    } catch {
      /* private mode — the toggle just doesn't persist */
    }
    // Re-measure after the scroll gutter changes.
    await tick();
    measureViewport();
    if (scroller) {
      scroller.scrollLeft = 0;
      scroller.scrollTop = 0;
    }
    if (listScroll) listScroll.scrollTop = 0;
  }

  // Observe border boxes before graph zoom. Measurements only influence
  // positions and the fleet frame, never the observed card size.
  const cardHeights = new SvelteMap<string, number>();
  const cardObserver = new ResizeObserver(entries => {
    for (const entry of entries) {
      const card = entry.target as HTMLElement;
      const h = Math.ceil(entry.borderBoxSize?.[0]?.blockSize ?? card.offsetHeight);
      const key = card.dataset.nodeId;
      if (key && h > 0) cardHeights.set(key, h);
    }
  });

  function measureCard(card: HTMLElement, id: string) {
    $effect(() => {
      if (isList) return;
      cardObserver.observe(card, { box: "border-box" });
      return () => {
        cardObserver.unobserve(card);
        cardHeights.delete(id);
      };
    });
  }

  // Fold through the same grid as a manual collapse. Keep the measured cards
  // mounted under the headers so the source retains pointer capture and the
  // original layout is ready when the drag ends.
  let nodeDrag = $state<{ id: string; pointer: number; sx: number; sy: number; moved: boolean } | null>(null);
  const sharing = $derived(!!nodeDrag?.moved);
  const regionHead = $derived(Math.ceil(49 * cardScale));
  function gridFor(collapsed: ReadonlySet<string>, byMesh = false) {
    return fleetGrid(byMesh ? diagram.groups : fleetGroups, {
      width, cardWidth: byMesh ? Math.min(nodeW, Math.ceil(144 * cardScale)) : nodeW, minHeight: nodeH, heights: cardHeights,
      top: GRID_MARGIN, headerHeight: byMesh ? regionHead : Math.ceil(42 * cardScale),
      isOwner: byMesh ? undefined : n => roleFor(n) === "owner",
      regionRows: byMesh ? diagram.lines : undefined,
      attachedTo, collapsed, online: isOnline, hasKvm, expandedOffline, statusHeight,
    });
  }

  // Dragging keeps the actual cards mounted but always targets real fleets.
  const gridLayout = $derived(gridFor(folded, isVenn));
  const visibleGrid = $derived(sharing ? gridFor(new Set(fleetGroups.map(g => g.key))) : gridLayout);
  const layout = $derived(isList ? [] : gridLayout.placed);
  const sections = $derived(isList ? [] : visibleGrid.sections);

  // ---- list view --------------------------------------------------------
  //
  // The same fleet groups as the graph, rendered as responsive cards with a
  // search bar tucked against the top edge. Two things differ from the graph
  // grouping: every claimable device is lifted into a single "Ready to claim"
  // pseudo-fleet that always sits directly under Your Fleet (claiming is the
  // first thing you do with a new box, so it rides up top), and the search
  // narrows the rows while keeping every surviving device under its fleet.

  const CLAIMABLE_KEY = "claimable";

  let listQuery = $state("");
  let listScroll = $state<HTMLDivElement | null>(null);
  const listQueryNorm = $derived(reviewUpdates ? "" : listQuery.trim().toLowerCase());

  /** The searchable text for one device — its name(s), OS/CPU, and the meshes
   *  it's on — so a query matches what a person can actually see on the row. */
  function nodeHaystack(n: MeshNode): string {
    return [
      n.label,
      n.hostname,
      displayName(n),
      n.localNumber,
      n.summary?.os,
      n.summary?.cpu,
      ...(n.networks ?? []),
      ...meshOptions.filter(m => m.devices.has(n.id)).map(m => m.label),
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
  }

  // The list's fleet groups: the same grouping as the graph, but every
  // claimable device is hoisted into a single "Ready to claim" pseudo-fleet
  // that ranks right behind Your Fleet (claiming is the first thing you do with
  // a new box), ahead of the named fleets, with the unknowns last.
  const updates = $derived(sortedDevices.filter(n => app.fleetUpdateTarget(n)));
  const readyUpdates = $derived(updates.filter(n => n.online).length);
  const listGroups = $derived.by((): DeviceFleet[] =>
    groupFleetRows(
      reviewUpdates ? updates : orderedDevices,
      (n) =>
        app.standingOf(n).claimable
          ? { key: CLAIMABLE_KEY, label: "Ready to claim" }
          : fleetGroupForDevice(n, devices),
      (g) => (g.key === "mine" ? 0 : g.key === CLAIMABLE_KEY ? 1 : g.key === "unknown" ? 3 : 2),
    ),
  );

  // The groups after the search filter — still fully fleet-grouped: a group
  // whose *label* matches keeps all its devices (search "Alex" → all of Alex's
  // fleet), otherwise only the matching devices survive, and empty groups drop
  // out entirely. An empty query passes everything through untouched.
  const filteredListGroups = $derived.by((): DeviceFleet[] => {
    const q = listQueryNorm;
    if (!q) return listGroups;
    const out: DeviceFleet[] = [];
    for (const g of listGroups) {
      const labelHit = g.label.toLowerCase().includes(q);
      const nodes = labelHit ? g.rows : g.rows.filter((n) => nodeHaystack(n).includes(q));
      if (nodes.length > 0) out.push({ ...g, rows: nodes });
    }
    return out;
  });

  const listDiagram = $derived(meshArrangement(filteredListGroups.flatMap(g => g.rows), filter));
  const listPalette = $derived(new Map(allFleets.map((g, i) => [g.key, i])));
  const totals = $derived(deviceTotals(isList && listQueryNorm ? filteredListGroups.flatMap(g => g.rows) : graphNodes, app.backendConnected));
  // A search opens all matches without changing the user's folded fleets.
  const listClosed = $derived(reviewUpdates || listQueryNorm ? new SvelteSet<string>() : folded);

  const posOf = $derived.by(() => {
    const m = new Map<string, Placed>();
    for (const p of layout) m.set(p.node.id, p);
    return m;
  });

  // Edges: one per route, connecting the two nodes the capabilities live
  // on. Curved + coloured by media, with parallel routes fanned apart.
  // Endpoints resolve through the display fallback so a live terminal
  // session (whose endpoints aren't catalog capabilities) draws its wire.
  type Edge = { id: string; x1: number; y1: number; x2: number; y2: number; cx: number; cy: number; color: string; media: MediaKind };
  const edges = $derived.by((): Edge[] => {
    const pairCount = new Map<string, number>();
    const out: Edge[] = [];
    for (const r of app.catalog.routes) {
      const from = app.capabilityForDisplay(r.from);
      const to = app.capabilityForDisplay(r.to);
      if (!from || !to) continue;
      const a = posOf.get(from.node);
      const b = posOf.get(to.node);
      if (!a || !b || a === b) continue;
      const key = [from.node, to.node].sort().join("|");
      const idx = pairCount.get(key) ?? 0;
      pairCount.set(key, idx + 1);
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      // Perpendicular offset so multiple wires between the same pair fan.
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy) || 1;
      const off = (idx % 2 === 0 ? 1 : -1) * Math.ceil((idx + 1) / 2) * 26;
      out.push({
        id: r.id,
        x1: a.x,
        y1: a.y,
        x2: b.x,
        y2: b.y,
        cx: mx + (-dy / len) * off,
        cy: my + (dx / len) * off,
        color: mediaColor(r.media as MediaKind),
        media: r.media as MediaKind,
      });
    }
    return out;
  });

  // KVM tethers: one per attached KVM, drawn from the KVM to the machine it
  // physically controls (its advertised `kvm.attachedTo`). Not a media route —
  // there's nothing flowing to color or animate — just the physical wiring
  // made visible, so the graph reads "this KVM is plugged into that box".
  type Tether = { id: string; x1: number; y1: number; x2: number; y2: number };
  const kvmTethers = $derived.by((): Tether[] => {
    const out: Tether[] = [];
    for (const n of graphNodes) {
      if (!app.isKvm(n)) continue;
      const target = app.kvmTargetNode(n);
      if (!target) continue;
      const a = posOf.get(n.id);
      const b = posOf.get(target.id);
      if (!a || !b || a === b) continue;
      out.push({ id: `kvm-tether:${n.id}`, x1: a.x, y1: a.y, x2: b.x, y2: b.y });
    }
    return out;
  });

  // Virtual media is a real source-to-KVM relationship: the selected disk or
  // image is streamed by the source node and exposed by the KVM's USB gadget.
  // Keep that distinct from both ordinary app routes and the physical tether.
  const kvmMediaTethers = $derived.by((): Tether[] => {
    const out: Tether[] = [];
    for (const kvm of graphNodes) {
      const media = kvm.kvm?.virtualMedia;
      if (!media) continue;
      const source = app.machineByAnyId(media.source);
      if (!source) continue;
      const a = posOf.get(source.id);
      const b = posOf.get(kvm.id);
      if (!a || !b || a === b) continue;
      out.push({ id: `kvm-media:${kvm.id}:${media.source}`, x1: a.x, y1: a.y, x2: b.x, y2: b.y });
    }
    return out;
  });

  // A small label that follows the cursor along a connection wire, naming what
  // flows down it (1–2 words). Placed in canvas coordinates so it sits right
  // under the pointer — zero eye travel.
  let lineTip = $state<{ x: number; y: number; text: string } | null>(null);
  function onWireMove(e: PointerEvent, media: MediaKind) {
    const rect = canvas?.getBoundingClientRect();
    if (!rect) return;
    lineTip = { x: e.clientX - rect.left, y: e.clientY - rect.top, text: MEDIA[media].label };
  }
  function onWireLeave() {
    lineTip = null;
  }

  // ---- pan / zoom / select ------------------------------------------
  //
  // Matching every graph and design tool: right-drag pans, left-drag on empty
  // space marquee-selects, and a left-drag from a device onto a fleet opens
  // the share builder. A plain left-click still selects a single device.
  let zoom = $state(1);

  const MIN_ZOOM = 0.4;
  const MAX_ZOOM = 2.2;
  const clampZoom = (z: number) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z));

  // Grid view is navigated like a document — the wheel scrolls, and zoom is the
  // deliberate Ctrl/⌘ gesture. Native scrolling on a real scroll container does
  // the panning. Track the offset to keep selection in canvas coordinates.
  let scroller = $state<HTMLDivElement | null>(null);
  let scrollLeft = $state(0);
  let scrollTop = $state(0);
  let hovering = $state(false);
  function onScroll() {
    if (!scroller) return;
    scrollLeft = scroller.scrollLeft;
    scrollTop = scroller.scrollTop;
    if (sharing) updateDropTarget();
  }

  // Scroll the scaled grid and keep it centred at low zoom.
  const centreX = $derived(Math.max(0, (width - width * zoom) / 2));
  const stageW = $derived(Math.max(width, width * zoom));
  const stageH = $derived(isList ? 0 : visibleGrid.height * zoom);
  const offX = $derived(centreX - scrollLeft);
  const offY = $derived(-scrollTop);
  const layerTransformCss = $derived('translate(' + centreX + 'px, 0px) scale(' + zoom + ')');
  const layerTransformSvg = $derived('translate(' + centreX + ' 0) scale(' + zoom + ')');

  const clampScroll = (v: number, max: number) => Math.max(0, Math.min(v, Math.max(0, max)));

  /** Anchor zoom to the point under the pointer. */
  async function applyZoom(px: number, py: number, target: number) {
    const next = clampZoom(target);
    if (next === zoom) return;
    const sc = scroller;
    const prevLeft = sc?.scrollLeft ?? 0;
    const prevTop = sc?.scrollTop ?? 0;
    const prevCentre = Math.max(0, (width - width * zoom) / 2);
    // The content-space point under the cursor, before the zoom change.
    const cx = (px - prevCentre + prevLeft) / zoom;
    const cy = (py + prevTop) / zoom;
    zoom = next;
    await tick();
    if (sc) {
      const nextCentre = Math.max(0, (width - width * next) / 2);
      sc.scrollLeft = clampScroll(cx * next + nextCentre - px, sc.scrollWidth - sc.clientWidth);
      sc.scrollTop = clampScroll(cy * next - py, sc.scrollHeight - sc.clientHeight);
      onScroll();
    }
  }

  /** The zoombar's "reset" and Ctrl/⌘+0: back to 100% at the top-left/centre. */
  async function resetView() {
    zoom = 1;
    await tick();
    if (scroller) {
      scroller.scrollLeft = 0;
      scroller.scrollTop = 0;
      onScroll();
    }
  }

  $effect(() => {
    if (!reviewUpdates) return;
    const location = app.taskLocation;
    void tick().then(() => {
      if (location !== app.taskLocation || !listScroll) return;
      listScroll.scrollTop = 0;
      listScroll.querySelector<HTMLButtonElement>(".update-target:enabled")?.focus({ preventScroll: true });
    });
  });

  // "Show me this device" from a settings list: when the store bumps a focus
  // request, pan the camera so the node sits at the canvas centre (at the
  // current zoom), so the View buttons actually reveal the node rather than
  // just selecting it somewhere off-screen. Guarded by the request's seq so it
  // fires once per request — a plain counter, not $state, so updating it doesn't
  // re-run this effect.
  let lastFocusSeq = 0;
  $effect(() => {
    const req = app.focusRequest;
    if (!req || req.seq === lastFocusSeq) return;
    lastFocusSeq = req.seq;
    if (!filter.includes(req.id) && devices.some(n => n.id === req.id)) filterBy([]);
    const targetGroup = (isVenn || (isList && filtered) ? diagram.groups : isList ? listGroups : fleetGroups).find(g => g.rows.some(n => n.id === req.id));
    const target = targetGroup?.rows.find(n => n.id === req.id);
    if (target && targetGroup && !isOnline(target) && !hasKvm(target)) expandedOffline.add(targetGroup.key);
    if (isList) {
      // The list has no camera — scroll the device's row into view instead.
      // A cleared search could be hiding it, so drop the filter first, then
      // wait a tick for the row to mount before scrolling to it.
      if (listQueryNorm && !filteredListGroups.some((g) => g.rows.some((n) => n.id === req.id))) {
        listQuery = "";
      }
      if (targetGroup) listClosed.delete(targetGroup.key);
      void tick().then(() => {
        listScroll
          ?.querySelector(`.node[data-node-id="${CSS.escape(req.id)}"]`)
          ?.scrollIntoView({ block: "center", behavior: "smooth" });
      });
      return;
    }
    if (targetGroup) folded.delete(targetGroup.key);
    const p = layout.find((pl) => pl.node.id === req.id);
    if (!p) return;
    if (scroller) {
      // Scroll so the node lands in the middle of the viewport.
      scroller.scrollLeft = clampScroll(
        p.x * zoom + centreX - width / 2,
        scroller.scrollWidth - scroller.clientWidth,
      );
      scroller.scrollTop = clampScroll(
        p.y * zoom - height / 2,
        scroller.scrollHeight - scroller.clientHeight,
      );
      onScroll();
    }
  });

  // Ctrl/⌘ + '-' / '=' / '0' zoom the graph — but only while the pointer is over
  // it, so the shortcut never fights the rest of the app (or the webview's own
  // page zoom) when you're somewhere else. Anchored at the viewport centre.
  $effect(() => {
    function onKey(e: KeyboardEvent) {
      // The list scrolls, it doesn't scale — leave the zoom shortcut to the
      // graph views (mirrors the `isList` bail-out in `onWheel`).
      if (!hovering || isList || sharing || !(e.ctrlKey || e.metaKey) || e.altKey) return;
      if (e.key === "-" || e.key === "_") {
        e.preventDefault();
        void applyZoom(width / 2, height / 2, zoom / 1.2);
      } else if (e.key === "=" || e.key === "+") {
        e.preventDefault();
        void applyZoom(width / 2, height / 2, zoom * 1.2);
      } else if (e.key === "0") {
        e.preventDefault();
        void resetView();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  type Gesture =
    | { kind: "pan"; x: number; y: number; ox: number; oy: number }
    | { kind: "marquee"; x0: number; y0: number; x1: number; y1: number };
  let gesture = $state<Gesture | null>(null);
  const panning = $derived(gesture?.kind === "pan");

  // Multi-selection (the marquee's result). The single-click selection still
  // flows through app.selectedNodeId so the drawer always has one focused node;
  // these add the extra highlighted devices on top.
  let selectedIds = $state<Set<string>>(new Set());

  // Live marquee preview — the devices currently inside the box, recomputed as
  // it's dragged so the highlight tracks the rubber-band in real time. Folded
  // into the selected look while dragging, then committed on release.
  const marqueeHits = $derived.by((): Set<string> => {
    const set = new Set<string>();
    if (gesture?.kind !== "marquee") return set;
    const x1 = Math.min(gesture.x0, gesture.x1);
    const x2 = Math.max(gesture.x0, gesture.x1);
    const y1 = Math.min(gesture.y0, gesture.y1);
    const y2 = Math.max(gesture.y0, gesture.y1);
    if (x2 - x1 < 4 && y2 - y1 < 4) return set;
    for (const p of layout) {
      const sx = p.x * zoom + offX;
      const sy = p.y * zoom + offY;
      if (sx >= x1 && sx <= x2 && sy >= y1 && sy <= y2) set.add(p.node.id);
    }
    return set;
  });

  function isSelected(id: string): boolean {
    return app.selectedNodeId === id || selectedIds.has(id) || marqueeHits.has(id);
  }

  let dragOverSection = $state<string | null>(null);
  let dragLabel = $state("");
  let dragPos = $state<{ x: number; y: number } | null>(null);
  let dragScrollTop = 0;
  const dropTarget = $derived(sharing && sections.find(s => s.key === dragOverSection));
  const recipients = $derived(sharing ? app.shareFleetOptions() : []);
  const hasRecipient = $derived(recipients.some(r => r.key === dragOverSection));

  function cancelDrag() {
    const sc = scroller;
    if (sharing && sc) {
      // Folding can clamp the scroll offset. Restore it after the full stage
      // height is back, including on Escape, blur and lost capture.
      const top = dragScrollTop;
      void tick().then(() => { if (sc === scroller && !sharing) sc.scrollTop = top; });
    }
    nodeDrag = null;
    dragOverSection = null;
    dragPos = null;
  }
  function fleetUnder(x: number, y: number) {
    const section = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-section-key]");
    return section && scroller?.contains(section) ? section.dataset.sectionKey ?? null : null;
  }
  function updateDropTarget() {
    if (!sharing || !canvas || !dragPos) return;
    const rect = canvas.getBoundingClientRect();
    dragOverSection = fleetUnder(rect.left + dragPos.x, rect.top + dragPos.y);
  }

  function canvasPoint(e: PointerEvent): { x: number; y: number } {
    const r = canvas?.getBoundingClientRect();
    return { x: e.clientX - (r?.left ?? 0), y: e.clientY - (r?.top ?? 0) };
  }

  function onWheel(e: WheelEvent) {
    // The list owns its own native scroll — the canvas never zooms there.
    if (isList || sharing) return;
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const rect = canvas?.getBoundingClientRect();
    if (!rect) return;
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    const factor = Math.exp(-e.deltaY * 0.0012);
    void applyZoom(px, py, zoom * factor);
  }

  function onPointerDown(e: PointerEvent) {
    // The list is plain scrolling DOM — no marquee, no pan, no drag-share. Its
    // rows select on click; empty space does nothing.
    if (isList || mobile || e.pointerType === "touch") return;
    const target = e.target as Element | null;
    if (target?.closest(".band-toggle, .section-header, .arm-banner, .node")) return;
    if (app.dragFrom) {
      app.cancelConnect();
      return;
    }
    // Stop a drag from turning into a native text selection.
    e.preventDefault();
    if (e.button === 2 || e.button === 1) {
      gesture = {
        kind: "pan",
        x: e.clientX,
        y: e.clientY,
        ox: scroller?.scrollLeft ?? 0,
        oy: scroller?.scrollTop ?? 0,
      };
      (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    } else if (e.button === 0) {
      // Left drag on empty space marquee-selects. Without a modifier it starts
      // a fresh selection.
      if (!e.shiftKey && !e.metaKey && !e.ctrlKey) {
        selectedIds = new Set();
        app.selectNode(null);
      }
      const p = canvasPoint(e);
      gesture = { kind: "marquee", x0: p.x, y0: p.y, x1: p.x, y1: p.y };
      (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    }
  }
  function onPointerMove(e: PointerEvent) {
    if (!gesture) return;
    if (gesture.kind === "pan") {
      if (scroller) {
        // Dragging right/down moves the content right/down — i.e. scroll left/up.
        scroller.scrollLeft = gesture.ox - (e.clientX - gesture.x);
        scroller.scrollTop = gesture.oy - (e.clientY - gesture.y);
      }
    } else {
      const p = canvasPoint(e);
      gesture = { ...gesture, x1: p.x, y1: p.y };
    }
  }
  function onPointerUp(e: PointerEvent) {
    if (gesture?.kind === "marquee") {
      // Commit whatever the live preview is highlighting (read it before the
      // gesture clears, since it's derived from the box).
      const hits = marqueeHits;
      if (hits.size > 0) {
        const next = new Set(selectedIds);
        for (const id of hits) next.add(id);
        selectedIds = next;
        // Keep the drawer useful: focus the single marqueed device, if one.
        if (next.size === 1) app.selectNode([...next][0]);
      }
    }
    gesture = null;
    (e.currentTarget as Element).releasePointerCapture?.(e.pointerId);
  }

  // No browser context menu on the canvas — right-drag is pan, and an empty
  // right-click should do nothing (not pop the OS menu).
  function onContextMenu(e: MouseEvent) {
    e.preventDefault();
  }

  // ---- drag an owned device onto a fleet → open the share builder -----
  function onNodePointerDown(e: PointerEvent, n: MeshNode) {
    // A list row selects on click. Leave scrolling to the browser.
    if (mobile || isList) return;
    if (e.button !== 0 || app.dragFrom) return; // left only; connect mode uses clicks
    // A press on an inline control (Claim, Make claimable…) is that button's —
    // don't hijack it into a node drag, or capturing the pointer eats its click.
    if ((e.target as Element | null)?.closest?.("button, a, input, select, textarea")) return;
    e.stopPropagation();
    e.preventDefault(); // don't let the drag select the node's text
    nodeDrag = { id: n.id, pointer: e.pointerId, sx: e.clientX, sy: e.clientY, moved: false };
    dragLabel = displayName(n);
    dragPos = canvasPoint(e);
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
  }
  function onNodePointerMove(e: PointerEvent, n: MeshNode) {
    if (!nodeDrag || nodeDrag.id !== n.id || nodeDrag.pointer !== e.pointerId) return;
    // Only your own devices are draggable share sources — a foreign device
    // stays a plain click (select), never a drag.
    if (!app.isMyDevice(n.id) || app.isKvm(n)) return;
    if (!nodeDrag.moved) {
      if (Math.hypot(e.clientX - nodeDrag.sx, e.clientY - nodeDrag.sy) < 6) return;
      dragScrollTop = scroller?.scrollTop ?? 0;
      nodeDrag.moved = true;
      void tick().then(updateDropTarget);
    }
    dragPos = canvasPoint(e);
    dragOverSection = fleetUnder(e.clientX, e.clientY);
  }
  function onNodePointerUp(e: PointerEvent, n: MeshNode) {
    // Phone and list: the tap's click event selects / completes connect —
    // acting here too would double-fire it.
    if (mobile || isList) return;
    // Only act when this device actually started the gesture (a press that
    // began on an inline button left nodeDrag null — let that button win).
    if (app.dragFrom) {
      // Connect mode: a tap completes the wire, exactly as before.
      onNodeClick(n);
      return;
    }
    if (!nodeDrag || nodeDrag.id !== n.id || nodeDrag.pointer !== e.pointerId) return;
    const moved = nodeDrag.moved;
    const key = moved && fleetUnder(e.clientX, e.clientY);
    const group = sections.find(s => s.key === key);
    cancelDrag();
    if (moved) {
      if (!group || !app.isMyDevice(n.id)) return;
      if (group.key === "mine") {
        app.toast("info", "This device is already in your fleet. Choose another fleet to share with.");
        return;
      }
      // Resolve the destination again at release. Unknown or unconnected
      // fleets must never silently pick one of their devices.
      const receiver = app.shareFleetOptions().find(r => r.key === group.key);
      if (app.browserWorkspace && receiver) app.reviewShare({peer:receiver.nodeId,direction:"out"});
      else app.openShareFlow(n.id, receiver?.nodeId ?? null);
    } else {
      // Didn't move — it's a plain click: select (the old behaviour).
      onNodeClick(n);
    }
  }

  // A verified route lets the graph *request* access. Only the node's
  // active session (or an existing share) lets a click run the action.
  function deviceRoute(node: MeshNode) {
    if (app.isMe(node.id) || app.isFleetMember(node.id)) return;
    const control = managed.get(fleetGroupForDevice(node, devices).key);
    if (control || !app.isKvm(node)) return control;
    const pc = app.kvmTargetNode(node);
    return pc && managed.get(fleetGroupForDevice(pc, devices).key);
  }

  function managerFor(node: MeshNode, attached = false) {
    const id = canonicalNodeId(node.id);
    const host = attached && node.kvm?.attachedTo ? canonicalNodeId(node.kvm.attachedTo) : undefined;
    const route = controlForDevice(deviceRoute(node), id, host);
    return !app.isKvm(node) || route?.kvmHosts?.has(id) ? route : undefined;
  }

  function attachmentRoute(node: MeshNode) {
    if (!app.isKvm(node) || app.kvmAllowed(node)) return;
    const id = canonicalNodeId(node.id);
    const route = controlForDevice(deviceRoute(node),id);
    return route?.attach && route.kvmHosts?.has(id) && route.roles.get(id) === "member" ? route : undefined;
  }

  let menus = $state<DeviceMenus>();
  function meshManager(node: MeshNode) {
    const id = canonicalNodeId(node.id);
    const route = deviceRoute(node);
    return route?.devices?.has(id) && route.meshes
      ? (key?: string, enabled?: boolean, edit?:import("../tauri").MeshEdit) => route.meshes!(id, key, enabled, edit) : undefined;
  }
  function actionsFor(n: MeshNode, preview = true) {
    return deviceActions(n, preview, 0, false, managerFor, attachmentRoute, true, !!meshManager(n));
  }

  async function connect(id: string, target: string) {
    const peer = app.machineByAnyId(target);
    const access = peer && managerFor(peer);
    if (!access?.connect) return false;
    await access.connect(canonicalNodeId(target));
    return !!app.machineByAnyId(id);
  }

  // Whether a node is a valid connect-drop target right now — drives the
  // pulsing highlight. A device must be running AllMyStuff and already
  // claimed to be a target.
  const armed = $derived(!!app.dragFrom);
  function targetable(n: MeshNode): boolean {
    return isAppNode(n) && n.relationship.kind !== "unclaimed";
  }

  /** A device offering itself for adoption that you can actually take — the
   *  same `standing().claimable` the node's visual reads, so the tap target
   *  and the look never disagree. */
  function isAdoptable(n: MeshNode): boolean {
    return app.standingOf(n).claimable && app.canReviewClaim(n.id);
  }

  /** The claimable node whose inline "Claim" button is currently dropped out
   *  (revealed by tapping it). Null = none showing. */
  let claimRevealed = $state<string | null>(null);

  /** The picker's chosen target, defaulted to the KVM's owner when it opens. */
  let kvmTarget = $state("");

  /** Toggle the attach dropdown for `kvmId` — the link button's drop-out.
   *  Opening defaults the target to the KVM's owner; re-toggling (or opening
   *  another KVM's) closes it, so a stale target never carries across. */
  function toggleKvmAttach(kvmId: string) {
    if (app.kvmRevealed === kvmId) {
      app.kvmRevealed = null;
      return;
    }
    const node = app.node(kvmId);
    if (!node) return;
    kvmTarget = attachmentRoute(node) ? "" : app.kvmDefaultTarget(kvmId) ?? "";
    app.kvmRevealed = kvmId;
    claimRevealed = null;
  }

  function attachmentTargets(node: MeshNode) {
    const route = attachmentRoute(node);
    if (!route) return app.kvmAttachTargets(node.id);
    return app.catalog.nodes.filter(n => isAppNode(n) && !app.isKvm(n) &&
      route.devices?.has(canonicalNodeId(n.id)) && !route.kvmHosts?.has(canonicalNodeId(n.id)));
  }

  async function attach(node: MeshNode, target: string) {
    const route = attachmentRoute(node);
    if (!route?.attach) return app.attachKVM(node.id,target);
    try {
      await route.attach(canonicalNodeId(node.id),canonicalNodeId(target));
      app.toast("info","Attachment requested. Waiting for the KVM to confirm.");
    } catch (error) {
      app.toast("warn",String(error));
    }
  }

  // This Device's graph label is the fastest place to rename the machine.
  // The existing identity setter handles persistence and presence gossip.
  let renamingSelf = $state(false);
  let selfNameDraft = $state("");
  let selfNameSaving = $state(false);
  let selfNameInput = $state<HTMLInputElement | null>(null);

  $effect(() => {
    if (!renamingSelf) return;
    void tick().then(() => {
      selfNameInput?.focus();
      selfNameInput?.select();
    });
  });

  function beginSelfRename(n: MeshNode) {
    selfNameDraft = n.label;
    renamingSelf = true;
  }

  // Canvas/node drag handlers prevent the browser's default focus change, so
  // `blur` alone cannot reliably see an outside click. Capture it before those
  // handlers, commit the current draft, and let the original click continue.
  $effect(() => {
    if (!renamingSelf) return;
    const self = app.catalog.nodes.find((n) => n.kind === "this");
    function onOutsideDown(e: PointerEvent) {
      const target = e.target as Element | null;
      if (target?.closest?.(".node-label-input")) return;
      if (self) void saveSelfRename(self);
      else renamingSelf = false;
    }
    window.addEventListener("pointerdown", onOutsideDown, true);
    return () => window.removeEventListener("pointerdown", onOutsideDown, true);
  });

  async function saveSelfRename(n: MeshNode) {
    if (!renamingSelf || selfNameSaving) return;
    const clean = selfNameDraft.trim();
    if (!clean) {
      selfNameDraft = n.label;
      renamingSelf = false;
      return;
    }
    // Exit edit mode immediately; persistence can finish without leaving a
    // stale input sitting onscreen after the user has clicked elsewhere.
    renamingSelf = false;
    selfNameSaving = true;
    // Matching the hostname means "use the default" rather than storing a
    // redundant override that would later display as Name (Name).
    try {
      await app.setIdentityLabel(clean === n.hostname?.trim() ? "" : clean);
    } finally {
      selfNameSaving = false;
    }
  }

  function onNodeClick(n: MeshNode) {
    if (app.dragFrom) {
      // Mesh-only and not-yet-claimed nodes aren't connection targets.
      if (!isAppNode(n)) {
        app.toast("warn", `${n.label} isn't running AllMyStuff`);
        return;
      }
      if (n.relationship.kind === "unclaimed") {
        app.toast("warn", `Claim ${n.label} first: open it to adopt it`);
        return;
      }
      app.dropConnectOnNode(n.id);
    } else if (isAdoptable(n)) {
      // Tapping a claimable node drops an inline "Claim" button out from
      // under it (shimmer + slide) — the fast path to adopt, right on the
      // graph — and opens the drawer for the full story. Close any open KVM
      // attach dropdown so only one drop-out ever shows at a time.
      claimRevealed = claimRevealed === n.id ? null : n.id;
      app.kvmRevealed = null;
      app.selectNode(n.id);
    } else {
      claimRevealed = null;
      app.kvmRevealed = null;
      // Clicking a device always selects it and keeps it selected — re-clicking
      // the focused node no longer toggles it off (close the drawer to deselect).
      app.selectNode(n.id);
    }
  }

</script>

<!-- The device card, shared by the graph (placed on the canvas) and the list
     (a flowing row). `placed` carries the graph coordinates; a null `placed`
     renders the same card in the responsive list instead. Declared at the
     top level so both the graph's node layer and the list can render it — one
     card body means the two views can never drift apart. -->
{#snippet fleetGear(key: string, name: string)}
  <FleetGear group={key} {name} external={managed.get(key)} />
{/snippet}

{#snippet deviceCard(n: MeshNode, placed: Placed | null)}
  <!-- One derived standing drives every visual + affordance, so the node
       never shows contradictory state (e.g. "unclaimed" while wearing a
       fleet badge). It recomputes live from the fleet roster + the device's
       advert, so claiming or fleet changes reflect immediately. -->
  {@const bar = actionsFor(n)}
  {@const art = deviceArt(n)}
  {@const st = bar.st}
  {@const directLabel = app.directLabel(n.id)}
  {@const role = roleFor(n)}
  {@const match = memberships.byDevice.get(n.id)}
  {@const lit = highlight && (match?.key === highlight || meshOptions.some(m => m.key === highlight && m.devices.has(n.id)))}
  {@const host = app.isKvm(n) ? app.kvmTargetNode(n) : undefined}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="node"
    class:list={!placed}
    class:compactFace={!!match && !!placed && (placed.width ?? nodeW) < 180 * cardScale}
    class:mesh-dim={!!highlight && !lit}
    class:mesh-lit={!!lit}
    class:grid={!!placed}
    use:measureCard={n.id}
    class:self={st.self}
    class:shared={st.kind === "shared"}
    class:mine={st.mine && !st.self}
    class:unclaimed={!directLabel && (st.kind === "free" || st.kind === "theirs")}
    class:claimable={st.claimable}
    class:meshonly={!st.app && !n.localNumber && !directLabel}
    class:selected={isSelected(n.id)}
    class:armed={armed && targetable(n)}
    class:tinted={!!art.color}
    class:grabbable={app.isMyDevice(n.id) && !app.isKvm(n) && !isList && !mobile}
    class:offline={!n.online}
    data-node-id={n.id}
    style:--tint={art.color}
    style={placed
      ? `left: ${placed.x - (placed.width ?? nodeW) / 2}px; top: ${placed.top ?? placed.y - nodeH / 2}px; width: ${placed.width ?? nodeW}px; min-height: ${nodeH}px;`
      : null}
    onpointerdown={(e) => onNodePointerDown(e, n)}
    onpointermove={(e) => onNodePointerMove(e, n)}
    onpointerup={(e) => onNodePointerUp(e, n)}
    onpointercancel={cancelDrag}
    onlostpointercapture={(e) => { if (nodeDrag?.pointer === e.pointerId) cancelDrag(); }}
    onclick={(e) => {
      // Phone + list: select on the tap's click — a drag that scrolled
      // never fires one, so scrolling can't select. Desktop graph views
      // select from pointerup above; running this too would double-fire.
      if (!mobile && !isList) return;
      if ((e.target as Element | null)?.closest?.("button, a, input, select, textarea")) return;
      onNodeClick(n);
    }}
    onkeydown={(e) => {
      if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
        e.preventDefault();
        onNodeClick(n);
      }
    }}
    role="button"
    tabindex="0"
    aria-label={displayName(n)}
    aria-describedby={match ? graphId + "-meshes-" + n.id : undefined}
  >
    {#snippet rename()}
      {#if renamingSelf}
        <input
          class="node-label-input"
          aria-label="This device name"
          maxlength={app.browserWorkspace ? 64 : undefined}
          bind:value={selfNameDraft}
          bind:this={selfNameInput}
          disabled={selfNameSaving}
          onclick={(e) => e.stopPropagation()}
          onblur={() => void saveSelfRename(n)}
          onkeydown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void saveSelfRename(n);
            } else if (e.key === "Escape") {
              e.preventDefault();
              renamingSelf = false;
            }
          }}
        />
      {:else}
        <button
          class="node-label-edit"
          aria-label={"Rename " + displayName(n)}
          data-tip={"Rename " + displayName(n)}
          onclick={(e) => {
            e.stopPropagation();
            beginSelfRename(n);
          }}
        ><span class="node-label">{displayName(n)}</span><Icon name="edit" size={14} /></button>
      {/if}
    {/snippet}
    <DeviceCardFace label={displayName(n)} {art} online={n.online} needsTurn={n.needsTurn}
      nameControl={st.self ? rename : undefined}
      subtitle={n.localNumber ? "Possibly nearby" : host ? "KVM · " + displayName(host) : st.self ? "This device" : !st.app && !directLabel ? "Mesh only" :
        app.isKvm(n) ? "Hardware KVM" : systemLabel(n.summary?.os) || "Device"}
      hint={host ? "Controls " + displayName(host) : n.summary?.cpu}
      {role} fallback={st.shared ? "Shared" : st.claimable ? "Claimable" :
        directLabel || (st.kind === "free" ? "Unclaimed" : st.mine ? "Yours" : "")}
      customize={bar.targets.palette ? e => { e.stopPropagation(); appearance.editing = n; } : undefined}
      manage={st.inFleet ? e => menus?.openFleetMenu(e, n.id) : undefined}
      expanded={st.inFleet && menus?.active().fleet === n.id}>
      {#if !n.localNumber && bar.hasMenu}
        <button class="cbtn node-gear" class:touch={menuOnly} data-tip="Device settings"
          aria-label="Settings for {displayName(n)}" aria-haspopup="menu" aria-expanded={menus?.active().node === n.id}
          onclick={e => menus?.openNodeMenu(e, n.id)}>{@render cicon("gear")}</button>
      {/if}
    </DeviceCardFace>
    {#if match}
      <div class="mesh-badges" class:many={match.meshes.length > 3} id={graphId + "-meshes-" + n.id} data-tip={match.meshes.map(m => m.label).join(" + ")}>
        {#each match.meshes as m (m.key)}
          <span class:highlighted={highlight === m.key} style:--tone={m.color}>
            <i></i><span>{m.label}</span>
          </span>
        {/each}
      </div>
    {/if}
    {#if !n.localNumber && bar.visible.length}
    <div class="node-consoles" aria-busy={menus?.busy(n.id)} class:touch={menuOnly}>
      {#each bar.visible as key (key)}
        {#if key === "power" && bar.powerId}
          <KvmPowerTooltip nodeId={bar.powerId} suppressed={menus?.active().power === bar.powerId}>
            {#snippet children(description)}
              <button class="cbtn kvm-power-trigger" class:power-on={bar.powerId && app.kvmPowerIndicatorOn(bar.powerId)}
                aria-label="Power for {displayName(n)}" aria-describedby={description}
                aria-haspopup="menu" aria-expanded={menus?.active().power === bar.powerId}
                onclick={e => menus?.runAction(e, n, key)}>{@render cicon(key)}</button>
            {/snippet}
          </KvmPowerTooltip>
        {:else}
          {@const tip = key === "update" ? app.updateTip(n) : actionLabels[key]}
          <button class="cbtn" class:update-target={reviewUpdates && key === "update" && n.online} class:available={key === "update" && app.canUpdateAllMyStuff(n)} class:drive-trigger={key === "media" || key === "drives"}
            class:active={key === "link" && app.kvmRevealed === n.id}
            disabled={key === "update" && (app.isKvmUpdating(n.id) || (reviewUpdates && !n.online))}
            data-tip={tip} aria-label="{tip} · {displayName(n)}"
            onclick={e => menus?.runAction(e, n, key)}>{@render cicon(key)}</button>
        {/if}
      {/each}
    </div>
    {/if}
    <!-- Grid and list rows reserve space for an open drawer. -->
    {#if st.self && st.app && !st.inFleet && !app.ownedFleet?.approved_number && !app.browserFleetStatus.joining}
      <FleetChoices offering={st.offering || !!app.publicOffer} startFleet={() => startingFleet = true}/>
    {:else if st.claimable && app.canReviewClaim(n.id) && claimRevealed === n.id}
      <!-- A claimable device you tapped: the Claim button slides in. -->
      <button
        class="node-drawer claim-go"
        onclick={(e) => { e.stopPropagation(); app.openClaim(n.id); claimRevealed = null; }}
      >＋ {app.canRequestLocalClaim ? "Request approval" : "Claim this device"}</button>
    {:else if bar.targets.link && app.kvmRevealed === n.id}
      {@const targets = attachmentTargets(n)}
      <!-- The attach picker, dropped out by the card's link button: pick
           which machine this KVM is wired into and Set. Everything else
           (Open KVM, reboot, power/reset) lives in the button bar now —
           this drop-out exists only for the one action that needs a
           choice. No Detach here; that's the buried, confirm-gated action
           in the sidebar. -->
      <!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
      <div class="node-drawer kvm-drawer" onclick={(e) => e.stopPropagation()}>
        {#if targets.length === 0}
          <p class="kvm-empty">No computers available in this fleet.</p>
        {:else}
          <div class="kvm-row">
            <select
              class="kvm-pick"
              title="Which machine this KVM controls"
              bind:value={kvmTarget}
            >
              {#if attachmentRoute(n)}<option disabled value="">Choose a computer</option>{/if}
              {#each targets as t (t.id)}
                <option value={t.id}>{displayName(t)}</option>
              {/each}
            </select>
            <button
              class="kvm-act"
              disabled={!kvmTarget}
              onclick={(e) => {
                e.stopPropagation();
                if (!kvmTarget) return;
                void attach(n, kvmTarget);
                app.kvmRevealed = null;
              }}
            >Set</button>
          </div>
        {/if}
      </div>
    {/if}
  </div>
{/snippet}

<svelte:window onblur={cancelDrag} onkeydown={e => { if (e.key === "Escape") cancelDrag(); }} />

{#if appearance.editing}
  <DevicePicker node={appearance.editing}/>
{/if}
{#snippet regionTitle(key: string, count: number)}
  {@const part = memberships.regions.get(key)}
  {#if part}
    <MeshRegionHeader filter={memberships} {part} {count} focus={focusRegion} highlight={key => highlight = key}/>
  {:else}
    <div class="unassigned">Other devices · {count}</div>
  {/if}
{/snippet}
{#snippet viewPicker()}
  <div class="zoombar" role="group" aria-label="Device views">
    <button class="zbtn" class:active={view === "grid"} aria-pressed={view === "grid"}
      aria-label="Grid view, grouped by fleet" data-tip="Grid view" onclick={() => setView("grid")}>
      <Icon name="grid" size={19}/>
    </button>
    <button class="zbtn" class:active={isList} aria-pressed={isList}
      aria-label={filtered ? "List view, grouped by mesh" : "List view, grouped by fleet"}
      data-tip="List view" onclick={() => setView("list")}>
      <Icon name="menu" size={21}/>
    </button>
    <button class="zbtn" class:active={isVenn} aria-pressed={isVenn}
      aria-label="Venn diagram" data-tip="Venn diagram · Mesh overlaps" onclick={() => setView("venn")}>
      <Icon name="venn" size={21}/>
    </button>
    {#if !isList && !mobile}
      <span class="zsep"></span>
      <button class="zbtn" title="Zoom out (Ctrl/⌘ −)" onclick={() => applyZoom(width / 2, height / 2, zoom / 1.2)}>−</button>
      <button class="zbtn wide" title="Reset view (Ctrl/⌘ 0)" onclick={resetView}>{Math.round(zoom * 100)}%</button>
      <button class="zbtn" title="Zoom in (Ctrl/⌘ +)" onclick={() => applyZoom(width / 2, height / 2, zoom * 1.2)}>+</button>
    {/if}
  </div>
{/snippet}
{#snippet meshPicker()}
  <DeviceMeshFilter options={meshOptions} {filter} height={mapHeight} compact={mobile} besideSearch={mobile && isList}
    change={filterBy} highlight={key => highlight = key} />
{/snippet}
<div class="device-map" use:instantTips bind:clientHeight={mapHeight}>
  {#if reviewUpdates}
    <div class="update-guide">
      <Icon name="download" size={22} />
      <div role="status">
        <strong>Fleet updates{readyUpdates ? " · " + readyUpdates : ""}</strong>
        {#if readyUpdates}
          <span>Use the highlighted buttons to update and restart each computer.</span>
        {:else if updates.length}
          <span>No updates available right now. {updates.length === 1 ? "This computer is offline." : "These computers are offline."}</span>
        {/if}
      </div>
      <button class="btn small" onclick={() => app.showTask({page:"devices"})}>Done</button>
    </div>
  {:else}
  {#if !mobile}
    <div class="map-head">
      <div class="device-count">
        <strong>Devices</strong>
        <span>{totals.online} of {totals.total} online</span>
      </div>
      {@render meshPicker()}
      {@render viewPicker()}
    </div>
  {/if}
  {#if isList || mobile}
    <div class="list-search" class:phone={mobile}>
      {#if isList}
        <div class="list-search-inner">
          <svg class="list-search-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <circle cx="11" cy="11" r="7" /><path d="m20 20-3.2-3.2" />
          </svg>
          <input
            class="list-search-field"
            type="search"
            autocomplete="off"
            autocapitalize="off"
            spellcheck="false"
            placeholder={mobile ? "Search" : "Search your stuff…"}
            aria-label="Search your stuff"
            bind:value={listQuery}
          />
          {#if listQuery}
            <button class="list-search-clear" aria-label="Clear search" onclick={() => (listQuery = "")}>✕</button>
          {/if}
        </div>
      {/if}
      {#if mobile}
        {@render meshPicker()}
        {@render viewPicker()}
      {/if}
    </div>
  {/if}
  {#if filtered}
    <div class="mesh-legend" role="group" aria-label="Selected meshes">
      <div class="mesh-keys">
        {#each filter.selected as mesh (mesh.key)}
          <button style:--tone={mesh.color} class:excluded={filter.region && !filter.region.meshes.includes(mesh)}
            aria-label={"Remove " + mesh.label + " from filter"}
            onpointerenter={() => highlight = mesh.key} onpointerleave={() => highlight = ""}
            onfocus={() => highlight = mesh.key} onblur={() => highlight = ""}
            onclick={() => filterBy(filter.selected.filter(m => m !== mesh).map(m => m.key))}>
            <i></i>{mesh.label} <span>×</span>
          </button>
        {/each}
      </div>
      {#if filter.region}
        <button class="reset" onclick={() => filterBy(meshKeys)}>All matches</button>
      {/if}
      <button class="reset" aria-label="Clear filter" onclick={() => filterBy([])}>Clear<span>{" filter"}</span></button>
    </div>
  {/if}
  <div class="device-claiming">
    <FleetOption icon="claim" title="Device claiming" claiming bind:open={claimingOpen}
      description={app.canRequestLocalClaim ? "Ask an owner or manager to add a nearby device." : "Find a nearby device or use a Connect Number."}
      ontoggle={open => { if (!open) nearbyNumber = ""; }}
      status={app.claimStatus} active={!!app.claimStatus}>
      {#if claimingOpen}
        {#if app.nearbyClaimBlockReason}<p>{app.nearbyClaimBlockReason}</p>
        {:else}<ClaimDiscovery bind:digits={nearbyNumber} review={id => app.openClaim(id)} onclaimed={() => claimingOpen = false} />{/if}
      {/if}
    </FleetOption>
  </div>
  {/if}
<div
  class="canvas"
  class:panning
  class:marqueeing={gesture?.kind === "marquee"}
  class:armed
  bind:this={canvas}
  style:touch-action={isList ? "pan-y" : mobile || coarsePointer.current ? "pan-x pan-y" : null}
  onwheel={onWheel}
  onpointerdown={onPointerDown}
  onpointermove={onPointerMove}
  onpointerup={onPointerUp}
  onpointercancel={onPointerUp}
  onpointerenter={() => (hovering = true)}
  onpointerleave={() => hovering = false}
  oncontextmenu={onContextMenu}
  role="application"
  aria-label="Your stuff, as a graph"
>
  <!-- The dot backdrop — a static viewport-sized layer that never pans or
       scrolls, so the graph always reads against the same field of dots. -->
  <svg class="dots" {width} {height} aria-hidden="true">
    <defs>
      <pattern id="dots" width="26" height="26" patternUnits="userSpaceOnUse">
        <circle cx="1.5" cy="1.5" r="1.5" fill="oklch(0.62 0.20 292 / 0.16)" />
      </pattern>
    </defs>
    <rect x="0" y="0" {width} {height} fill="url(#dots)" />
  </svg>

  <div
    class="scroller"
    class:hidden={isList}
    class:sharing
    bind:this={scroller}
    onscroll={onScroll}
  >
    <div class="stage" style="width: {stageW}px; height: {stageH}px;">
      <!-- edge layer -->
      <svg class="edges" width={stageW} height={stageH} aria-hidden="true">
        <g transform={layerTransformSvg}>
      {#if isVenn && !sharing}
        <MeshFootprints filter={memberships} {sections} {highlight}/>
      {/if}
      {#each kvmTethers as tth (tth.id)}
        <!-- The physical KVM↔machine wiring: a quiet dashed tether under the
             live media wires, with a plug dot at the KVM end. -->
        <path
          class="wire-kvm" class:stacked={tth.x1 === tth.x2}
          d="M {tth.x1} {tth.y1} L {tth.x2} {tth.y2}"
          fill="none"
        />
        <circle class="wire-kvm-plug" cx={tth.x1} cy={tth.y1} r="3.5" />
      {/each}
      {#each kvmMediaTethers as tth (tth.id)}
        <path
          class="wire-kvm-media"
          d="M {tth.x1} {tth.y1} L {tth.x2} {tth.y2}"
          fill="none"
        />
        <circle class="wire-kvm-media-source" cx={tth.x1} cy={tth.y1} r="4" />
      {/each}
      {#each edges as e (e.id)}
        <path
          class="wire"
          d="M {e.x1} {e.y1} Q {e.cx} {e.cy} {e.x2} {e.y2}"
          stroke={e.color}
          fill="none"
        />
        <path
          class="wire-flow"
          d="M {e.x1} {e.y1} Q {e.cx} {e.cy} {e.x2} {e.y2}"
          stroke={e.color}
          fill="none"
        />
        <!-- A wide transparent hit path so hovering anywhere near the wire
             raises its cursor-following media label. The edge layer is
             aria-hidden; this is a decorative hover affordance. -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <path
          class="wire-hit"
          d="M {e.x1} {e.y1} Q {e.cx} {e.cy} {e.x2} {e.y2}"
          fill="none"
          onpointerenter={(ev) => onWireMove(ev, e.media)}
          onpointermove={(ev) => onWireMove(ev, e.media)}
          onpointerleave={onWireLeave}
        />
      {/each}
    </g>
  </svg>

  <!-- node layer (HTML, shares the same transform) -->
  <div class="nodes" style="transform: {layerTransformCss};">
    {#each sections as s, i (s.key)}
      {#if isVenn && !sharing}
        <div class="mesh-region" data-region={s.label}
          style:left={s.x + "px"} style:top={s.y + "px"} style:width={s.w + "px"} style:height={regionHead + "px"}>
          {@render regionTitle(s.key, s.count)}
          {#each s.bands as band (band.label)}
            <FleetBand {band} top={band.top} height={statusHeight}
              toggle={() => band.collapsed ? expandedOffline.add(s.key) : expandedOffline.delete(s.key)} />
          {/each}
        </div>
      {:else}
      <FleetSection fleet={s} index={listPalette.get(s.key) ?? i} placement={s} headerHeight={Math.ceil(42 * cardScale)-2}
        {sharing} dragover={s.key !== "mine" && dragOverSection === s.key}
        expanded={!sharing && !folded.has(s.key)}
        toggle={() => folded.has(s.key) ? folded.delete(s.key) : folded.add(s.key)}>
        {#snippet gear()}{@render fleetGear(s.key, s.label)}{/snippet}
        {#each s.bands as band (band.label)}
          <FleetBand {band} top={band.top} height={statusHeight}
            toggle={() => band.collapsed ? expandedOffline.add(s.key) : expandedOffline.delete(s.key)} />
        {/each}
      </FleetSection>
      {/if}
    {/each}
    {#each layout as p (p.node.id)}
      {@render deviceCard(p.node, p)}
    {/each}
      </div>
    </div>
  </div>

  {#if isList}
    <!-- Only the fleet groups scroll beneath Search and Device claiming. -->
    <div class="list-view">
      <div class="list-scroll" bind:this={listScroll}>
        {#if reviewUpdates && !updates.length}
          <div class="list-noresults update-empty" role="status">
            {#if app.latestReleaseLoading}
              <Icon name="refresh" size={28} />
              <div class="list-noresults-title">Checking versions…</div>
            {:else if !app.fleetRelease}
              <Icon name="info" size={28} />
              <div class="list-noresults-title">Couldn’t check for fleet updates</div>
              <div class="list-noresults-sub">Refresh to try again.</div>
            {:else}
              <svg width="38" height="38" viewBox="0 0 24 24" fill="none" stroke="var(--ok)" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="9.5"/><path d="m7.7 12 3 3 5.6-6"/>
              </svg>
              <div class="list-noresults-title">No fleet updates available</div>
            {/if}
          </div>
        {:else if filteredListGroups.length === 0}
          <div class="list-noresults" aria-live="polite">
            {#if !graphNodes.length && filtered}
              <div class="list-noresults-title">No devices on the selected meshes</div>
              <button class="btn small" onclick={() => filterBy([])}>Show all devices</button>
            {:else if graphNodes.length === 0}
              <div class="list-noresults-orb">🧦</div>
              <div class="list-noresults-title">Getting your stuff together…</div>
              <div class="list-noresults-sub">Scanning this machine and waiting for peers to appear.</div>
            {:else}
              <div class="list-noresults-orb">🔍</div>
              <div class="list-noresults-title">Nothing matches “{listQuery}”</div>
              <div class="list-noresults-sub">Try a device name, an OS, a chip, or a mesh.</div>
            {/if}
          </div>
        {:else if filtered}
          {#each listDiagram.groups as group (group.key)}
            {@const part = filter.regions.get(group.key)!}
            {@const colors = part.meshes.map(m => m.color)}
            <section class="mesh-list" data-region={group.label} aria-label={group.label}
              style:--tone={colors[0]} style:--last={colors[colors.length - 1]}
              style:--stripe={"linear-gradient(90deg," + (colors.length === 1 ? [colors[0],colors[0]] : colors).join(",") + ")"}>
              <div class="mesh-list-head">{@render regionTitle(group.key, group.rows.length)}</div>
              {#each deviceBands(group.rows, { online:isOnline, hasKvm, attachedTo, expanded:expandedOffline.has(group.key), searching:!!listQueryNorm }) as band (band.label)}
                {#if band.label !== "Online"}
                  <FleetBand {band} toggle={() => band.collapsed ? expandedOffline.add(group.key) : expandedOffline.delete(group.key)}/>
                {/if}
                {#if !band.collapsed}
                  <div class="region-cards">
                    {#each band.hosts.flat() as n (n.id)}
                      {@render deviceCard(n, null)}
                    {/each}
                  </div>
                {/if}
              {/each}
            </section>
          {/each}
        {:else}
          <FleetCards groups={filteredListGroups} palette={listPalette} closed={listClosed}
            {expandedOffline} searching={reviewUpdates || !!listQueryNorm} online={isOnline} {hasKvm} {attachedTo}
            isOwner={n => roleFor(n) === "owner"} gear={fleetGear}>
            {#snippet card(n)}{@render deviceCard(n, null)}{/snippet}
          </FleetCards>
        {/if}
      </div>
    </div>
  {/if}

  {#if gesture?.kind === "marquee"}
    <div
      class="marquee"
      style="left: {Math.min(gesture.x0, gesture.x1)}px; top: {Math.min(gesture.y0, gesture.y1)}px; width: {Math.abs(gesture.x1 - gesture.x0)}px; height: {Math.abs(gesture.y1 - gesture.y0)}px;"
    ></div>
  {/if}

  {#if sharing && dragPos}
    <div class="ghost" class:ready={!!dropTarget && dropTarget.key !== "mine"} style="left: {dragPos.x}px; top: {dragPos.y}px;">
      <span class="ghost-card">🔗 {dragLabel}</span>
      <span class="ghost-tip">
        {!dropTarget ? "Drop on another fleet to share"
          : dropTarget.key === "mine" ? "Already in your fleet"
          : hasRecipient ? `New share → ${dropTarget.label}` : "Choose recipient…"}
      </span>
    </div>
  {/if}

  {#if lineTip}
    <div class="line-tip" style="left: {lineTip.x}px; top: {lineTip.y}px;">{lineTip.text}</div>
  {/if}

  {#if graphNodes.length === 0 && !isList}
    <div class="empty" aria-live="polite">
      {#if filtered}
        <div class="empty-title">No devices on the selected meshes</div>
        <button class="btn small" onclick={() => filterBy([])}>Show all devices</button>
      {:else}
        <div class="empty-orb">🧦</div>
        <div class="empty-title">Getting your stuff together…</div>
        <div class="empty-sub">Scanning this machine and waiting for peers to appear.</div>
      {/if}
    </div>
  {/if}

  {#if armed}
    <div class="arm-banner">
      Tap a device to connect: or tap empty space to cancel
      <button class="btn small" onclick={() => app.cancelConnect()}>Cancel</button>
    </div>
  {/if}

  </div>
</div>

<DeviceMenus expanded bind:this={menus} {actionsFor} {menuOnly} {connect} {meshManager} {toggleKvmAttach} />
{#if startingFleet}
  <FleetSetup initial="solo" close={() => startingFleet = false}/>
{/if}
{#if !reviewUpdates || updates.some(n => n.id === app.selectedNodeId)}
<NodeDrawer selected={graphNodes.find(n => n.id === app.selectedNodeId)} startFleet={() => startingFleet = true}
  claimNumber={number => {
    app.selectNode(null);
    nearbyNumber = number;
    claimingOpen = true;
  }} />
{/if}

<style>
  .canvas {
    --ui-font-unit: var(--graph-font-unit, 1rem);
    font-size: var(--ui-font-unit);
    position: relative;
    flex: 1;
    overflow: hidden;
    cursor: default;
    touch-action: none;
    user-select: none;
  }
  /* Right-drag pans (grabbing hand); left-drag on empty marquee-selects
     (crosshair). */
  .canvas.panning {
    cursor: grabbing;
  }
  .canvas.marqueeing {
    cursor: crosshair;
  }
  /* The marquee selection box. */
  .marquee {
    position: absolute;
    z-index: 4;
    border: 1px solid var(--accent);
    background: var(--accent-soft);
    border-radius: 2px;
    pointer-events: none;
  }
  /* The drag-to-share ghost — a chip that rides the cursor with a tooltip
     telling you a new share opens on drop. */
  .ghost {
    position: absolute;
    z-index: 8;
    transform: translate(14px, 14px);
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    pointer-events: none;
  }
  .ghost-card {
    align-self: flex-start;
    background: var(--surface);
    border: 1px solid var(--c-share);
    color: var(--ink);
    border-radius: var(--r-md);
    padding: 0.3rem 0.6rem;
    font-size: calc(0.8 * var(--ui-font-unit, 1rem));
    font-weight: 700;
    box-shadow: var(--shadow-lg);
  }
  .ghost-tip {
    align-self: flex-start;
    background: oklch(0.16 0.02 285 / 0.97);
    border: 1px solid var(--line-strong);
    color: var(--ink-soft);
    border-radius: var(--r-pill);
    padding: 0.18rem 0.55rem;
    font-size: calc(0.7 * var(--ui-font-unit, 1rem));
    font-weight: 650;
    box-shadow: var(--shadow-sm);
  }
  .ghost.ready .ghost-tip {
    border-color: var(--c-share);
    color: var(--c-share-ink);
    background: var(--c-share-soft);
  }
  /* The static dot backdrop — pinned to the canvas, never scrolls or pans. */
  .dots {
    position: absolute;
    inset: 0;
    pointer-events: none;
  }
  .scroller {
    position: absolute;
    inset: 0;
    overflow: auto;
    overscroll-behavior: contain;
    /* Reserve the scrollbar's space so `width` is stable whether or not the
       vertical scrollbar is showing (no reflow jitter, no stray horizontal
       scrollbar). No-op on overlay-scrollbar platforms like macOS. */
    scrollbar-gutter: stable;
  }
  /* A quiet scrollbar that reads as part of the dark surface. */
  .scroller {
    scrollbar-width: thin;
    scrollbar-color: var(--line-strong) transparent;
  }
  .scroller::-webkit-scrollbar {
    width: 12px;
    height: 12px;
  }
  .scroller::-webkit-scrollbar-thumb {
    background: var(--line-strong);
    border: 3px solid transparent;
    background-clip: content-box;
    border-radius: 8px;
  }
  .scroller::-webkit-scrollbar-thumb:hover {
    background: var(--ink-faint);
    border: 3px solid transparent;
    background-clip: content-box;
  }
  .scroller::-webkit-scrollbar-corner {
    background: transparent;
  }
  .stage {
    position: relative;
  }
  .edges {
    position: absolute;
    inset: 0;
    pointer-events: none;
  }
  .wire {
    stroke-width: 3;
    opacity: 0.45;
    stroke-linecap: round;
  }
  .wire-flow {
    stroke-width: 3;
    stroke-linecap: round;
    stroke-dasharray: 1 14;
    opacity: 0.9;
    animation: flow 1.1s linear infinite;
  }
  /* Invisible, fat hit target so the cursor-following label is easy to raise —
     opts back into pointer events even though the edge layer ignores them. */
  .wire-hit {
    stroke: transparent;
    stroke-width: 16;
    pointer-events: stroke;
    cursor: help;
  }
  /* The KVM↔machine tether: physical wiring, not a media route — quiet,
     dashed, unanimated, under the live wires. The plug dot marks the KVM end
     so the direction reads at a glance. */
  .wire-kvm {
    stroke: var(--ink-faint);
    stroke-width: 1.6;
    stroke-dasharray: 5 7;
    stroke-linecap: round;
    opacity: 0.7;
  }
  .wire-kvm.stacked { stroke:#f1bb69; stroke-dasharray:none; opacity:1; }
  .wire-kvm-plug {
    fill: var(--surface);
    stroke: var(--ink-faint);
    stroke-width: 1.6;
    opacity: 0.8;
  }
  .wire-kvm-media {
    stroke: #45d9c5;
    stroke-width: 3;
    stroke-linecap: round;
    stroke-dasharray: 2 11;
    opacity: 0.9;
    animation: flow 1.1s linear infinite;
  }
  .wire-kvm-media-source {
    fill: #45d9c5;
    stroke: var(--surface);
    stroke-width: 2;
  }
  @keyframes flow {
    to {
      stroke-dashoffset: -30;
    }
  }
  /* The cursor-following wire label — a small black/grey tooltip naming what
     flows down the wire, placed right under the pointer. */
  .line-tip {
    position: absolute;
    z-index: 5;
    transform: translate(-50%, calc(-100% - 0.5rem));
    background: oklch(0.16 0.02 285 / 0.96);
    color: var(--ink);
    border: 1px solid var(--line-strong);
    border-radius: var(--r-sm);
    padding: 0.12rem 0.45rem;
    font-size: calc(0.7 * var(--ui-font-unit, 1rem));
    font-weight: 650;
    white-space: nowrap;
    pointer-events: none;
    box-shadow: var(--shadow-sm);
  }
  /* Zero-sized, top-left anchored: the node cards are absolutely positioned in
     content coordinates, so the layer's own box must stay 0×0 — otherwise the
     scaled box would balloon the scroll area past the actual content. */
  .nodes {
    position: absolute;
    top: 0;
    left: 0;
    width: 0;
    height: 0;
    transform-origin: 0 0;
    pointer-events: none;
  }
  /* Hidden cards must not extend the folded stage's scroll range. */
  .scroller.sharing .stage { overflow: clip; }
  .scroller.sharing .node, .scroller.sharing .edges { visibility: hidden; }
  .node {
    position:absolute; pointer-events:auto; background:#191828; border:1px solid #343248;
    border-radius:12px; padding:9px; display:flex; flex-direction:column; gap:6px;
    transition:box-shadow .12s ease, border-color .12s ease;
  }
  .node:hover { border-color:#686681; }
  .node.unclaimed { border-style:dashed; }
  /* Offering itself for adoption: a solid accent edge and a gentle pulsing
     halo, so a device you can claim invites the click the way a fresh, joinable
     thing should — the graph-level echo of the top-bar claim nudge. */
  .node.claimable {
    border-style: solid;
    border-color: var(--accent);
    animation: claim-halo 1.9s ease-out infinite;
  }
  .node.claimable:hover {
    transform: translateY(-2px);
  }
  @keyframes claim-halo {
    0% {
      box-shadow: 0 0 0 0 oklch(0.64 0.255 350 / 0.4), var(--shadow-md);
    }
    70% {
      box-shadow: 0 0 0 7px oklch(0.64 0.255 350 / 0), var(--shadow-md);
    }
    100% {
      box-shadow: 0 0 0 0 oklch(0.64 0.255 350 / 0), var(--shadow-md);
    }
  }
  /* The claim affordances drop out from *under* the node — floated below it so
     they never push siblings around — with a slide-in, and a shimmer on the
     accent Claim button to pull the eye to the new action. */
  /* A drawer that reads as part of *this* node: it tucks just under the card,
     inset and sharing the bottom edge (no top border, bottom-rounded), with a
     short stem down from the node's centre so it's unmistakably attached to
     the device above it — not floating loose between cards. */
  .node-drawer {
    position: absolute;
    top: calc(100% - 1px);
    left: 14px;
    right: 14px;
    z-index: 6;
    border: 1.5px solid var(--accent);
    border-top: none;
    border-radius: 0 0 var(--r-sm) var(--r-sm);
    padding: 0.42rem 0.5rem 0.4rem;
    font-size: calc(0.78 * var(--ui-font-unit, 1rem));
    font-weight: 650;
    font-family: inherit;
    cursor: pointer;
    background: var(--surface);
    color: var(--accent-ink);
    box-shadow: 0 8px 16px oklch(0 0 0 / 0.18);
    transform-origin: top center;
    animation: drawer-drop 0.2s ease-out both;
  }
  /* The stem joining the drawer to the node's bottom edge. */
  .node-drawer::before {
    content: "";
    position: absolute;
    top: -8px;
    left: 50%;
    transform: translateX(-50%);
    width: 2px;
    height: 8px;
    background: var(--accent);
  }
  .node-drawer:hover {
    background: var(--accent-soft);
  }
  .claim-go {
    border-color: var(--accent);
    color: var(--accent-ink);
    background: linear-gradient(
      110deg,
      var(--accent-soft) 30%,
      oklch(0.7 0.16 350 / 0.5) 50%,
      var(--accent-soft) 70%
    );
    background-size: 220% 100%;
    animation: drawer-drop 0.22s ease-out both, shimmer 1.6s linear 0.22s infinite;
  }
  /* The KVM quick drawer reuses the .node-drawer chrome (border, stem, drop
     animation) but is a multi-button cluster rather than a single button, so
     it overrides the button-only bits. */
  .kvm-drawer {
    display: flex;
    flex-direction: column;
    gap: 0.32rem;
    cursor: default;
  }
  .kvm-drawer:hover {
    background: var(--surface);
  }
  .kvm-row {
    display: flex;
    gap: 0.32rem;
  }
  .kvm-act {
    flex: 1;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-sm);
    padding: 0.3rem 0.4rem;
    font-size: calc(0.74 * var(--ui-font-unit, 1rem));
    font-weight: 650;
    font-family: inherit;
    cursor: pointer;
    background: var(--surface-2);
    color: var(--ink);
    white-space: nowrap;
  }
  .kvm-act:hover {
    background: var(--accent-soft);
    border-color: var(--accent);
  }
  .kvm-pick {
    flex: 1;
    min-width: 0;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-sm);
    padding: 0.26rem 0.3rem;
    font-size: calc(0.74 * var(--ui-font-unit, 1rem));
    font-family: inherit;
    background: var(--surface);
    color: var(--ink);
  }
  .kvm-act:disabled {
    opacity: 0.5;
    cursor: default;
  }
  .kvm-empty {
    margin: 0;
    font-size: calc(0.72 * var(--ui-font-unit, 1rem));
    color: var(--ink-faint);
  }
  @keyframes drawer-drop {
    from {
      opacity: 0;
      transform: scaleY(0.4);
    }
    to {
      opacity: 1;
      transform: scaleY(1);
    }
  }
  @keyframes shimmer {
    from {
      background-position: 220% 0;
    }
    to {
      background-position: -20% 0;
    }
  }
  /* A device that isn't running AllMyStuff: quiet, washed-out, and not a
     connection target — present so you can see it's there, but it shouldn't
     invite a click the way your real machines do. */
  .node.meshonly { border-style:dotted; }
  .node.selected {
    border-color: var(--accent);
    box-shadow: 0 0 0 2px var(--accent-soft);
  }
  .node.grabbable:not(.armed) { cursor: grab; }
  .scroller.sharing, .scroller.sharing .node { cursor: grabbing; }
  .node.offline { background:#141321; }
  .node.tinted { background:linear-gradient(110deg,color-mix(in srgb,var(--tint) 18%,var(--surface)),var(--surface-2)); }
  .node.armed {
    cursor: pointer;
  }
  .canvas.armed .node:not(.armed) {
    opacity: 0.5;
  }
  .node.armed:hover {
    border-color: var(--ok);
    box-shadow: 0 0 0 3px oklch(0.8 0.17 150 / 0.18), var(--shadow-lg);
  }
  .node-label {
    font:inherit; font-size:calc(.9 * var(--ui-font-unit)); font-weight:700;
    line-height: 1.2;
    display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2; line-clamp:2;
    overflow-wrap:anywhere; overflow:hidden; text-overflow:ellipsis;
  }
  .node-label-edit {
    display: flex;
    min-width: 0;
    align-items: center;
    gap: 0.35rem;
    max-width: 100%;
    border: 0;
    padding: 0;
    background: transparent;
    color: inherit;
    cursor: text;
    text-align: left;
  }
  .node-label-edit .node-label { min-width:0; }
  .node-label-edit :global(svg) { color:var(--ink-soft); }
  .node-label-edit:hover :global(svg),
  .node-label-edit:focus-visible :global(svg) {
    color: var(--accent-ink);
  }
  .node-label-input {
    width: 100%;
    min-width: 0;
    border: 1px solid var(--accent);
    border-radius: var(--r-sm);
    background: var(--surface-2);
    color: var(--ink);
    padding: 0.16rem 0.3rem;
    font: inherit;
    line-height: 1.2;
    outline: 2px solid var(--accent-soft);
  }
  .node-consoles {
    display:flex; flex-wrap:wrap; align-items:center; gap:2px; margin-top:auto; padding-top:5px;
    border-top:1px solid #323145; min-width:0;
  }
  .cbtn,.node-consoles :global(.trigger) { flex:0 0 26px; min-width:0; }
  .node-consoles.touch .cbtn, .node-consoles.touch :global(.trigger) { flex-basis:36px; height:40px; }
  .node-consoles.touch .cbtn :global(svg) { width:20px; height:20px; }
  .cbtn {
    height:25px; padding:0; border:1px solid transparent; border-radius:6px;
    display:grid; place-items:center; color:#c4c2d9; background:transparent; cursor:pointer;
  }
  .cbtn :global(svg) { width:16px; height:16px; }
  .node-consoles[aria-busy=true] .cbtn {cursor:progress;opacity:.65}
  .cbtn.available { color:var(--accent); background:var(--accent-soft); }
  .update-guide {
    display:flex; align-items:center; gap:.85em; margin:.75em; padding:.9em 1em;
    background:var(--surface); border:1px solid var(--line); border-radius:1em;
  }
  .list-noresults.update-empty { min-height: 80%; gap: .7rem; }
  .update-guide :global(svg) { color:var(--accent-ink); flex:none; }
  .update-guide div { flex:1; }
  .update-guide span { display:block; margin-top:.2em; color:var(--ink-soft); font-size:.9em; }
  .node-consoles .cbtn.update-target {
    color:white; background:#b70467; border-color:#ff8bc7;
    box-shadow:0 0 0 2px #ff52ad55, 0 0 13px #ff299355;
  }
  .cbtn.update-target:focus-visible { outline:2px solid white; outline-offset:2px; }
  .cbtn.power-on { color:#55e9b4; }
  .node-gear {
    margin-left:auto; align-self:flex-end; flex:none; width:26px; height:26px;
    color:#c4c2d9; background:#252436;
  }
  .node-gear.touch { width:42px; max-width:none; height:42px; border-radius:10px; }
  .node-gear.touch :global(svg) { width:20px; height:20px; }
  .node-gear :global(svg) { width:15px;height:15px; }
  .cbtn:hover,.cbtn.active,.cbtn[aria-expanded=true] { color:var(--accent); background:var(--accent-soft); border-color:var(--accent); }
  .cbtn:disabled { opacity:.5; cursor:wait; }
  .cbtn:disabled :global(svg) { animation:scanning 1s linear infinite; }
  @keyframes scanning { to { transform:rotate(360deg) } }
  .empty {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 0.35rem;
    text-align: center;
    padding: 1rem;
    pointer-events: none;
  }
  .empty-orb {
    font-size: calc(2.6 * var(--ui-font-unit, 1rem));
    filter: drop-shadow(0 3px 6px oklch(0.64 0.255 350 / 0.35));
    animation: breathe 2.4s ease-in-out infinite;
  }
  .empty-title {
    font-weight: 750;
    font-size: calc(1.05 * var(--ui-font-unit, 1rem));
    color: var(--ink);
  }
  .empty-sub {
    font-size: calc(0.84 * var(--ui-font-unit, 1rem));
    color: var(--ink-faint);
    max-width: 22rem;
  }
  @keyframes breathe {
    0%,
    100% {
      transform: scale(1);
      opacity: 0.85;
    }
    50% {
      transform: scale(1.08);
      opacity: 1;
    }
  }
  .arm-banner {
    position: absolute;
    top: 1rem;
    left: 50%;
    transform: translateX(-50%);
    background: var(--surface-2);
    border: 1px solid var(--line-strong);
    color: var(--ink);
    padding: 0.5rem 0.7rem 0.5rem 1rem;
    border-radius: var(--r-pill);
    font-size: calc(0.82 * var(--ui-font-unit, 1rem));
    font-weight: 550;
    display: flex;
    align-items: center;
    gap: 0.7rem;
    box-shadow: var(--shadow-lg);
    animation: drop 0.16s ease;
  }
  .arm-banner .btn {
    background: rgba(255, 255, 255, 0.1);
    border-color: transparent;
    color: var(--ink);
    box-shadow: none;
  }
  @keyframes drop {
    from {
      transform: translate(-50%, -8px);
      opacity: 0;
    }
  }
  .device-map { display:flex; flex-direction:column; min-width:0; min-height:0; flex:1; container-type:inline-size; }
  .map-head {
    display:grid; grid-template-columns:1fr auto 1fr; align-items:center; gap:10px;
    padding:14px 16px 0; position:relative; z-index:11;
  }
  .device-count,.mesh-legend,.mesh-keys,.mesh-keys button,.mesh-badges,.mesh-badges > span {
    display:flex; align-items:center;
  }
  .device-count { gap:.6rem; flex-wrap:wrap; row-gap:.12rem; }
  .device-count strong { font-size:calc(1.35 * var(--graph-font-unit, 1rem)); }
  .device-count span { color:var(--ink-soft); font-size:.8rem; white-space:nowrap; }
  .list-search.phone { display:flex; align-items:center; gap:.45rem; position:relative; z-index:11; }
  .phone .list-search-inner { flex:1; min-width:0; }
  .empty button { pointer-events:auto; }
  .mesh-legend { padding:.45rem 1rem 0; justify-content:center; gap:.6rem; font-size:.78rem; }
  .mesh-keys { gap:.35rem; overflow:auto; scrollbar-width:thin; }
  .mesh-legend button { font:inherit; font-weight:600; white-space:nowrap; color:var(--ink-soft); background:none; border:0; }
  .mesh-keys button,.mesh-badges > span {
    gap:.32em; padding:.28em .62em; color:var(--tone); border-radius:1rem;
    background:color-mix(in srgb,var(--tone) 10%,var(--surface));
  }
  .mesh-keys button { border:1px solid color-mix(in srgb,var(--tone) 38%,transparent); }
  .mesh-keys .excluded { opacity:.62; text-decoration:line-through; }
  .mesh-keys button span { font-size:1.25em; line-height:1; }
  .mesh-keys button:hover { border-color:var(--tone); }
  .mesh-legend .reset { padding:.25rem; }
  .mesh-legend .reset:hover { color:var(--ink); text-decoration:underline; }
  .mesh-badges { flex-wrap:wrap; gap:.25em; font-size:.72em; font-weight:650; }
  .mesh-badges > span { max-width:100%; }
  .node.compactFace :global(.node-meta) { gap:4px; }
  .node.compactFace :global(.node-meta .avatar) { width:clamp(30px,calc(1.9 * var(--ui-font-unit)),46px); }
  .node.grid .mesh-badges { font-size:.68em; }
  .node.grid .mesh-badges > span { min-width:1.6em; padding-inline:.45em; }
  .node.grid .mesh-badges.many > span { padding:.15em; border-radius:50%; min-width:0; }
  .node.grid .mesh-badges.many > span > span { position:absolute; width:1px; height:1px; clip-path:inset(50%); }
  .node.grid .mesh-badges.many i { width:1em; height:1em; }
  .mesh-badges > span > span { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .mesh-badges i,.mesh-keys i { width:.62em; height:.62em; flex:none; border-radius:50%; background:var(--tone); }
  .mesh-region { position:absolute; padding:0 8px; }
  .unassigned { display:grid; place-items:center; height:100%; font-weight:650; color:var(--ink-soft); }
  .mesh-list {
    padding:0 .7em .7em; margin-bottom:.8em; border-radius:1.2em;
    background:linear-gradient(120deg,color-mix(in srgb,var(--tone) 10%,transparent),color-mix(in srgb,var(--last) 10%,transparent));
    border:1px solid color-mix(in srgb,var(--tone) 45%,var(--line));
    border-right-color:color-mix(in srgb,var(--last) 45%,var(--line));
  }
  .mesh-list::before { content:""; display:block; width:42%; height:3px; background:var(--stripe); border-radius:3px; margin:auto; }
  .mesh-list-head { height:2.65em; }
  .region-cards { display:grid; align-items:start; gap:.65em; grid-template-columns:repeat(auto-fill,minmax(min(100%,15.5em),1fr)); }
  .mesh-list :global(.status-band) { margin-top:.35em; }
  .node.mesh-lit { border-color:#83dbff; box-shadow:0 0 0 2px #83dbff40; }
  .node.mesh-dim { opacity:.44; }
  .mesh-badges .highlighted { box-shadow:inset 0 0 0 1px var(--tone); }
  @container (max-width:700px) {
    .map-head { grid-template-columns:auto minmax(0,1fr) auto; gap:.4rem; padding-inline:.6rem; }
    .mesh-legend { padding-inline:.65rem; gap:.35rem; }
  }
  @container (max-width:480px) {
    .mesh-legend .reset span { display:none; }
    .mesh-legend button { min-height:2rem; }
  }
  @container (max-width:475px) {
    .map-head { grid-template-columns:minmax(0,1fr) auto; }
    .map-head .zoombar { grid-column:1/-1; margin:auto; }
  }
  .device-claiming {
    flex:none; max-height:55%; overflow:auto; overscroll-behavior:contain;
    margin:.65rem 16px 0; border:1px solid var(--line); border-radius:1rem;
    background:var(--surface);
  }
  .device-claiming :global(summary.row) { padding:.58rem .85rem; }
  .device-claiming p { margin:0; font-size:.9em; color:var(--ink-soft); }
  @container (max-width:610px) { .device-count span {display:none} }
  .zoombar {
    margin-left:auto; display:flex; align-items:center; gap:2px;
    background:var(--surface); border:1px solid var(--line); border-radius:10px; padding:2px;
  }
  .zbtn {
    display:grid; place-items:center; padding:0;
    border: none;
    background: transparent;
    color: var(--ink-soft);
    width: 2rem;
    height: 1.8rem;
    border-radius: var(--r-pill);
    font-size: calc(0.95 * var(--ui-font-unit, 1rem));
  }
  .zbtn:hover {
    background: var(--surface-2);
  }
  .zbtn.active {
    background: var(--accent-soft);
    color: var(--accent-ink);
  }
  .zbtn.wide {
    width: 3rem;
    font-size: calc(0.74 * var(--ui-font-unit, 1rem));
    font-variant-numeric: tabular-nums;
  }
  .zsep {
    width: 1px;
    height: 1.1rem;
    background: var(--line);
    margin: 0 0.1rem;
  }
  /* Touch: the zoombar is fingers-only there (no wheel), so its buttons get
     the ~40px minimum and clear the home-indicator inset. */
  @media (hover: none) {
    .zbtn {
      width: 2.6rem;
      height: 2.4rem;
      font-size: calc(1.05 * var(--ui-font-unit, 1rem));
    }
    .zbtn.wide {
      width: 3.4rem;
      font-size: calc(0.8 * var(--ui-font-unit, 1rem));
    }
  }

  .list-search.phone { padding:.55rem .65rem; }
  .phone .zoombar { flex:none; }
  .phone .list-search-field { padding-inline:2rem 1.55rem; }
  .phone .list-search-icon { left:.62rem; }
  @container (max-width:350px) {
    .phone .zbtn { width:2.1rem; }
    .phone .list-search-field:placeholder-shown { padding-right:.25rem; }
  }

  /* ---- list view ----------------------------------------------------- */

  /* The graph scroller is kept mounted but hidden in list mode (the shared
     device-card snippet lives inside it); the list draws over the same canvas. */
  .scroller.hidden {
    display: none;
  }

  /* Keep the scrolling roster and drawers below the connect-mode banner. */
  .list-view {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    min-height: 0;
    isolation: isolate;
  }

  /* The search bar — hugging the top edge of the centre area, a hairline
     dividing it from the rows that scroll under it. Translucent + blurred so
     the canvas reads through it and it feels part of the surface, not bolted
     on. */
  .list-search {
    flex-shrink: 0;
    padding: 0.7rem 1rem;
    background: oklch(0.135 0.022 285 / 0.72);
    backdrop-filter: blur(14px) saturate(1.15);
    border-bottom: 1px solid var(--line);
  }
  .list-search-inner {
    position: relative;
    display: flex;
    align-items: center;
  }
  .list-search-icon {
    position: absolute;
    left: 0.85rem;
    width: 1.05rem;
    height: 1.05rem;
    color: var(--ink-faint);
    pointer-events: none;
  }
  .list-search-field {
    flex: 1;
    min-width: 0;
    font-family: inherit;
    font-size: calc(0.92 * var(--ui-font-unit, 1rem));
    color: var(--ink);
    background: var(--surface);
    border: 1px solid var(--line-strong);
    border-radius: var(--r-pill);
    padding: 0.62rem 2.4rem 0.62rem 2.5rem;
    box-shadow: var(--shadow-sm), inset 0 1px 0 oklch(1 0 0 / 0.03);
    transition: border-color 0.12s ease, box-shadow 0.12s ease, background 0.12s ease;
  }
  .list-search-field::placeholder {
    color: var(--ink-faint);
  }
  .list-search-field:focus {
    outline: none;
    border-color: var(--accent);
    background: var(--surface-2);
    box-shadow: 0 0 0 3px var(--accent-soft), var(--shadow-sm);
  }
  /* Drop the WebKit search decorations — we supply our own clear button. */
  .list-search-field::-webkit-search-decoration,
  .list-search-field::-webkit-search-cancel-button {
    -webkit-appearance: none;
    appearance: none;
  }
  .list-search-clear {
    position: absolute;
    right: 0.5rem;
    display: grid;
    place-items: center;
    width: 1.6rem;
    height: 1.6rem;
    border: none;
    border-radius: 50%;
    background: var(--surface-2);
    color: var(--ink-soft);
    font-size: calc(0.8 * var(--ui-font-unit, 1rem));
    line-height: 1;
  }
  .list-search-clear:hover {
    background: var(--line-strong);
    color: var(--ink);
  }

  /* The scrolling roster. A quiet scrollbar matching the grid's. */
  .list-scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    scrollbar-gutter: stable;
    scrollbar-width: thin;
    scrollbar-color: var(--line-strong) transparent;
    padding: 0.75rem 1rem 3rem;
  }
  .list-scroll::-webkit-scrollbar {
    width: 12px;
  }
  .list-scroll::-webkit-scrollbar-thumb {
    background: var(--line-strong);
    border: 3px solid transparent;
    background-clip: content-box;
    border-radius: 8px;
  }
  .list-scroll::-webkit-scrollbar-thumb:hover {
    background: var(--ink-faint);
    border: 3px solid transparent;
    background-clip: content-box;
  }

  .node.list {
    position: relative;
    min-width: 0;
    width: 100%;
  }
  /* No pulsing halo in the claim shelf — a whole group of them would throb;
     the accent border and the group header already say "claimable". */
  .node.list.claimable {
    animation: none;
  }
  /* Keep claim and KVM drawers inside the measured card in a fleet. */
  .node:is(.grid, .list) .node-drawer {
    position: static;
    left: auto;
    right: auto;
    margin-top: 0.5rem;
    border: 1.5px solid var(--accent);
    border-radius: var(--r-sm);
    box-shadow: none;
  }
  .node:is(.grid, .list) .node-drawer::before {
    display: none;
  }

  /* The empty / no-results panel, centred in the roster. */
  .list-noresults {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 0.35rem;
    text-align: center;
    padding: 3.5rem 1rem;
    color: var(--ink-faint);
  }
  .list-noresults-orb {
    font-size: calc(2.2 * var(--ui-font-unit, 1rem));
    filter: drop-shadow(0 3px 6px oklch(0.64 0.255 350 / 0.3));
  }
  .list-noresults-title {
    font-weight: 750;
    font-size: calc(1 * var(--ui-font-unit, 1rem));
    color: var(--ink);
  }
  .list-noresults-sub {
    font-size: calc(0.82 * var(--ui-font-unit, 1rem));
    max-width: 22rem;
  }

  /* Phone: edge-to-edge rows, a touch more room for thumbs. */
  @media (max-width: 700px) {
    .list-search {
      padding: 0.6rem 0.75rem;
    }
    .list-scroll {
      padding: 0.6rem 0.75rem 3.5rem;
    }
  }
</style>

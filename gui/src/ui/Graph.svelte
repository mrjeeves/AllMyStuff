<script lang="ts">
  import { tick } from "svelte";
  import { controlForDevice, type FleetRole } from "../fleet-controls";
  import { createControls } from "../managed-controls.svelte";
  import { canonicalNodeId } from "../device-presence";
  import { MediaQuery, SvelteMap, SvelteSet } from "svelte/reactivity";
  import { actionBar, actionLabels, cardTargets, type DeviceAction } from "../device-map";
  import { appearance, deviceArt, canStyle, importAppearance } from "../device-appearance.svelte";
  import { systemLabel } from "../device-map";
  import DeviceArt from "./DeviceArt.svelte";
  import DevicePicker from "./DevicePicker.svelte";
  import { fleetGrid, gridMargin as GRID_MARGIN } from "../fleet-grid";
  import { compareFleetDevices, fleetGroupForDevice, graphFleetDevices, groupFleetRows, type FleetGroup } from "../fleet-groups";
  import { kvmPowerActions } from "../kvm-power-actions";
  import { app } from "../store.svelte";
  import { performancePreferences } from "../performance-settings.svelte";
  import { isMobile } from "../tauri";
  import { displayName, mediaColor, deviceTotals, isAppNode, MEDIA, type MediaKind } from "../types";
  import type { MeshNode, VirtualRoom } from "../types";
  import DrivePanel from "./DrivePanel.svelte";
  import KvmPowerTooltip from "./KvmPowerTooltip.svelte";

  // Phone/tablet shell: a finger drag only ever pans/scrolls the view — it
  // never marquees and never starts the drag-to-share gesture. Taps still
  // select (the device drawer opens from that). Everything below that touches
  // pointer behaviour is gated on this so desktop stays exactly as it was.
  const mobile = isMobile();
  const coarsePointer = new MediaQuery("(pointer: coarse)");
  const menuOnly = $derived(mobile || coarsePointer.current);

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

  // ---- what the graph draws ---------------------------------------------
  //
  // The graph is the WORKING SET, not the archive: every machine that's
  // reachable now or within the reconnect grace, plus your own devices
  // even when they're off. Keeping a recently disconnected card in the
  // layout lets its status change without moving its neighbors. Older
  // offline peers remain available in Settings → Devices and mesh rosters. Ownership reads the same roster-authoritative
  // `standing()` as everything else, so an evicted device doesn't cling to
  // the graph on a stale advert.
  const graphNodes = $derived(graphFleetDevices());
  const totals = $derived(deviceTotals(graphNodes, app.backendConnected));
  $effect(() => {
    if (app.deviceStyles) for (const node of graphNodes) importAppearance(node);
  });

  type DeviceFleet = FleetGroup<MeshNode>;
  const orderedDevices = $derived([...graphNodes].sort(compareFleetDevices));
  const fleetGroups = $derived(groupFleetRows(orderedDevices, (node) => fleetGroupForDevice(node, graphNodes)));

  // Remote roles label the roster. They never grant local fleet membership.
  const controls = createControls(() => fleetGroups.map(g => ({
    key: g.key, ids: g.rows.map(n => canonicalNodeId(n.id)),
  })));
  const managed = $derived(controls());
  function roleFor(node: MeshNode): FleetRole | undefined {
    const standing = app.standingOf(node);
    if (standing.inFleet) return standing.role ?? "member";
    return managed.get(fleetGroupForDevice(node, graphNodes).key)?.roles.get(canonicalNodeId(node.id));
  }

  // ---- views ------------------------------------------------------------
  // Phones use the searchable list. Old ring preferences fall back to grid.
  type ViewMode = "grid" | "list";
  const VIEW_STORE_KEY = "allmystuff.graphView.v1";
  let view = $state<ViewMode>(loadView());
  const nodeW = $derived(Math.max(136, Math.min(width - 56, Math.round(151 * cardScale))));
  const isList = $derived(view === "list");
  const nodeH = $derived(Math.ceil(104 * cardScale));

  function loadView(): ViewMode {
    // Phones only ever get the list — it's the whole point of this view.
    if (mobile) return "list";
    try {
      const stored = localStorage.getItem(VIEW_STORE_KEY);
      return stored === "list" ? stored : "grid";
    } catch {
      return "grid";
    }
  }

  async function setView(v: ViewMode) {
    // The phone has no toggle, so this only ever runs on desktop — but guard
    // anyway so mobile can never be knocked off the list.
    if (mobile) return;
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
      const key = card.dataset.nodeId ?? card.dataset.roomKey;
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

  const roomCardWidth = $derived(Math.min(202 * cardScale, width - 2 * GRID_MARGIN));
  const roomGrid = $derived.by(() => {
    const step = roomCardWidth + 14;
    const cols = Math.max(1, Math.floor((width - 2 * GRID_MARGIN + 14) / step));
    const placed: { room: VirtualRoom; x: number; y: number; top: number }[] = [];
    let top = GRID_MARGIN;
    for (let i = 0; i < app.rooms.length; i += cols) {
      const count = Math.min(cols, app.rooms.length - i);
      let rowHeight = 70;
      for (let col = 0; col < count; col++) {
        const room = app.rooms[i + col];
        const height = cardHeights.get("room:" + room.id) ?? 70;
        rowHeight = Math.max(rowHeight, height);
        const x = (width - count * step) / 2 + step * (col + 0.5);
        placed.push({ room, x, y: top + height / 2, top });
      }
      top += rowHeight + 28;
    }
    return { placed, height: top - GRID_MARGIN };
  });
  const roomBandHeight = $derived(roomGrid.height);

  const gridLayout = $derived(fleetGrid(fleetGroups, {
    width, cardWidth: nodeW, minHeight: nodeH, heights: cardHeights,
    top: GRID_MARGIN + roomBandHeight, headerHeight: Math.ceil(42 * cardScale),
    isOwner: n => roleFor(n) === "owner",
    attachedTo: n => app.isKvm(n) ? app.kvmTargetNode(n)?.id : undefined,
    collapsed: folded, online: n => n.online,
  }));

  const layout = $derived(isList ? [] : gridLayout.placed);
  const sections = $derived(isList ? [] : gridLayout.sections);

  // ---- list view --------------------------------------------------------
  //
  // The same fleet groups as the graph, but rendered as scrolling rows with a
  // search bar tucked against the top edge. Two things differ from the graph
  // grouping: every claimable device is lifted into a single "Ready to claim"
  // pseudo-fleet that always sits directly under Your Fleet (claiming is the
  // first thing you do with a new box, so it rides up top), and the search
  // narrows the rows while keeping every surviving device under its fleet.

  const CLAIMABLE_KEY = "claimable";

  let listQuery = $state("");
  let listScroll = $state<HTMLDivElement | null>(null);
  const listQueryNorm = $derived(listQuery.trim().toLowerCase());

  /** The searchable text for one device — its name(s), OS/CPU, and the meshes
   *  it's on — so a query matches what a person can actually see on the row. */
  function nodeHaystack(n: MeshNode): string {
    return [
      n.label,
      n.hostname,
      displayName(n),
      n.summary?.os,
      n.summary?.cpu,
      ...(n.networks ?? []),
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
  }

  // The list's fleet groups: the same grouping as the graph, but every
  // claimable device is hoisted into a single "Ready to claim" pseudo-fleet
  // that ranks right behind Your Fleet (claiming is the first thing you do with
  // a new box), ahead of the named fleets, with the unknowns last.
  const listGroups = $derived.by((): DeviceFleet[] =>
    groupFleetRows(
      orderedDevices,
      (n) =>
        app.standingOf(n).claimable
          ? { key: CLAIMABLE_KEY, label: "Ready to claim" }
          : fleetGroupForDevice(n, graphNodes),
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

  function listGroupIcon(key: string): string {
    return key === "mine" ? "🔗" : key === CLAIMABLE_KEY ? "＋" : key === "unknown" ? "❓" : "🧑";
  }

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
  const roomEdges = $derived.by((): Tether[] =>
    roomGrid.placed.flatMap(({ room, x, y }) =>
      app.roomPresentDevices(room).flatMap((device) => {
        const placed = posOf.get(device.id);
        return placed ? [{ id: `${room.id}:${device.id}`, x1: x, y1: y, x2: placed.x, y2: placed.y }] : [];
      }),
    ),
  );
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
  // space marquee-selects, and a left-drag from one device onto another opens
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
  }

  // Scroll the scaled grid and keep it centred at low zoom.
  const centreX = $derived(Math.max(0, (width - width * zoom) / 2));
  const stageW = $derived(Math.max(width, width * zoom));
  const stageH = $derived(isList ? 0 : gridLayout.height * zoom);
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
    if (isList) {
      // The list has no camera — scroll the device's row into view instead.
      // A cleared search could be hiding it, so drop the filter first, then
      // wait a tick for the row to mount before scrolling to it.
      if (listQueryNorm && !filteredListGroups.some((g) => g.rows.some((n) => n.id === req.id))) {
        listQuery = "";
      }
      void tick().then(() => {
        listScroll
          ?.querySelector(`.node[data-node-id="${CSS.escape(req.id)}"]`)
          ?.scrollIntoView({ block: "center", behavior: "smooth" });
      });
      return;
    }
    const group = fleetGroups.find(g => g.rows.some(n => n.id === req.id));
    if (group) folded.delete(group.key);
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
      if (!hovering || isList || !(e.ctrlKey || e.metaKey) || e.altKey) return;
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

  // A left-drag that started on a device — used for drag-onto-another-device (or
  // fleet) to open the share builder. `moved` tells a real drag from a plain
  // click. A ghost chip follows the cursor while it's in flight.
  let nodeDrag = $state<{ id: string; sx: number; sy: number; moved: boolean } | null>(null);
  let dragOverId = $state<string | null>(null);
  let dragOverSection = $state<string | null>(null);
  let dragLabel = $state("");
  let dragPos = $state<{ x: number; y: number } | null>(null);

  const dropTargetLabel = $derived.by(() => {
    if (dragOverId) {
      const t = app.node(dragOverId);
      return t ? displayName(t) : "";
    }
    return sections.find(section => section.key === dragOverSection)?.label ?? "";
  });

  function canvasPoint(e: PointerEvent): { x: number; y: number } {
    const r = canvas?.getBoundingClientRect();
    return { x: e.clientX - (r?.left ?? 0), y: e.clientY - (r?.top ?? 0) };
  }

  function onWheel(e: WheelEvent) {
    // The list owns its own native scroll — the canvas never zooms there.
    if (isList) return;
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
    if (isList) return;
    const target = e.target as Element | null;
    if (target?.closest(".section-header, .arm-banner, .node")) return;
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

  // ---- drag one device onto another → open the share builder ----------
  function onNodePointerDown(e: PointerEvent, n: MeshNode) {
    // A list row selects on click. Leave scrolling to the browser.
    if (mobile || isList) return;
    if (e.button !== 0 || app.dragFrom) return; // left only; connect mode uses clicks
    // A press on an inline control (Claim, Make claimable…) is that button's —
    // don't hijack it into a node drag, or capturing the pointer eats its click.
    if ((e.target as Element | null)?.closest?.("button, a, input, select, textarea")) return;
    e.stopPropagation();
    e.preventDefault(); // don't let the drag select the node's text
    nodeDrag = { id: n.id, sx: e.clientX, sy: e.clientY, moved: false };
    dragLabel = displayName(n);
    dragPos = canvasPoint(e);
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
  }
  function onNodePointerMove(e: PointerEvent, n: MeshNode) {
    if (!nodeDrag || nodeDrag.id !== n.id) return;
    // Only your own devices are draggable share sources — a foreign device
    // stays a plain click (select), never a drag.
    if (!app.isMyDevice(n.id)) return;
    if (!nodeDrag.moved && Math.hypot(e.clientX - nodeDrag.sx, e.clientY - nodeDrag.sy) < 6) return;
    nodeDrag = { ...nodeDrag, moved: true };
    dragPos = canvasPoint(e);
    // Hit-test what's under the cursor: another device, or a fleet band.
    const hit = document.elementFromPoint(e.clientX, e.clientY);
    const overNode = hit?.closest?.(".node")?.getAttribute("data-node-id") ?? null;
    if (overNode && overNode !== n.id && app.canReceiveShare(overNode)) {
      dragOverId = overNode;
      dragOverSection = null;
    } else {
      dragOverId = null;
      dragOverSection = hit?.closest?.(".section")?.getAttribute("data-section-key") ?? null;
    }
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
    if (!nodeDrag || nodeDrag.id !== n.id) return;
    const moved = nodeDrag.moved;
    const overNode = dragOverId;
    const overSection = dragOverSection;
    (e.currentTarget as Element).releasePointerCapture?.(e.pointerId);
    nodeDrag = null;
    dragOverId = null;
    dragOverSection = null;
    dragPos = null;
    if (moved) {
      // Dropped on another device → sender = dragged, receiver = target. Dropped
      // on a fleet band → open the builder with the dragged device as sender and
      // let you pick the receiver in that fleet.
      if (overNode) app.openShareFlow(n.id, overNode);
      else if (overSection) app.openShareFlow(n.id, null);
    } else {
      // Didn't move — it's a plain click: select (the old behaviour).
      onNodeClick(n);
    }
  }

  const barWidths = new SvelteMap<string, number>();
  const barObserver = new ResizeObserver(entries => {
    for (const { target, contentRect } of entries) {
      const id = (target as HTMLElement).dataset.bar;
      if (id) barWidths.set(id, contentRect.width);
    }
  });
  function measureBar(bar: HTMLElement) {
    barObserver.observe(bar);
    return { destroy() {
      barObserver.unobserve(bar);
      barWidths.delete(bar.dataset.bar!);
    } };
  }

  // A verified route lets the graph *request* access. Only the node's
  // active session (or an existing share) lets a click run the action.
  function deviceRoute(node: MeshNode) {
    if (app.isMe(node.id) || app.isFleetMember(node.id)) return;
    const control = managed.get(fleetGroupForDevice(node, graphNodes).key);
    if (control || !app.isKvm(node)) return control;
    const pc = app.kvmTargetNode(node);
    return pc && managed.get(fleetGroupForDevice(pc, graphNodes).key);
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

  function actionsFor(n: MeshNode, preview = true) {
    const cons = app.consoleAccess(n);
    const kvm = app.isKvm(n);
    const st = app.standingOf(n);
    const contact = st.app && !st.self && !st.mine && !st.inFleet && !kvm &&
      !app.isCecCustomer(n.id) && !app.browserWorkspace;
    const canConnect = preview && isAppNode(n) && !!managerFor(n);
    const allowed = app.kvmAllowed(n);
    const attached = kvm ? n : app.kvmAttachedTo(n.id, candidate =>
      app.kvmPassthroughDoors(candidate, n) || (preview && !!managerFor(candidate,true)));
    const viaKvm = attached && (kvm ? app.kvmDoors(attached) :
      app.kvmPassthroughDoors(attached, n));
    const appliance = attached && (viaKvm || (preview && !!managerFor(attached,!kvm))) ? attached : undefined;
    const remote = !!cons.remote || (canConnect && (!kvm || app.kvmHasNativeScreen(n)));
    const fallbackScreen = !kvm && !!appliance?.online && app.kvmHasNativeScreen(appliance)
      && (!n.online || !remote) && (preview || app.consoleAccess(appliance).remote);
    const targets = cardTargets(n.id, appliance?.id ?? null, {
      palette: canStyle(n), chat: contact, share: contact,
      remote, wifi: allowed,
      sites: !!cons.sites || (canConnect && (app.sitesSupported(n) || kvm) && !!n.sites?.length),
      link: allowed || !!attachmentRoute(n),
      drives: !kvm && isAppNode(n) && (app.isMe(n.id) || app.isFleetMember(n.id) ||
        app.filesAllowed(n) || app.sharedFoldersFrom(n).length > 0 || (canConnect && app.filesSupported(n))),
      support: app.supportAllowed(n),
      terminal: !!cons.terminal || (canConnect && app.terminalSupported(n)),
      files: !!cons.files || (canConnect && app.filesSupported(n)),
      restartApp: !kvm && (canConnect || app.canRestartApp(n)),
      restartDevice: !kvm && (canConnect || app.canRestartDevice(n)),
      forget: n.kind !== "this" && !app.isMe(n.id),
    }, fallbackScreen);
    const bar = actionBar(targets, barWidths.get(n.id) ?? 0, menuOnly);
    const hasMenu = bar.overflow.length > 0 || allowed || app.canUpdateAllMyStuff(n);
    return { ...bar, powerId: targets.power, targets, st, hasMenu };
  }

  const opening = new SvelteSet<string>();
  async function runAction(e: MouseEvent, n: MeshNode, key: DeviceAction) {
    e.stopPropagation();
    const target = actionsFor(n).targets[key];
    if (!target || opening.has(n.id)) return;
    if ((key === "restartDevice" || key === "restartApp" || key === "forget") &&
        !(nodeMenu?.id === n.id && nodeMenu.confirm === key)) {
      nodeMenu = null;
      openNodeMenu(e, n.id, key);
      return;
    }
    // A gear item disappears as soon as the menu closes. Save its anchor
    // before opening the lease, then re-check both permission and binding.
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    nodeMenu = null;
    if (actionsFor(n,false).targets[key] !== target) {
      const peer = app.machineByAnyId(target);
      const access = peer && managerFor(peer);
      if (!access?.connect) return;
      opening.add(n.id);
      try {
        await access.connect(canonicalNodeId(target));
        const current = app.machineByAnyId(n.id);
        if (!current || !barWidths.has(n.id)) return;
        if (actionsFor(current,false).targets[key] !== target) {
          app.toast("warn", "Device access or the KVM attachment changed. Refresh and try again.");
          return;
        }
      } catch (error) {
        app.toast("warn", String(error));
        return;
      } finally {
        opening.delete(n.id);
      }
    }
    switch (key) {
      case "palette": appearance.editing = n; break;
      case "chat": app.openDirectRoom(target); break;
      case "share": app.openShareFlow(app.localId, target, app.existingShareCaps(app.localId, target)); break;
      case "remote": case "terminal": case "sites": case "files": app.openConsoleKind(target, key); break;
      case "drives": case "media": openDriveMenu(rect, n.id, target); break;
      case "power": openKvmPowerMenu(rect, target); break;
      case "wifi": void app.openKvmWifi(target); break;
      case "link": toggleKvmAttach(target); break;
      case "support": app.openSupport(target); break;
      case "refresh": void app.refreshNode(target); break;
      case "restartApp": void app.restartNodeApp(target); break;
      case "restartDevice": void app.restartNodeDevice(target); break;
      case "forget": void app.forgetNode(target); break;
    }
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
    return app.canClaimDevice && app.standingOf(n).claimable;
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

  // ---- per-node actions menu (the gear) -----------------------------
  //
  // Opened from a card's gear and positioned in viewport coordinates so it
  // can flip up / left to stay on screen — the cards live in a panned + zoomed
  // layer, so the menu is rendered OUTSIDE that layer (a top-level sibling) and
  // anchored with `position: fixed` from the gear's on-screen rect.
  let nodeMenu = $state<{ id: string; left: number; edge: number; above: boolean; confirm?: DeviceAction } | null>(null);
  let kvmPowerMenu = $state<{ kvmId: string; left: number; top: number } | null>(null);
  let fleetMenu = $state<{ id: string; left: number; top: number } | null>(null);
  let driveMenu = $state<{ anchorId: string; target: string; left: number; top: number } | null>(null);
  const MENU_W = 216;
  // Per-item height + container padding for the flip math below — the menu's
  // real height depends on which items this node offers.
  const MENU_ITEM_H = 56;
  const MENU_PAD = 12;

  /** Fleet eviction is deliberately two-step: the chip is an everyday status
   *  surface, so an exploratory click must never remove a device. */
  let fleetEvictArmed = $state<string | null>(null);

  function fleetMenuHeight(nodeId: string): number {
    const mn = app.node(nodeId);
    if (!mn || app.isMe(nodeId) || mn.kind === "this") return MENU_PAD + MENU_ITEM_H;
    const role = app.standingOf(mn).role;
    const iOwn = app.myFleetRole === "owner";
    const iManage = iOwn || app.myFleetRole === "manager";
    let items = 1; // Fleet settings is always available.
    if (app.isKvm(mn)) {
      // KVMs are fixed-role fleet appliances: eviction is their only member
      // action. Respect the same role authority as every other eviction.
      if ((role === "manager" && iOwn) || (role !== "owner" && role !== "manager" && iManage)) items += 1;
      return MENU_PAD + items * MENU_ITEM_H;
    }
    if (role === "owner") {
      if (iOwn) items += 1; // Demote to manager.
    } else if (role === "manager") {
      if (iOwn) items += 3; // Promote, demote, evict.
    } else {
      if (iOwn) items += 1; // Promote to manager.
      if (iManage) items += 1; // Evict a plain member.
    }
    return MENU_PAD + items * MENU_ITEM_H;
  }

  // Resolve the target before closing the menu. Template constants derived
  // from nodeMenu are re-evaluated as soon as we clear it.
  function updateFromMenu(node: MeshNode) {
    nodeMenu = null;
    if (app.kvmAllowed(node)) void app.updateKvm(node.id);
    else if (app.canUpdateAllMyStuff(node)) app.updateAllMyStuff(node.id);
  }

  function openNodeMenu(e: MouseEvent, nodeId: string, confirm?: DeviceAction) {
    e.stopPropagation();
    fleetMenu = null;
    driveMenu = null;
    fleetEvictArmed = null;
    kvmPowerMenu = null;
    if (nodeMenu?.id === nodeId) {
      nodeMenu = null; // toggle closed
      return;
    }
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    // Anchor the menu on the roomier side of the gear. Let its actual
    // contents determine the height, including wrapped labels at large fonts.
    const above = r.top > vh - r.bottom;
    const edge = Math.max(8, (above ? vh - r.top : r.bottom) + 6);
    const left = Math.max(8, Math.min(r.left, vw - MENU_W - 8));
    nodeMenu = { id: nodeId, left, edge, above, confirm };
  }

  function openKvmPowerMenu(rect: DOMRect, kvmId: string) {
    nodeMenu = null;
    fleetMenu = null;
    fleetEvictArmed = null;
    if (kvmPowerMenu?.kvmId === kvmId) {
      kvmPowerMenu = null;
      return;
    }
    const menuHeight = MENU_PAD + 4 * MENU_ITEM_H;
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - MENU_W - 8));
    const top = rect.bottom + menuHeight + 8 > window.innerHeight
      ? Math.max(8, rect.top - menuHeight - 6)
      : rect.bottom + 6;
    kvmPowerMenu = { kvmId, left, top };
  }

  function openFleetMenu(e: MouseEvent, nodeId: string) {
    e.stopPropagation();
    nodeMenu = null;
    driveMenu = null;
    kvmPowerMenu = null;
    fleetEvictArmed = null;
    if (fleetMenu?.id === nodeId) {
      fleetMenu = null;
      return;
    }
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const menuHeight = fleetMenuHeight(nodeId);
    const left = rect.left + MENU_W + 8 > window.innerWidth
      ? Math.max(8, rect.right - MENU_W)
      : Math.min(rect.left, window.innerWidth - MENU_W - 8);
    const top = rect.bottom + menuHeight + 8 > window.innerHeight
      ? Math.max(8, rect.top - menuHeight - 6)
      : rect.bottom + 6;
    fleetMenu = { id: nodeId, left, top };
  }

  function openDriveMenu(rect: DOMRect, nodeId: string, target: string) {
    nodeMenu = null;
    fleetMenu = null;
    kvmPowerMenu = null;
    if (app.browserWorkspace) {
      app.openTask("drives");
      return;
    }
    if (driveMenu?.anchorId === nodeId) {
      driveMenu = null;
      return;
    }
    const menuW = 346;
    const menuH = 430;
    const left = rect.left + menuW + 8 > window.innerWidth
      ? Math.max(8, rect.right - menuW)
      : Math.min(rect.left, window.innerWidth - menuW - 8);
    const top = rect.bottom + menuH + 8 > window.innerHeight
      ? Math.max(8, rect.top - menuH - 6)
      : rect.bottom + 6;
    driveMenu = { anchorId: nodeId, target, left, top };
  }

  // A resize or permission change can move the last menu item onto the card.
  $effect(() => {
    if (!nodeMenu || nodeMenu.confirm) return;
    const node = app.node(nodeMenu.id);
    if (!node || !actionsFor(node).hasMenu) nodeMenu = null;
  });

  // Close the menu on any outside pointer-down (the gear + the menu are exempt
  // so they can toggle / be clicked), and on Escape.
  $effect(() => {
    if (!nodeMenu && !kvmPowerMenu && !fleetMenu && !driveMenu) return;
    function onDown(e: PointerEvent) {
      const t = e.target as Element | null;
      if (!t?.closest?.(".node-menu, .node-gear, .kvm-power-trigger, .fleet-trigger, .drive-trigger, .drive-menu")) {
        nodeMenu = null;
        kvmPowerMenu = null;
        fleetMenu = null;
        driveMenu = null;
        fleetEvictArmed = null;
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        nodeMenu = null;
        kvmPowerMenu = null;
        fleetMenu = null;
        driveMenu = null;
        fleetEvictArmed = null;
      }
    }
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  });
</script>

{#snippet roomCard(room: VirtualRoom)}
  {@const joined = app.isJoinedAnywhere(room.id)}
  {@const present = app.roomPresentDevices(room)}
  <button class="room-node" class:joined data-room-node={room.id}
    onclick={() => app.joinRoom(room.id)} onpointerdown={(event) => event.stopPropagation()}>
    <span class="room-icon" aria-hidden="true">◉</span>
    <span class="room-copy">
      <strong>{room.name}</strong>
      <small>{joined ? "You're in this room" : "Not joined"} · {present.length} present</small>
    </span>
    {#if (app.roomKnocks[room.id]?.length ?? 0) > 0}<span class="room-knocks">Requests</span>{/if}
  </button>
{/snippet}

{#snippet cicon(kind: DeviceAction | "kvm" | "update" | "reset" | "gear")}
  {#if kind === "media" || kind === "support" || kind === "refresh" || kind === "restartApp" || kind === "restartDevice" || kind === "forget" || kind === "gear" || kind === "palette"}
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      {#if kind === "media"}
        <circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.6"/><path d="M6 11a6 6 0 0 1 5-5m2 12a6 6 0 0 0 5-5"/>
      {:else if kind === "support"}
        <circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/><path d="m6 6 3 3m6 6 3 3M6 18l3-3m6-6 3-3"/>
      {:else if kind === "gear"}
        <path d="m9.5 3 .6-1h3.8l.7 2.6 2.2 1.3 2.6-.7 2 3.5-1.9 2v2.6l1.9 2-2 3.5-2.6-.7-2.2 1.3-.7 2.6h-3.8l-.7-2.6-2.2-1.3-2.6.7-2-3.5 1.9-2v-2.6l-1.9-2 2-3.5 2.6.7 2.2-1.3Z"/><circle cx="12" cy="12" r="3.4"/>
      {:else if kind === "palette"}
        <path d="M12 3a9 9 0 1 0 0 18c5 0-2-7 5-7 7 0 4-11-5-11Z"/><path d="M7 13h.2M9 8h.2M14 7h.2M17 10h.2" stroke-width="3"/>
      {:else if kind === "forget"}
        <path d="M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15m-8 5v6m4-6v6"/>
      {:else if kind === "restartDevice"}
        <path d="M12 2v9m-5-6a9 9 0 1 0 10 0M3 4l4 1-1 4"/>
      {:else if kind === "restartApp"}
        <path d="M3 9a9 9 0 1 1 1 8M3 4v5h5M11 9l4 3-4 3Z"/>
      {:else}
        <path d="M4 10a8 8 0 0 1 14-4l2 3m0-5v5h-5M20 14a8 8 0 0 1-14 4l-2-3m0 5v-5h5"/>
      {/if}
    </svg>
  {:else if kind === "remote"}
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <rect x="3" y="4" width="18" height="13" rx="2" /><path d="M8 20h8M12 17v3" />
    </svg>
  {:else if kind === "files"}
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4l2 2.2H19a1.5 1.5 0 0 1 1.5 1.5V18a1.5 1.5 0 0 1-1.5 1.5H4.5A1.5 1.5 0 0 1 3 18Z" />
    </svg>
  {:else if kind === "drives"}
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M5 5.5h14l2 5.5H3z" /><rect x="3" y="11" width="18" height="7.5" rx="2" /><circle cx="17.5" cy="14.8" r=".8" fill="currentColor" stroke="none" />
    </svg>
  {:else if kind === "terminal"}
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <rect x="3" y="4.5" width="18" height="15" rx="2" /><path d="M7 9.5l3 2.5-3 2.5M12.5 15h4" />
    </svg>
  {:else if kind === "kvm"}
    <!-- The KVM's own web console: a monitor with the keyboard bar below —
         distinct from "remote" (no stand), since this opens the appliance's
         integrated UI, not an AllMyStuff console. -->
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <rect x="3" y="4" width="18" height="11" rx="2" /><rect x="5" y="18" width="14" height="3" rx="1" />
    </svg>
  {:else if kind === "update"}
    <!-- Update the app/firmware: download arrow inside a restart loop. -->
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M20 12a8 8 0 1 1-3-6.2" /><polyline points="17 3 17 6.5 20.5 6.5" /><path d="M12 7v7m0 0-3-3m3 3 3-3" />
    </svg>
  {:else if kind === "link"}
    <!-- Attach: the chain link that drops the target picker out. -->
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M10 13.5a4 4 0 0 0 6 .5l2.5-2.5a4 4 0 0 0-5.7-5.7L11.5 7" /><path d="M14 10.5a4 4 0 0 0-6-.5L5.5 12.5a4 4 0 0 0 5.7 5.7L12.5 17" />
    </svg>
  {:else if kind === "wifi"}
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true">
      <path d="M4 9.5a12 12 0 0 1 16 0M7 13a7.5 7.5 0 0 1 10 0M10 16.5a3 3 0 0 1 4 0" /><circle cx="12" cy="20" r=".8" fill="currentColor" stroke="none" />
    </svg>
  {:else if kind === "share"}
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <circle cx="6" cy="12" r="2.5" /><circle cx="18" cy="6" r="2.5" /><circle cx="18" cy="18" r="2.5" /><path d="m8.2 10.8 7.6-3.6M8.2 13.2l7.6 3.6" />
    </svg>
  {:else if kind === "chat"}
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M4 5.5h16v11H9l-5 3.5z" /><circle cx="9" cy="11" r=".7" fill="currentColor" stroke="none" /><circle cx="12" cy="11" r=".7" fill="currentColor" stroke="none" /><circle cx="15" cy="11" r=".7" fill="currentColor" stroke="none" />
    </svg>
  {:else if kind === "power"}
    <!-- The attached machine's power button, driven through the KVM's GPIO. -->
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M12 3v8" /><path d="M6.6 6.6a8 8 0 1 0 10.8 0" />
    </svg>
  {:else if kind === "reset"}
    <!-- The attached machine's reset line: a hard loop-around. -->
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <polyline points="3 5 3 10 8 10" /><path d="M4.6 14a8 8 0 1 0 1.6-7.4L3 10" />
    </svg>
  {:else}
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="8.5" /><path d="M3.5 12h17M12 3.5c2.5 2.4 2.5 14.6 0 17M12 3.5c-2.5 2.4-2.5 14.6 0 17" />
    </svg>
  {/if}
{/snippet}

<!-- The device card, shared by the graph (placed on the canvas) and the list
     (a flowing row). `placed` carries the graph coordinates; a null `placed`
     renders the same card as a full-width list row instead. Declared at the
     top level so both the graph's node layer and the list can render it — one
     card body means the two views can never drift apart. -->
{#snippet fleetGear(key: string, name: string)}
  {@const external = managed.get(key)}
  {#if key === "mine" || external}
    {@const label = external ? "Manage " + name + " · " + external.fleet.slice(0, 8) : "Fleet settings"}
    <button class="fleet-gear" title={label} aria-label={label}
      onclick={() => external ? external.open() : app.openSettings("fleet")}>
      {@render cicon("gear")}
    </button>
  {/if}
{/snippet}

{#snippet roleBadge(role: FleetRole)}
  <span class="role-badge" class:owner={role === "owner"} class:manager={role === "manager"}>
    {#if role === "owner"}
      <svg viewBox="0 0 20 18" aria-hidden="true"><path d="m2 4 4 4 4-6 4 6 4-4-2 10H4zM5 17h10"/></svg>
    {:else if role === "manager"}
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <rect x="6.5" y="1.5" width="7" height="4" rx="1.4"/>
        <path d="M6 3H4.5A1.5 1.5 0 0 0 3 4.5V17a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 17 17V4.5A1.5 1.5 0 0 0 15.5 3H14M6.5 10h7m-7 4h4"/>
      </svg>
    {/if}
    {role === "owner" ? "Owner" : role === "manager" ? "Manager" : "Member"}
  </span>
{/snippet}

{#snippet deviceCard(n: MeshNode, placed: Placed | null)}
  <!-- One derived standing drives every visual + affordance, so the node
       never shows contradictory state (e.g. "unclaimed" while wearing a
       fleet badge). It recomputes live from the fleet roster + the device's
       advert, so claiming or fleet changes reflect immediately. -->
  {@const bar = actionsFor(n)}
  {@const st = bar.st}
  {@const role = roleFor(n)}
  {@const status = n.online ? "Online" : n.needsTurn ? "Needs relay" : "Offline"}
  {@const host = app.isKvm(n) ? app.kvmTargetNode(n) : undefined}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="node"
    class:list={!placed}
    class:grid={!!placed}
    use:measureCard={n.id}
    class:self={st.self}
    class:shared={st.kind === "shared"}
    class:mine={st.mine && !st.self}
    class:unclaimed={st.kind === "free" || st.kind === "theirs"}
    class:claimable={st.claimable}
    class:meshonly={!st.app}
    class:selected={isSelected(n.id)}
    class:armed={armed && targetable(n)}
    class:dragover={dragOverId === n.id}
    class:dragging-node={nodeDrag?.id === n.id && nodeDrag.moved}
    class:grabbable={app.isMyDevice(n.id) && !isList}
    class:offline={!n.online}
    data-node-id={n.id}
    style={placed
      ? `left: ${placed.x - (placed.width ?? nodeW) / 2}px; top: ${placed.top ?? placed.y - nodeH / 2}px; width: ${placed.width ?? nodeW}px; min-height: ${nodeH}px;`
      : null}
    onpointerdown={(e) => onNodePointerDown(e, n)}
    onpointermove={(e) => onNodePointerMove(e, n)}
    onpointerup={(e) => onNodePointerUp(e, n)}
    onpointercancel={(e) => onNodePointerUp(e, n)}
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
  >
    <div class="node-top">
      <div class="node-id">
        {#if st.self && renamingSelf}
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
        {:else if st.self}
          <button
            class="node-label node-label-edit"
            title={"Rename " + displayName(n)}
            onclick={(e) => {
              e.stopPropagation();
              beginSelfRename(n);
            }}
          >{displayName(n)}<span aria-hidden="true">✎</span></button>
        {:else}
          <div class="node-label" title={displayName(n)}>{displayName(n)}</div>
        {/if}
      </div>
      <span class="presence" class:live={n.online} class:relay={!n.online && n.needsTurn}
        role="img" aria-label={status}
        title={n.needsTurn && !n.online ? "Direct connection failed. Add a TURN server to the mesh venue." : status}></span>
    </div>
    <div class="node-meta">
      {#if bar.targets.palette}
        <button class="avatar" title="Customize icon and colors" aria-label="Customize icon for {displayName(n)}"
          onclick={e => { e.stopPropagation(); appearance.editing = n; }}>
          <DeviceArt art={deviceArt(n)}/>
        </button>
      {:else}
        <span class="avatar"><DeviceArt art={deviceArt(n)}/></span>
      {/if}
      <div class="node-info">
        <div class="node-sub" title={host ? "Controls " + displayName(host) : n.summary?.cpu}>
          {#if host}KVM · {displayName(host)}
          {:else}{st.self ? "This device" : !st.app ? "Mesh only" : app.isKvm(n) ? "Hardware KVM" : systemLabel(n.summary?.os) || "Device"}{/if}
        </div>
        {#if st.inFleet}
          <button class="fleet-trigger" title="Manage fleet" aria-label="{displayName(n)} fleet options"
            aria-haspopup="menu" aria-expanded={fleetMenu?.id === n.id} onclick={e => openFleetMenu(e, n.id)}>
            {@render roleBadge(role ?? "member")}
          </button>
        {:else if role}
          {@render roleBadge(role)}
        {:else if !n.online && n.needsTurn}
          <span>Needs relay</span>
        {:else}
          <span>{st.shared ? "Shared" : st.claimable ? "Claimable" : st.kind === "free" ? "Unclaimed" : st.mine ? "Yours" : ""}</span>
        {/if}
      </div>
      {#if bar.hasMenu}
        <button class="cbtn node-gear" class:touch={menuOnly} title="Settings and more actions"
          aria-label="Settings for {displayName(n)}" aria-haspopup="menu" aria-expanded={nodeMenu?.id === n.id}
          onclick={e => openNodeMenu(e, n.id)}>{@render cicon("gear")}</button>
      {/if}
    </div>
    {#if !menuOnly}
    <div class="node-consoles" aria-busy={opening.has(n.id)} data-bar={n.id} use:measureBar>
      {#each bar.visible as key (key)}
        {#if key === "power" && bar.powerId}
          <KvmPowerTooltip nodeId={bar.powerId} suppressed={kvmPowerMenu?.kvmId === bar.powerId}>
            {#snippet children(description)}
              <button class="cbtn kvm-power-trigger" class:power-on={bar.powerId && app.kvmPowerIndicatorOn(bar.powerId)}
                aria-label="Power for {displayName(n)}" aria-describedby={description}
                aria-haspopup="menu" aria-expanded={kvmPowerMenu?.kvmId === bar.powerId}
                onclick={e => runAction(e, n, key)}>{@render cicon(key)}</button>
            {/snippet}
          </KvmPowerTooltip>
        {:else}
          <button class="cbtn" class:drive-trigger={key === "media" || key === "drives"}
            class:active={key === "link" && app.kvmRevealed === n.id}
            disabled={key === "refresh" && app.isRefreshing(n.id)}
            title={actionLabels[key]} aria-label="{actionLabels[key]} · {displayName(n)}"
            onclick={e => runAction(e, n, key)}>{@render cicon(key)}</button>
        {/if}
      {/each}
    </div>
    {/if}
    <!-- Grid and list rows reserve space for an open drawer. -->
    {#if st.self && st.app && !st.inFleet && !st.offering}
      <!-- Your own device, not in a fleet: offer it for adoption. -->
      <button
        class="node-drawer make-claimable"
        title="Offer this device so another of your machines can adopt it into a fleet"
        onclick={(e) => { e.stopPropagation(); void app.setLocalClaimable(true); }}
      >🔒 Make claimable</button>
    {:else if st.claimable && app.canClaimDevice && claimRevealed === n.id}
      <!-- A claimable device you tapped: the Claim button slides in. -->
      <button
        class="node-drawer claim-go"
        onclick={(e) => { e.stopPropagation(); app.openClaim(n.id); claimRevealed = null; }}
      >＋ Claim this device</button>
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

{#if appearance.editing}
  <DevicePicker node={appearance.editing}/>
{/if}
<div class="device-map">
  {#if !mobile}
    <div class="map-head">
      <strong>Devices</strong>
      <span>{totals.online} of {totals.total} online</span>
      <div class="zoombar">
        <button
          class="zbtn"
          class:active={view === "grid"}
          title="Grid view: grouped by fleet"
          aria-label="Grid view, grouped by fleet"
          onclick={() => setView("grid")}>⊞</button
        >
        <button
          class="zbtn"
          class:active={view === "list"}
          title="List view: a searchable, fleet-grouped roster"
          aria-label="List view, grouped by fleet"
          onclick={() => setView("list")}>☰</button
        >
        {#if !isList}
          <span class="zsep"></span>
          <button class="zbtn" title="Zoom out (Ctrl/⌘ −)" onclick={() => applyZoom(width / 2, height / 2, zoom / 1.2)}>−</button>
          <button class="zbtn wide" title="Reset view (Ctrl/⌘ 0)" onclick={resetView}>{Math.round(zoom * 100)}%</button>
          <button class="zbtn" title="Zoom in (Ctrl/⌘ +)" onclick={() => applyZoom(width / 2, height / 2, zoom * 1.2)}>+</button>
        {/if}
      </div>
    </div>
  {/if}
<div
  class="canvas"
  class:panning
  class:marqueeing={gesture?.kind === "marquee"}
  class:armed
  bind:this={canvas}
  style:touch-action={isList ? "pan-y" : null}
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
    bind:this={scroller}
    onscroll={onScroll}
  >
    <div class="stage" style="width: {stageW}px; height: {stageH}px;">
      <!-- edge layer -->
      <svg class="edges" width={stageW} height={stageH} aria-hidden="true">
        <g transform={layerTransformSvg}>
      {#each roomEdges as tth (tth.id)}
        <path class="wire-room" data-room-edge
          d="M {tth.x1} {tth.y1} C {tth.x1} {(tth.y1 + tth.y2) / 2} {tth.x2} {(tth.y1 + tth.y2) / 2} {tth.x2} {tth.y2}"
          fill="none" />
      {/each}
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
    {#each roomGrid.placed as placed (placed.room.id)}
      <div class="placed-room" data-room-key={"room:" + placed.room.id} use:measureCard={"room:" + placed.room.id}
        style="width: {roomCardWidth}px; left: {placed.x - roomCardWidth / 2}px; top: {placed.top}px;">
        {@render roomCard(placed.room)}
      </div>
    {/each}
    {#each sections as s, i (s.key)}
      <!-- grid view only: one labelled band per fleet -->
      <div
        class="section"
        class:mine={s.key === "mine"}
        class:unknown={s.key === "unknown"}
        class:dragover={dragOverSection === s.key}
        data-section-key={s.key}
        data-section-label={s.label}
        style:--group={s.key === "mine" ? "#51e4c0" : s.key === "unknown" ? "#9498ab" : ["#8bc0fa","#bd99ff","#f2a0c0","#f4bc7d"][i%4]}
        style="left: {s.x}px; top: {s.y}px; width: {s.w}px; height: {s.h}px;"
      >
        <div class="section-header" style:height="{Math.ceil(42 * cardScale)-2}px">
          <button class="section-head"
          aria-expanded={!folded.has(s.key)}
          onclick={() => folded.has(s.key) ? folded.delete(s.key) : folded.add(s.key)}>
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
            <path d="m2 4 4 4 4-4" stroke="currentColor" stroke-width="1.5" fill="none"/>
          </svg>
          <span class="section-name" title={s.label}>{s.label}</span>
          </button>
          {@render fleetGear(s.key, s.label)}
          <span class="section-count">{s.online} / {s.count} online</span>
        </div>
      </div>
    {/each}
    {#each layout as p (p.node.id)}
      {@render deviceCard(p.node, p)}
    {/each}
      </div>
    </div>
  </div>

  {#if isList}
    <!-- The list view: a search bar tucked against the top edge of the centre
         area, then fleet-grouped rows scrolling beneath it. The only view on
         phones, optional on desktop. -->
    <div class="list-view">
      <div class="list-search">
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
            placeholder="Search your stuff…"
            aria-label="Search your stuff"
            bind:value={listQuery}
          />
          {#if listQuery}
            <button class="list-search-clear" aria-label="Clear search" onclick={() => (listQuery = "")}>✕</button>
          {/if}
        </div>
      </div>
      <div class="list-scroll" bind:this={listScroll}>
        {#if app.rooms.length}
          <section class="room-list" aria-label="Rooms">
            {#each app.rooms as room (room.id)}
              {@render roomCard(room)}
            {/each}
          </section>
        {/if}
        {#if filteredListGroups.length === 0}
          <div class="list-noresults" aria-live="polite">
            {#if graphNodes.length === 0}
              <div class="list-noresults-orb">🧦</div>
              <div class="list-noresults-title">Getting your stuff together…</div>
              <div class="list-noresults-sub">Scanning this machine and waiting for peers to appear.</div>
            {:else}
              <div class="list-noresults-orb">🔍</div>
              <div class="list-noresults-title">Nothing matches “{listQuery}”</div>
              <div class="list-noresults-sub">Try a device name, an OS, a chip, or a mesh.</div>
            {/if}
          </div>
        {:else}
          {#each filteredListGroups as g (g.key)}
            <section
              class="list-group"
              class:mine={g.key === "mine"}
              class:claimable={g.key === CLAIMABLE_KEY}
              class:unknown={g.key === "unknown"}
            >
              <header class="list-group-head">
                <span class="lg-icon" aria-hidden="true">{listGroupIcon(g.key)}</span>
                <span class="lg-label">{g.label}</span>
                {@render fleetGear(g.key, g.label)}
                <span class="lg-count">{g.rows.length}</span>
              </header>
              <div class="list-rows">
                {#each g.rows as n (n.id)}
                  {@render deviceCard(n, null)}
                {/each}
              </div>
            </section>
          {/each}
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

  {#if nodeDrag?.moved && dragPos}
    <!-- The ghost that follows the cursor while a device is being dragged onto
         another device or fleet to start a share. -->
    <div class="ghost" class:ready={!!dropTargetLabel} style="left: {dragPos.x}px; top: {dragPos.y}px;">
      <span class="ghost-card">🔗 {dragLabel}</span>
      <span class="ghost-tip">
        {dropTargetLabel ? `New share → ${dropTargetLabel}` : "Drop on a device or fleet to share"}
      </span>
    </div>
  {/if}

  {#if lineTip}
    <div class="line-tip" style="left: {lineTip.x}px; top: {lineTip.y}px;">{lineTip.text}</div>
  {/if}

  {#if graphNodes.length === 0 && !isList}
    <div class="empty" aria-live="polite">
      <div class="empty-orb">🧦</div>
      <div class="empty-title">Getting your stuff together…</div>
      <div class="empty-sub">Scanning this machine and waiting for peers to appear.</div>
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

{#if driveMenu}
  <div
    class="node-menu drive-menu"
    role="menu"
    aria-label="Mapped drives"
    style="left: {driveMenu.left}px; top: {driveMenu.top}px;"
  >
    <DrivePanel target={driveMenu.target} />
  </div>
{/if}

<!-- Fleet actions live on the badge itself. Like the gear menu, this is a
     viewport-fixed sibling of the transformed graph so it never scales,
     clips, or wanders away from its trigger while near an edge. -->
{#if fleetMenu}
  {@const fleetId = fleetMenu.id}
  {@const fleetNode = app.node(fleetId)}
  {@const fleetSt = fleetNode ? app.standingOf(fleetNode) : null}
  {@const fleetSelf = app.isMe(fleetId) || fleetNode?.kind === "this"}
  {@const fleetKvm = app.isKvm(fleetNode)}
  {@const iOwn = app.myFleetRole === "owner"}
  {@const iManage = iOwn || app.myFleetRole === "manager"}
  <div
    class="node-menu fleet-menu"
    role="menu"
    aria-label={`${fleetNode ? displayName(fleetNode) : "Device"} fleet options`}
    style="left: {fleetMenu.left}px; top: {fleetMenu.top}px;"
  >
    {#if !fleetSelf && !fleetKvm && fleetSt?.role === "owner" && iOwn}
      <button
        class="nm-item"
        role="menuitem"
        onclick={() => {
          void app.grantFleetRole(fleetId, "manager");
          fleetMenu = null;
        }}
      >
        <span class="nm-icon" aria-hidden="true">↓</span>
        <span class="nm-text">
          <span class="nm-label">Demote to manager</span>
          <span class="nm-sub">remove owner authority</span>
        </span>
      </button>
    {:else if !fleetSelf && !fleetKvm && fleetSt?.role === "manager" && iOwn}
      <button
        class="nm-item"
        role="menuitem"
        onclick={() => {
          void app.grantFleetRole(fleetId, "owner");
          fleetMenu = null;
        }}
      >
        <span class="nm-icon" aria-hidden="true">★</span>
        <span class="nm-text">
          <span class="nm-label">Promote to owner</span>
          <span class="nm-sub">grant full fleet authority</span>
        </span>
      </button>
      <button
        class="nm-item"
        role="menuitem"
        onclick={() => {
          void app.withdrawFleetRole(fleetId);
          fleetMenu = null;
        }}
      >
        <span class="nm-icon" aria-hidden="true">↓</span>
        <span class="nm-text">
          <span class="nm-label">Demote to member</span>
          <span class="nm-sub">remove management authority</span>
        </span>
      </button>
    {:else if !fleetSelf && !fleetKvm && fleetSt?.role !== "owner" && fleetSt?.role !== "manager" && iOwn}
      <button
        class="nm-item"
        role="menuitem"
        onclick={() => {
          void app.grantFleetRole(fleetId, "manager");
          fleetMenu = null;
        }}
      >
        <span class="nm-icon" aria-hidden="true">↑</span>
        <span class="nm-text">
          <span class="nm-label">Promote to manager</span>
          <span class="nm-sub">grant device-management authority</span>
        </span>
      </button>
    {/if}

    {#if !fleetSelf && ((fleetSt?.role === "manager" && iOwn) || (fleetSt?.role !== "owner" && fleetSt?.role !== "manager" && iManage))}
      <button
        class="nm-item evict"
        class:armed={fleetEvictArmed === fleetId}
        role="menuitem"
        onclick={() => {
          if (fleetEvictArmed === fleetId) {
            fleetEvictArmed = null;
            void app.kickFleetMember(fleetId);
            fleetMenu = null;
          } else {
            fleetEvictArmed = fleetId;
            setTimeout(() => {
              if (fleetEvictArmed === fleetId) fleetEvictArmed = null;
            }, 3500);
          }
        }}
      >
        <span class="nm-icon" aria-hidden="true">✕</span>
        <span class="nm-text">
          <span class="nm-label">Evict from fleet</span>
          <span class="nm-sub">{fleetEvictArmed === fleetId ? "click again to confirm" : "remove this device from your fleet"}</span>
        </span>
      </button>
    {/if}

    <button
      class="nm-item fleet-settings-item"
      role="menuitem"
      onclick={() => {
        fleetMenu = null;
        app.openSettings("fleet");
      }}
    >
      <span class="nm-icon" aria-hidden="true">⚙</span>
      <span class="nm-text">
        <span class="nm-label">Fleet settings</span>
        <span class="nm-sub">name, members, roles &amp; fleet key</span>
      </span>
    </button>
  </div>
{/if}

{#if kvmPowerMenu}
  {@const kvmId = kvmPowerMenu.kvmId}
  <div
    class="node-menu kvm-power-menu"
    role="menu"
    aria-label="Power (via KVM)"
    style="left: {kvmPowerMenu.left}px; top: {kvmPowerMenu.top}px;"
  >
    {#each kvmPowerActions(app.node(kvmId)?.kvm?.powerControl) as item (item.action)}
      <button
        class="nm-item"
        role="menuitem"
        onclick={() => {
          void app.kvmFeature(kvmId, item.action);
          kvmPowerMenu = null;
        }}
      >
        <span class="nm-icon" aria-hidden="true">{item.icon}</span>
        <span class="nm-text">
          <span class="nm-label">{item.label}</span>
          <span class="nm-sub">{item.detail}</span>
        </span>
      </button>
    {/each}
  </div>
{/if}

<!-- The per-node actions menu, rendered at the component root (outside the
     panned/zoomed `.nodes` layer) so its `position: fixed` anchors to the
     viewport, and flipped up/left by `openNodeMenu` to stay on screen. -->
{#if nodeMenu}
  {@const menuId = nodeMenu.id}
  {@const mn = app.node(menuId)}
  <div class="node-menu" role="menu"
    style:left="{nodeMenu.left}px"
    style:top={nodeMenu.above ? undefined : nodeMenu.edge + "px"}
    style:bottom={nodeMenu.above ? nodeMenu.edge + "px" : undefined}
    class:touch={menuOnly}
    style:max-height="calc(100vh - {nodeMenu.edge + 8}px)">
    {#if mn}
      {@const bar = actionsFor(mn)}
      {#if nodeMenu.confirm}
        {@const key = nodeMenu.confirm}
        <strong class="confirm-device">{displayName(mn)}</strong>
        <button class="nm-item armed" role="menuitem" disabled={!bar.targets[key]}
          onclick={e => runAction(e, mn, key)}>
          <span class="nm-icon">{@render cicon(key)}</span>
          <span class="nm-text"><span class="nm-label">{actionLabels[key]}?</span>
            <span class="nm-sub">{key === "forget" ? "End session and remove this device" : "Disconnect active sessions"}</span>
          </span>
        </button>
        <button class="nm-item" role="menuitem" onclick={() => nodeMenu = null}>Cancel</button>
      {:else}
        {#each bar.overflow as key (key)}
          <button class="nm-item" role="menuitem" disabled={key === "refresh" && app.isRefreshing(mn.id)}
            onclick={e => runAction(e, mn, key)}>
            <span class="nm-icon">{@render cicon(key)}</span>
            <span class="nm-label">{actionLabels[key]}</span>
          </button>
        {/each}
        {#if app.kvmAllowed(mn)}
          <button class="nm-item" role="menuitem" disabled={app.isKvmUpdating(menuId)}
            onclick={() => updateFromMenu(mn)}>
            <span class="nm-icon">{@render cicon("update")}</span><span class="nm-label">Update KVM</span>
          </button>
        {:else if app.canUpdateAllMyStuff(mn)}
          <button class="nm-item" role="menuitem" onclick={() => updateFromMenu(mn)}>
            <span class="nm-icon">{@render cicon("update")}</span><span class="nm-label">Update AllMyStuff</span>
          </button>
        {/if}
      {/if}
    {/if}
  </div>
{/if}

<style>
  .placed-room { position: absolute; pointer-events: auto; }
  .room-node {
    display: flex; align-items: center; gap: 0.65rem; width: 100%; min-height: 70px;
    text-align: left; color: var(--ink); padding: 0.63rem 0.72rem;
    background: var(--surface); border: 1px solid var(--line-strong); border-radius: var(--r-md);
  }
  .room-node:hover { border-color: var(--accent); }
  .room-node.joined { border-color: var(--ok); }
  .room-node.joined small { color: var(--ok); }
  .room-icon { color: var(--accent); font-size: calc(1.35 * var(--ui-font-unit, 1rem)); }
  .room-copy { min-width: 0; }
  .room-node strong { display: block; font-size: calc(0.88 * var(--ui-font-unit, 1rem)); overflow-wrap: anywhere; }
  .room-node small { display: block; color: var(--ink-soft); font-size: calc(0.72 * var(--ui-font-unit, 1rem)); margin-top: 0.16rem; }
  .room-knocks { color: var(--accent); font-size: calc(0.68 * var(--ui-font-unit, 1rem)); white-space: nowrap; margin-left: auto; }
  .wire-room { stroke: oklch(0.76 0.15 320 / 0.64); stroke-width: 2; stroke-dasharray: 5 5; pointer-events: none; }
  .room-list { display: grid; gap: 0.55rem; padding: 0.7rem; }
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
  /* Grid view's fleet bands — quiet containers behind the nodes. */
  .section {
    position: absolute; border: 1px solid color-mix(in srgb,var(--group) 36%,var(--line));
    background: linear-gradient(150deg,color-mix(in srgb,var(--group) 6%,transparent),transparent 78%),#11101d99;
    border-radius: 16px;
  }
  .section.unknown { border-style:dashed; }
  .section.dragover { border-color:var(--c-share); background:var(--c-share-soft); }
  .section-header {
    position:relative; display:flex; align-items:center; gap:5px; padding:0 11px; color:var(--group);
    font-size:calc(.88 * var(--ui-font-unit)); pointer-events:auto;
  }
  .section-head {
    display:flex; min-width:0; align-items:center; gap:7px; padding:0;
    border:none; background:transparent; color:inherit; font:inherit; cursor:pointer; text-align:left;
  }
  .section-head::after { content:""; position:absolute; inset:0; border-radius:14px; }
  .fleet-gear {
    position:relative; flex:none; display:grid; place-items:center; width:1.85em; height:1.85em;
    border:1px solid color-mix(in srgb,currentColor 25%,transparent); border-radius:7px;
    background:color-mix(in srgb,currentColor 7%,transparent); color:inherit; padding:0; cursor:pointer;
    font:inherit;
  }
  .fleet-gear svg { width:1.1em; height:1.1em; }
  .fleet-gear:hover, .fleet-gear:focus-visible { background:var(--accent-soft); color:var(--accent); border-color:currentColor; }
  .list-group-head .fleet-gear { width:30px; height:30px; }
  .section-head svg { flex:none; }
  .section-head[aria-expanded=false] svg { transform:rotate(-90deg); }
  .section-head:hover .section-name { text-decoration:underline; }
  .section-name { font-weight:700; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
  .section-count { margin-left:auto; color:var(--ink-soft); font-size:.86em; white-space:nowrap; }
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
  /* The device being dragged (the original stays in place; a ghost rides the
     cursor), and the one it's hovering over — the share-drop target in the
     sharing concept's violet. */
  /* Your own devices are draggable (to start a share) — show the grab hand,
     except in connect mode (tap to connect) or while already dragging. */
  .node.grabbable:not(.armed):not(.dragging-node) {
    cursor: grab;
  }
  .node.dragging-node {
    opacity: 0.8;
    cursor: grabbing;
  }
  .node.dragover {
    border-color: var(--c-share);
    box-shadow: 0 0 0 3px var(--c-share-soft), var(--shadow-lg);
  }
  .node.offline { background:#141321; }
  .offline .avatar { filter:grayscale(.86);opacity:.65; }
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
  .node-top { display:flex; align-items:flex-start; gap:7px; }
  .avatar {
    flex:none; width:clamp(32px,calc(2.65 * var(--ui-font-unit)),54px); aspect-ratio:1.12;
    border:0; background:transparent; border-radius:6px; padding:0; cursor:pointer;
  }
  span.avatar { display:block; cursor:inherit; }
  button.avatar:hover { background:var(--accent-soft); outline:1px solid var(--accent); }
  .node-id {
    min-width: 0;
    flex: 1;
  }
  .node-label {
    font:inherit; font-size:calc(.9 * var(--ui-font-unit)); font-weight:700;
    line-height: 1.2;
    display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2; line-clamp:2;
    overflow-wrap:anywhere; overflow:hidden; text-overflow:ellipsis;
  }
  .node-label-edit {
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
  .node-label-edit span {
    margin-left:4px;
    flex: none;
    font-size: calc(0.7 * var(--ui-font-unit, 1rem));
    color: var(--ink-faint);
    opacity: 0.55;
  }
  .node-label-edit:hover span,
  .node-label-edit:focus-visible span {
    color: var(--accent-ink);
    opacity: 1;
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
  .node-sub {
    font-size: calc(0.72 * var(--ui-font-unit, 1rem));
    color:var(--ink-soft);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  /* The gear's actions menu — fixed-positioned, flipped on screen by JS. */
  .node-menu {
    position: fixed;
    z-index: 70;
    width: min(216px, calc(100vw - 16px));
    background: var(--surface);
    border: 1px solid var(--line-strong);
    border-radius: var(--r-md);
    box-shadow: var(--shadow-lg);
    padding: 0.3rem;
    display: flex;
    flex-direction: column;
    gap: 0.12rem;
    animation: nmenu 0.12s ease;
    max-height: calc(100vh - 16px);
    overflow-y: auto;
  }
  .node-menu.drive-menu {
    width: min(346px, calc(100vw - 16px));
    padding: 0.3rem;
    overflow-x: hidden;
    overscroll-behavior: contain;
  }
  @keyframes nmenu {
    from {
      opacity: 0;
      transform: translateY(-3px);
    }
  }
  .nm-item {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    gap: 0.5rem;
    width: 100%;
    text-align: left;
    border: none;
    background: transparent;
    padding: 0.4rem 0.5rem;
    border-radius: var(--r-sm);
    cursor: pointer;
    color: var(--ink);
  }
  .nm-item:hover {
    background: var(--accent-soft);
  }
  /* The armed half of the reboot's two-step confirm reads as the warning
     it is. */
  .nm-item.armed {
    background: var(--danger-soft);
  }
  .nm-item.armed .nm-label {
    color: var(--danger);
  }
  .fleet-menu .nm-item.evict:not(.armed) .nm-icon,
  .fleet-menu .nm-item.evict:not(.armed) .nm-label {
    color: var(--danger);
  }
  .fleet-menu .nm-item.evict:hover {
    background: var(--danger-soft);
  }
  .fleet-menu .fleet-settings-item {
    margin-top: 0.12rem;
    border-top: 1px solid var(--line);
    border-radius: 0 0 var(--r-sm) var(--r-sm);
  }
  .nm-icon {
    font-size: calc(0.95 * var(--ui-font-unit, 1rem));
    width: 1.1rem;
    text-align: center;
    flex-shrink: 0;
  }
  .nm-text {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .nm-label {
    font-weight: 600;
    font-size: calc(0.85 * var(--ui-font-unit, 1rem));
  }
  .nm-sub {
    font-size: calc(0.72 * var(--ui-font-unit, 1rem));
    color: var(--ink-faint);
  }
  .confirm-device { overflow-wrap:anywhere; padding:6px; }
  .nm-icon svg { display:block; width:17px; height:17px; }
  .node-meta {
    display:flex; gap:8px; align-items:center; color:var(--ink-soft);
    font-size:calc(.73 * var(--ui-font-unit)); line-height:1.4;
  }
  .node-info { min-width:0; }
  .presence {
    box-sizing:border-box; flex:none; width:8px; height:8px; margin:calc(.54 * var(--ui-font-unit) - 4px) 1px 0 0;
    border-radius:50%; border:1.5px solid #9291ab;
  }
  .presence.live { background:#5ae7b6; border-color:#5ae7b6; box-shadow:0 0 0 3px #5ae7b616; }
  .presence.relay { background:#f6b34e; border-color:#f6b34e; }
  .fleet-trigger { display:flex; color:inherit; font:inherit; cursor:pointer; padding:0; background:transparent; border:none; }
  .role-badge { display:flex; align-items:center; gap:4px; }
  .role-badge svg { width:1.08em; height:1.08em; stroke:currentColor; stroke-width:1.6; stroke-linecap:round; stroke-linejoin:round; fill:none; }
  .role-badge.owner { color:#f4cb81; }
  .role-badge.manager { color:#9ccaff; }
  .fleet-trigger:hover .role-badge,.fleet-trigger[aria-expanded=true] .role-badge { color:var(--accent); }
  .node-consoles {
    display:flex; align-items:center; gap:2px; margin-top:auto; padding-top:5px;
    border-top:1px solid #323145; min-width:0;
  }
  .cbtn,.node-consoles :global(.trigger) { flex:1 1 0; min-width:0; max-width:31px; }
  .cbtn {
    height:25px; padding:0; border:1px solid transparent; border-radius:6px;
    display:grid; place-items:center; color:#c4c2d9; background:transparent; cursor:pointer;
  }
  .cbtn svg { width:16px; height:16px; }
  .node-consoles[aria-busy=true] .cbtn {cursor:progress;opacity:.65}
  .cbtn.power-on { color:#55e9b4; }
  .node-gear {
    margin-left:auto; align-self:flex-end; flex:none; width:26px; height:26px;
    color:#c4c2d9; background:#252436;
  }
  .node-gear.touch { width:42px; max-width:none; height:42px; border-radius:10px; }
  .node-gear.touch svg { width:20px; height:20px; }
  .node-menu.touch .nm-item { min-height:42px; flex-shrink:0; }
  .node-gear svg { width:15px;height:15px; }
  .cbtn:hover,.cbtn.active,.cbtn[aria-expanded=true] { color:var(--accent); background:var(--accent-soft); border-color:var(--accent); }
  .cbtn:disabled { opacity:.5; cursor:wait; }
  .cbtn:disabled svg { animation:scanning 1s linear infinite; }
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
  .map-head { display:flex; align-items:center; gap:10px; padding:14px 16px 0; flex-wrap:wrap; }
  .map-head strong { font-size:calc(1.35 * var(--graph-font-unit, 1rem)); }
  .map-head span { color:var(--ink-soft); font-size:.8rem; }
  @container (max-width:460px) { .map-head > span {display:none} }
  .zoombar {
    margin-left:auto; display:flex; align-items:center; gap:2px;
    background:var(--surface); border:1px solid var(--line); border-radius:10px; padding:2px;
  }
  .zbtn {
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

  /* ---- list view ----------------------------------------------------- */

  /* The graph scroller is kept mounted but hidden in list mode (the shared
     device-card snippet lives inside it); the list draws over the same canvas. */
  .scroller.hidden {
    display: none;
  }

  /* The list fills the canvas as a flex column: a fixed search bar tucked
     against the top edge, then the scrolling roster beneath it.
     Keep sticky fleet headers and drawers below the connect-mode banner. */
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
    max-width: 680px;
    margin: 0 auto;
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

  /* One fleet per group, a centred column so the list reads as a column on a
     wide desktop as cleanly as it fills a phone. */
  .list-group {
    max-width: 680px;
    margin: 0 auto 1.4rem;
  }
  .list-group:last-child {
    margin-bottom: 0;
  }
  /* The fleet header sticks under the search bar as its devices scroll past,
     so you never lose which fleet you're looking at in a long roster. */
  .list-group-head {
    position: sticky;
    top: 0;
    z-index: 4;
    display: flex;
    align-items: center;
    gap: 0.45rem;
    padding: 0.5rem 0.15rem 0.55rem;
    font-size: calc(0.82 * var(--ui-font-unit, 1rem));
    font-weight: 750;
    letter-spacing: 0.01em;
    color: var(--ink-soft);
    background: linear-gradient(
      180deg,
      var(--bg) 55%,
      oklch(0.135 0.022 285 / 0)
    );
  }
  .lg-icon {
    font-size: calc(0.9 * var(--ui-font-unit, 1rem));
    line-height: 1;
  }
  .lg-label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .lg-count {
    font-size: calc(0.66 * var(--ui-font-unit, 1rem));
    font-weight: 700;
    background: var(--surface-2);
    border: 1px solid var(--line);
    border-radius: var(--r-pill);
    padding: 0.02rem 0.42rem;
    color: var(--ink-faint);
  }
  /* Your fleet wears the fleet green; the claim shelf wears the brand accent —
     the same concept colours the graph's bands use. */
  .list-group.mine .lg-label {
    color: var(--c-fleet-ink);
  }
  .list-group.claimable .lg-label {
    color: var(--accent-ink);
  }
  .list-group.claimable .lg-icon {
    color: var(--accent);
    font-weight: 800;
  }
  .list-group.claimable .lg-count {
    background: var(--accent-soft);
    border-color: var(--accent);
    color: var(--accent-ink);
  }

  .list-rows {
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
  }
  /* The device card as a list row: a full-width card in normal flow (the graph
     absolutely-positions and fixes its width; the list lets it breathe). */
  .node.list {
    position: relative;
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

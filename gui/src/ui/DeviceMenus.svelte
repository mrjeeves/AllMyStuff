<script module lang="ts">
  import type { DeviceAction } from "../device-map";
  export { cicon };
</script>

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
  {:else if kind === "meshes"}
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true">
      <path d="M10 6 5 16m9-10 5 10M8 18h8"/><circle cx="12" cy="4.5" r="3"/><circle cx="5" cy="18.5" r="3"/><circle cx="19" cy="18.5" r="3"/>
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

<script lang="ts">
  import Icon from "./tasks/Icon.svelte";
  import { SvelteSet } from "svelte/reactivity";
  import { actionLabels } from "../device-map";
  import { appearance } from "../device-appearance.svelte";
  import { deviceActions } from "../device-actions";
  import { displayName, type MeshNode } from "../types";
  import { kvmPowerActions } from "../kvm-power-actions";
  import { app } from "../store.svelte";
  import { inbox } from "../chat.svelte";
  import NetworkMenu from "./NetworkMenu.svelte";
  import { deviceMeshes, type DeviceMesh, type MeshEdit } from "../tauri";
  import DrivePanel from "./DrivePanel.svelte";

  let { expanded = false, actionsFor = deviceActions, menuOnly = true, connect, meshManager, toggleKvmAttach }: {
    meshManager?: (node: MeshNode) => ((key?:string, enabled?:boolean, edit?:MeshEdit) => Promise<DeviceMesh[]>) | undefined;
    actionsFor?: (node: MeshNode, preview?: boolean) => ReturnType<typeof deviceActions>;
    menuOnly?: boolean;
    expanded?: boolean;
    connect?: (id: string, target: string) => Promise<boolean>;
    toggleKvmAttach?: (id: string) => void;
  } = $props();

  export function active() {
    return { node: nodeMenu?.id, fleet: fleetMenu?.id, power: kvmPowerMenu?.kvmId };
  }
  export function busy(id: string) { return opening.has(id); }

  const opening = new SvelteSet<string>();
  export async function runAction(e: MouseEvent, n: MeshNode, key: DeviceAction) {
    e.stopPropagation();
    const preview = actionsFor(n);
    const target = preview.targets[key];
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
    const managementFirst = preview.canConnect && target===n.id && !app.managedAccess(target)
      && ["remote","terminal","sites","files","drives","power","media"].includes(key);
    if (managementFirst || actionsFor(n,false).targets[key] !== target) {
      if (!connect) return;
      opening.add(n.id);
      try {
        if (!await connect(n.id, target)) return;
        const current = app.machineByAnyId(n.id);
        if (!current) return;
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
      case "update": updateFromMenu(n); break;
      case "meshes": openMeshes(rect, target); break;
      case "palette": appearance.editing = n; break;
      case "chat": {
        const chat = inbox.threads.find(t => t.kind === "fleet" &&
          t.peers.some(p => app.isSameMachine(p.id, target)));
        if (!chat) {
          app.toast("info", "Connect this fleet in Chat to start a conversation.");
          break;
        }
        app.openTask("rooms", undefined, chat.key);
        break;
      }
      case "share": app.reviewShare({peer:target}); break;
      case "remote": case "terminal": case "sites": case "files": app.openConsoleKind(target, key); break;
      case "drives": case "media": openDriveMenu(rect, n.id, target); break;
      case "power": openKvmPowerMenu(rect, target); break;
      case "wifi": void app.openKvmWifi(target); break;
      case "link": toggleKvmAttach?.(target); break;
      case "support": app.openSupport(target); break;
      case "refresh": void app.refreshNode(target); break;
      case "restartApp": void app.restartNodeApp(target); break;
      case "restartDevice": void app.restartNodeDevice(target); break;
      case "forget": void app.forgetNode(target); break;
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
  type MeshPopup = { id:string; left:number; edge:number; above:boolean; busy:boolean; rows:DeviceMesh[]; error?:string };
  let meshMenu = $state<MeshPopup | null>(null);
  function openMeshes(rect: DOMRect, id: string) {
    const above = rect.top > window.innerHeight - rect.bottom;
    meshMenu = { id, above, left:rect.left,
      edge:Math.max(8,(above ? window.innerHeight - rect.top : rect.bottom) + 6), busy:false, rows:[] };
    void loadMeshes();
  }
  async function loadMeshes(key?:string, enabled?:boolean, edit?:MeshEdit) {
    const menu = meshMenu;
    if (!menu || menu.busy) return;
    menu.error = undefined;
    menu.busy = true;
    try {
      const node = app.machineByAnyId(menu.id);
      if (!node) return;
      const request = meshManager?.(node) ?? ((name?:string, on?:boolean, op?:MeshEdit) => deviceMeshes(menu.id, name, on, op));
      menu.rows = await request(key, enabled, edit);
      if (app.isMe(menu.id)) await app.refreshNetworkLists();
      // KVM firmware confirms a request in its next presence advert.
      for (let i=0; menu.rows.some(row => row.pending) && i<8; i++) {
        await new Promise(resolve => setTimeout(resolve, 1000));
        if (meshMenu !== menu) return;
        const rows = await request();
        if (rows.find(row => row.key === key)?.on === enabled) menu.rows = rows;
        else if (i === 7) {
          menu.rows = rows;
          menu.error = "No confirmation yet. Check the device and try again.";
        }
      }
    } catch (error) { menu.error = String(error); }
    finally { menu.busy = false; }
  }
  $effect(() => {
    if (!meshMenu) return;
    const node = app.machineByAnyId(meshMenu.id);
    if (!node || !actionsFor(node,false).targets.meshes) meshMenu = null;
  });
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
    if (app.ownedFleet?.supports_limited && iManage && (role==="member" || role==="limited")) items+=1;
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
    else if (app.isMe(node.id) || app.canUpdateAllMyStuff(node)) app.updateAllMyStuff(node.id);
    else if (app.isMyDevice(node.id)) void app.checkDeviceRelease(node);
  }

  export function openNodeMenu(e: MouseEvent, nodeId: string, confirm?: DeviceAction) {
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

  export function openFleetMenu(e: MouseEvent, nodeId: string) {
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
    if (!meshMenu && !nodeMenu && !kvmPowerMenu && !fleetMenu && !driveMenu) return;
    function onDown(e: PointerEvent) {
      const t = e.target as Element | null;
      if (!t?.closest?.(".mesh-popup")) meshMenu = null;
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
        meshMenu = null;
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

{#if meshMenu}
  {@const target = app.machineByAnyId(meshMenu.id)}
  {#if target}
    <div class="mesh-popup" style:left="clamp(8px, {meshMenu.left}px, 100vw - min(19rem,85vw) - 8px)"
      style:top={meshMenu.above ? undefined : meshMenu.edge+"px"}
      style:bottom={meshMenu.above ? meshMenu.edge+"px" : undefined}
      style:max-height="calc(100dvh - {meshMenu.edge+8}px)">
      {#key meshMenu.id}
      <NetworkMenu device={displayName(target)} rows={meshMenu.rows} busy={meshMenu.busy} error={meshMenu.error} toggle={loadMeshes} edit={(key,op)=>loadMeshes(key,undefined,op)} />
      {/key}
    </div>
  {/if}
{/if}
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
{#snippet fleetActions(fleetId:string, heading=false)}
  {@const fleetNode = app.node(fleetId)}
  {@const fleetSt = fleetNode ? app.standingOf(fleetNode) : null}
  {@const fleetSelf = app.isMe(fleetId) || fleetNode?.kind === "this"}
  {@const fleetKvm = app.isKvm(fleetNode)}
  {@const iOwn = app.myFleetRole === "owner"}
  {@const iManage = iOwn || app.myFleetRole === "manager"}
  {#if fleetNode && !fleetSelf && app.isFleetMember(fleetId) && iManage}
    <div class="fleet-actions">
      {#if heading}<div class="fleet-heading">Fleet</div>{/if}
      {#if app.ownedFleet?.supports_limited && (fleetSt?.role==="member" || fleetSt?.role==="limited")}
        <button class="nm-item" role="menuitem" onclick={()=>{
          if(fleetSt?.role==="limited")void app.withdrawFleetRole(fleetId);
          else void app.grantFleetRole(fleetId,"limited");
          fleetMenu=null;nodeMenu=null;
        }}>
         <span class="nm-icon"><Icon name="shield" size={16}/></span>
         <span class="nm-text">
           <span class="nm-label">{fleetSt.role==="limited"?"Make member":"Make Limited"}</span>
           <span class="nm-sub">{fleetSt.role==="limited"?"Allow automatic fleet control":"Allow explicit grants only"}</span>
         </span>
        </button>
      {/if}
    {#if !fleetSelf && !fleetKvm && fleetSt?.role === "owner" && iOwn}
      <button
        class="nm-item"
        role="menuitem"
        onclick={() => {
          void app.grantFleetRole(fleetId, "manager");
          fleetMenu = null;
          nodeMenu = null;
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
          nodeMenu = null;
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
          nodeMenu = null;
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
          nodeMenu = null;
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
          nodeMenu = null;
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
          <span class="nm-label">Remove from fleet</span>
          <span class="nm-sub">{fleetEvictArmed === fleetId ? "click again to confirm" : "remove this device from your fleet"}</span>
        </span>
      </button>
    {/if}

    </div>
  {/if}
{/snippet}

{#if fleetMenu}
  {@const fleetId = fleetMenu.id}
  {@const fleetNode = app.node(fleetId)}
  <div
    class="node-menu fleet-menu"
    role="menu"
    aria-label={`${fleetNode ? displayName(fleetNode) : "Device"} fleet options`}
    style="left: {fleetMenu.left}px; top: {fleetMenu.top}px;"
  >
    {@render fleetActions(fleetId)}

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
        {#if expanded}{@render fleetActions(menuId,true)}{/if}
        {#each bar.overflow as key (key)}
          <button class="nm-item" role="menuitem" disabled={key === "refresh" && app.isRefreshing(mn.id)}
            onclick={e => runAction(e, mn, key)}>
            <span class="nm-icon">{@render cicon(key)}</span>
            <span class="nm-label">{actionLabels[key]}</span>
          </button>
        {/each}
        {#if !expanded && app.kvmAllowed(mn)}
          <button class="nm-item" role="menuitem" disabled={app.isKvmUpdating(menuId)}
            onclick={() => updateFromMenu(mn)}>
            <span class="nm-icon">{@render cicon("update")}</span><span class="nm-label">Update KVM</span>
          </button>
        {:else if !expanded && app.canUpdateAllMyStuff(mn)}
          <button class="nm-item" role="menuitem" onclick={() => updateFromMenu(mn)}>
            <span class="nm-icon">{@render cicon("update")}</span><span class="nm-label">Update AllMyStuff</span>
          </button>
        {/if}
      {/if}
    {/if}
  </div>
{/if}

<style>
  .mesh-popup { position:fixed; z-index:70; width:min(19rem,85vw); }
  .mesh-popup :global(.net-menu) { max-height:inherit; width:100%; box-sizing:border-box; }
  .fleet-actions:not(:has(button)) { display:none; }
  .fleet-heading { font-size:.74rem; color:var(--ink-faint); font-weight:700; padding:.35rem .6rem; }
  .fleet-actions:has(.fleet-heading) { border-bottom:1px solid var(--line); margin-bottom:4px; padding-bottom:4px; }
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
  .node-menu.touch .nm-item { min-height:42px; flex-shrink:0; }
</style>

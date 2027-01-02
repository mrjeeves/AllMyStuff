import { localMovie } from "./movie-wallpaper";
import { policyId, failurePrefix, isPolicy, readIncident, type Policy, type Failure } from "./security";
import { canPreview, clearSnapshot, snapshotKey } from "./widget-snapshot";
import { imagePrefix, imageRef, type ImageRef } from "./widget-file";
import { windowRefresh } from "./window-refresh";
import { canonicalNodeId } from "./device-presence";
import { discardPageSave, pageStorage, savePrefix } from "./page-saves";
import { checkSwitch, movePlacements, type SwitchReview, type SwitchData } from "./library-switch";
import { matchesReview } from "./app-setup";
import { appData, dataArea, discardVolume, sharedBlock } from "./app-data";
import {
  savedLayouts,
  projectHome,
  routeHome,
  layoutKey,
  readSelection,
  selectionKey,
  validTitle,
  isPlacement,
} from "./saved-layouts";
import { portableWidget, fleetWidgets, widgetEdits, type Cell, type Widget } from "./widget-grid";
import {
  appFrame,
  frameOf,
  framePages,
  independentCopy,
  releaseFrame,
  syncChoices,
  syncPage,
  widgetFrame,
  withFrameEdits,
  type PageSelection,
} from "./page-frames";
import { artworkReader, artworkEdits } from "./app-artwork";
import { FleetRecovery, type HomeDevice, type RecoveryGroup } from "./fleet-recovery";
import { appRecords, isMobile, isTauri, onApps, purgeAppTombstones } from "./tauri";
import { desktopStartupMs } from "./refresh-flow";
import {
  layoutPrefix,
  change,
  launcherGroups,
  quickLaunch,
  snapshotQuickLaunch,
  gridGroups,
  pinShortcut,
  arrange,
  autoArrange,
  setAutoArrange,
  forgetPosition,
  iconCell,
  placeIcon,
  tileRanks,
  moveTile,
  editLauncherGroup,
  memberKey,
  readBackground,
  setBackground,
  type AppGroup,
  type Background,
} from "./app-layout";
import { appIds } from "./task-navigation";
import type { CanvasMutation } from "./tauri";
import type { CanvasRecord } from "./files-canvas";
import { appIcon, canBundle, companionState, contentSize, makeMine, maxPackage, readInstallation, type Installation, type MineOptions } from "./fleet-apps";
import { connectActivity, startActivity } from "./app-activity";

// The frontend receives the current fleet’s app document only.
// No app data is executed on receipt. A checklist entry is a separate
// register so checking off one item cannot overwrite a different item.
export type Entry = { id: string; text: string; done: boolean };
import {connectBundles,saveBundle} from "./bundle-cache";
const localKey = "ams.apps.preview.v1";
import { checkPin, checkReceipt, type Pin } from "./domain-format";
import { readSources, receiptPrefix, sitePrefix, pinKey, sourceOf, trust, recoverArchive, type Release } from "./domain-library";
export class AppLibrary {
  domains = $state.raw(readSources([]));
  async rememberSite(pin:Pin, remove=false,stopChecks=false) {
    if(!remove)trust(this,checkPin(pin));
    const edits=[change(sitePrefix+pinKey(pin.url),remove?null:pin)];
    if(remove && stopChecks){
      for(const record of this.installed){
        const source=sourceOf(this,record);
        if(source?.follow && source.pin.url===pin.url)
          edits.push(change(receiptPrefix+record.app.id,{...source,follow:false}));
      }
    }
    await this.apply(edits);
  }
  async followSite(record:Installation, source:Release) {
    if(!record.instance || record.receivedFrom || record.source!=="copy" || !this.installed.includes(record))
      throw Error("Review the installation again.");
    trust(this,source.pin);
    await this.write(receiptPrefix+record.app.id,checkReceipt({...source,instance:record.instance}));
  }
  previousFleets = $state.raw<RecoveryGroup[]>([]);
  private recovery?: FleetRecovery;
  forgetPrevious(scope: string, id: string) {
    this.recovery?.forget(scope, id);
    this.previousFleets = this.recovery?.previous ?? [];
  }
  installed = $state.raw<Installation[]>([]);
  lists = $state.raw(new Map<string, Entry[]>());
  private layout = $state.raw(new Map<string, unknown>());
  activeLayout = $state("");
  widgetImages = $state.raw(new Map<string,ImageRef>());
  async publishWidgetImage(scope:string,id:string,value:ImageRef) {
    const ref=imageRef(value);
    if(!scope || scope!==this.scope || !this.ready || !id.startsWith(imagePrefix) || !ref)throw Error("Widget changed.");
    await this.commit([change(id,ref)]);
  }
  widgets = $state.raw<Widget[] | null>(null);
  tombstones = $state(0);
  saveWidgets(value: Widget[], starters?: Widget[], placement?: { id: string; frame: string }) {
    const edits = widgetEdits(this.widgets, value, starters).map(([id, data]) => change(id, data));
    const moved = value.find((w) => w.id === placement?.id);
    if (placement && moved && portableWidget(moved.pin.key) && this.widgetFrame(moved.id) !== placement.frame)
      edits.push(change(widgetFrame + moved.id, placement.frame ? { id: placement.frame } : null));
    for (const w of this.widgets ?? [])
      if (this.widgetFrame(w.id) && !value.some((v) => v.id === w.id))
        edits.push(change(widgetFrame + w.id, null));
    return this.apply(edits);
  }
  widgetFrame(id: string) {
    return frameOf(this.layout, widgetFrame + id);
  }
  pack<T extends { key: string; group?: AppGroup }>(
    grid: { columns: number; size: number },
    cards: T[],
    pins: Widget[],
    starter = false
  ) {
    return framePages(grid, cards, pins, starter, this.layout);
  }
  pageChoices(id: string) {
    return syncChoices(this.source, this.activeLayout, id);
  }
  syncPage(page: PageSelection, selected: string[]) {
    return this.commit(syncPage(this.source, this.activeLayout, this.keys, page, selected));
  }
  releasePage(id: string) {
    return this.commit(routeHome(releaseFrame(this.layout, id), this.activeLayout));
  }
  async purge(scope: string) {
    if (!this.ready || scope !== this.scope || !scope || this.local)
      throw Error("Reopen Danger Zone in your fleet.");
    const epoch = this.generation;
    const count = await purgeAppTombstones(scope);
    if (epoch === this.generation) await this.refreshing;
    return count;
  }
  private keys = $derived([...appIds, ...this.installed.map(memberKey)]);
  shortcuts = $derived(quickLaunch(this.layout, this.keys, !!this.activeLayout));
  hidden = $derived(new Set(this.keys.filter(key => !this.shortcuts.includes(key) &&
    (this.layout.get(layoutPrefix + "hidden/" + key) as { hidden?: unknown } | undefined)?.hidden === true)));
  private allGroups = $derived(launcherGroups(this.layout, this.keys));
  groups = $derived(gridGroups(this.allGroups, [...this.shortcuts, ...this.hidden]));
  // The visible page is local to this screen, independent of fleet order.
  launcherOffset = -1;
  launcherWidget = "";
  launcherFrame = "";
  reveal = $state("");
  pin(index: number, key: string) {
    if (key && !this.keys.includes(key)) throw Error("This app is no longer installed.");
    const edits = pinShortcut(this.shortcuts, index, key, this.layout);
    if (this.hidden.has(key)) edits.push(change(layoutPrefix + "hidden/" + key, null));
    return this.apply(edits);
  }
  async showOnHome(key: string, visible: boolean) {
    if (!this.keys.includes(key)) throw Error("This app moved. Reopen App Library.");
    const slot = this.shortcuts.indexOf(key);
    const edits = !visible && slot >= 0 ? pinShortcut(this.shortcuts, slot, "", this.layout) : [];
    edits.push(change(layoutPrefix + "hidden/" + key, visible ? null : { hidden: true }));
    await this.apply(edits);
    if (visible) this.reveal = this.groups.find(g => g.members.includes(key))?.id ?? key;
  }
  automatic = $derived(autoArrange(this.layout));
  arrange<T extends { key: string; title: string }>(tiles: T[], inside = false) {
    return arrange(this.layout, tiles, inside);
  }
  setAutomatic(enabled: boolean) {
    return this.apply([setAutoArrange(enabled)]);
  }
  place(
    from: string,
    cell: Cell,
    frame: string,
    natural: { key: string; group?: AppGroup }[],
    displaced?: string
  ) {
    const slot = this.shortcuts.indexOf(from);
    const source = natural.find(t => t.key === from);
    if (this.automatic || (!source && slot < 0)) throw Error("Choose an app in Manual order.");
    const edits = slot < 0 ? [] : pinShortcut(this.shortcuts, slot, "", this.layout);
    // A deliberate drag out of the dock puts the app on Home even when
    // removing it via the shortcut picker would restore a previous folder.
    if (slot >= 0) {
      const group = this.allGroups.find(g => g.members.includes(from));
      if (group)
        edits.push(...editLauncherGroup(this.layout, group, group.name, group.members.filter(k => k !== from)));
    }
    const ranks = tileRanks(this.layout, source ? natural : [...natural, { key: from }], false);
    edits.push(placeIcon(from, ranks.get(from)!, cell));
    if (displaced && iconCell(this.layout, displaced) && ranks.has(displaced))
      edits.push(placeIcon(displaced, ranks.get(displaced)!));
    for (const key of source?.group?.members ?? [from])
      if (frameOf(this.layout, appFrame + key) !== frame)
        edits.push(change(appFrame + key, frame ? { id: frame } : null));
    return this.apply(edits);
  }
  move(
    keys: string[],
    from: string,
    to: string,
    inside = false,
    natural?: { key: string; group?: AppGroup }[],
    side?: "before" | "after"
  ) {
    if (inside || !natural || this.automatic)
      return this.apply(moveTile(this.layout, keys, from, to, inside, natural));
    const members = (key: string) => natural.find((t) => t.key === key)?.group?.members ?? [key];
    const frame = (key: string) => frameOf(this.layout, appFrame + members(key)[0]);
    const id = frame(to);
    const target = iconCell(this.layout, to);
    if (target && from !== to) return this.place(from, target, id, natural, to);
    const within = keys.filter((k) => k === from || frame(k) === id);
    const edits = moveTile(this.layout, within, from, to, false, natural, side);
    if (frame(from) !== id)
      for (const key of members(from)) edits.push(change(appFrame + key, id ? { id } : null));
    return this.apply(edits);
  }
  background = $derived(readBackground(this.layout));
  customBackground = $derived(!("preset" in this.background) || this.background.preset !== "Default");
  ready = $state(false);
  error = $state("");
  private generation = 0;
  private revision = 0;
  private refreshing?: Promise<void>;
  private scope = "";
  private localDevice = "";
  private local = false;
  policy = $state.raw<Policy | null>(null);
  incidents = $state.raw<Failure[]>([]);
  ownerEnvelope = $state.raw<unknown>(null);
  securityScope = $state("");
  async saveOwners(envelope:import("./owner-security").Envelope) {
    await this.commit([change(":security/owners",envelope)]);
  }
  async savePolicy(value: Policy | null, expected: Policy | null) {
    if (this.policy !== expected) throw Error("PIN settings changed. Reopen Security.");
    const epoch = this.generation;
    await this.write(policyId, value);
    // The returned snapshot can be superseded by another window or fleet update.
    // Only show a saved state for the policy that actually won.
    const saved = this.policy;
    const matches = value === null
      ? saved === null
      : saved && (Object.keys(value) as (keyof Policy)[]).every(key => value[key] === saved[key]);
    if (epoch !== this.generation || !this.ready || !matches) {
      throw Error("Couldn’t confirm your PIN settings. Check Security before trying again.");
    }
  }
  async recordFailure(report: Failure, slot: number, scope: string) {
    if (scope !== this.securityScope || !this.ready) throw Error("Fleet changed.");
    await this.write(failurePrefix + report.source + "/" + slot, report);
  }
  async localFailure(scope: string, source: string, slot: number) {
    if (scope !== this.securityScope || !this.ready) return null;
    const records = this.local ? this.preview() : await appRecords(scope);
    const row = records.find((r) => !r.deleted && r.id === failurePrefix + source + "/" + slot);
    return row && (this.local || row.stamp.actor === source) ? readIncident(row.value, source) : null;
  }
  private source: CanvasRecord[] = [];
  private saves = $state.raw<CanvasRecord[]>([]);
  // References travel with the installation in the same namespace as saves.
  // Never accept a path, digest or replacement record from the app frame.
  originals(record:Installation, fleet:string|null) {
    const epoch=this.generation;
    const prefix=savePrefix+record.app.id+"/"+record.instance+"/original/";
    const current=()=>!!fleet && !!record.instance && this.scope===fleet && this.ready && !this.error &&
      this.generation===epoch && this.installed.includes(record);
    const key=(ref:string)=>{
      if(!current() || typeof ref!=="string" || !/^ff1-[a-f0-9]{32}$/.test(ref))throw Error("Invalid file reference.");
      return prefix+ref;
    };
    return {
      current,
      get:(ref:string)=>{
        const id=key(ref);
        return this.saves.find(r=>r.kind==="preference" && r.id===id)?.value;
      },
      set:(ref:string,value:import("./app-export").Original|null)=>this.commit([change(key(ref),value)])
    };
  }
  data(record:Installation, fleet:string|null, device:string) {
    const epoch=this.generation;
    const current=()=>this.scope===(fleet??"") && this.ready && !this.error && this.generation===epoch &&
      !!record.app.page && this.installed.includes(record);
    return appData(record,fleet??"",device,{
      actor:canonicalNodeId(device),
      records:()=>current()?this.saves:[],
      commit:changes=>{
        if(!current())throw Error("App or fleet changed.");
        return this.commit(changes);
      }
    },current);
  }
  progress(record: Installation, fleet: string | null, device: string) {
    const epoch = this.generation;
    const current = () => !!fleet && this.scope === fleet && this.ready && !this.error &&
      epoch === this.generation && this.installed.includes(record);
    return pageStorage(fleet, device, record, current() ? {
      actor: canonicalNodeId(device),
      records: () => current() ? this.saves : [],
      commit: changes => {
        if (!current()) throw Error("App or fleet changed. Reopen the app.");
        return this.commit(changes);
      },
    } : undefined);
  }
  private choiceKey = "";
  layouts = $state.raw<ReturnType<typeof savedLayouts>>([]);
  selectLayout(id: string) {
    if (!this.ready || (id && !this.layouts.some((l) => l.id === id))) throw Error("Layout unavailable.");
    localStorage.setItem(this.choiceKey, JSON.stringify({ scope: this.scope, id }));
    this.launcherOffset = -1;
    this.launcherFrame = this.launcherWidget = "";
    this.read(this.source);
  }
  async saveLayout(name: string, original?: string) {
    const next = name.trim();
    if (next.toLowerCase() === "home") throw Error("Home is the default layout. Choose a different name.");
    if (!validTitle(next)) throw Error("Enter a layout name up to 40 characters.");
    if (original && !this.layouts.some((l) => l.id === original)) throw Error("Layout unavailable.");
    if (this.layouts.some((l) => l.id !== original && l.name.toLowerCase() === next.toLowerCase()))
      throw Error("Choose a different name.");
    const epoch = this.generation;
    const id = original || crypto.randomUUID();
    const mutations = [change(layoutKey(id), { name: next })];
    if (!original) {
      const copy = projectHome(this.source, this.activeLayout)
        .filter((r) => !r.deleted && isPlacement(r.id))
        .map((r) => independentCopy(r.id, r.value as object));
      copy.push(...snapshotQuickLaunch(this.layout, !!this.activeLayout));
      mutations.push(...routeHome(copy, id));
    }
    await this.apply(mutations);
    if (!original && epoch === this.generation) this.selectLayout(id);
  }
  async deleteLayout(id: string) {
    if (!this.layouts.some((l) => l.id === id)) throw Error("Layout unavailable.");
    const previous = this.backgroundFor(id);
    const key = layoutKey(id);
    const changes = this.source
      .filter((r) => !r.deleted && r.id.startsWith(key + "/"))
      .map((r) => change(r.id, null));
    // Hide the profile first, even when a long-lived layout needs multiple batches.
    const epoch = this.generation;
    changes.unshift(change(key, null));
    while (changes.length && epoch === this.generation) await this.apply(changes.splice(0, 512));
    if (epoch === this.generation) this.releaseMovie(previous);
  }
  private read(records: CanvasRecord[]) {
    this.domains=readSources(records);
    this.securityScope = this.scope;
    const owners=records.find(r=>r.id===":security/owners"&&!r.deleted)?.value??null;
    if(JSON.stringify(owners)!==JSON.stringify(this.ownerEnvelope))this.ownerEnvelope=owners;
    const pin = records.find((r) => r.id === policyId && !r.deleted)?.value;
    if (isPolicy(pin)) {
      if (JSON.stringify(this.policy) !== JSON.stringify(pin)) this.policy = pin;
    } else this.policy = null;
    const seen = new Set<string>();
    this.incidents = records
      .flatMap((r) => {
        if (r.deleted || !r.id.startsWith(failurePrefix)) return [];
        const incident = readIncident(r.value, this.local ? (r.value as Failure)?.source : r.stamp.actor);
        if (!incident || seen.has(incident.id) || !r.id.startsWith(failurePrefix + incident.source + "/"))
          return [];
        seen.add(incident.id);
        return [incident];
      })
      .sort((a, b) => b.at - a.at);
    this.source = records;
    // A layout points at verified Fleetfiles content. Never put pixels in
    // library records, app packages, layout exports or invitations.
    const images=new Map<string,ImageRef>();
    for(const r of records){
      if(r.deleted || r.kind!=="preference" || !r.id.startsWith(imagePrefix))continue;
      const value=imageRef(r.value);
      if(value)images.set(r.id,value);
    }
    if(JSON.stringify([...images])!==JSON.stringify([...this.widgetImages]))this.widgetImages=images;
    this.saves = records.filter(r => r.id.startsWith(savePrefix) && !r.deleted);
    this.layouts = savedLayouts(records);
    const selected = readSelection(this.choiceKey, this.scope);
    this.activeLayout = this.layouts.some((l) => l.id === selected) ? selected : "";
    this.tombstones = records.filter((r) => r.deleted).length;
    records = projectHome(records, this.activeLayout);
    const restoreArtwork = artworkReader(records);
    const apps: Installation[] = [],
      lists = new Map<string, Entry[]>();
    const layout = new Map<string, unknown>();
    const existing = new Map(this.installed.map((r) => [r.app.id, r]));
    const widgets = fleetWidgets(records);
    if (JSON.stringify(widgets) !== JSON.stringify(this.widgets)) this.widgets = widgets;
    for (const record of records) {
      if (record.kind !== "preference" || record.deleted || record.id.startsWith(savePrefix)) continue;
      const key = record.id;
      if (key.startsWith(layoutPrefix)) {
        layout.set(key, record.value);
        continue;
      }
      try {
        if (!key.includes(":")) {
          const entry = readInstallation(restoreArtwork(record.value));
          if (entry.app.id === key) {
            const old = existing.get(key);
            // Keep running apps and pending reviews valid across unrelated layout events.
            apps.push(old && JSON.stringify(old) === JSON.stringify(entry) ? old : entry);
          }
        } else {
          const [app, id, ...rest] = key.split(":");
          const value = record.value as Entry;
          if (
            rest.length ||
            !/^[a-f0-9-]{36}$/.test(id) ||
            typeof value?.text !== "string" ||
            value.text.length > 240 ||
            typeof value.done !== "boolean"
          )
            continue;
          const rows = lists.get(app) ?? [];
          rows.push({ id, text: value.text, done: value.done });
          lists.set(app, rows);
        }
      } catch {
        /* Unsupported records do not block unrelated apps. */
      }
    }
    // Also discard a local preview when another device uninstalls the app.
    for (const old of existing.values()) {
      if (canPreview(old) && !apps.some(r => r.app.id === old.app.id && r.instance === old.instance))
        void clearSnapshot(snapshotKey(old)).catch(() => {});
    }
    this.installed = apps.sort(
      (a, b) => a.app.name.localeCompare(b.app.name, "en") || a.app.id.localeCompare(b.app.id, "en")
    );
    this.layout = layout;
    this.lists = lists;
    if (this.recovery) {
      this.recovery.observe(this.scope, this.installed);
      this.previousFleets = this.recovery.previous;
    }
    this.ready = true;
    this.error = "";
  }
  private preview(): CanvasRecord[] {
    return JSON.parse(localStorage.getItem(localKey) ?? "[]");
  }
  connect(scope: string, browser: boolean, device?: HomeDevice, localId = device?.id ?? "local") {
    const disconnectActivity = connectActivity(scope, localId);
    const disconnectBundles=connectBundles(scope,localId,()=>this.installed,!!device,async(area,id)=>{
      const valid=()=>this.ready && this.scope===scope && this.installed.some(r=>r.app.page && dataArea(r)===area);
      if(!valid())return;
      const blob=await sharedBlock(scope,localId,area,id);
      return valid()?blob:undefined;
    }, async (ref,progress)=>{
      const record=this.installed.find(r=>r.app.page?.bundle?.sha256===ref.sha256);
      const receipt=record && sourceOf(this,record);
      if(!this.ready || !receipt?.follow || !record) return;
      return recoverArchive(record,receipt,progress);
    });
    this.domains=readSources([]);
    this.localDevice = localId;
    this.choiceKey = selectionKey(localId);
    this.source = [];
    this.widgetImages = new Map();
    this.saves = [];
    this.layouts = [];
    this.activeLayout = "";
    this.previousFleets = [];
    this.recovery = device ? new FleetRecovery(device) : undefined;
    if (!scope && this.recovery?.resetStandalone) localStorage.removeItem(this.choiceKey);
    this.launcherOffset = -1;
    this.launcherWidget = this.launcherFrame = "";
    this.reveal = "";
    this.scope = scope;
    this.tombstones = 0;
    this.widgets = null;
    this.error = "";
    this.local = !isTauri() && !browser;
    this.ready = false;
    this.installed = [];
    this.lists = new Map();
    this.layout = new Map();
    const epoch = ++this.generation;
    let stop: (() => void) | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const fetchLatest = async () => {
      clearTimeout(retry);
      const token = ++this.revision;
      try {
        // Only retry the initial read. Never replay a mutation or an import
        // when the local node changes owner during desktop startup.
        let records: Awaited<ReturnType<typeof appRecords>>;
        try {
          records = this.local ? this.preview() : await appRecords(scope);
        } catch (err) {
          if (epoch !== this.generation || token !== this.revision) return;
          if (this.ready || !isTauri() || isMobile() || performance.now() >= desktopStartupMs) throw err;
          retry = setTimeout(refresh, 800);
          return;
        }
        if (epoch !== this.generation || token !== this.revision) return;
        if (!scope && this.recovery?.resetStandalone) {
          // Never issue a reset against a fleet. Keep standalone installs,
          // their artwork and data, clearing just old standalone placements.
          const reset = records.filter(
            (r) => !r.deleted && (isPlacement(r.id) || r.id.startsWith(layoutKey("")))
          );
          if (reset.length) {
            if (this.local) {
              records = records.filter((r) => !reset.includes(r));
              localStorage.setItem(localKey, JSON.stringify(records));
            } else {
              records = await appRecords(
                "",
                reset.slice(0, 512).map((r) => change(r.id, null))
              );
              if (reset.length > 512 && epoch === this.generation && token === this.revision) {
                refresh();
                return;
              }
            }
          }
        }
        if (epoch === this.generation && token === this.revision) this.read(records);
      } catch (err) {
        if (epoch === this.generation && token === this.revision) this.error = String(err);
      }
    };
    const refresh = () => {
      if (epoch === this.generation) this.refreshing = fetchLatest();
    };
    void onApps((changed) => {
      if (epoch === this.generation && changed === scope) void refresh();
    })
      .then((remove) => {
        if (epoch !== this.generation) return remove();
        stop = remove;
        void refresh();
      })
      .catch(() => void refresh());
    const sync = (e: StorageEvent) => {
      if (e.key === this.choiceKey || (this.local && e.key === localKey)) refresh();
    };
    window.addEventListener("storage", sync);
    window.addEventListener("focus", refresh);
    const unsubscribe = windowRefresh.subscribe(() => {
      refresh();
      return this.refreshing;
    });
    return () => {
      clearTimeout(retry);
      this.generation++;
      this.installed = [];
      this.lists = new Map();
      this.layout = new Map();
      this.ready = false;
      disconnectBundles();
      disconnectActivity();
      stop?.();
      window.removeEventListener("storage", sync);
      unsubscribe();
      window.removeEventListener("focus", refresh);
    };
  }
  private write(id: string, value: object | null) {
    return this.apply([change(id, value)]);
  }
  private async apply(mutations: CanvasMutation[], beforeCommit?: () => CanvasMutation[]) {
    if (!this.ready) throw Error("The app library is still loading.");
    if (!mutations.length) return;
    const generation=this.generation;
    for(const mutation of mutations){
      const ref=(mutation.value as Installation | null)?.app?.page?.bundle;
      if(ref && !mutation.id.includes(":")) await saveBundle(ref);
    }
    if(generation!==this.generation) throw Error("Fleet changed. Try again.");
    const edits = artworkEdits(mutations, this.installed, this.layout);
    const batch = withFrameEdits(this.source, this.activeLayout, this.layout, this.keys, edits);
    // Placement replacements already contain the right namespace for each saved layout.
    if (beforeCommit) batch.push(...beforeCommit());
    return this.commit(batch);
  }
  private async commit(mutations: CanvasMutation[]) {
    if (!this.ready) throw Error("The app library is still loading.");
    if (!mutations.length) return;
    if (mutations.length > 512) throw Error("Change fewer apps at a time.");
    const epoch = this.generation;
    if (this.local) {
      const records = new Map(this.preview().map((r) => [r.id, r]));
      let counter = Math.max(Date.now(), ...Array.from(records.values(), (r) => r.stamp.counter));
      for (const mutation of mutations) {
        if (mutation.deleted) records.delete(mutation.id);
        else records.set(mutation.id, { ...mutation, stamp: { actor: "preview", counter: ++counter } });
      }
      const snapshot = [...records.values()];
      localStorage.setItem(localKey, JSON.stringify(snapshot));
      this.read(snapshot);
    } else {
      const token = ++this.revision;
      const records = await appRecords(this.scope, mutations);
      if (epoch === this.generation && token === this.revision) this.read(records);
      else {
        // A remote commit may supersede the snapshot started by our own
        // write. Wait for the winning refresh before selecting the result.
        let pending: Promise<void> | undefined;
        while (epoch === this.generation && pending !== this.refreshing) {
          pending = this.refreshing;
          await pending;
        }
      }
    }
  }
  async saveGroup(
    original: AppGroup | undefined,
    name: string,
    members: string[],
    natural?: { key: string; group?: AppGroup }[]
  ) {
    const current = this.groups.find((g) => g.id === original?.id);
    if (
      original &&
      (!current || current.name !== original.name || current.members.join("/") !== original.members.join("/"))
    )
      throw Error("This group changed. Reopen it to review the latest apps.");
    const available = new Set(this.keys.filter((key) => !this.shortcuts.includes(key) && !this.hidden.has(key)));
    for (const group of this.groups)
      if (group !== current) for (const key of group.members) available.delete(key);
    if (members.some((k) => !available.has(k))) throw Error("An app moved or was removed. Reopen the group.");
    const stored = this.allGroups.find((g) => g.id === current?.id);
    const tuckedAway = stored?.members.filter((key) => this.shortcuts.includes(key) || this.hidden.has(key)) ?? [];
    const id = stored?.id ?? crypto.randomUUID();
    const edits = editLauncherGroup(
      this.layout,
      stored,
      name,
      !members.length ? [] : [...members, ...tuckedAway],
      id
    );
    // A folder dropped onto an icon inherits its location.
    if (natural && !current && members.length > 0) {
      const order = tileRanks(this.layout, natural, false).get(members[0]);
      if (order !== undefined) edits.push(placeIcon(id, order, iconCell(this.layout, members[0])));
      members.forEach((key, i) => edits.push(change(layoutPrefix + "inside/" + key, { order: i * 1024 })));
    }
    const frame = frameOf(this.layout, appFrame + (current?.members[0] ?? members[0]));
    if (members.length > 0)
      for (const key of members) {
        if (frameOf(this.layout, appFrame + key) !== frame)
          edits.push(change(appFrame + key, frame ? { id: frame } : null));
      }
    if (current && !members.length) edits.push(...forgetPosition(this.layout, current.id));
    await this.apply(edits);
    return id;
  }
  private backgroundRecords(id: string) {
    if (id === this.activeLayout) return this.layout;
    if (id && !this.layouts.some(item => item.id === id)) throw Error("Layout unavailable.");
    return new Map(projectHome(this.source, id)
      .filter(record => record.kind === "preference" && !record.deleted)
      .map(record => [record.id, record.value]));
  }
  backgroundFor(id: string) {
    return id === this.activeLayout ? this.background : readBackground(this.backgroundRecords(id));
  }
  editBackground(id = this.activeLayout) {
    const epoch = this.generation;
    const name = this.layouts.find(item => item.id === id)?.name ?? "Home";
    // Another window can change the active layout while the photo picker is open.
    return { name, value: this.backgroundFor(id), save: (value: Background) => {
      if (epoch !== this.generation) throw Error("The workspace changed. Reopen Background.");
      return this.saveBackground(value, id);
    }};
  }
  private releaseMovie(previous: Background) {
    if (!("photo" in previous) || !previous.localMovie) return;
    const id = previous.localMovie;
    if (!["", ...this.layouts.map(l=>l.id)].some(layout=>{
      const bg = this.backgroundFor(layout);
      return "photo" in bg && bg.localMovie===id;
    })) void localMovie(id,null).catch(()=>{});
  }
  async saveBackground(value: Background, id = this.activeLayout) {
    // Backgrounds follow the layout, even when it shares pages with other layouts.
    const previous = this.backgroundFor(id);
    const epoch = this.generation;
    await this.commit(routeHome(setBackground(value, this.backgroundRecords(id)), id));
    if (epoch===this.generation) this.releaseMovie(previous);
  }
  // Build the same validated batch for previews and commits. No state changes
  // until install() applies it.
  planInstall(value: Installation, selected: string[] = [], previous?: Installation, switching?: SwitchData) {
    const current = this.installed.find(item => item.app.id === value.app.id);
    if (current !== previous)
      throw Error(previous ? "This app changed. Review it again." : "App already installed.");
    if (previous && !switching && (previous.source !== value.source || previous.instance !== value.instance))
      throw Error("The installation changed. Review it again.");
    // Only a page needs its old storage identity. A new program or service must
    // never inherit the previous publisher's device-specific setup choices.
    const fresh = switching && (switching === "clear" || !previous?.app.page || !value.app.page);
    const instance = fresh ? crypto.randomUUID() : previous?.instance ?? crypto.randomUUID();
    const changes = [change(value.app.id, readInstallation({ ...value, instance }))];
    for (const { app, optional } of value.app.setup?.apps ?? []) {
      if (value.source === "own") {
        const origin = this.installed.find((r) => r.app.id === app.id);
        if (
          !origin ||
          !canBundle(origin, value.app.visibility ?? "private") ||
          companionState([origin], app) !== "installed"
        )
          throw Error("The companion app changed or cannot be shared. Review the setup again.");
      }
      if (optional && !selected.includes(app.id)) continue;
      const state = companionState(this.installed, app);
      if (state === "conflict")
        throw Error("A different version of " + app.name + " is installed. Review it in Settings → Apps.");
      if (state === "missing")
        changes.push(
          change(
            app.id,
            readInstallation({
              app,
              mode: app.network.preferred ?? app.network.supported[0],
              source: "copy",
              instance: crypto.randomUUID(),
            })
          )
        );
    }
    return { instance, changes };
  }
  async createMine(source:Installation, options:MineOptions, preview=false) {
    if (!this.ready || !this.installed.includes(source)) throw Error("The original app changed. Open it again.");
    const entry=makeMine(source,options);
    if (new TextEncoder().encode(JSON.stringify(entry)).length-contentSize(entry.app)>maxPackage)
      throw Error("The app details are too large. Shorten the name or tags.");
    if (preview) {
      this.planInstall(entry,[]);
      return entry;
    }
    const instance=await this.install(entry);
    const saved=this.installed.find(r=>r.app.id===entry.app.id && r.instance===instance);
    if (!saved) throw Error("The app changed. Check App Library before trying again.");
    return saved;
  }
  async install(value: Installation, selected: string[] = [], previous?: Installation, release?:Release,
                switching?: SwitchReview & {data: SwitchData}) {
    const epoch = this.generation;
    if (switching) {
      if (previous !== switching.previous || !["keep","clear"].includes(switching.data))
        throw Error("Review your data choice again.");
      checkSwitch(this, switching, value, release);
      if (switching.data === "keep" && previous.app.view !== value.app.view)
        throw Error("These apps use different types of data. Choose Clear data to switch.");
    }
    const { instance, changes } = this.planInstall(value, selected, previous, switching?.data);
    const jobs = changes.map(({ value }) => {
      const record = value as Installation;
      return previous && previous.app.id === record.app.id
        ? startActivity(memberKey(previous), "Updating")
        : startActivity(memberKey(record), "Installing", { title: record.app.name, icon: appIcon(record.app) });
    });
    try {
      // Separate typed preference in the same Canvas batch. Older readers can
      // still load the copy. A mismatched instance/version cannot inherit trust.
      const prior=previous && sourceOf(this,previous);
      if(!switching && prior && !release && !value.customizedFrom && value.app.version!==previous?.app.version)
        throw Error("Update this copy from its Domain Library.");
      if(release) {
        trust(this,release.pin);
        if(value.source!=="copy" || value.receivedFrom || value.app.version!==release.version ||
            previous && !switching && prior?.pin.url!==release.pin.url)
          throw Error("The app’s source changed. Browse again.");
        changes.push(change(receiptPrefix+value.app.id,checkReceipt({...release,instance})));
        if(this.domains.sites.some(p=>p.url===release.pin.url))
          changes.push(change(sitePrefix+pinKey(release.pin.url),release.pin));
      } else if (switching && this.domains.receipts.has(value.app.id)) {
        changes.push(change(receiptPrefix+value.app.id,null));
      }
      await this.apply(changes, switching ? () => {
        // Staging a bundle may have yielded to an install or source change in another window.
        checkSwitch(this, switching, value, release);
        if (release) trust(this,release.pin);
        const old = switching.previous;
        const edits = movePlacements(this.source, old, {...value,instance});
        if (switching.data === "clear") {
          for (const row of this.lists.get(old.app.id) ?? []) edits.push(change(old.app.id + ":" + row.id, null));
        }
        return edits;
      } : undefined);
      // A notification can supersede the write's snapshot, and a peer
      // update can supersede that read. Follow only newly started reads.
      let pending: Promise<void> | undefined;
      while (
        epoch === this.generation &&
        this.refreshing !== pending &&
        !this.installed.some((r) => r.instance === instance && r !== previous)
      ) {
        pending = this.refreshing;
        await pending;
      }
      if (epoch !== this.generation || !this.installed.some(r => r.instance === instance && r.app.id === value.app.id &&
          r.app.version === value.app.version)) throw Error("The installation changed. Review it again.");
      if (switching) {
        const saved = this.installed.find(r => r.app.id === value.app.id)!;
        if (!matchesReview(value,saved,instance) || (release && sourceOf(this,saved)?.pin.url !== release.pin.url))
          throw Error("The installation changed. Check App Library.");
        if (switching.data === "clear" && switching.previous.app.page)
          await this.discardSaves(switching.previous,epoch);
      }
      return instance;
    } finally {
      jobs.forEach(job => job.end());
    }
  }
  // A fresh ID already prevents access. Reclaim the retired instance after a
  // successful switch, including file indexes larger than one Canvas batch.
  private async discardSaves(old: Installation, epoch: number) {
    const prefix = savePrefix + old.app.id + "/" + old.instance + "/";
    const rows = this.saves.filter(r => r.id.startsWith(prefix)).map(r => change(r.id,null));
    const retired = () => epoch === this.generation && !this.installed.some(r =>
      r.app.id === old.app.id && r.instance === old.instance);
    if (!retired()) return;
    try {
      discardPageSave(this.scope,this.localDevice,old);
      await discardVolume(this.scope,this.localDevice,old);
    } catch { /* Storage may be unavailable in private browsing. */ }
    while (rows.length && retired()) {
      try { await this.commit(rows.splice(0,512)); }
      catch { break; } // Do not turn a committed switch into an installation retry.
    }
  }
  save(value: Installation) {
    return this.write(value.app.id, readInstallation(value));
  }
  remove(id: string) {
    const record = this.installed.find((r) => r.app.id === id);
    const key = record && memberKey(record);
    const group = key && this.allGroups.find((g) => g.members.includes(key));
    const edits = group
      ? editLauncherGroup(
          this.layout,
          group,
          group.name,
          group.members.filter((k) => k !== key)
        )
      : [];
    if (key) {
      if (this.layout.has(layoutPrefix + "hidden/" + key)) edits.push(change(layoutPrefix + "hidden/" + key, null));
      if (frameOf(this.layout, appFrame + key)) edits.push(change(appFrame + key, null));
      edits.push(...forgetPosition(this.layout, key));
      const slot = this.shortcuts.indexOf(key);
      if (slot >= 0) edits.push(...pinShortcut(this.shortcuts, slot, "", this.layout));
    }
    if (this.widgets) {
      const keep = this.widgets.filter((w) => w.pin.key !== "app:" + id);
      for (const w of this.widgets)
        if (this.widgetFrame(w.id) && !keep.includes(w)) edits.push(change(widgetFrame + w.id, null));
      edits.push(...widgetEdits(this.widgets, keep).map(([name, value]) => change(name, value)));
    }
    if (group && group.members.length === 1) edits.push(...forgetPosition(this.layout, group.id));
    if(this.domains.receipts.has(id))edits.push(change(receiptPrefix+id,null));
    const job = key && startActivity(key, "Removing");
    return this.apply([...edits, change(id, null)]).finally(() => { if (job) job.end(); });
  }
  edit(app: string, id: string, value: { text: string; done: boolean } | null) {
    return this.write(app + ":" + id, value);
  }
}

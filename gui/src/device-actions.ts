import { actionBar, cardTargets } from "./device-map";
import { canStyle } from "./device-appearance.svelte";
import { app } from "./store.svelte";
import { isAppNode, type MeshNode } from "./types";

export function deviceActions(n: MeshNode, preview = true, width = 0, menuOnly = true,
  managerFor: (node: MeshNode, attached?: boolean) => unknown = () => undefined,
  attachmentRoute: (node: MeshNode) => unknown = () => undefined, expanded = false, delegatedMeshes = false) {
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
    meshes: expanded && (st.self || delegatedMeshes || (n.online && ((st.inFleet && app.canManageFleet) ||
      (!kvm && !!app.managedAccess(n.id))))),
    update: expanded && (allowed || (!kvm && isAppNode(n) && (st.self || st.mine))),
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
  const bar = actionBar(targets, width, menuOnly, expanded);
  const hasMenu = bar.overflow.length > 0 || allowed || app.canUpdateAllMyStuff(n);
  return { ...bar, powerId: targets.power, targets, st, hasMenu, canConnect };
}

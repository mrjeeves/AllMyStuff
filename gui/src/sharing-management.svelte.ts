import { untrack } from "svelte";
import { app, canonicalNodeId as canon } from "./store.svelte";
import { bridgeHosts, browseFleet } from "./managed-controls.svelte";
import { nextDestinations, type Destination } from "./claim-destinations";
import type { Management } from "./sharing-overview";

// Read only direct agreements. A saved destination is a return address,
// so require a live answer from its pinned signer before showing access.
export function sharingManagement(enabled:()=>boolean = ()=>true, inSettings = false) {
  let links = $state.raw<Management[]>([]);
  let checking = $state(false);
  let incomplete = $state(false);
  const hosts = $derived(bridgeHosts());
  const fleet = $derived(app.browserWorkspace ? app.ownedFleet?.network_id : app.ownedFleet?.key);
  const session = $derived(enabled() && app.backendConnected && (inSettings || !app.settingsOpen) && !app.refreshing &&
    fleet && (app.myFleetRole === "owner" || app.myFleetRole === "manager")
    ? JSON.stringify([app.localId,fleet,app.myFleetRole,hosts.map(id => [id,app.fleetRoleOf(id)])]) : "");
  $effect(() => {
    links = [];
    checking = false;
    incomplete = false;
    if (!session) return;
    let active = true;
    const found: Management[] = [];
    const queue: Destination[] = untrack(() => hosts.map(gateway => ({gateway,route:[]})));
    if (!queue.length) { incomplete = true; return; }
    checking = true;
    async function worker() {
      while (active && queue.length) {
        const target = queue.shift()!;
        try {
          const page = await browseFleet(target,true);
          if (!active) return;
          if (!target.route.length) {
            if (canon(page.home.peer) !== target.gateway) continue;
            for (const grant of page.managers ?? []) {
              found.push({side:"out",target,contact:grant.contact,include:grant.include,devices:[]});
            }
            queue.push(...nextDestinations(target,page).filter(d => d.route[0].device_access === true && !d.route[0].moving));
          } else if (page.device_access === true && !page.validator) {
            const devices = page.devices.filter(d=>d.role!=="available").map(d=>({id:canon(d.id),label:d.label}));
            found.push({side:"inc",target,contact:page.home,include:page.include_managers,devices});
          }
          links = [...found];
        } catch {
          // An unavailable or revoked destination is never proof of access.
          if (active) incomplete = true;
        }
      }
    }
    void Promise.all([worker(),worker(),worker()]).then(()=>{ if (active) checking = false; });
    return () => { active = false; };
  });
  return Object.assign(() => links, { checking:()=>checking, incomplete:()=>incomplete });
}

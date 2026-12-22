import { untrack } from "svelte";
import { app, canonicalNodeId as canon } from "./store.svelte";
import { bridgeHosts, browseFleet } from "./managed-controls.svelte";
import { nextDestinations, type Destination } from "./claim-destinations";
import type { Management } from "./sharing-overview";

// Read only direct agreements. A saved destination is a return address,
// so require a live answer from its pinned signer before showing access.
export function sharingManagement(enabled:()=>boolean = ()=>true) {
  let links = $state.raw<Management[]>([]);
  const hosts = $derived(bridgeHosts());
  const session = $derived(enabled() && app.backendConnected && !app.browserWorkspace && !app.settingsOpen && !app.refreshing &&
    app.ownedFleet?.key && (app.myFleetRole === "owner" || app.myFleetRole === "manager")
    ? JSON.stringify([app.localId,app.ownedFleet.key,app.myFleetRole,hosts]) : "");
  $effect(() => {
    links = [];
    if (!session) return;
    let active = true;
    const found: Management[] = [];
    const queue: Destination[] = untrack(() => hosts.map(gateway => ({gateway,route:[]})));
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
        }
      }
    }
    for (let i=0;i<3;i++) void worker();
    return () => { active = false; };
  });
  return () => links;
}

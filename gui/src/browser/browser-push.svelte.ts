import { notificationPrefsKey, preferences } from "../notifications";
import { loadWebOptions, notificationWorker, webPermission } from "./browser-notifications";
import { FleetPush, initialPushState, securityPlanKey } from "./fleet-push";

const state=$state(initialPushState());
function allowed() {
  try {
    const prefs=preferences(localStorage.getItem(notificationPrefsKey),false);
    return webPermission()==="granted" && prefs.enabled && prefs.chat && loadWebOptions().closed;
  } catch { return false; }
}
// A separate service worker scope lets an empty wake identify its purpose
// without putting the device, event, or any security details on the wire.
const securityState=$state(initialPushState(securityPlanKey));
export const securityPush=new FleetPush(securityState,
  slot=>notificationWorker("security/"+slot),()=>{
    try { return webPermission()==="granted" && preferences(localStorage.getItem(notificationPrefsKey),false).enabled; }
    catch { return false; }
  },true);
export const browserPush=new FleetPush(state,notificationWorker,allowed);

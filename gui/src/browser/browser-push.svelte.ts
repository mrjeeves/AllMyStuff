import { notificationPrefsKey, preferences } from "../notifications";
import { loadWebOptions, notificationWorker, webPermission } from "./browser-notifications";
import { FleetPush, initialPushState } from "./fleet-push";

const state=$state(initialPushState());
function allowed() {
  try {
    const prefs=preferences(localStorage.getItem(notificationPrefsKey),false);
    return webPermission()==="granted" && prefs.enabled && prefs.chat && loadWebOptions().closed;
  } catch { return false; }
}
export const browserPush=new FleetPush(state,notificationWorker,allowed);

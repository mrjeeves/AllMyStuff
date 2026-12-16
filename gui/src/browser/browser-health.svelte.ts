// Reuse the last browser storage estimate on This Device and Performance.
// A manual refresh or a new page load updates it. There is no background polling.
export const storage = $state({ used:0, quota:0, retained:false, checked:false, available:false });
export async function refreshStorage() {
  if (!navigator.storage?.estimate) {
    storage.checked=true;
    return;
  }
  try {
    const {usage,quota} = await navigator.storage.estimate();
    const retained = await navigator.storage.persisted?.().catch(()=>false) ?? false;
    Object.assign(storage,{used:usage ?? 0, quota:quota ?? 0, retained, available:true, checked:true});
  } catch {
    Object.assign(storage,{available:false,checked:true});
    throw Error("Browser storage details unavailable");
  }
}

// The native launcher waits for the first safe frame, including a real lock
// or recovery screen. It must not wait for a user to enter their PIN.
export let firstFrameReady: () => void;
export const firstSecureFrame = new Promise<void>((resolve) => { firstFrameReady = resolve; });

type Stop = () => void;
type Status = { scope: string; configured: boolean };

// Only the current node can positively confirm that a window can start
// without a PIN. This short-lived observation ends at the first library
// snapshot. Subscribe first so a fleet switch or PIN update wins a race
// with the read, including while the device inventory is still loading.
export function watchInitialPin(
  read: () => Promise<Status>,
  listenApps: (invalidate: () => void) => Promise<Stop>,
  listenFleet: (invalidate: () => void) => Promise<Stop>,
  publish: (unprotectedScope: string | null) => void,
) {
  const stops: Stop[] = [];
  let closed = false;
  function close() {
    closed = true;
    for (const stop of stops.splice(0)) stop();
  }
  function invalidate() {
    if (closed) return;
    close();
    publish(null);
  }
  function registered(stop: Stop) {
    if (closed) stop();
    else stops.push(stop);
  }
  void Promise.all([listenApps(invalidate).then(registered), listenFleet(invalidate).then(registered)])
    .then(async () => {
      if (closed) return;
      const status = await read();
      if (closed) return;
      if (status?.configured === false && typeof status.scope === "string") publish(status.scope);
      else close();
    })
    // An older node may not know this command. Wait for the full policy.
    .catch(invalidate);
  return close;
}

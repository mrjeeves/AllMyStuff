import type { summarizeRefresh } from "../refresh-flow";

export type ConnectionProgress = ReturnType<typeof summarizeRefresh>;
type Snapshot = { meshes: number; ready: number; fleet: boolean | null };

// Observe the existing reconnects. Starting a manual refresh here would tear
// down working RTC links every time a phone returned to the app.
export function connectionProgress(
  read: () => Snapshot,
  display: (progress: ConnectionProgress | null) => void,
) {
  let suspended = true;
  let active = false;
  let settling = false;
  let expired = false;
  let minimum: ReturnType<typeof setTimeout> | undefined;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  let dismiss: ReturnType<typeof setTimeout> | undefined;
  let previous = "";

  function reset() {
    clearTimeout(minimum);
    clearTimeout(deadline);
    clearTimeout(dismiss);
    previous = "";
    active = false;
    display(null);
  }

  function update() {
    if (!active) return;
    const { meshes, ready, fleet } = read();
    const total = meshes + Number(fleet !== null);
    if (!total) return reset();
    const count = ready + Number(fleet === true);
    const connected = count === total;
    const busy = !expired && (settling || !connected);
    const key = [meshes, ready, fleet, busy].join("/");
    if (key === previous) return;
    previous = key;
    clearTimeout(dismiss);
    const checks: ConnectionProgress["checks"] = [];
    function check(label: string, done: boolean) {
      checks.push({ label, detail: "", state: done ? "done" : busy ? "running" : "connecting" });
    }
    if (fleet !== null) check("Fleet", fleet);
    if (meshes) check(meshes === 1 ? "Mesh" : "Meshes", ready === meshes);
    // The dial counts individual networks even though the rows group them.
    const remaining = total - count;
    display({
      checks, total, finished: count, busy, failed: false, connecting: !connected,
      running: busy ? remaining : 0,
      title: busy ? "Checking connections" : connected ? "Connected" : "Still connecting",
      detail: connected ? "Your connections are ready."
        : busy ? `${count} of ${total} networks connected`
        : `${remaining} ${remaining === 1 ? "network hasn’t" : "networks haven’t"} responded yet. Retrying in the background.`,
    });
    if (!busy) dismiss = setTimeout(reset, connected ? 900 : 3500);
  }

  return {
    begin() {
      reset();
      suspended = false;
      active = settling = true;
      expired = false;
      // Allow a foreground subscription check to invalidate stale "joined"
      // state. The deadline also covers a silent socket's 10s admission timer.
      minimum = setTimeout(() => { settling = false; update(); }, 900);
      deadline = setTimeout(() => { expired = true; update(); }, 12_000);
      update();
    },
    suspend() {
      suspended = true;
      reset();
    },
    update,
    manual() { if (!suspended) reset(); },
    // Only automatic transport retries consult this. Explicit actions,
    // setup, storage failures and other warnings still reach the user.
    quiet: () => suspended || active,
  };
}

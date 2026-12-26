import { onDestroy } from "svelte";
import { startActivity } from "./app-activity";

type Transfer = { direction?: "Download" | "Upload"; sent: number; total: number };

// Report the work that Files is already tracking. Never send paths, device
// names or file names to Home. Unknown lengths make the whole batch unmetered.
export function showTransfers(read: () => Transfer[]) {
  let job: ReturnType<typeof startActivity> | undefined;
  $effect(() => {
    const active = read();
    if (!active.length) {
      job?.end();
      job = undefined;
      return;
    }
    const phase = active.every(t => t.direction === "Download") ? "Downloading"
      : active.every(t => t.direction === "Upload") ? "Uploading" : "Transferring";
    const total = active.every(t => t.total > 0) ? active.reduce((sum, t) => sum + t.total, 0) : 0;
    job ??= startActivity("files", phase);
    job.update(phase, active.reduce((sum, t) => sum + t.sent, 0), total);
  });
  onDestroy(() => job?.end());
}

type State = "queued" | "running" | "done" | "failed" | "connecting";
type Check = { label: string; detail: string; state: State };
const check = (label: string, detail: string): Check => ({ label, detail, state: "queued" });

export function newRefreshFlow(desktop: boolean, browser = false) {
  return {
    scan: check("Device scan", "Rescanning this device"),
    meshes: check("Meshes", "Refreshing mesh connections"),
    inventory: check("Hardware & drives", "Reading hardware and drives"),
    devices: check("Devices & fleet", "Reading the device list"),
    ...((desktop || browser) && {
      updates: check("App updates", browser ? "Checking for a new browser build" : "Checking for updates and installed components"),
    }),
    ...(desktop && {
      alwaysOn: check("Always On", "Checking the background service and startup settings"),
    }),
  };
}
export type RefreshFlow = ReturnType<typeof newRefreshFlow> & { view?: Check };

export function summarizeRefresh(flow: RefreshFlow) {
  return summarizeChecks(Object.values(flow));
}

// Per-window startup only. The normal background reconnect loop keeps
// running after this point, but the user gets a recovery action as well.
export const desktopStartupMs = 12_000;
export function desktopProgress(connected: boolean, identified: boolean) {
  const checks = [
    check("Connection", "Connecting to AllMyStuff on this computer"),
    check("Device", "Identifying this computer"),
    check("Settings", "Loading your apps and security settings"),
  ];
  const step = !connected ? 0 : !identified ? 1 : 2;
  checks.forEach((item, index) => item.state = index < step ? "done" : index === step ? "running" : "queued");
  return { ...summarizeChecks(checks), title: "Starting AllMyStuff" };
}

function summarizeChecks(checks: Check[]) {
  const running = checks.filter(c => c.state === "running");
  const finished = checks.filter(c => c.state === "done").length;
  const busy = running.length > 0 || checks.some(c => c.state === "queued");
  const failed = checks.filter(c => c.state === "failed");
  const connecting = checks.some(c => c.state === "connecting");
  const title = busy ? "Refreshing" : failed.length ? "Refresh incomplete"
    : connecting ? "Still connecting" : "Refresh complete";
  const detail = running[0]?.detail ?? (busy ? "Preparing the next check" : failed.length
    ? "Couldn’t refresh " + failed.map(c => c.label).join(", ")
    : connecting ? "Device list updated. Some connections are still opening." : "Your device list is up to date.");
  return { checks, total: checks.length, running: running.length, finished, busy, failed: !!failed.length, connecting, title, detail };
}

export interface DeviceProgress {
  report: (message: string) => void;
  connecting: boolean;
}

type Job = (progress: DeviceProgress) => Promise<boolean | void>;
interface RefreshJobs {
  scan: Job;
  inventory: Job;
  meshes: Job;
  devices: Job;
  updates: Job;
  alwaysOn: Job;
  allWindows?: boolean;
  view?: Job;
}

// Start independent checks together. Only the local inventory needs the new
// scan, and only the final peer read needs both it and the mesh requests.
// A failure is local to its check, so the other results are still useful.
export async function runRefresh(
  flow: RefreshFlow,
  jobs: RefreshJobs,
  warn: (label: string, error: unknown) => void,
  displayInterval = 750,
) {
  // Serialize only the reveals. Dependencies can start as soon as the
  // underlying jobs finish, even when a result is waiting for its turn.
  let reveals = Promise.resolve();
  let lastReveal = performance.now();
  async function run(item: Check, work: Job, interval = displayInterval) {
    const started = performance.now();
    item.state = "running";
    const progress = { report: (message: string) => { item.detail = message; }, connecting: false };
    let outcome: State;
    try {
      const result = await work(progress);
      outcome = result === false ? "failed" : progress.connecting ? "connecting" : "done";
    } catch (error) {
      outcome = "failed";
      warn(item.label, error);
    }
    reveals = reveals.then(async () => {
      const wait = Math.ceil(Math.max(lastReveal, started) + interval - performance.now());
      if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
      item.state = outcome;
      lastReveal = performance.now();
    });
  }

  // Queue the window before starting any checks so busy stays true until
  // its hooks settle. Redraw even when one of the network checks failed.
  if (jobs.view) flow.view = jobs.allWindows
    ? check("All windows", "Refreshing open AMS windows")
    : check("This window", "Refreshing this window");
  const scan = run(flow.scan, jobs.scan).then(() => run(flow.inventory, jobs.inventory));
  const meshes = run(flow.meshes, jobs.meshes);
  await Promise.all([
    flow.updates && run(flow.updates, jobs.updates),
    flow.alwaysOn && run(flow.alwaysOn, jobs.alwaysOn),
    Promise.all([scan, meshes]).then(() => run(flow.devices, jobs.devices)),
  ]);
  if (jobs.view && flow.view) await run(flow.view, jobs.view, 0);
  await reveals;
}

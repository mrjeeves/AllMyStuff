import { untrack } from "svelte";
import { SvelteMap } from "svelte/reactivity";

const phases = ["Checking", "Installing", "Updating", "Finding copy", "Downloading", "Uploading", "Transferring", "Verifying", "Removing", "Opening", "Connecting"] as const;
export type Phase = typeof phases[number];
export type Activity = {
  key: string;
  phase: Phase;
  percent?: number;
  preview?: { title: string; icon: string };
};

// A tile can have multiple jobs, e.g. an update during a download. A completion
// only retires its own job. This state never enters the fleet layout or saves.
export const activities = new SvelteMap<string, Activity>();
// Keep the grid's packing independent of progress ticks.
export const previews = new SvelteMap<string, NonNullable<Activity["preview"]>>();
const local = new Set<Activity>();
const peers = new Map<string, { jobs: Activity[]; timer: ReturnType<typeof setTimeout> }>();
let channel: BroadcastChannel | undefined;
let heartbeat: ReturnType<typeof setInterval> | undefined;
const sender = crypto.getRandomValues(new Uint32Array(4)).join("-");

function render() {
  const visible = new Map<string, Activity>();
  function show(job: Activity) {
    const current = visible.get(job.key);
    if (!current || job.preview || (!current.preview && ["Updating", "Removing"].includes(job.phase)))
      visible.set(job.key, job);
  }
  for (const job of local) show(job);
  for (const peer of peers.values()) peer.jobs.forEach(show);
  for (const key of activities.keys()) if (!visible.has(key)) activities.delete(key);
  for (const key of previews.keys()) if (!visible.get(key)?.preview) previews.delete(key);
  for (const [key, job] of visible) {
    activities.set(key, job);
    if (job.preview) previews.set(key, job.preview);
  }
}

function announce() {
  channel?.postMessage({ sender, jobs: [...local] });
}

function changed() {
  untrack(render);
  announce();
  if (channel && local.size && !heartbeat) heartbeat = setInterval(announce, 5000);
  if (!local.size && heartbeat) {
    clearInterval(heartbeat);
    heartbeat = undefined;
  }
}

// Home and a popped-out app are different webviews. Exchange only transient
// display data on this device. Expire a closed/crashed window's last report.
export function connectActivity(scope: string, device: string) {
  try {
    channel = new BroadcastChannel("ams.activity.v1/" + JSON.stringify([device, scope]));
  } catch {
    // Storage policies can prevent communication between windows. Local
    // progress and app installs must still work.
    channel = undefined;
  }
  if (channel) {
    channel.onmessage = ({ data }) => {
      if (data === "hello") {
        if (local.size) announce();
        return;
      }
      if (typeof data?.sender !== "string" || !Array.isArray(data.jobs) ||
          !data.jobs.every((j: Activity) => typeof j?.key === "string" && phases.includes(j.phase) &&
            (!j.preview || (typeof j.preview.title === "string" && typeof j.preview.icon === "string")) &&
            (j.percent === undefined || (Number.isInteger(j.percent) && j.percent >= 0 && j.percent <= 100)))) return;
      clearTimeout(peers.get(data.sender)?.timer);
      peers.delete(data.sender);
      if (data.jobs.length) peers.set(data.sender, {
        jobs: data.jobs,
        timer: setTimeout(() => { peers.delete(data.sender); render(); }, 16000)
      });
      render();
    };
    channel.postMessage("hello");
  }
  const leave = () => channel?.postMessage({ sender, jobs: [] });
  window.addEventListener("pagehide", leave);
  return () => {
    window.removeEventListener("pagehide", leave);
    leave();
    channel?.close();
    channel = undefined;
    for (const peer of peers.values()) clearTimeout(peer.timer);
    peers.clear();
    local.clear();
    changed();
  };
}

export function startActivity(key: string, phase: Phase, preview?: Activity["preview"]) {
  let job: Activity = { key, phase, preview };
  local.add(job);
  changed();
  return {
    update(phase: Phase, done = 0, total = 0) {
      const percent = total > 0 ? Math.max(0, Math.min(100, Math.floor(100 * done / total))) : undefined;
      if ((job.phase === phase && job.percent === percent) || !local.delete(job)) return;
      job = { key, phase, percent, preview };
      local.add(job);
      changed();
    },
    end() {
      if (local.delete(job)) changed();
    }
  };
}

// The first install may already be busy before its new instance appears in Home.
export function libraryActivity(id: string) {
  const prefix = "user:" + id + ":";
  for (const job of activities.values()) {
    if (job.key.startsWith(prefix) && job.phase !== "Opening" && job.phase !== "Connecting") return job;
  }
  return undefined;
}

export function activityLabel(job: Activity) {
  return job.percent === undefined ? job.phase + "…" : job.phase + " " + job.percent + "%";
}

export function compactLabel(job: Activity) {
  if (job.percent !== undefined) return job.percent + "%";
  if (job.phase === "Finding copy") return "Finding…";
  if (job.phase === "Downloading") return "Loading…";
  if (job.phase === "Connecting") return "Opening…";
  if (job.phase === "Transferring") return "Transfer…";
  return activityLabel(job);
}

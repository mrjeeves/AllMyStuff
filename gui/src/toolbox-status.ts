import type { ToolboxCheck } from "./tauri";

export interface ToolboxStatus {
  checkedAt: number;
  checks: ToolboxCheck[];
  elevated: boolean;
}

export const toolboxStatusKey = "allmystuff.toolbox.status.v1";

export function unsupportedCheck(check: ToolboxCheck, targetOS: string) {
  if (check.state !== "unknown") return false;
  // Older snapshots and remote nodes don't send the capability flag.
  // Use the checked computer's OS, never the remote viewer's platform.
  return check.unsupported ?? (check.id === "disk_io" && /^(mac|darwin)/i.test(targetOS));
}

export function toolboxOverview(checks: ToolboxCheck[], targetOS: string) {
  const applicable = checks.filter(check => !unsupportedCheck(check, targetOS));
  const alerts = applicable.filter(check => check.state !== "passed");
  return { total: applicable.length, passed: applicable.length - alerts.length, alerts };
}

// Keep just the latest local reading. Never persist run output, event logs or
// another device's health. The node remains authoritative for tool actions.
export function readToolboxStatus(): ToolboxStatus | undefined {
  try {
    const value = JSON.parse(localStorage.getItem(toolboxStatusKey) ?? "null");
    if (Number.isSafeInteger(value?.checkedAt) && value.checkedAt > 0
      && Number.isFinite(new Date(value.checkedAt).getTime()) && typeof value.elevated === "boolean"
      && Array.isArray(value.checks) && value.checks.length
      && value.checks.every((c: ToolboxCheck) => typeof c?.title === "string"
        && ["passed", "attention", "unknown", "issue"].includes(c.state))) return value;
  } catch { /* Private storage or an interrupted write. */ }
  return undefined;
}

export function saveToolboxStatus(status: ToolboxStatus) {
  try { localStorage.setItem(toolboxStatusKey, JSON.stringify(status)); }
  catch { /* The live snapshot still works with storage disabled. */ }
}

// One timer for the main desktop window. Compare local calendar boundaries
// rather than adding 24 hours, including across DST and a sleeping computer.
export function toolboxSchedule(check: () => void) {
  let lastBoundary: number | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let connected = false;

  function wake() {
    clearTimeout(timer);
    if (!connected) return;
    const now = new Date();
    const due = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 3);
    if (due > now) due.setDate(due.getDate() - 1);
    if (lastBoundary === undefined || due.getTime() > lastBoundary) {
      lastBoundary = due.getTime();
      check();
    }
    const next = new Date(due.getFullYear(), due.getMonth(), due.getDate() + 1, 3);
    timer = setTimeout(wake, Math.max(1, next.getTime() - now.getTime()));
  }

  return {
    wake,
    setConnected(value: boolean) {
      connected = value;
      wake();
    },
  };
}

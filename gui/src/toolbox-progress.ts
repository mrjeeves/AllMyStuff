import type { ToolboxRun } from "./tauri";

const scanPhase = new Map([
  ["sfc", "Verifying system files"],
  ["dism", "Repairing the Windows image"],
  ["chkdsk", "Scanning the drive"],
]);

function percentOf(value: string | undefined) {
  const percent = value === undefined ? Number.NaN : Number(value);
  return percent >= 0 && percent <= 100 ? percent : null;
}

function elapsedLabel(ms: number | undefined) {
  if (ms === undefined || !Number.isFinite(ms) || ms < 0) return "";
  const seconds = Math.floor(ms / 1000);
  return String(Math.floor(seconds / 60)) + ":" + String(seconds % 60).padStart(2, "0");
}

export function describeToolboxRun(run: ToolboxRun, launcher = false) {
  const lines = (run.result?.output ?? run.output ?? "").split(/[\r\n]+/)
    .map((line) => line.trim()).filter(Boolean).reverse();
  const elapsed = elapsedLabel(run.elapsed_ms);
  let detail = lines[0] ?? "";
  if (run.result) {
    if (launcher && run.result.success) return { phase: "Opened", percent: null, detail, elapsed: "" };
    if (run.tool === "sfc") {
      detail = lines.find((line) => /^Windows Resource Protection\b/i.test(line)) ?? detail;
    }
    return { phase: run.result.success ? "Complete" : "Failed", percent: null, detail, elapsed };
  }

  const phase = scanPhase.get(run.tool);
  if (!phase) return { phase: "Running", percent: null, detail, elapsed };

  // Windows redraws progress with carriage returns. Keep its last reported
  // percentage and strip the console bar from the compact card.
  const progress = run.tool === "chkdsk"
    ? /\bTotal\s*:\s*(\d{1,3})\s*%/i
    : /(?:^|[^\d.])(\d{1,3}(?:\.\d+)?)\s*%/;
  const progressLine = lines.find((line) => progress.test(line));
  const percent = percentOf(progressLine?.match(progress)?.[1]);
  if (run.tool === "chkdsk" && progressLine === detail) {
    detail = detail.match(/\bETA\s*:\s*([0-9:]+)/i)?.[0]
      ?? lines.find((line) => /^Stage \d+:/i.test(line)) ?? "";
  } else if (percent !== null && progressLine === detail) {
    detail = "";
  }
  return {
    phase: percent === 100 ? "Finishing" : lines.length ? phase : "Waiting for output",
    percent, detail, elapsed,
  };
}

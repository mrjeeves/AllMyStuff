import assert from "node:assert/strict";
import { test } from "node:test";
import { describeToolboxRun } from "./toolbox-progress.ts";

const run = (tool, output, result = null) => ({ run: "fixture", tool, output, result, elapsed_ms: 123000 });

test("uses SFC's latest reported percentage and keeps 100% separate from completion", () => {
  assert.deepEqual(describeToolboxRun(run("sfc", "Beginning verification.\rVerification 7% complete.\rVerification 37% complete.")), {
    phase: "Verifying system files", percent: 37, detail: "", elapsed: "2:03",
  });
  assert.equal(describeToolboxRun(run("sfc", "Verification 100% complete.")).phase, "Finishing");
  const result = { success: true, output: "Verification 100% complete.\r\nWindows Resource Protection did not find any integrity violations." };
  assert.deepEqual(describeToolboxRun(run("sfc", "", result)), {
    phase: "Complete", percent: null,
    detail: "Windows Resource Protection did not find any integrity violations.", elapsed: "2:03",
  });
});

test("reads DISM fractional progress and CHKDSK total instead of its current stage", () => {
  assert.equal(describeToolboxRun(run("dism", "[=================62.3%===     ]")).percent, 62.3);
  const scan = describeToolboxRun(run("chkdsk", "Stage 2: Examining file name linkage ...\rProgress: 4600 of 5200; Stage: 88%; Total: 53%; ETA: 0:01:13"));
  assert.equal(scan.percent, 53);
  assert.equal(scan.detail, "ETA: 0:01:13");
  assert.equal(describeToolboxRun(run("chkdsk", "Stage: 88%")).percent, null);
});

test("reports plain tool output without inferring progress from incidental percentages", () => {
  assert.deepEqual(describeToolboxRun(run("memory", "RSS 34%\nSwap 12%")), {
    phase: "Running", percent: null, detail: "Swap 12%", elapsed: "2:03",
  });
});

test("opening a utility doesn't claim a repair completed", () => {
  const action = run("disk_cleanup", "", { success:true, output:"Disk Cleanup opened." });
  const status = describeToolboxRun(action, true);
  assert.equal(status.phase, "Opened");
  assert.equal(status.elapsed, "");
  assert.equal(describeToolboxRun({ ...action, result:{ success:false, output:"Denied" } }, true).phase, "Failed");
  assert.equal(describeToolboxRun(action).phase, "Complete");
});

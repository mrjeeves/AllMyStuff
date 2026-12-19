import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createFileOpener, fileSelection, nativeAction, nativeEntryPath, planRemoval, prepareFleetfile } from "./files-entry-actions.ts";

const entry = { id: "fleet-file", path: "C:\\Fleetfiles\\Desktop\\file.txt", binding: { kind: "local" }, logicalPath: "Desktop/file.txt", logicalMaterialized: false, virtualItem: true };

test("native menus need one local target and use the resolved path for online items", async () => {
  const file = { ...entry };
  assert.equal(nativeAction(file, 1), "download");
  assert.equal(nativeAction({ ...file, dir: true }, 1), "folder");
  assert.equal(nativeAction({ ...file, binding: { kind: "remote" } }, 1), null);
  assert.equal(nativeAction({ ...file, computerNode: true }, 1), null);
  const resolved = await prepareFleetfile(file, async path => {
    assert.equal(path, entry.logicalPath);
    return {path:"/verified/file.txt"};
  });
  assert.equal(resolved, "/verified/file.txt");
  assert.equal(nativeEntryPath(file), resolved);
  assert.equal(nativeAction(file, 1), "direct");
  assert.equal(nativeAction(file, 2), null);
});

test("failed download never passes a guessed native path to the shell", async () => {
  const file = { ...entry };
  await assert.rejects(prepareFleetfile(file, async () => ({path:null})), /available/);
  assert.equal(nativeEntryPath(file), null);
});

test("metadata-only Fleetfiles entries do not supply paths to native actions", () => {
  const invoked = [];
  const invoke = (value) => { const path = nativeEntryPath(value); if (path) invoked.push(path); };
  invoke(entry);
  assert.deepEqual(invoked, []);
  invoke({ ...entry, virtualItem: false, logicalMaterialized: true });
  assert.deepEqual(invoked, [entry.path]);
  invoke({ ...entry, virtualItem: false, logicalMaterialized: true, binding: { kind: "remote" } });
  assert.equal(invoked.length, 1);
});

test("repeated Open waits for the same on-demand request and clears busy state", async () => {
  const busy = [], opened = [], failures = [];
  let resolve;
  const materialize = new Promise((done) => { resolve = done; });
  const open = createFileOpener((id, value) => busy.push([id, value]), (_, error) => failures.push(error));
  const action = async () => { const path = await materialize; opened.push(path); };
  const first = open(entry, action);
  assert.equal(open(entry, action), first);
  assert.deepEqual(opened, []);
  resolve(entry.path);
  await first;
  assert.deepEqual(opened, [entry.path]);
  assert.deepEqual(busy, [[entry.id, true], [entry.id, false]]);
  assert.deepEqual(failures, []);
});

test("native open failures are reported and allow a later retry", async () => {
  const failures = [], busy = [];
  const open = createFileOpener((_, value) => busy.push(value), (_, error) => failures.push(String(error)));
  await open(entry, async () => { throw new Error("file is unavailable"); });
  assert.deepEqual(failures, ["Error: file is unavailable"]);
  let retried = false;
  await open(entry, async () => { retried = true; });
  assert.equal(retried, true);
  assert.deepEqual(busy, [true, false, true, false]);
});

test("keyboard and menu commands include the same local and online-only items", () => {
  const binding = { kind: "local", deviceId: "pc", nativeId: "file" };
  const a = { ...entry, namespaceVersion: 4, binding };
  const b = { ...a, id: "b", path: "other", logicalPath: "Desktop/other", virtualItem: false };
  const c = { ...b, id: "c", path: "third" };
  const ids = new Set([a.id, b.id]);
  const rows = [a,b,c];
  assert.deepEqual(fileSelection(rows, ids), [a,b]);
  assert.deepEqual(fileSelection(rows, ids, b), [a,b]);
  assert.deepEqual(fileSelection(rows, ids, c), [c]);
  const plan = planRemoval(fileSelection(rows, ids, a));
  assert.equal(plan.targets.length, 2);
  assert.ok(plan.isCurrent(rows));
  assert.ok(!plan.isCurrent([{...a,logicalPath:"Desktop/new"},b]));
});

test("the removal menu pins the original items through a refresh and refuses stale targets", () => {
  const first = { ...entry, virtualItem: false, logicalMaterialized: true, namespaceVersion: 7,
    binding: { kind: "local", deviceId: "pc", nativeId: "a" } };
  const second = { ...first, id: "next", path: "C:\\Other", binding: { ...first.binding, nativeId: "b" } };
  const plan = planRemoval([first, second]);
  assert.ok(plan.isCurrent([second, { ...first }]));
  assert.ok(!plan.isCurrent([first]));
  for (const change of [{ namespaceVersion: 8 }, { virtualItem: true }, { modified: 1 },
      { binding: { ...first.binding, nativeId: "replacement" } }]) {
    assert.ok(!plan.isCurrent([{ ...first, ...change }, second]));
  }
  first.path = "C:\\Renamed";
  assert.ok(!plan.isCurrent([first, second]));
  assert.equal(plan.targets[0].path, entry.path);
});

test("a remote removal cannot change routes, mix devices or include virtual entries", () => {
  const remote = { id: "doc", path: "/doc", binding: { kind: "remote", deviceId: "server", routeId: "1", nativeId: "doc" } };
  const replacement = { ...remote, binding: { ...remote.binding, routeId: "2" } };
  const plan = planRemoval([remote]);
  assert.ok(plan.isCurrent([remote]));
  assert.ok(!plan.isCurrent([replacement]));
  assert.equal(planRemoval([]), null);
  assert.equal(planRemoval([remote, replacement]), null);
  assert.equal(planRemoval([remote, { ...remote, binding: { ...remote.binding, deviceId: "other" } }]), null);
  assert.equal(planRemoval([remote, { ...remote, binding: { ...remote.binding, kind: "local" } }]), null);
  assert.equal(planRemoval([entry]), null);
  assert.equal(planRemoval([{ ...remote, computerNode: true }]), null);
});

test("destructive actions never use Tauri's asynchronous window.confirm as a boolean", () => {
  for (const path of ["./ui/FilesWorkspace.svelte", "./ui/KvmWifiModal.svelte", "./store.svelte.ts"]) {
    assert.doesNotMatch(readFileSync(new URL(path, import.meta.url), "utf8"), /\bwindow\.confirm\s*\(/);
  }
});

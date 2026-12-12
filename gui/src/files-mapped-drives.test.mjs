import assert from "node:assert/strict";
import test from "node:test";
import { driveAlertsKey, groupFilesMappedDrives, readDriveAlerts, writeDriveAlerts } from "./files-mapped-drives.ts";

test("offline notices default off and remember individual mappings on this computer", () => {
  const saved = new Map();
  const storage = {
    getItem: key => saved.get(key) ?? null,
    setItem: (key, value) => saved.set(key, value),
    removeItem: key => saved.delete(key),
  };
  const choices = readDriveAlerts(storage);
  assert.equal(choices.size, 0);
  choices.add("archive").add("projects");
  writeDriveAlerts(storage, choices);
  assert.deepEqual(readDriveAlerts(storage), new Set(["archive", "projects"]));
  choices.delete("archive");
  writeDriveAlerts(storage, choices);
  assert.deepEqual(readDriveAlerts(storage), new Set(["projects"]));
  choices.clear();
  writeDriveAlerts(storage, choices);
  assert.equal(saved.has(driveAlertsKey), false);
});

test("bad or inaccessible drive preferences cannot turn on offline notices", () => {
  for (const value of ["true", "{", "{}", '[false, null, 3, ""]']) {
    assert.equal(readDriveAlerts({ getItem: () => value }).size, 0);
  }
  assert.equal(readDriveAlerts({ getItem() { throw new Error("blocked"); } }).size, 0);
});

test("a parked AMS mount keeps its letter and stays disconnected despite a stale system status", () => {
  const { ams, native } = groupFilesMappedDrives(
    [{ direction: "in", drive: "Projects", mount: "Z:", status: "unavailable" }],
    [{ route: "projects-route", label: "Projects", mount: "Z:", port: 40001, disconnected: true }],
    [{ path: "Z:\\", label: "Projects", available: true }],
  );
  assert.equal(ams.length, 1);
  assert.equal(ams[0].available, false);
  assert.deepEqual(native, []);
});

test("Fleetfiles groups incoming AMS mounts separately and deduplicates their native drive letters", () => {
  const groups = groupFilesMappedDrives([
    { direction: "in", drive: "Project share", mount: "d:/", status: "mounted" },
    { direction: "out", drive: "Outgoing share", mount: "Q:\\", status: "shared" },
    { direction: "in", drive: "Archive", mount: "/mnt/Archive", status: "connecting" },
    { direction: "in", drive: "Pending", mount: "auto", status: "connecting" },
  ], [
    { route: "native-route", label: "Recovered mount", mount: "V:", port: 40001 },
  ], [
    { path: "D:\\", label: "D:", available: true },
    { path: "v:/", label: "V:", available: true },
    { path: "W:\\", label: "W:", available: true },
    { path: "Z:\\", label: "Z:", available: false },
  ]);
  assert.deepEqual(groups.ams.map(({ location, label, available }) => [location, label, available]), [
    ["/mnt/Archive", "Archive", false],
    ["D:", "Project share", true],
    ["V:", "Recovered mount", true],
  ]);
  assert.deepEqual(groups.native.map(({ path, available, status }) => [path, available, status]), [
    ["W:\\", true, undefined],
    ["Z:\\", false, "Disconnected"],
  ]);
});

test("Fleetfiles keeps a system mapping reachable when it reuses an unavailable AMS letter", () => {
  const { ams, native } = groupFilesMappedDrives([
    { direction: "in", drive: "Old share", mount: "R:", status: "unavailable" },
  ], [], [
    { path: "r:/", label: "R:", available: true },
    { path: "/Volumes/Team/", label: "Team", available: true },
  ]);
  assert.equal(ams[0].status, "Unavailable");
  assert.deepEqual(native.map((drive) => drive.path), ["/Volumes/Team", "R:\\"]);
});

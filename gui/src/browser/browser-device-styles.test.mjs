import assert from "node:assert/strict";
import test from "node:test";
import { browserDeviceStyles } from "./browser-device-styles.ts";

const desktop = "a".repeat(52), laptop = "b".repeat(52), kvm = "c".repeat(52);
const art = { icon: "cube", color: "#123abc", trim: "#8899ff" };
const roster = new Set([desktop, laptop, kvm]);

function start(me) {
  const sent = [];
  let view;
  const styles = browserDeviceStyles(me, (peer, msg) => sent.push([peer, msg]), v => view = v);
  styles.reconcile("studio", new Set(), roster);
  return { styles, sent, read: id => view.items[id] };
}

function storage(t) {
  const cache = new Map();
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: key => cache.get(key) ?? null, setItem: (key, value) => cache.set(key, value)
  }});
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, "localStorage", descriptor);
    else delete globalThis.localStorage;
  });
}

test("offline KVM edits catch up, resets outlive old picks, imports and reloads", t => {
  storage(t);
  const left = start(desktop), right = start(laptop);
  const edit = { scope: "studio", device: kvm, art };
  left.styles.change(edit);
  assert.equal(left.sent.length, 0);
  left.styles.reconcile("studio", new Set([laptop]), roster);
  left.styles.sendSaved(laptop);
  const [to, frame] = left.sent[0];
  assert.equal(to, laptop);
  assert.equal(frame.type, "device_styles");
  assert.equal(frame.changes[kvm].revision, 2);
  right.styles.receive(desktop, frame);
  assert.equal(right.read(kvm), undefined);
  right.styles.reconcile("studio", new Set([desktop]), roster);
  right.styles.receive(desktop, frame);
  assert.deepEqual(right.read(kvm), art);
  assert.equal(right.sent.length, 0);
  right.styles.change({...edit, art: null});
  left.styles.receive(laptop, right.sent[0][1]);
  left.styles.change({...edit, import: true});
  right.styles.receive(desktop, frame);
  assert.equal(right.read(kvm), null);
  assert.equal(start(desktop).read(kvm), null);
  assert.equal(start(laptop).read(kvm), null);
});

test("only fleet devices can be styled and replayed, even after switching fleets", t => {
  storage(t);
  const {styles, sent, read} = start(desktop);
  const foreign = "z".repeat(52);
  const edit = { scope: "studio", device: kvm, art };
  assert.throws(() => styles.change({...edit, device:foreign}), /your fleet/);
  styles.change(edit);
  styles.reconcile("studio", new Set([foreign, laptop]), new Set([laptop,desktop]));
  styles.sendSaved(laptop);
  styles.sendSaved(foreign);
  assert.equal(sent.length, 0);
  const row = {writer:laptop, revision:5, art};
  styles.receive(laptop, {changes:{[foreign]:row}});
  styles.receive(foreign, {changes:{[desktop]:row}});
  styles.receive(laptop, {changes:{[desktop]:{...row,art:{icon:"<svg>"}}}});
  assert.equal(read(foreign), undefined);
  assert.equal(read(desktop), undefined);
  styles.reconcile("other", new Set(), new Set());
  assert.equal(read(kvm), undefined);
  assert.throws(() => styles.change(edit), /fleet changed/);
  styles.change({ ...edit, scope:"other", device:desktop });
  assert.deepEqual(read(desktop), art);
  styles.reconcile("solo", new Set(), new Set());
  assert.deepEqual(read(desktop), art);
  assert.equal(read(kvm), undefined);
  styles.reconcile("new", new Set(), new Set());
  assert.deepEqual(read(desktop), art);
  assert.equal(read(kvm), undefined);
});

test("concurrent edits use the same deterministic writer tie-break as the node", t => {
  storage(t);
  const a = start(desktop), b = start(laptop);
  for (const view of [a,b]) view.styles.reconcile("studio",new Set([desktop,laptop]),roster);
  a.styles.change({scope:"studio",device:kvm,art});
  b.styles.change({scope:"studio",device:kvm,art:null});
  a.styles.receive(laptop,b.sent[0][1]);
  b.styles.receive(desktop,a.sent[0][1]);
  assert.equal(a.read(kvm), null);
  assert.equal(b.read(kvm), null);
});

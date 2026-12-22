import assert from "node:assert/strict";
import test from "node:test";
import { AttentionMarks, attentionToken } from "./attention.ts";

function storage(t) {
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const values = new Map();
  const store = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  };
  Object.defineProperty(globalThis, "localStorage", {value:store, configurable:true});
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else delete globalThis.localStorage;
  });
  return {store, values};
}

test("acknowledgements are private to this device and fleet and follow storage changes", t => {
  const {values} = storage(t);
  const token = attentionToken("approval", "sample ticket");
  const marks = new AttentionMarks("my laptop", "personal fleet");
  const otherTab = new AttentionMarks("my laptop", "personal fleet");
  assert.equal(marks.mark([token], true), true);
  assert.equal(new AttentionMarks("my laptop", "personal fleet").has(token), true);
  assert.equal(new AttentionMarks("my phone", "personal fleet").has(token), false);
  assert.equal(new AttentionMarks("my laptop", null).has(token), false);
  assert.doesNotMatch(JSON.stringify([...values]), /my laptop|personal fleet|sample ticket/);
  otherTab.sync({key:"unrelated"});
  assert.equal(otherTab.has(token), false);
  otherTab.sync({key:[...values.keys()][0]});
  assert.equal(otherTab.has(token), true);
  otherTab.mark([token], false);
  marks.sync({key:null});
  assert.equal(marks.has(token), false);
});

test("empty startup and reordering preserve seen statuses, changes and recurrence rearm them", t => {
  storage(t);
  const token = attentionToken("storage", "low");
  const second = attentionToken("approval", "other");
  const critical = attentionToken("storage", "critical");
  new AttentionMarks("device", "fleet").mark([token, second], true);
  const marks = new AttentionMarks("device", "fleet");
  marks.observe([]);
  marks.observe([{token}, {token:second}]);
  marks.observe([{token:second}, {token}]);
  assert.equal(marks.has(token), true);
  marks.observe([{token:critical}, {token:second}]);
  assert.equal(marks.has(critical), false);
  assert.equal(marks.has(second), true);
  marks.observe([{token}]);
  assert.equal(marks.has(token), false);
  assert.equal(new AttentionMarks("device", "fleet").has(second), false);
});

test("blocked storage still allows a status to be marked seen for this session", t => {
  const {store} = storage(t);
  store.getItem = store.setItem = () => { throw new Error("blocked"); };
  const marks = new AttentionMarks("device", null);
  const token = attentionToken("claim", "nearby");
  assert.equal(marks.mark([token], true), false);
  assert.equal(marks.has(token), true);
});

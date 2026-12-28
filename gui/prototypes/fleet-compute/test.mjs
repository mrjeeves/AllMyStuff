import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('index.html', import.meta.url), 'utf8');
const script = source.match(/<script id="engine">([\s\S]+?)<\/script>/)[1];
const { keys, sample, place, suggestion, coverage } = runInNewContext(
  script + '\n({keys,sample,place,suggestion,coverage})', { structuredClone },
);

test('the normal split, single writer, and temporary browser have different recovery rules', () => {
  const plan = sample();
  assert.deepEqual({ ...place(plan).counts.video }, { studio: 5, tower: 3, mac: 2 });
  const after = place(plan, ['studio']);
  assert.deepEqual({ ...after.totals }, { browser: 0, video: 10, model: 1, db: 0 });
  assert.equal(after.counts.model.tower, 1);
  assert.equal(place(plan, ['studio'], 'tower').counts.browser.tower, 1);
  assert.equal(place(plan, ['studio'], 'mac').totals.browser, 0);
  assert.equal(place(plan, ['studio', 'tower']).totals.model, 0);
});

test('standby requires the right software revision, permission and capacity', () => {
  const plan = sample();
  plan.standby = 'edit';
  plan.allowed.push('edit');
  assert.equal(place(plan, ['studio']).totals.model, 0);
  plan.standby = 'tower';
  plan.limits.tower[1] = 21;
  assert.equal(place(plan, ['studio']).totals.model, 0);
  plan.limits.tower[1] = 22;
  assert.equal(place(plan, ['studio']).totals.model, 1);
  plan.allowed = ['studio', 'edit'];
  assert.equal(place(plan, ['studio']).totals.model, 0);
});

test('capacity proposal is reversible and covers the missing job without overpromising recovery', () => {
  const plan = sample();
  assert.equal(place(plan, ['tower']).totals.video, 9);
  const tip = suggestion(plan);
  assert.equal(tip.extra, 1);
  assert.equal(plan.limits.studio[0], 12);
  assert.ok(coverage(tip.changed).every(t => t.queued === 0));
  assert.equal(suggestion(tip.changed), null);
  assert.equal(place(tip.changed, ['studio']).totals.db, 0);
  plan.weights.studio = plan.weights.mac = 0;
  assert.equal(suggestion(plan), null);
});

test('all host selections and outage combinations respect the budget and opt-outs', () => {
  const subset = mask => keys.filter((_, i) => (mask & (1 << i)) !== 0);
  for (let offered = 0; offered < 2 ** keys.length; offered++) {
    const plan = sample();
    plan.allowed = subset(offered);
    plan.weights.mac = 0;
    plan.weights.edit = 4;
    plan.weights.files = 2;
    for (let offline = 0; offline < 2 ** keys.length; offline++) {
      const down = subset(offline);
      const r = place(plan, down);
      assert.ok(!r.counts.video.mac);
      assert.ok(r.totals.video <= 10 && r.totals.model <= 1 && r.totals.db <= 1 && r.totals.browser <= 1);
      for (const id of keys) {
        const eligible = plan.allowed.includes(id) && !down.includes(id);
        r.used[id].forEach((n, i) => assert.ok(n >= 0 && n <= (eligible ? plan.limits[id][i] : 0)));
      }
    }
  }
});

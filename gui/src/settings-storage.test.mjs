import {test} from "node:test";
import assert from "node:assert/strict";
import {storageUsage,distribution} from "./settings-storage.ts";

test("logical storage counts attachments once and never adds local replicas",()=>{
  const usage = storageUsage(70,100,20);
  assert.equal(usage.files,50);
  assert.equal(usage.attachmentsPercent,20);
  assert.equal(usage.remaining,30);
  assert.equal(usage.filesPercent,50);
  assert.equal(storageUsage(20,100).attachments,undefined);
  assert.equal(storageUsage(20,100,25).attachments,undefined);
});
test("empty, unavailable and over-budget plans have a bounded bar",()=>{
  assert.equal(storageUsage(0,0).filesPercent,0);
  for(const capacity of [0,70]){
    const usage=storageUsage(120,capacity,30);
    assert.equal(usage.remaining,0);
    assert.equal(usage.over,120-capacity);
    assert.equal(usage.filesPercent+usage.attachmentsPercent,100);
  }
});
test("count independent contributors, including offline budgets, once per machine",()=>{
  const plan={allocations:["desk","alias","laptop","unused"].map(device=>({
    device,quotaBytes:100,enabled:device!=="unused"
  }))};
  assert.deepEqual(distribution({plan},d=>d==="alias"?"desk":d,d=>d!=="laptop"),
    {allocated:300,devices:2,online:1});
});

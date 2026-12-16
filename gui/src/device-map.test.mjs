import assert from "node:assert/strict";
import test from "node:test";
import { actionBar, actionLabels, defaultArt, iconGroups, readAppearance } from "./device-map.ts";
import { fleetGrid } from "./fleet-grid.ts";

test("the action strip is a prefix of permitted actions, regardless of width", () => {
  const order = ["remote", "media", "power", "wifi", "sites", "link", "drives", "support",
    "terminal", "files", "refresh", "restartApp", "restartDevice", "forget"];
  assert.deepEqual(Object.keys(actionLabels), order);
  for (const touch of [false, true]) {
    for (const disabled of [[], ["remote","media","power","wifi","link"], ["drives","support","terminal"]]) {
      const access = Object.fromEntries(order.map(k => [k, !disabled.includes(k)]));
      const permitted = order.filter(k => access[k]);
      let last = 0;
      for (let w = 32; w < 660; w += 0.75) {
        const { visible, overflow, gear } = actionBar(access, w, touch);
        assert.deepEqual(visible.concat(overflow), permitted);
        assert.ok(visible.length >= last);
        assert.ok(gear + visible.length * (touch ? 36 : 24) <= w);
        last = visible.length;
      }
      assert.equal(last, permitted.length);
    }
  }
});

test("appearance presets, trim, and safe fallback for stale or invalid preferences", () => {
  const icons = Object.values(iconGroups).map(group => Object.keys(group));
  assert.equal(icons.length, 6);
  assert.equal(new Set(icons.flat()).size, 30);
  for (const group of icons) {
    assert.equal(group.length, 5);
    for (const icon of group) {
      const art = {icon, color:"#664400", trim:"#facade"};
      assert.deepEqual(readAppearance(JSON.stringify(art)), art);
    }
  }
  for (const raw of [null, "bad", "{}", '{"icon":"toString"}', '{"icon":"removed"}']) {
    assert.equal(readAppearance(raw), undefined);
  }
  assert.deepEqual(readAppearance('{"icon":"phone","color":"url(x)","trim":"#abcdef"}'),
    {icon:"phone",color:undefined,trim:undefined});
  assert.equal(defaultArt("Laptop", true).icon, "kvm");
  assert.equal(defaultArt("File Server", false).icon, "server");
  assert.equal(defaultArt("MacBook Air", false).icon, "laptop");
});

test("the local device leads the fleet and its hosts keep their KVMs across resizes", () => {
  const groups = [
    { key:"mine", label:"Home", rows:["kvm","pc","self","second","third","second-kvm","tablet"].map(id=>({id})) },
    { key:"studio", label:"Studio", rows:[{id:"orphan"}] },
    { key:"work", label:"Work", rows:[{id:"A"},{id:"B"}] },
  ];
  const links = { kvm:"pc", "second-kvm":"pc", orphan:"pc", A:"B", B:"A" };
  const options = {
    selfId:"self", attachedTo:n=>links[n.id], online:n=>n.id==="pc", cardWidth:166,
    minHeight:114, heights:new Map([["pc",276],["A",331]]), headerHeight:46, top:16,
  };
  for (const width of [260,383,595,654,947,1532]) {
    const { sections, placed } = fleetGrid(groups, {...options,width});
    assert.equal(placed[0].node.id,"self");
    assert.equal(placed[0].x, width/2);
    assert.equal(sections[0].online,1);
    assert.equal(new Set(placed.map(p=>p.node.id)).size,10);
    const find = id => placed.find(p=>p.node.id===id);
    assert.equal(find("pc").x,find("kvm").x);
    assert.ok(find("pc").top + 276 < find("kvm").top);
    assert.ok(find("kvm").top < find("second-kvm").top);
    for (const [index, p] of placed.entries()) {
      const frame = sections[groups.findIndex(g=>g.rows.includes(p.node))];
      assert.ok(p.x-p.width/2 > frame.x && p.x+p.width/2 < frame.x+frame.w);
      assert.ok(p.top >= frame.y+options.headerHeight && 2*p.y-p.top < frame.y+frame.h);
      for (const q of placed.slice(index+1)) {
        assert.ok(Math.abs(p.x-q.x) > (p.width+q.width)/2 || 2*p.y-p.top < q.top || 2*q.y-q.top < p.top);
      }
    }
    const folded = fleetGrid(groups,{...options,width,collapsed:new Set(["mine"])});
    assert.equal(folded.placed.length,3);
    assert.equal(folded.sections[0].h,46);
  }
});

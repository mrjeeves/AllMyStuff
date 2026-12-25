import assert from "node:assert/strict";
import test from "node:test";
import { deviceMeshes, filterMeshes, meshArrangement, meshFootprints } from "./device-mesh-filter.ts";
import { fleetColor, fleetGrid } from "./fleet-grid.ts";

const device = (id, ...networkIds) => ({ id, networkIds });
const groups = [
  {key:"mine", label:"My fleet", rows:[device("pc","my-id","a","b"), device("offline")]},
  {key:"friend", label:"Other fleet", rows:[device("tablet","b","b"), device("laptop","a","b","c")]},
  {key:"unknown", label:"Unknown fleet", rows:[device("phone","a"), device("direct")]},
];
const rows = [
  {key:"my-id", label:"My fleet", on:true, fleet:true},
  {key:"a", label:"Local", on:true, local:true},
  {key:"b", label:"Studio", on:true}, {key:"c", label:"Studio", on:true},
  {key:"parked", label:"Parked", on:false}, {key:"amsclaim-private", label:"Private claim", on:true},
];
const options = deviceMeshes(groups,rows,true,fleetColor);
const ids = result => groups.flatMap(g => g.rows).map(n => n.id).filter(result.includes);

test("fleet cards include offline members and only one entry per fleet", () => {
  assert.deepEqual(options.map(m => m.label),["My fleet","Other fleet","Local","Studio","Studio (2)","Parked"]);
  assert.deepEqual(ids(filterMeshes(options,["fleet:mine"])),["pc","offline"]);
  assert.deepEqual(ids(filterMeshes(options,["fleet:friend"])),["tablet","laptop"]);
  assert.deepEqual(ids(filterMeshes(options,["mesh:c"])),["laptop"]);
  assert.deepEqual(ids(filterMeshes(options,["mesh:parked"])),[]);
  assert.equal(ids(filterMeshes(options,[])).length,6);
  assert.ok(!deviceMeshes(groups,[],false,fleetColor).some(m=>m.key==="fleet:mine"));
});

test("Venn with Show all keeps devices with no known membership outside the overlaps", () => {
  const all = filterMeshes(options, options.map(m => m.key));
  const nodes = groups.flatMap(g => g.rows);
  const overview = meshArrangement(nodes, all, true);
  assert.deepEqual(overview.groups.flatMap(g => g.rows).map(n => n.id).sort(), nodes.map(n => n.id).sort());
  assert.deepEqual(overview.groups.at(-1).rows.map(n => n.id), ["direct"]);
  assert.deepEqual(overview.lines.at(-1), ["other"]);
  assert.equal(all.regions.has("other"), false);
  assert.ok(!meshArrangement(nodes, all).groups.some(g => g.key === "other"));
  assert.deepEqual(meshArrangement(nodes, filterMeshes([], []), true).groups[0].rows, nodes);
});

test("union counts each card once and every Venn region selects just its members", () => {
  const keys = ["mesh:a","mesh:b","fleet:mine"];
  const all = filterMeshes(options,keys);
  assert.deepEqual(ids(all),["pc","offline","tablet","laptop","phone"]);
  assert.equal(all.regions.size,5);
  assert.deepEqual(ids(filterMeshes(options,keys,["mesh:a","mesh:b"])),["laptop"]);
  assert.deepEqual(ids(filterMeshes(options,keys,keys)),["pc"]);
  assert.deepEqual(ids(filterMeshes(options,keys,["mesh:a"])),["phone"]);
  assert.deepEqual(ids(filterMeshes(options,keys,["mesh:b"])),["tablet"]);
  assert.equal(all.byDevice.get("tablet").meshes.length,1);
  const two = filterMeshes(options,keys.slice(0,2));
  assert.deepEqual([...two.regions.values()].map(r=>r.count).sort(),[1,1,2]);
});

test("a region can empty without exposing unrelated devices, and stale mesh choices are discarded", () => {
  const keys = ["mesh:a","mesh:b"];
  const changed = options.map(m => m.key === "mesh:b" ? {...m,devices:new Set(["tablet"])} : m);
  assert.deepEqual(ids(filterMeshes(changed,keys,keys)),[]);
  assert.deepEqual(ids(filterMeshes(options.filter(m=>m.key!=="mesh:b"),keys,keys)),["pc","laptop","phone"]);
  assert.equal(ids(filterMeshes([],keys)).length,6);
});

test("many selected meshes only generate the combinations present, preserving membership order", () => {
  const many = Array.from({length:40},(_,i)=>({...options[2],key:"mesh:"+i,devices:new Set(i%2?["pc"]:["pc","tablet"])}));
  const keys = many.map(m=>m.key).reverse();
  const result = filterMeshes(many,keys);
  assert.equal(result.regions.size,2);
  assert.deepEqual(result.byDevice.get("pc").meshes.map(m=>m.key),keys);
  assert.deepEqual(ids(filterMeshes(many,keys,keys)),["pc"]);
});

function arrange(counts, width, selected = 3) {
  const nodes = counts.flatMap((count, mask) => Array.from({length:count}, (_,i) => ({id:mask+"-"+i,mask})));
  const sets = Array.from({length:selected}, (_,index) => ({
    key:"m"+index, label:"Set "+index,
    devices:new Set(nodes.filter(n=>n.mask & (1<<index)).map(n=>n.id)),
  }));
  const filter = filterMeshes(sets,sets.map(s=>s.key));
  const {lines,groups} = meshArrangement(nodes,filter);
  const {placed,sections,height} = fleetGrid(groups,{
    regionRows:lines, width, top:16, headerHeight:49, minHeight:104, cardWidth:150,
    heights:new Map(nodes.map((n,i)=>[n.id,120+(i%5)*13])), online:()=>true, statusHeight:30,
  });
  const shapes = meshFootprints(sections,filter);
  return {nodes,lines,placed,sections,height,shapes};
}

test("the two real sets overlap around the shared cards and stack in order on a narrow screen", () => {
  for (const width of [380,580,1100]) {
    const {placed,sections,shapes} = arrange([0,3,2,1],width,2);
    assert.deepEqual(sections.map(s => s.label),["Set 0","Set 0 + Set 1","Set 1"]);
    assert.equal(placed.length,6);
    if (width===380) assert.ok(sections[0].y < sections[1].y && sections[1].y < sections[2].y);
    else assert.ok(sections[0].x < sections[1].x && sections[1].x < sections[2].x);
    assert.equal(shapes.length,2);
  }
});

test("colored areas cover exactly their member cards at different widths and densities", () => {
  for (const [counts,n] of [[[0,17,2,3],2],[[0,2,1,4,3,2,1,2],3],[[0,1,0,1,0,0,1,0],3],
      [[0,1,2,3,2,2,0,1,1,2,0,0,2,1,1,2],4]]) {
    for (const width of [320,540,650,940,1250,1600]) {
      const {nodes,placed,sections,height,shapes} = arrange(counts,width,n);
      assert.equal(placed.length,nodes.length);
      assert.equal(new Set(placed.map(p=>p.node.id)).size,nodes.length);
      assert.equal(sections.length,counts.filter(Boolean).length);
      for (const [i,p] of placed.entries()) {
        const h = (p.y-p.top)*2;
        assert.ok(p.x-p.width/2>=0 && p.x+p.width/2<=width && p.top>=0 && p.top+h<height);
        for (const q of placed.slice(i+1))
          assert.ok(Math.abs(p.x-q.x) >= (p.width+q.width)/2 || Math.abs(p.y-q.y) >= h/2+q.y-q.top);
        for (const {mesh,boxes} of shapes) {
          const inside = boxes.some(b=>p.x>b.x && p.x<b.x+b.w && p.y>b.y && p.y<b.y+b.h);
          assert.equal(inside,mesh.devices.has(p.node.id),mesh.label+" at "+width+"px, "+p.node.id);
        }
      }
    }
  }
});

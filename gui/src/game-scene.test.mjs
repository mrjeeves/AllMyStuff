import test from "node:test";
import assert from "node:assert/strict";
import { level, readScene } from "./game-scene.ts";

test("proximity fades in 3D and never falls back to the whole room",()=>{
  const scene=readScene({team:"A",position:[3,0,1],radius:10,players:[
    {id:"one",team:"B",position:[3,3,5]},
    {id:"two",team:"A",position:[13,0,1]},
    {id:"three",position:[14,0,1]},
  ]},["one","two","three","four"]);
  assert.equal(level(scene,"nearby","one"),.5);
  assert.equal(level(scene,"nearby","two"),0);
  assert.equal(level(scene,"nearby","three"),0);
  assert.equal(level(scene,"nearby","four"),0);
  assert.equal(level(scene,"team","one"),0);
  assert.equal(level(scene,"team","two"),1);
  assert.equal(level(scene,"team","three"),0);
  assert.equal(level(undefined,"nearby","one"),0);
  assert.equal(level(undefined,"team","one"),0);
  assert.equal(level(undefined,"room","one"),1);
  assert.equal(readScene(null,[]),undefined);
});

test("scenes reject ambiguous players, invalid coordinates and unbounded radii",()=>{
  for (const input of [
    {}, {players:"any"}, {players:[{id:"departed"}]}, {players:[{id:"a"},{id:"a"}]},
    {players:[{id:"a",position:[0,0,Infinity]}]}, {players:[],team:" "},
    {players:[],radius:10}, {players:[],position:[0,0,0],radius:-1},
    {players:[],position:[0,0,0],radius:Infinity}, {players:[],position:[1,2]},
  ]) assert.throws(()=>readScene(input,["a","b"]));
});

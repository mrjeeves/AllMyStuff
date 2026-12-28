import assert from "node:assert/strict";
import test from "node:test";
import { createFleetMeshes, meshChannel } from "./fleet-meshes.ts";

const home={network_id:"private",members:[
  {device:"pc",role:"owner"},{device:"laptop",role:"controller"},{device:"phone",role:"member"}
]};
const config={network_id:"cards",id:"local-id",label:"Cards",signaling:{servers:["wss://example.org/"]},private_key:"no"};
function setup(drop = () => false) {
  const devices={}, messages=[];
  for (const {device} of home.members) {
    const data=new Map(), rows=new Map();
    const api=createFleetMeshes(device,{
      report(error){throw error},
      read:async scope=>structuredClone(data.get(scope)??{}),
      write:async (scope,value)=>data.set(scope,structuredClone(value)),
      rows:()=>[...rows.values()],
      async apply(key,config){
        if (!config) rows.delete(key);
        else rows.set(key,{key,label:config.label||key,on:false});
      },
      async toggle(key,on){rows.get(key).on=on;},
      send(to,name,payload){
        messages.push({device,to,payload});
        if (drop(device,to,payload)) return true;
        return devices[to].api.receive(device,name,JSON.parse(JSON.stringify(payload)));
      }
    });
    devices[device]={data,api,rows,
      add:()=>api.change("cards",config,async()=>rows.set("cards",{key:"cards",label:"Cards",on:true})),
      remove:()=>api.change("cards",null,async()=>rows.delete("cards")),
    };
  }
  const settle=async()=>{for(let n=0;n<3;n++) await Promise.all(Object.values(devices).map(d=>d.api.settled()));};
  const online=async (...ids)=>{
    for (const [id,d] of Object.entries(devices)) d.api.reconcile(home,ids.includes(id)?ids:[],["pc","laptop"]);
    await settle();
  };
  return {...devices,online,settle,messages};
}

test("a member adds, a manager toggles only one device, offline deletion converges through a sibling",async()=>{
  const {pc,phone,laptop,online,settle,messages}=setup();
  await online("pc","phone","laptop");
  await phone.add(); await settle();
  assert.equal(phone.rows.get("cards").on,true);
  assert.equal(pc.rows.get("cards").on,false);
  assert.equal(laptop.rows.get("cards").on,false);
  assert.equal(pc.data.get("private").cards.config.private_key,undefined);
  assert.equal(pc.data.get("private").cards.config.id,undefined);
  assert.deepEqual(await laptop.api.request("pc","cards",true),[{key:"cards",label:"Cards",on:true}]);
  assert.equal(pc.rows.get("cards").on,true);
  assert.equal(laptop.rows.get("cards").on,false);
  const old=messages.find(m=>m.payload.type==="change").payload;
  await online("laptop","phone");
  await phone.remove(); await settle();
  assert.equal(laptop.rows.size,0);
  assert.equal(pc.rows.size,1);
  await online("pc","laptop");
  assert.equal(pc.rows.size,0);
  laptop.api.receive("pc",meshChannel,old); await settle();
  assert.equal(laptop.rows.size,0);
  await laptop.add(); await settle();
  assert.equal(pc.rows.get("cards").on,false);
  await online("pc","phone","laptop");
  assert.equal(phone.rows.get("cards").on,false);
});

test("one-sided gossip repairs dropped additions and deletions through a surviving peer",async()=>{
  const {phone,laptop,pc,online,settle,messages}=setup((_,to,msg)=>to==="pc" && msg.type==="change" && msg.entry.actor==="phone" && !recovered);
  let recovered=false;
  await online("pc","laptop","phone");
  for (const mutate of [phone.add,phone.remove]) {
    recovered=false;
    await mutate(); await settle();
    assert.notEqual(pc.rows.size,laptop.rows.size);
    // Lose the author. Only the up-to-date device sees a fresh presence.
    phone.api.reconcile(home,[],[]);
    recovered=true;
    const before=messages.length;
    await laptop.api.probe(["pc"]); await settle();
    assert.equal(pc.rows.size,laptop.rows.size);
    assert.equal(messages.length-before,3);
    if (pc.rows.size) assert.equal(pc.rows.get("cards").on,false);
    await online("pc","laptop","phone");
  }
});

test("remote edits synchronize the fleet list, never a device's participation", async()=>{
  const {pc,phone,laptop,online,settle}=setup();
  await online("pc","phone","laptop");
  await laptop.api.request("phone","table",undefined,false,"add");
  await settle();
  for (const client of [pc,phone,laptop]) assert.equal(client.rows.get("table").on,false);
  await laptop.api.request("pc","table",true);
  await assert.rejects(laptop.api.request("pc","table",undefined,false,"add"), /already/);
  await assert.rejects(laptop.api.request("pc","private",undefined,false,"delete"), /protected/);
  assert.throws(()=>phone.api.request("pc","table",undefined,false,"delete"),/management/);
  assert.equal(pc.rows.get("table").on,true);
  assert.equal(phone.rows.get("table").on,false);
  await online("laptop","phone");
  await laptop.api.request("phone","table",undefined,false,"delete");
  await settle();
  assert.equal(laptop.rows.size,0);
  assert.equal(pc.rows.size,1);
  await online("pc","laptop");
  assert.equal(pc.rows.size,0);
});

test("missing both a delete and re-add never restores a previous live switch",async()=>{
  const {pc,phone,online,settle}=setup();
  await online("pc","phone");
  await pc.add(); await settle();
  await online("phone");
  await phone.remove(); await phone.add();
  await online("pc","phone");
  assert.equal(pc.rows.get("cards").on,false);
  assert.equal(phone.rows.get("cards").on,true);
});

test("shares, unauthenticated actors, non-managers and system meshes cannot operate switches",async()=>{
  const {pc,laptop,phone,online,settle}=setup();
  await online("pc","phone","laptop");
  await pc.add(); await settle();
  const toggle={type:"request",request:"x",key:"cards",enabled:false};
  pc.api.receive("phone",meshChannel,toggle);
  pc.api.receive("guest",meshChannel,toggle);
  pc.api.receive("laptop","chat",toggle);
  const entry={actor:"pc",rev:3,config:null};
  pc.api.receive("guest",meshChannel,{type:"change",key:"cards",entry});
  await settle();
  assert.equal(pc.rows.get("cards").on,true);
  assert.throws(()=>phone.api.request("pc","cards",false),/management/);
  for (const key of ["private","ams-direct-test","ams-use-test","amsclaim-test","allmystuff-local-claim-v1"]) {
    pc.rows.set(key,{key,label:key,on:true});
    pc.api.receive("laptop",meshChannel,{type:"change",key,entry});
    await assert.rejects(laptop.api.request("pc",key,false),/protected/);
    assert.equal(pc.rows.get(key).on,true);
  }
  assert.deepEqual(await laptop.api.request("pc"),[{key:"cards",label:"Cards",on:true}]);
});

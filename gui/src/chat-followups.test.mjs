import assert from "node:assert/strict";
import test from "node:test";
import { fileGroups, fileCaption, followups, markOld, markCurrent, updatePrefix } from "./chat-followups.ts";
import {historyItem,notificationGroups} from "./notifications.ts";

const file = (id, more={}) => ({id,thread:"room",author:"a",at:100,text:"my photo",attachment:{name:"x.jpg"},...more});
test("one Send groups only authenticated siblings of the same first attachment",()=>{
  const a=file("a"), b=file("b",{reply:"a",text:fileCaption(2,3,"x.jpg")});
  const c=file("c",{reply:"a",text:fileCaption(3,3,"x.jpg")});
  const lines=[c,a,file("d"),b,{...b,id:"e",author:"x"},{...b,id:"f",thread:"other"}];
  const {groups,hidden}=fileGroups(lines);
  assert.deepEqual(groups.get("a"),[a,b,c]);
  assert.deepEqual([...hidden].sort(),["b","c"]);
  assert.equal(fileGroups([c,b]).hidden.size,0);
  assert.equal(fileGroups([{...a,removed:true},b]).hidden.size,0);
  assert.equal(fileGroups([a,{...b,text:"ordinary reply"}]).hidden.size,0);
});
test("a different person can update but only the author can retire or restore a message",()=>{
  const a=file("a"), response={id:"b",thread:"room",author:"b",reply:"a",text:updatePrefix+"Fixed"};
  const old={...response,id:"c",text:markOld,author:"a"};
  const current={...old,id:"d",text:markCurrent};
  assert.deepEqual(followups(a,[response,{...old,author:"b"}]),{outdated:false,updateId:"b"});
  assert.deepEqual(followups(a,[response,old]),{outdated:true,updateId:"b"});
  assert.deepEqual(followups(a,[{...response,deleted:true},old,current]),{outdated:false,updateId:undefined});
  assert.equal(followups(a,[{...old,thread:"elsewhere"}]).outdated,false);
});
test("PIN bursts keep every row, separating devices, minutes, actions, policies and lockouts",()=>{
  const row=(id,more={})=>historyItem({id:String(id),kind:"security",source:"pc",sender:"PC",policy:"one",until:0,...more},id,1000,true);
  const rows=[row(1),row(2),row(3,{source:"phone"}),row(4,{occurred:60100}),row(5,{action:"save"}),row(6,{until:90}),row(7,{policy:"two"})];
  assert.deepEqual(notificationGroups(rows).map(group=>group.length),[2,1,1,1,1,1]);
  assert.equal(rows[4].title,"PIN check failed in Settings");
  assert.equal(rows[5].title,"PIN lockout");
});

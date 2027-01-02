import test from "node:test";
import assert from "node:assert/strict";
import {readCard, calendarGrid, formatTemp} from "./widget-card.ts";

test("widget data crosses as bounded values without markup, commands, or foreign fields", () => {
  const teams=[{name:"North",score:12},{name:"South",score:5}];
  const score={kind:"score",teams,period:2};
  const result=readCard({...score,channel:"foreign",command:"launch",teams:teams.map(t=>({...t,secret:1}))});
  assert.deepEqual(result, score);
  teams[0].score=16;
  assert.equal(result.teams[0].score,12);
  for(const packet of [null, {}, {kind:"html",html:"<b>hi</b>"}, {...score,period:0},
    {...score,teams:[teams[0]]},{...score,teams:[teams[0],{score:1000,name:"South"}]},
    {...score,teams:[teams[0],{score:3,name:"hidden\u202etext"}]},
    {kind:"clock",zones:["Not/A_Zone"]}, {kind:"clock",zones:Array(13).fill("UTC")},
    {kind:"calendar",dates:["2027-02-29"]},{kind:"calendar",dates:Array(101).fill("2027-02-01")}])
    assert.equal(readCard(packet),undefined);
  assert.deepEqual(readCard({kind:"clock",zones:["UTC","UTC","Europe/London"]}).zones,["UTC","Europe/London"]);
  assert.deepEqual(readCard({kind:"calendar",dates:["2028-02-29"],title:"private"}),{kind:"calendar",dates:["2028-02-29"]});
});

test("month navigation never skips February and temperatures stay in the original units", () => {
  const date=new Date(2028,0,31,18);
  assert.equal(calendarGrid(date,1).days.at(-1),"2028-02-29");
  assert.equal(calendarGrid(date,-1).days[0],"2027-12-01");
  assert.equal(calendarGrid(date,12).first.getFullYear(),2029);
  assert.equal(date.getMonth(),0);
  const forecast={kind:"weather",place:"Boston",now:0,summary:"Clear",at:123,code:0,fahrenheit:true,
    days:[{date:"2027-03-01",low:-7,high:2,code:3,summary:"Cloudy"}]};
  assert.deepEqual(readCard({...forecast,coords:"private"}),forecast);
  assert.equal(readCard({...forecast,now:Infinity}),undefined);
  assert.equal(readCard({...forecast,days:[]}),undefined);
  assert.equal(formatTemp(forecast.now,true),"32°");
  assert.equal(formatTemp(forecast.now,false),"0°");
});

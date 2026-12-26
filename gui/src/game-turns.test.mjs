import test from "node:test";
import assert from "node:assert/strict";
import {board, gamesInChat, groupSeats, matchesGame, moveText, readMove, turnPreview} from "./game-turns.ts";

const own=new Set(["phone","pc"]);
const game="a".repeat(32);
const base={game,id:game,name:"Last Light",app:"ams.examples.last-light",version:"1.0.0",
  number:1,previous:"",done:false,data:[2]};
const second={...base,id:"b".repeat(32),previous:game,number:2,data:[2,1]};
const third={...base,id:"c".repeat(32),previous:second.id,number:3,data:[2,1,2]};
const line=(m,author="pc",props={})=>({id:"line"+m.id,text:moveText(m),author,thread:"fleet:table",...props});
const first=line(base), next=line(second,"friend"), last=line(third,"phone");
const head=(lines,complete=true)=>[...gamesInChat(lines,own,complete).cards.values()][0];

test("one card per chat and match, regardless of clock skew, relay order or duplicates",()=>{
  const copy=line(second,"friend",{id:"retry"});
  const lines=[last,next,first,copy];
  const result=gamesInChat(lines,own,true);
  assert.equal(result.cards.size,1);
  assert.equal(result.hidden.size,3);
  assert.equal(result.hidden.get(next.id),last.id);
  assert.equal(head(lines).mine,true);
  assert.equal(head(lines).conflict,false);
  assert.deepEqual(head(lines).move.data,[2,1,2]);
  assert.equal(head([next,first]).mine,false);
  assert.equal(gamesInChat([...lines,line(base,"friend",{id:"another",thread:"fleet:other"})],own).cards.size,2);
  assert.equal(gamesInChat([first,line({...base,id:third.id,game:third.id})],own).cards.size,2);
});

test("detect missing, out of turn, rewritten, forked and post-game moves",()=>{
  assert.equal(head([next],false).conflict,false);
  for(const lines of [
    [next],[first,last],[first,line(second,"phone")],
    [first,next,line({...second,id:"f".repeat(32)},"friend")],
    [first,next,line({...third,previous:game})],
    [first,next,line({...third,version:"1.0.1"})],
    [line({...base,done:true}),next],
    [first,next,line({...third,app:"other"})],
    [first,next,last,line({...second,id:second.id,previous:third.id,number:4},"friend")],
  ]) assert.ok(head(lines).conflict);
  for (const extra of [{deleted:true},{removed:true},{edited:true},{withdrawn:"id"},{card:{}},
    {attachment:{}},{thread:"own"},{thread:"group:test",group:{}}])
    assert.equal(head([{...first,...extra}]),undefined);
});

test("only bounded JSON checkpoints and matching multiplayer games are playable",()=>{
  const app={id:base.app,version:base.version,page:{multiplayer:true}};
  assert.ok(matchesGame({app},base));
  assert.ok(!matchesGame({app:{...app,page:{multiplayer:false}}},base));
  assert.ok(!matchesGame({app},{...base,version:"2.0.0"}));
  assert.deepEqual(readMove(moveText(base)),base);
  for (const patch of [{id:"?"},{number:0},{number:2},{previous:game},{name:"x\nx"},
    {version:"beta"},{app:"../other"},{done:"true"},{data:"🔥".repeat(1024)}])
    assert.equal(readMove(moveText({...base,...patch})),undefined);
  assert.throws(()=>board(JSON.stringify("🦁".repeat(1024))));
  assert.deepEqual(board("[1,2]"),[1,2]);
  assert.equal(turnPreview(next.text),"Your turn · Last Light");
  assert.equal(turnPreview(first.text,true),"Waiting for a move · Last Light");
  assert.equal(turnPreview(moveText({...second,done:true})),"Game over · Last Light");
  assert.equal(turnPreview(next.text.slice(0,180)),"Your turn · Last Light");
  assert.equal(turnPreview(moveText({...second,done:true}).slice(0,180)),"Game over · Last Light");
});

test("a signed group has one seat per fleet and only one fleet can play",()=>{
  const group={policy:{rev:4},members:["a","b","c","pc","phone"]};
  const seats=groupSeats(group,own,[["a","b"],["c"]]);
  assert.deepEqual(seats,{rev:4,order:[2,2,3,1,1]});
  const row=(move,author,patch={})=>line({...move,seats,...patch},author,{thread:"group:pc:test",group});
  const lines=[row(base,"pc"),row(second,"b"),row(third,"c")];
  const result=(ids,moves=lines)=>[...gamesInChat(moves,new Set(ids),true).cards.values()][0];
  for(const [i,devices] of [["pc","phone"],["a","b"],["c"]].entries()){
    const h=result(devices);
    assert.equal(h.conflict,false);
    assert.equal(h.player,i+1);
    assert.equal(h.players,3);
    assert.equal(h.yourTurn,i===0);
    assert.equal(result(devices,lines.slice(0,1)).yourTurn,i===1);
    assert.equal(result(devices,lines.slice(0,2)).yourTurn,i===2);
  }
  assert.match(turnPreview(lines[1].text,false,group,new Set(["c"])),/^Your turn/);
  assert.match(turnPreview(lines[1].text,false,group,own),/^Player 3/);
  assert.ok(head([lines[0],row(second,"c")]).conflict);
  assert.ok(head([...lines,row({...third,number:4,id:"e".repeat(32),previous:third.id},"c")]).conflict);
  assert.ok(head([lines[0],row(second,"a",{seats:{rev:4,order:[2,3,2,1,1]}})]).conflict);
  assert.ok(head([lines[0],{...lines[1],group:{...group,policy:{rev:5}}}]).conflict);
  assert.ok(head([lines[0],{...lines[1],author:"outsider"}]).conflict);
  assert.ok(result(["a"],lines).conflict);
  assert.equal(head([...lines.slice(0,2),row(third,"c",{done:true})]).yourTurn,false);
  assert.throws(()=>groupSeats({},own,[]));
  assert.throws(()=>groupSeats({policy:{rev:1},members:["pc","phone"]},own,[]));
  for(const order of [[1,1],[1,3],[0,1],[1,1.5],[],[1,2,"2"],Array(129).fill(1)])
    assert.equal(readMove(moveText({...base,seats:{rev:1,order}})),undefined);
});

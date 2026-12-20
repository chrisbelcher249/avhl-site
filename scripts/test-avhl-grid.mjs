import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {makeDeck} from "../src/app/statistics/grid/game.js";
const read = file => JSON.parse(readFileSync(new URL("../src/app/statistics/grid/"+file+".json",import.meta.url)));
const data=read("players"), logos=read("logos"), deal=makeDeck(data);
assert.equal(new Set(data.pool.map(p=>p[0])).size,1314);
for (const p of data.pool) for(const c of p[3]) assert.ok(data.clubs[c] && logos[c]);
for(let d=0;d<1000;d++){
  const seed=new Date(Date.UTC(2026,11,20+d)).toISOString().slice(0,10);
  const board=deal(seed);
  assert.deepEqual(board,deal(seed));
  assert.equal(board.length,9);
  assert.equal(new Set(board.map(x=>x.a)).size,3);
  assert.equal(new Set(board.map(x=>x.b||x.stat)).size,3);
  board.forEach((cell,i)=>{
    assert.equal(cell.a,board[i-i%3].a);
    assert.equal(cell.b||cell.stat,board[i%3].b||board[i%3].stat);
  });
  assert.equal(board.filter(x=>x.b).length,3);
  for(const x of board){
    assert.ok(x.ids.length>=2);
    assert.ok(x.ids.some(id=>board.every(y=>x===y||!y.ids.includes(id))));
    for(const id of x.ids){
      const p=data.pool.find(p=>p[0]===id);
      assert.ok(p[3].includes(x.a)&&(!x.b||p[3].includes(x.b)));
    }
  }
}
console.log("1,000 daily grids verified");

import {extendGrid, gridDay, parseGridTail} from "../src/lib/gridPool.js";
import {withChanges} from "../src/app/statistics/grid/game.js";
assert.equal(gridDay(new Date("2026-12-21T04:59:59Z")),"2026-12-20");
assert.equal(gridDay(new Date("2026-12-21T05:00:00Z")),"2026-12-21");
const launch=deal("2026-12-20");
assert.deepEqual(launch.map(x=>x.ids.length),[2,2,3,6,7,25,4,3,28]);
assert.deepEqual(launch.map(x=>x.a),["MIS","MIS","MIS","HON","HON","HON","CIN","CIN","CIN"]);
const teams=[], skaters=[], goalies=[];
for (const [n,team] of ["MIS","CHI"].entries()) {
  const start=9000+n*100;
  teams.push([729,"SIM",team,"","","",n,1-n]);
  for(let i=0;i<18;i++) skaters.push([729,"SIM",team,"","",i===0&&n===0?721:start+i,"New skater","C",0,1,2]);
  for(let i=0;i<2;i++) goalies.push([729,"SIM",team,"","",start+20+i,"New goalie",0,0,i===0?30:0]);
}
const copy=structuredClone(data);
const snap=extendGrid(data,...parseGridTail([teams,[...skaters,skaters[0]],goalies]));
assert.equal(snap.through,729);
const updated=withChanges(data.pool,snap);
assert.equal(updated.length,data.pool.length+39);
const connor=updated.find(p=>p[0]==="0721");
assert.deepEqual(connor.slice(4,8),[126,145,0,5]);
assert.ok(connor[3].includes("MIS"));
assert.equal(updated.find(p=>p[0]==="9020")[6],30);
assert.equal(updated.find(p=>p[0]==="9021")[6],0);
assert.throws(()=>extendGrid(data,...parseGridTail([teams,skaters,goalies.slice(1)])));
assert.deepEqual(data,copy);
assert.deepEqual(makeDeck(data)("2026-12-20"),launch);
assert.equal(makeDeck({...data,pool:updated})("2026-12-21").length,9);
console.log("Verified Game 729 fixture, debuts, trades, duplicate rows, backups and Dec 20 lock");

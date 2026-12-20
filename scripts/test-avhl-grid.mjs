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

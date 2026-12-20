import assert from "node:assert/strict";
import { buildMilestones } from "../src/lib/milestones.js";
import { regularSeasonHistory } from "../data/history.js";
const game = (gameId,team,goals,assists) => ({gameId,team,goals,assists,points:goals+assists});
const stats = {
  skaters: [
    {playerId:"0721",name:"Kyle Connor",gameRows:[game(11,"WSH",1,1),game(10,"COL",1,1),game(1,"COL",6,8)]},
    {playerId:"9999",name:"Rookie",team:"COL",gameRows:[game(4,"COL",0,2)]},
  ],
  goalies:[{playerId:"1750",name:"Matt Murray",team:"LV",gameRows:[{gameId:1,team:"LV",saves:205}]}],
  teamGameRows:[{gameId:2,team:"MEM",result:"L",finish:"OT",score:1},
    {gameId:2,team:"MEM",result:"L",finish:"OT",score:2}],
};
const {upcoming,reached} = buildMilestones(stats,[{id:"0721", name:"Kyle Connor",currentTeam:"Washington Admirals"}]);
assert.equal(upcoming.filter(x=>!x.id).length,160);
const point = reached.find(x=>x.id==="0721" && x.stat==="Points");
assert.deepEqual([point.target,point.game,point.code,point.value],[250,10,"COL",251]);
const next = upcoming.find(x=>x.id==="0721" && x.stat==="Points");
assert.deepEqual([next.target,next.code,next.left],[300,"WSH",47]);
assert.equal(reached.filter(r=>r.id==="9999" && r.target===1).length,2);
assert.equal(upcoming.find(r=>r.id==="9999" && r.stat==="Goals").target,1);
assert.equal(reached.find(r=>r.id==="1750").target,1000);
assert.equal(upcoming.find(r=>r.id==="1750").target,1500);
const mem = regularSeasonHistory.filter(x=>x.franchiseCode==="MEM");
assert.ok(mem.some(s=>s.team==="Bristol Bombers"));
for (const [stat,key,delta] of [["Games played","gp",1],["Wins","w",0],["Standings points","pts",1],["Goals for","gf",2]]) {
  assert.equal(upcoming.find(r=>r.code==="MEM" && r.stat===stat).value,mem.reduce((n,r)=>n+r[key],0)+delta);
}
console.log("Milestones passed");

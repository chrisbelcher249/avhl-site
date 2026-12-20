import assert from "node:assert/strict";
import { buildStreaks } from "../src/lib/streaks.js";
import { aggregateGoalies } from "../src/lib/seasonStats.js";

const teamGameRows = ["W","W","L","L","L","W","W"].map((result,i)=>({
  result, gameId:i+1, team:"HON", teamName:"Honolulu Hawks",
  score:result==="W"?2:0, oppScore:result==="W"?0:1,
  finish:i===2?"SO":i===3?"OT":"REG",
}));
const goalie = (gameId,decision,toi=60,playerId="01") => ({
  gameId, decision, toi, playerId, team:"HON", name:"Test", saves:20, goalsAgainst:0,
});
const goalies = aggregateGoalies([
  goalie(1,"W"),goalie(2,"W"),goalie(3,"OTL"),goalie(4,"",0),
  goalie(5,"W"),goalie(6,"",20),goalie(6,"W",40,"02"),goalie(7,"W")
], teamGameRows);
const skaters = [{playerId:"11", name:"Test skater", gameRows:[1,2,3,4,6,7].map(gameId=>({
  gameId, team:gameId===7?"MEM":"HON", goals:gameId===4?0:1, assists:gameId>4?1:0, points:gameId===4?0:1,
})).reverse()}];
const data = {skaters,goalies,teamGameRows};
const b = buildStreaks(data);
assert.equal(b.goals.find(x=>x.active).length,2);
assert.equal(b.points.find(x=>x.best).length,3);
assert.deepEqual(b.assists[0].codes,["HON","MEM"]);
assert.equal(b.goalieWins[0].length,2);
assert.equal(b.goalieWins[0].start,5);
assert.equal(b.shutouts[0].length,3);
assert.equal(b.shutouts[0].active,false);
assert.equal(b.wins[0].start,6);
assert.equal(b.wins[0].best,true);
assert.equal(b.losses[0].length,3);
assert.equal(b.teamPoints[0].length,4);
assert.equal(b.teamPoints[0].detail,"2–0–2 · 6 PTS");
assert.equal(b.teamPoints[1].length,2);
assert.equal(buildStreaks({...data,teamGameRows:[...teamGameRows,teamGameRows[6]]}).wins[0].length,2);
assert.equal(buildStreaks({skaters:[],goalies:[],teamGameRows:[]}).wins.length,0);
console.log("All eight categories passed.");

import assert from "node:assert/strict";
import fs from "node:fs";
import { DEFAULT_GOALIE_PULL_STRATEGY as defaults, isValidGoaliePullStrategy, normalizeGoaliePullStrategy, recordFromProjected, validateLineupRecord } from "../src/lib/lineupRecords.js";
import { buildProjectedLineup } from "../src/lib/lineups.js";
import { repairLineupRecord, blankUnavailableLineupRecord } from "../src/lib/lineupRepair.js";

const custom = {oneGoal: 240, twoGoals: null, threeGoals: 180, fourPlusGoals: 360, powerPlayEarlier: false};
const roster = [
  ...["LW","C","RW","LD","RD","G"].flatMap((position, i) => Array.from({length:i<3?5:i<5?4:3}, (_,j)=>({
    id:position+j,name:position+j,position,role:position==="G"?"Goalie":"Skater",overall:90-j,
  })))
];
const record = recordFromProjected("ARI", buildProjectedLineup(roster));
delete record.goaliePullStrategy; // unchanged historical/legacy lineup
assert.equal(validateLineupRecord(record,roster,"ARI").ok,true);
assert.deepEqual(validateLineupRecord(record,roster,"ARI").record.goaliePullStrategy,defaults);
record.goaliePullStrategy=custom;
assert.equal(validateLineupRecord(record,roster,"ARI").ok,true);
assert.deepEqual(validateLineupRecord(record,roster,"ARI").record.goaliePullStrategy,custom);
for(const invalid of [{...custom,oneGoal:361},{...custom,oneGoal:"240"},{...custom,fivePlusGoals:120},{...custom,powerPlayEarlier:1},{oneGoal:120},null]){
  assert.equal(isValidGoaliePullStrategy(invalid),false);
  assert.deepEqual(normalizeGoaliePullStrategy(invalid),defaults);
  assert.equal(validateLineupRecord({...record,goaliePullStrategy:invalid},roster,"ARI").ok,false);
}
const remaining=roster.filter(p=>p.id!==record.forwards[0].playerId);
const repaired=repairLineupRecord(record,remaining,roster,"ARI");
assert.equal(repaired.ok,true);
assert.deepEqual(repaired.record.goaliePullStrategy,custom);
assert.deepEqual(blankUnavailableLineupRecord(record,remaining,"ARI").goaliePullStrategy,custom);

const w={};
for(const name of ["team-metadata","data","simulator"]) new Function("window",fs.readFileSync(`public/sim/${name}.js`,"utf8"))(w);
const Simulator=w.AVHLGameSimulator;
const input=structuredClone(w.AVHL_DATA);
input.home.goaliePullStrategy=custom;
input.home.lineupRecord={...record};
const s=new Simulator(input,12345);
assert.deepEqual(s.teams[s.homeId].goaliePullStrategy,custom);
assert.deepEqual(s.teams[s.awayId].goaliePullStrategy,defaults);
assert.throws(()=>new Simulator({...input,home:{...input.home,goaliePullStrategy:defaults}},12345),/does not match/);
assert.throws(()=>new Simulator({...input,home:{...input.home,goaliePullStrategy:null}},12345),/strategy/i);
s.resetStats();
const state=s.createInitialState();
const home=s.homeId, away=s.awayId;
state.period=3; state.score[away]=1; state.clock=240;
let situation="EV";
s.teamSituation=()=>situation;
assert.equal(s.goaliePullThreshold(state,home),240);
assert.equal(s.shouldPullGoalie(state,home),false,"Don't pull on opponent control");
state.possessionTeam=home;
assert.equal(s.shouldPullGoalie(state,home),true);
state.clock=241;
assert.equal(s.shouldPullGoalie(state,home),false);
situation="PP";
assert.equal(s.goaliePullThreshold(state,home),240);
state.clock=120;state.score[away]=2;
assert.equal(s.goaliePullThreshold(state,home),null);
assert.equal(s.shouldPullGoalie(state,home),false);
state.score[away]=3;assert.equal(s.goaliePullThreshold(state,home),180);
for(const deficit of [4,5,8]){
  state.score[away]=deficit;state.clock=360;
  assert.equal(s.goaliePullThreshold(state,home),360);
  assert.equal(s.shouldPullGoalie(state,home),true);
}
situation="PK";assert.equal(s.shouldPullGoalie(state,home),false);
situation="EV";state.score[away]=4;state.clock=360;state.goaliePulled[home]=true;state.possessionTeam=away;
assert.equal(s.shouldPullGoalie(state,home),true,"Already pulled; remain pulled on turnover");
state.score[away]=2;assert.equal(s.shouldPullGoalie(state,home),false,"Return when the new deficit is configured Never");
state.score[away]=0;assert.equal(s.shouldPullGoalie(state,home),false);
state.score[away]=4;
for(const period of [1,2,4,5]){state.period=period;assert.equal(s.shouldPullGoalie(state,home),false);}
state.period=3;state.clock=0;assert.equal(s.shouldPullGoalie(state,home),false);
state.clock=120;state.score[home]=1;state.score[away]=0;
for(const [deficit,expected] of [[1,120],[2,160],[3,180],[4,null],[7,null]]){
  state.score[home]=deficit;situation="EV";
  assert.equal(s.goaliePullThreshold(state,away),expected);
  situation="PP";assert.equal(s.goaliePullThreshold(state,away),expected===null?null:expected+30);
}
const game=new Simulator(input,12345).simulateGame();
assert.deepEqual(game.finalSummary.ratingModel.goaliePullStrategy[home],custom);
assert.deepEqual(game.finalSummary.ratingModel.goaliePullStrategy[away],defaults);
console.log("Goalie pull strategy: PASS (legacy defaults, validated settings, repair preservation, timing, safety, and final replay summary).");

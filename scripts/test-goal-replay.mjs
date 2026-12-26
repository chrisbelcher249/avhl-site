import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
const context = { console, structuredClone, fetch: async () => { throw new Error("No network expected"); }, window: {} };
context.window.window = context.window;
context.globalThis = context;
vm.createContext(context);
for (const file of ["public/sim/team-metadata.js", "public/sim/data.js", "public/sim/simulator.js"]) {
  vm.runInContext(fs.readFileSync(file, "utf8"), context, { filename: file });
}
const Simulator = context.window.AVHLGameSimulator;
const input = context.window.AVHL_DATA;

const goals = new Simulator(input, 123).simulateGame().events.filter(e => e.type === "goal");
assert.ok(goals.length);
const distance = (a,b) => Math.hypot(a.x-b.x, a.y-b.y);

function verify(replay, scorer, assists, origin) {
  const { sequence, tracks, puck, buildupSeconds, goalLight } = replay;
  const ids = [...assists].reverse().concat(scorer);
  if (!assists.length && replay.goalType === "rebound") ids.unshift(scorer);
  assert.deepEqual(Array.from(sequence, p => p.playerId), ids);
  const frame = (frames,t) => frames.find(f => f.t === t);
  const skater = (key,t) => frame(tracks.find(p => p.playerId === key).keyframes, t);
  for (const track of tracks) {
    assert.equal(track.keyframes.length,puck.length);
    track.keyframes.forEach(({t,x,y},j) => {
      assert.equal(t,puck[j].t);
      assert.ok(x >= 0 && x <= 200 && y >= 0 && y <= 85);
      if (j) assert.ok(t > puck[j-1].t);
    });
  }
  sequence.forEach((play,i) => {
    const start = frame(puck,play.t);
    assert.ok(distance(start,skater(play.playerId,play.t)) < 8);
    if (play.type === "shot") {
      assert.equal(play.playerId,scorer);
      assert.ok(distance(start,origin) < 1e-6);
      return;
    }
    assert.equal(play.secondaryPlayerId, ids[i+1]);
    assert.ok(play.t < play.arrival && play.arrival <= sequence[i+1].t);
    const end = frame(puck,play.arrival);
    assert.ok(distance(start,play.from) < 1e-6);
    assert.ok(distance(end,play.location) < 1e-6);
    assert.ok(distance(end,skater(play.secondaryPlayerId,play.arrival)) < 8);
    if (play.type === "rebound") {
      const goalie = tracks.find(p => p.isGoalie && p.teamId !== replay.scoringTeamId);
      assert.ok(distance(frame(puck,play.saveTime),frame(goalie.keyframes,play.saveTime)) < 1e-6);
    }
  });
  assert.equal(frame(puck,buildupSeconds).x, goalLight.end === "high" ? 189 : 11);
  assert.equal(goalLight.activatesAt,buildupSeconds);
}
for (const e of goals) verify(e.replay,e.playerId,e.details.assists,e.details.origin);

for (const direction of [-1,1]) {
  for (const [context, count, players, opponents] of [
    ["breakaway",0,5,5], ["one-timer",2,5,4], ["rush",1,3,3],
    ["rebound",0,5,5], ["rebound",2,5,5], ["empty",2,5,6]
  ]) {
    const tracks = [];
    for (const [teamId,n] of [["home",players],["away",opponents]]) {
      for (let j=0; j<n; j++) tracks.push({teamId,playerId:teamId+j});
      if (n < 6) tracks.push({teamId,playerId:teamId+"G",isGoalie:true});
    }
    const assists = ["home1","home2"].slice(0,count);
    const origin = {x:direction === 1 ? 171 : 29, y:35};
    const opts = {id:"example", scoringTeamId:"home", scorerId:"home0", assists, direction,
      tracks, history:[], shot:{origin, context, emptyNet:context === "empty",
        technique:context === "one-timer" ? context : "wrist shot"}};
    const before = JSON.stringify(opts);
    const replay = Simulator.choreographGoal(opts);
    verify(replay,opts.scorerId,assists,origin);
    assert.equal(JSON.stringify(opts),before);
    assert.deepEqual(replay.puck,Simulator.choreographGoal(opts).puck);
  }
}
console.log("Goal replay checks passed for",goals.length,"simulated goals and 12 fixtures");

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
      if (j) {
        const dt=t-puck[j-1].t;
        assert.ok(dt>0);
        assert.ok(distance(track.keyframes[j-1],track.keyframes[j]) <= 39*dt + 1e-6,
          "Avoid snapping to position on entry or at the shot");
      }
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
    ["cycle",2,5,3], ["cycle",2,4,3], ["cycle",2,3,3], ["cycle",2,4,4],
    ["cycle",1,6,5], ["faceoff",2,5,5], ["turnover",1,5,5], ["rush",2,4,5],
    ["rebound",0,5,5], ["rebound",2,5,5], ["empty",2,5,6]
  ]) {
    const tracks = [];
    for (const [teamId,n] of [["home",players],["away",opponents]]) {
      for (let j=0; j<n; j++) tracks.push({teamId,playerId:teamId+j});
      if (n < 6) tracks.push({teamId,playerId:teamId+"G",isGoalie:true});
    }
    const assists = ["home1","home2"].slice(0,count);
    const origin = {x:direction === 1 ? 171 : 29, y:35};
    const dot = {x:direction===1 ? 169 : 31,y:22};
    const logs = context==="faceoff" ?
      [{type:"faceoff",location:dot,playerId:"home2",teamId:"home"}] : [];
    const opts = {id:"example", scoringTeamId:"home", scorerId:"home0", assists, direction,
      tracks, history:logs, shot:{origin, context,
        screeningPlayerId:context==="one-timer" ? "home1" : null, emptyNet:context === "empty",
        technique:context === "one-timer" ? context : "wrist shot"}};
    const before = JSON.stringify(opts);
    const replay = Simulator.choreographGoal(opts);
    verify(replay,opts.scorerId,assists,origin);
    const {attack,defense}=replay.tactics;
    if (context==="faceoff") {
      assert.equal(replay.tactics.faceoff,true);
      assert.ok(distance(replay.puck[0],dot)<1e-6);
    }
    if (context==="cycle") {
      if (players===6) assert.equal(attack,"extra-attacker");
      if (players>opponents && opponents===3) assert.equal(defense,"triangle");
      if (players===opponents) assert.equal(defense,"match");
      if (players===4 && opponents===3) assert.equal(attack,"diamond");
    }
    if (context==="one-timer") {
      assert.equal(attack,"1-3-1");
      assert.equal(defense,"box");
      const atShot = id => replay.tracks.find(t => t.playerId===id).keyframes
        .find(p => p.t===replay.sequence.at(-1).t);
      const g=atShot("awayG"), screen=atShot("home1");
      const x=g.x-origin.x, y=g.y-origin.y, sx=screen.x-origin.x, sy=screen.y-origin.y;
      const u=(x*sx+y*sy)/(x*x+y*y);
      assert.ok(u>0 && u<1 && Math.abs(x*sy-y*sx)/Math.hypot(x,y)<2);
    }
    if (["rush","breakaway","empty"].includes(context)) {
      const forward=x=>direction>0 ? x : 200-x;
      const entry=replay.puck.findIndex(p=>forward(p.x)>=125);
      assert.ok(entry>0);
      for (const p of replay.tracks.filter(t=>!t.isGoalie && t.teamId==="home")) {
        assert.ok(forward(p.keyframes[entry-1].x)<128);
      }
    }
    assert.equal(JSON.stringify(opts),before);
    assert.deepEqual(replay.puck,Simulator.choreographGoal(opts).puck);
  }
}

// Mirrored goal-line wrist shots, below-line banks, high finishes, and
// empty nets. Keep all recorded locations and goal credits intact.
let angles = 0;
for (const direction of [-1,1]) for (const side of [-1,1]) {
  const mirror = x => direction>0 ? x : 200-x;
  for (const [x,actualTarget,emptyNet,finish] of [
    [187,"stick low",false,"bank"], [193,"glove high",false,"bank"],
    [185,"glove high",false,"short-side"], [182,"stick low",false,"far-side"],
    [187,"stick low",true,null]
  ]) {
    const origin={x:mirror(x),y:42.5+side*27};
    const tracks = ["home","away"].flatMap(teamId =>
      Array.from({length:6},(_,j)=>({teamId,playerId:teamId+j,isGoalie:j===5 && !(emptyNet && teamId==="away")})));
    const shot={origin,actualTarget,emptyNet,technique:"wrist shot",context:"cycle"};
    const replay=Simulator.choreographGoal({tracks,shot,direction,history:[],id:"angle",
      scoringTeamId:"home",scorerId:"home0",assists:["home1"]});
    verify(replay,"home0",["home1"],origin);
    assert.equal(replay.finish,finish);
    const release=replay.sequence.at(-1).t;
    const net={x:mirror(189),y:42.5};
    const path=replay.tracks[0].keyframes;
    assert.ok(distance(path.find(f=>f.t===release),net)<distance(path.find(f=>f.t>=release-.5),net));
    assert.ok(replay.puck.every(p=>p.t>=6 || mirror(p.x)<189 || Math.abs(p.y-net.y)>6));
    if (finish==="bank") {
      const contact=replay.bankContact;
      assert.ok(contact.t>release && contact.t<6);
      const keeper=replay.tracks.find(p=>p.teamId==="away" && p.isGoalie);
      assert.ok(distance(keeper.keyframes.find(f=>f.t===contact.t),contact)<3);
      assert.ok(distance(replay.puck.find(f=>f.t===contact.t),contact)<1e-6);
    } else assert.equal(replay.bankContact,undefined);
    angles++;
  }
}
console.log("Goal replay checks passed for",goals.length,"goals, 28 general fixtures and",angles,"sharp angles");

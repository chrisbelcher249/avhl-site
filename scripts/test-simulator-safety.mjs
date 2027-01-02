import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";
import { validateSimReplayTimeline } from "../src/lib/simReplaySafety.js";
const root = process.env.SIM_TEST_DIR || path.resolve(import.meta.dirname, "../public/sim");
const context = { console, structuredClone, window: {} };
vm.createContext(context);
for (const file of ["team-metadata.js", "data.js", "simulator.js"]) {
  vm.runInContext(fs.readFileSync(path.join(root, file), "utf8"), context, { filename: file });
}
const Simulator = context.window.AVHLGameSimulator;
const input = context.window.AVHL_DATA;
assert.equal(context.window.AVHL_SIMULATOR_VERSION, "V7.1.0", "Engine must identify itself as V7.1.0");
const appSource = fs.readFileSync(path.join(root, "app.js"), "utf8");
const indexSource = fs.readFileSync(path.join(root, "index.html"), "utf8");
assert.ok(appSource.includes('const SIMULATOR_VERSION = "V7.1.0";'));
assert.ok(indexSource.includes('simulator.js?v=7.1.0'));
assert.ok(indexSource.includes('app.js?v=7.1.0'));

function initialized(seed = 1) {
  const sim = new Simulator(structuredClone(input), seed, { headless: true });
  sim.resetStats();
  const state = sim.createInitialState();
  sim.refreshUnits(state, false);
  sim.initializePeriodPositions(state);
  return { sim, state };
}
// Injury while carrying the puck: verify immediate removal, no subsequent
// shifts, TOI, possession or assist eligibility even after a unit rebuild.
{
  const { sim, state } = initialized(100);
  const teamId = sim.homeId;
  const player = sim.teams[teamId].playerById[state.onIce[teamId][0]];
  sim.setPossession(state, teamId, player.id);
  state.assistQueue = [player.id];
  sim.setMovementOverride(state, player.id, state.puck, 10);
  assert.ok(sim.registerInjury(state, player, "hit", 1));
  assert.equal(state.puckCarrierId, null);
  assert.equal(state.onIce[teamId].includes(player.id), false);
  assert.equal(state.positions[player.id], undefined);
  assert.equal(state.movementOverrides[player.id], undefined);
  assert.equal(state.assistQueue.includes(player.id), false);
  for (let i = 0; i < 20; i++) sim.refreshUnits(state, true);
  assert.equal(state.onIce[teamId].includes(player.id), false);
  const toi = player.stats.toi;
  sim.advanceClock(state, 1);
  assert.equal(player.stats.toi, toi);
  assert.throws(() => sim.setPossession(state, teamId, player.id), /injured player/);
  assert.throws(() => sim.addEvent(state, "pass", "invalid pass", { playerId: player.id }), /injured player/);
  assert.throws(() => sim.addEvent(state, "goal", "invalid assist", { details: { assists: [player.id] } }), /injured player/);
  assert.equal(sim.teams[teamId].shootoutOrder.filter(id => !sim.unavailablePlayerIds(state, teamId).has(id)).includes(player.id), false);
}
// Healthy backup replaces injured starter immediately.
{
  const { sim, state } = initialized(42);
  const team = sim.teams[sim.homeId];
  const starter = team.goalie;
  assert.ok(sim.registerInjury(state, starter, "goalie", 1));
  assert.notEqual(team.goalie.id, starter.id);
  assert.equal(state.positions[starter.id], undefined);
  const toi = starter.stats.toi;
  sim.advanceClock(state, 1);
  assert.equal(starter.stats.toi, toi);
}
// Force physical obstruction by freezing positions. Repeated attempts must
// switch pursuers and end with a real whistle within 12 seconds, not a
// made-up pickup, a goal, or a period clock jump.
{
  const { sim, state } = initialized(72);
  state.clock = 176;
  state.puck = { x: 188.5, y: 42.5 };
  for (const id of Object.keys(state.positions)) state.positions[id] = { x: 100, y: 30, vx: 0, vy: 0 };
  sim.updatePositions = () => {};
  const start = state.absoluteTime;
  const pursued = new Set();
  const original = sim.setMovementOverride;
  sim.setMovementOverride = function(s, id, ...rest) { pursued.add(id); return original.call(this,s,id,...rest); };
  for (let i=0; i<12 && !state.nextFaceoff; i++) {
    assert.equal(sim.resolveLoosePuck(state, state.puck, null), null);
  }
  assert.ok(state.nextFaceoff, "trapped puck must cause a stoppage");
  assert.ok(pursued.size > 1, "must try alternate skaters");
  assert.ok(state.absoluteTime - start <= 12.001);
  assert.ok(state.clock >= 164 - 0.001);
  assert.equal(sim.events.at(-1).type, "stoppage");
  assert.equal(state.puckCarrierId, null);
  sim.simulateFaceoff(state, state.nextFaceoff, state.nextFaceoff.reason);
  assert.ok(state.puckCarrierId);
}
// A puck is retrieved as soon as an eligible skater reaches it during a
// movement interval; waiting for an ETA to expire can miss the contact.
{
  const { sim, state } = initialized(77);
  state.puck = { x: 130, y: 30 };
  for (const id of Object.keys(state.positions)) state.positions[id] = { x: 100, y: 30, vx: 0, vy: 0 };
  let pursued, frames = 0;
  const original = sim.setMovementOverride;
  sim.setMovementOverride = function(s, id, ...rest) { pursued = id; return original.call(this,s,id,...rest); };
  sim.updatePositions = function(s) {
    frames++;
    if (pursued) s.positions[pursued] = { x: frames === 2 ? 128 : 100, y: 30, vx: 0, vy: 0 };
  };
  const winner = sim.resolveLoosePuck(state, state.puck, null);
  assert.ok(winner, "a real mid-interval pickup must be recognized");
  assert.equal(winner.player.id, pursued);
  assert.ok(state.absoluteTime <= 0.201);
  assert.equal(state.puckCarrierId, pursued);
}
// Full game with three deterministic forced injuries, including the reported
// late-third-period carrier scenario, a penalty-kill skater and a goalie.
// A player must never accrue TOI after injury, even through later unit changes.
{
  const sim = new Simulator(structuredClone(input), 937001);
  const original = sim.simulatePossessionStep;
  const injuredToi = new Map();
  let specialTeamInjury, lateCarrierInjury, lateGoalieInjury;
  function forceInjury(s, player, cause) {
    const injury = sim.registerInjury(s, player, cause, 1);
    if (injury) injuredToi.set(player.id, player.stats.toi);
    return injury;
  }
  sim.simulatePossessionStep = function(s) {
    if (s.period === 2 && !specialTeamInjury &&
        ["PP", "PK"].includes(this.teamSituation(s, this.homeId))) {
      const id = s.onIce[this.homeId].find(id => id !== s.puckCarrierId);
      const player = this.getPlayerById(id);
      if (player) specialTeamInjury = forceInjury(s, player, "block");
    }
    if (s.period === 3 && s.clock <= 104 && s.clock > 40 &&
        s.puckCarrierId && !lateCarrierInjury) {
      const player = this.getPlayerById(s.puckCarrierId);
      lateCarrierInjury = forceInjury(s, player, "hit");
      if (lateCarrierInjury) {
        assert.equal(s.puckCarrierId, null);
        assert.equal(s.onIce[player.teamId].includes(player.id), false);
      }
    }
    if (s.period === 3 && s.clock <= 30 && s.clock > 8 && !lateGoalieInjury) {
      const team = this.teams[this.awayId];
      const goalie = team.goalie;
      lateGoalieInjury = forceInjury(s, goalie, "goalie");
      if (lateGoalieInjury) assert.notEqual(team.goalie.id, goalie.id);
    }
    return original.call(this, s);
  };
  const game = sim.simulateGame();
  assert.ok(specialTeamInjury, "must exercise an injury during special-teams play");
  assert.ok(lateCarrierInjury, "must exercise an injury late in regulation");
  assert.ok(lateGoalieInjury, "must exercise a goalie injury close to the horn");
  validateSimReplayTimeline(game.events);
  for (const [id, toi] of injuredToi) {
    assert.equal(sim.getPlayerById(id).stats.toi, toi, "TOI increased after injury");
  }
  console.log("Full-game forced injury cases: special teams, late-third carrier, and late goalie; no post-injury time on ice.");
}

// Actual seeded game: old code reproduced a 93.5-second event drought.
for (const seed of (process.env.SIM_TEST_SEEDS || "1,10").split(",").map(Number)) {
  const sim = new Simulator(structuredClone(input), seed, { headless: true });
  const game = sim.simulateGame();
  assert.equal(game.finalSummary.ratingModel.version, "V7.1.0");
  if (seed === 1) {
    const full = new Simulator(structuredClone(input), seed).simulateGame();
    validateSimReplayTimeline(full.events);
    assert.deepEqual(full.finalSummary, game.finalSummary);
    const scoreOnly = new Simulator(structuredClone(input), seed).simulateScoreOnly();
    assert.equal(scoreOnly.homeScore, game.finalSummary.score[game.homeId]);
    assert.equal(scoreOnly.awayScore, game.finalSummary.score[game.awayId]);
    assert.deepEqual(full.events.map(e => [e.type, e.absoluteTime, e.playerId]),
      game.events.map(e => [e.type, e.absoluteTime, e.playerId]));
    const invalid = structuredClone(full.events);
    invalid.find(e => e.type === "period-end").absoluteTime -= 50;
    assert.throws(() => validateSimReplayTimeline(invalid), /Official sim replay rejected/);
    const synthetic = structuredClone(full.events);
    const index = synthetic.findIndex(e => e.type === "pass");
    synthetic.splice(index, 0, { ...synthetic[index], type: "injury" });
    assert.throws(() => validateSimReplayTimeline(synthetic), /injured player/);
  }
  const injured = new Set();
  let largestGap = 0;
  for (let i = 0; i < game.events.length; i++) {
    const e = game.events[i], p = game.events[i-1];
    if (e.type === "injury") injured.add(e.playerId);
    else {
      assert.ok(!injured.has(e.playerId));
      if (e.type !== "goalie-change") assert.ok(!injured.has(e.secondaryPlayerId));
      for (const id of e.details?.assists || []) assert.ok(!injured.has(id));
    }
    if (p && e.period === p.period && typeof e.period === "number") {
      largestGap = Math.max(largestGap, e.absoluteTime - p.absoluteTime);
    }
    if (e.type === "period-end" && e.period <= 3) assert.ok(Math.abs(e.absoluteTime - e.period * 1200) < 0.001);
  }
  assert.ok(largestGap <= 20.001);
  console.log(`Seed ${seed}: ${game.events.length} events; max gap ${largestGap.toFixed(2)}s; full regulation clock verified.`);
}
console.log("Injury exclusion, goalie replacement, bounded puck chase, and period-clock regression checks passed.");

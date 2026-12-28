import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { parseSkaterGameRows } from "../src/lib/seasonStats.js";
import { buildOfficialSheetRows } from "../src/lib/officialGame.js";

const context = { console, structuredClone, fetch: async () => { throw new Error("No network expected"); }, window: {} };
context.window.window = context.window;
context.globalThis = context;
vm.createContext(context);
for (const file of ["public/sim/team-metadata.js", "public/sim/data.js", "public/sim/simulator.js"]) {
  vm.runInContext(fs.readFileSync(file, "utf8"), context, { filename: file });
}
const Simulator = context.window.AVHLGameSimulator;
const input = context.window.AVHL_DATA;
const sim = new Simulator(input, 444);
const state = sim.createInitialState();
const home = sim.teams[sim.homeId];
const away = sim.teams[sim.awayId];
const carrier = home.players[0];
const opponent = away.players[0];
state.onIce[sim.homeId] = [carrier.id];
state.onIce[sim.awayId] = [opponent.id];
state.possessionTeam = sim.homeId;
state.puckCarrierId = carrier.id;
sim.incrementToi(state, 2.5);
assert.equal(carrier.stats.puckPossessionTime, 2.5, "Controlled puck possession must accumulate for carrier");
assert.equal(carrier.stats.toi, 2.5, "Ordinary TOI remains independent");
assert.equal(Object.hasOwn(carrier.stats, "ppToi"), false, "Removed individual PP TOI must not be recorded");
state.puckCarrierId = null;
sim.incrementToi(state, 1.5);
assert.equal(carrier.stats.puckPossessionTime, 2.5, "Loose puck must not count");
state.possessionTeam = sim.awayId;
state.puckCarrierId = carrier.id;
sim.incrementToi(state, 0.5);
assert.equal(carrier.stats.puckPossessionTime, 2.5, "Mismatched team/carrier must not count");
state.possessionTeam = sim.homeId;
sim.incrementToi(state, 0.5);
assert.equal(carrier.stats.puckPossessionTime, 3, "Carrier team possession resumes");

const completed = new Simulator(input, 78901).simulateGame();
const result = completed.finalSummary;
// The bundled demo fixture reuses some numeric player IDs across positions.
// Official AVHL submissions require unique AVHL IDs per dressed team;
// normalize only this test fixture, without touching simulator output logic.
for (const [teamIndex, teamId] of [completed.awayId, completed.homeId].entries()) {
  result.skaters[teamId].forEach((row, index) => {
    row.avhlId = String(1000 + teamIndex * 100 + index).padStart(4, "0");
  });
  result.goalieRows[teamId].forEach((row, index) => {
    row.avhlId = String(1100 + teamIndex * 100 + index).padStart(4, "0");
  });
}
const frozen = structuredClone(input);
for (const side of ["away", "home"]) {
  const team = frozen[side];
  for (const player of [...team.forwards, ...team.defense, ...team.goalies]) {
    const row = [...result.skaters[team.id], ...result.goalieRows[team.id]].find(r => r.id === player.id);
    player.avhlId = row.avhlId;
  }
}
const packet = {
  away: { ...frozen.away, score: result.score[completed.awayId] },
  home: { ...frozen.home, score: result.score[completed.homeId] },
  summary: result,
  finish: "REG",
};
const official = buildOfficialSheetRows(1, packet);
assert.equal(official.skaterRows.length, 36);
for (const row of official.skaterRows) {
  assert.equal(row.length, 25, "Prior 24 columns plus Position ID");
  assert.match(row[15], /^\d+:\d\d$/, "Real PPT must replace PP TOI in original column P");
  assert.equal(row[23], "v2", "Mark rows that contain true PPT in column P");
}
for (const row of official.goalieRows) {
  assert.equal(row.length, 21, "Prior 20 columns plus Position ID");
  assert.ok(row[18] === 1 || row[18] === 0, "Each dressed goalie needs an exact GS flag");
}
for (const team of [packet.away, packet.home]) {
  const rows = [...official.skaterRows, ...official.goalieRows].filter(row => row[2] === team.abbreviation);
  assert.deepEqual(rows.map(row => row.at(-1)).sort((a,b) => a-b), Array.from({length:20}, (_,i) => i+1));
}
assert.equal(official.goalieRows.filter((row) => row[18] === 1).length, 2,
  "One starter per team must be recorded in every official SIM export");

// Verify the production path (frozen matchup) independently of output row order.
const snapshot = { matchupData: frozen, events: [] };
for (const side of ["away", "home"]) {
  for (let i = 0; i < packet[side].score; i++) snapshot.events.push({ type: "goal", teamId: packet[side].id });
}
const shuffled = structuredClone(packet);
for (const side of ["away", "home"]) {
  const team = shuffled[side];
  shuffled.summary.skaters[team.id].reverse();
  shuffled.summary.goalieRows[team.id].reverse();
  delete team.forwards; delete team.defense; delete team.goalies;
}
const verified = buildOfficialSheetRows(1, shuffled, snapshot);
for (const side of ["away", "home"]) {
  const team = frozen[side];
  for (const player of [...team.forwards, ...team.defense, ...team.goalies]) {
    const row = [...verified.skaterRows, ...verified.goalieRows].find(r => r[2] === team.abbreviation && r[5] === player.avhlId);
    const expected = player.position === "G" || typeof player.starter === "boolean" ? (player.starter ? 19 : 20)
      : ["LW", "C", "RW"].includes(player.position) ? 3 * (player.line - 1) + ["LW", "C", "RW"].indexOf(player.position) + 1
      : 13 + 2 * (player.pair - 1) + ["LD", "RD"].indexOf(player.position);
    assert.equal(row.at(-1), expected);
    const original = [...official.skaterRows, ...official.goalieRows].find(r => r[2] === team.abbreviation && r[5] === player.avhlId);
    // Existing skater stats and goalie columns before decision are identical.
    assert.deepEqual(row.slice(0, row.length === 25 ? 24 : 19), original.slice(0, original.length === 25 ? 24 : 19));
  }
}
const invalid = structuredClone(snapshot);
invalid.matchupData.away.forwards[3].line = 1;
assert.throws(() => buildOfficialSheetRows(1, shuffled, invalid), /Position IDs cannot be verified/);

const oldRows = parseSkaterGameRows([{ "Game ID": "1", "Player ID": "0123", PPT: "01:23" }]);
assert.equal(oldRows[0].puckPossessionTime, null, "Never count historical power-play TOI as puck possession");
const middleRows = parseSkaterGameRows([{ "Game ID": "2", "Player ID": "0123", "PP TOI": "01:23", PPT: "02:04" }]);
assert.equal(middleRows[0].puckPossessionTime, 124, "First release's separate PPT must stay valid");
const preservedRows = parseSkaterGameRows([{ "Game ID": "3", "Player ID": "0123", PPT: "01:23", "PPT Provenance": "02:04" }]);
assert.equal(preservedRows[0].puckPossessionTime, 124, "Old true PPT remains readable after changing headers");
const newRows = parseSkaterGameRows([{ "Game ID": "4", "Player ID": "0123", PPT: "02:04", "PPT Provenance": "v2" }]);
assert.equal(newRows[0].puckPossessionTime, 124, "Current format reads true PPT directly from column P");
const imputedRows = parseSkaterGameRows([{ "Game ID": "6", "Player ID": "0123", PPT: "02:04", "PPT Provenance": "imputed-v1" }]);
assert.equal(imputedRows[0].puckPossessionTime, 124, "Historical replay-based imputed PPT must count toward season totals");
const snsRows = parseSkaterGameRows([{ "Game ID": "52", "Player ID": "0123", Source: "SNS", PPT: "01:26", "PPT Provenance": "" }]);
assert.equal(snsRows[0].puckPossessionTime, 86, "SNS/EA PPT is valid without the simulator provenance marker");
const snsZero = parseSkaterGameRows([{ "Game ID": "108", "Player ID": "0123", Source: "SNS", PPT: "0:00" }]);
assert.equal(snsZero[0].puckPossessionTime, 0, "Actual zero possession in SNS game counts as tracked");
const unknownAfterRename = parseSkaterGameRows([{ "Game ID": "5", "Player ID": "0123", PPT: "01:23", "PPT Provenance": "" }]);
assert.equal(unknownAfterRename[0].puckPossessionTime, null, "Unmarked legacy PP TOI stays untracked");
console.log("Puck possession tracking and Sheet export compatibility: PASS");

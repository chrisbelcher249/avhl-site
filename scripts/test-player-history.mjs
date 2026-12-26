import assert from "node:assert/strict";
import { historicalPlayers } from "../data/playerHistory.js";
import { historicalLogo, liveClubs } from "../src/lib/historicalTeams.js";
import { players } from "../data/players.js";
import { regularSeasonHistory } from "../data/history.js";

const archive = new Map(historicalPlayers.map(p => [p.id, p]));
assert.equal(archive.size, historicalPlayers.length);
const counts = new Map();
let backups = 0;
for (const p of historicalPlayers) {
  const seasons = p.seasons.filter(s => s.team);
  assert.equal(new Set(seasons.map(s => s.season)).size, seasons.length);
  assert.ok(seasons.length);
  for (const s of seasons) {
    assert.ok(historicalLogo(s), JSON.stringify(s));
    const key = [s.season, s.team].join("/");
    const count = counts.get(key) || { Skater: 0, Goalie: 0 };
    count[p.role]++;
    counts.set(key, count);
    if (p.role === "Goalie" && s.sa === 0) backups++;
  }
  for (const stat of p.role === "Goalie" ? ["sa","sv"] : ["g","a","pts"]) {
    assert.equal(p.career[stat], seasons.reduce((sum,s) => sum + s[stat], 0), p.id);
  }
}
assert.equal(counts.size, 160);
for (const row of regularSeasonHistory) {
  assert.deepEqual(counts.get(row.season + "/" + row.team), { Skater: 18, Goalie: 2 });
}
assert.equal(backups, 14);
for (const [id, team] of [["0099","Baltimore Oceanics"],["1175","Mississippi Blue Jays"],["0653","Baltimore Oceanics"],["0670","Detroit Motors"],["1750","Madison Supernovas"]]) {
  assert.equal(archive.get(id).seasons.at(-1).team, team);
}
assert.equal(archive.get("1750").seasons[0].team, "Oklahoma Twisters");
assert.ok(!archive.has("1801"));
for (const [id, pts] of Object.entries({"0156":145,"0280":14,"0777":14,"0991":16,"1109":51,"1164":44,"1999":15,"2092":19})) {
  const player = archive.get(id);
  assert.equal(player.career.pts, pts);
  const current = players.find(p => p.id === id);
  if (current) assert.deepEqual(current.career, player.career);
}
assert.equal(liveClubs({gameRows:[{team:"ARI"},{team:"ARI"},{team:"MEM"}]}).length, 2);
console.log("Verified 160 rosters, 3,200 assignments, scoring corrections and franchise logo mappings.");

const gameRows = Object.freeze([
  { gameId: 726, team: "WSH" }, { gameId: 711, team: "WSH" },
  { gameId: 39, team: "COL" }, { gameId: 10, team: "COL" }
]);
assert.deepEqual(liveClubs({ gameRows }).map(t => t.name), ["Columbus Cougars", "Washington Admirals"]);
const returned = liveClubs({ gameRows: [{ gameId: 801, team: "COL" }, ...gameRows] });
assert.deepEqual(returned.map(t => t.firstGameId), [10, 711, 801]);
assert.deepEqual(liveClubs(null), []);

import { playersWithHistoricalGP, mergePlayerCareer, mergeCareerStats } from "../src/lib/careerStats.js";
for (const p of playersWithHistoricalGP) {
  if (p.role === "Goalie") {
    const expected = p.seasons.reduce((sum, row) => sum + row.gp, 0);
    assert.equal(p.career.gp, expected);
    const live = { goalieById: { [p.id]: { gp: 13, saves: 257, shotsAgainst: 274 } } };
    const totals = mergePlayerCareer(archive.get(p.id), live).career;
    assert.equal(totals.gp, expected + 13);
    assert.equal(totals.sa, p.career.sa + 274);
    assert.equal(totals.sv, p.career.sv + 257);
    continue;
  }
  const scored = new Set(p.seasons.filter(s => s.pts > 0).map(s => s.season));
  const expected = 82 * scored.size + (scored.has("2023-24") ? 2 : 0);
  assert.equal(p.career.gp, expected);
  for (const row of p.seasons) {
    assert.equal(row.gp, row.pts ? (row.season === "2023-24" ? 84 : 82) : 0);
  }
  const live = { skaterById: { [p.id]: { gp: 37, points: 0 } } };
  assert.equal(mergePlayerCareer(archive.get(p.id), live).career.gp, expected + 37);
}
assert.equal(mergeCareerStats("Skater", {}, { gp: 12 }).gp, 12);

for (const [season, games] of Object.entries({"2022-23":82,"2023-24":84,"2024-25":82,"2025-26":82})) {
  const teams = new Map();
  for (const p of playersWithHistoricalGP.filter(p => p.role === "Goalie")) {
    const row = p.seasons.find(s => s.season === season);
    if (!row?.team) continue;
    assert.ok(Number.isInteger(row.gp) && row.gp <= games && (row.sa ? row.gp > 0 : row.gp === 0));
    if (!teams.has(row.team)) teams.set(row.team, []);
    teams.get(row.team).push(row.gp);
  }
  for (const pair of teams.values()) {
    assert.equal(pair.length, 2);
    if (season === "2025-26") assert.equal(pair[0] + pair[1], games);
    else assert.equal(Math.max(...pair), games);
  }
}

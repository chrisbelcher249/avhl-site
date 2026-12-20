import assert from "node:assert/strict";
import { teams } from "../data/teams.js";
import { minorTeams } from "../data/minorTeams.js";
import { regularSeasonHistory } from "../data/history.js";
import { historicalPlayers } from "../data/playerHistory.js";
import { franchiseLeaders as leaders } from "../src/lib/franchiseLeaders.js";

const live = {
  skaters: [{ playerId: "0239", name: "Connor McDavid", team: "OKL", gameRows: [
    {team: "OKL", goals: 1, assists: 3}, {team: "COL", goals: 2, assists: 0},
    {team: "OKL", goals: 0, assists: 1},
  ] }],
  goalies: [{ playerId: "7000", name: "Test goalie", gameRows: [
    {team: "HON", shotsAgainst: 50, saves: 49}, {team: "COL", shotsAgainst: 249, saves: 249},
  ] }],
};
assert.equal(leaders("HON", live).pts[0].pts, 284);
assert.equal(leaders("OKL", live, []).pts[0].pts, 5);
assert.equal(leaders("COL", live).pts[0].pts, 2);
assert.equal(leaders("COL", live).sv[0].sv, 249);
assert.equal(leaders("COL", live).pct.length, 0);
const archive = [{id: "7000", name:"Test goalie", seasons: [
  {team:"Honolulu Hawks", season:"2023-24", sa:200, sv:160},
]}];
assert.equal(leaders("HON", live, archive).pct[0].pct, 209 / 250);
assert.equal(leaders("MEM").pts[0].pts, 271);
assert.equal(leaders("PHI").pts[0].pts, 336);
const codes = new Set(regularSeasonHistory.map(s => s.franchiseCode));
for (const t of [...teams, ...minorTeams]) {
  const b = leaders(t.abbreviation);
  assert.equal(b.pts.length, codes.has(t.abbreviation) ? 10 : 0);
  for (const [key, rows] of Object.entries(b)) {
    assert.ok(rows.length <= 10);
    assert.equal(new Set(rows.map(p => p.id)).size, rows.length);
    rows.forEach((p, i) => {
      const seasons = historicalPlayers.find(x => x.id === p.id).seasons.filter(s =>
        regularSeasonHistory.some(h => h.team === s.team && h.season === s.season && h.currentFranchiseName === t.name));
      for (const stat of ["g","a","pts","sa","sv"]) {
        assert.equal(p[stat], seasons.reduce((total,s) => total + (s[stat] || 0), 0));
      }
      if (key === "pct") assert.ok(p.sa >= 250 && p.pct === p.sv / p.sa);
      if (i) assert.ok(p[key] <= rows[i-1][key]);
    });
  }
}
console.log("Verified all major and minor franchise mappings, trade splits, cutoff and weighted SV%.");

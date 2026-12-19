import assert from "node:assert/strict";
import { boxScoreCell, boxScoreGameId, buildGameBoxScore, getGameBoxScore } from "../src/lib/boxScore.js";
import { csvToObjects, SEASON_TABS } from "../src/lib/seasonSheets.js";
import { officialReplayIsExpired } from "../src/lib/replayRetention.js";

const teamRows = csvToObjects(`Game ID,Source,Team,Opponent,H/A,Score,Opp Score,Finish,Total Shots,Passing
1,SIM,LV,IND,A,1,5,REG,27,92.1%
1,SIM,IND,LV,H,5,1,REG,30,92.3%
668,SIM,LV,IND,A,3,2,OT,28,95%
668,SIM,IND,LV,H,2,3,OT,35,91%
`);
const participant = (id, team, opponent, playerId) => ({
  "Game ID": String(id), Source: "SIM", Team: team, Opponent: opponent,
  "Player ID": String(playerId), Name: "Test Player", G: "0", Min: "20:00",
});
const skaters = [1, 668].flatMap((id) => [
  ...Array.from({ length: 18 }, (_, index) => participant(id, "LV", "IND", 100 + index)),
  ...Array.from({ length: 18 }, (_, index) => participant(id, "IND", "LV", 200 + index)),
]);
const goalies = [1, 668].flatMap((id) => [
  ...Array.from({ length: 2 }, (_, index) => ({ ...participant(id, "LV", "IND", 300 + index), GS: String(1 - index), Min: index ? "0:00" : "60:00" })),
  ...Array.from({ length: 2 }, (_, index) => ({ ...participant(id, "IND", "LV", 400 + index), GS: String(1 - index), Min: index ? "0:00" : "60:00" })),
]);

for (const id of [1, 668]) {
  const box = buildGameBoxScore(id, teamRows, skaters, goalies);
  assert.equal(box.gameId, id);
  assert.equal(box.away.skaters.length, 18);
  assert.equal(box.home.skaters.length, 18);
  assert.equal(box.away.goalies.length, 2);
  assert.equal(box.home.goalies.length, 2);
  assert.equal(box.away.goalies[1].Min, "0:00");
  assert.equal(box.away.skaters[0]["Player ID"], "0100");
  assert.equal(box.finish, id === 1 ? "REG" : "OT");
  assert.equal(boxScoreCell(box.away.row, "Passing"), id === 1 ? "92.1%" : "95.0%");
}

const expired = officialReplayIsExpired({ savedAt: "2026-09-20T12:00:00Z" }, Date.parse("2026-12-19T12:00:00Z"));
assert.equal(expired, true);
assert.ok(buildGameBoxScore(1, teamRows, skaters, goalies), "expired replay has permanent box score");
assert.equal(buildGameBoxScore(2, teamRows, skaters, goalies), null, "no box score for upcoming game");
assert.equal(buildGameBoxScore(1, teamRows.slice(0, 1), skaters, goalies), null, "no incomplete game");
assert.equal(buildGameBoxScore(1, [{ ...teamRows[0], Score: "" }, teamRows[1]], skaters, goalies), null);
assert.equal(buildGameBoxScore(1, [{ ...teamRows[0], Score: "2" }, teamRows[1]], skaters, goalies), null);
assert.equal(buildGameBoxScore(1, teamRows, [...skaters, { ...skaters[0], G: "2" }], goalies).away.skaters[0].G, "2");
assert.equal(buildGameBoxScore(1, teamRows, [...skaters, participant(1, "DEN", "SEA", 800)], goalies).away.skaters.length, 18);
for (const invalid of ["1abc", "1.5", "0", "1641", "", undefined]) assert.equal(boxScoreGameId(invalid), null);
assert.equal(boxScoreGameId("1640"), 1640);

const old = { ...skaters[0], PPT: "1:27" };
assert.equal(boxScoreCell(old, "PPT"), "—");
assert.equal(boxScoreCell({ ...old, "PPT Provenance": "imputed-v1" }, "PPT"), "1:27*");
assert.equal(boxScoreCell({ ...old, "PPT Provenance": "v2" }, "PPT"), "1:27");
assert.equal(boxScoreCell({ ...old, Source: "SNS" }, "PPT"), "1:27");
assert.equal(boxScoreCell({ ...old, "PPT Provenance": "0:42" }, "PPT"), "0:42");
assert.equal(boxScoreCell(old, "G"), "0");
assert.equal(boxScoreCell(old, "Hits"), "—");
assert.equal(boxScoreCell({ "SV%": "0.893" }, "SV%"), "0.893");
assert.equal(boxScoreCell({ GAA: "3.121745336" }, "GAA"), "3.12");
assert.equal(boxScoreCell({ GS: "0" }, "GS"), "No");

const sheetRows = {
  [SEASON_TABS.teamStats]: teamRows, [SEASON_TABS.skaterStats]: skaters, [SEASON_TABS.goalieStats]: goalies,
};
const requested = [];
let response = await getGameBoxScore(1, async (tab) => {
  requested.push(tab);
  return { rows: sheetRows[tab] };
});
assert.deepEqual(requested, Object.keys(sheetRows));
assert.equal(response.boxScore.home.goalies.length, 2);
assert.deepEqual(response.unavailable, []);
response = await getGameBoxScore(1, async (tab) => {
  if (tab === SEASON_TABS.skaterStats) throw new Error("temporary failure");
  return { rows: sheetRows[tab] };
});
assert.deepEqual(response.unavailable, [SEASON_TABS.skaterStats]);
assert.equal(response.boxScore.away.skaters.length, 0);
assert.equal(response.boxScore.home.goalies.length, 2);
console.log("Box score regression tests passed.");

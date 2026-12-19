import { teams } from "../../data/teams.js";
import { fetchSeasonSheet, normalizePlayerId, percentageValue, secondsToClock, SEASON_TABS } from "./seasonSheets.js";
import { parseSkaterGameRows } from "./seasonStats.js";

const teamByAbbreviation = Object.fromEntries(teams.map((team) => [team.abbreviation, team]));
const clean = (value) => String(value ?? "").trim();
const upper = (value) => clean(value).toUpperCase();
const hasValue = (value) => clean(value) !== "";
const matchGame = (row, gameId) => Number(clean(row["Game ID"])) === gameId;

export function boxScoreGameId(value) {
  const id = Number(value);
  return /^\d+$/.test(String(value)) && Number.isSafeInteger(id) && id >= 1 && id <= 1640 ? id : null;
}

export function boxScoreCell(row, field) {
  const value = row[field];
  if (field === "PPT") {
    const parsed = parseSkaterGameRows([row])[0];
    if (parsed?.puckPossessionTime == null) return "—";
    return secondsToClock(parsed.puckPossessionTime) + (clean(row["PPT Provenance"]).toLowerCase() === "imputed-v1" ? "*" : "");
  }
  if (!hasValue(value)) return "—";
  if (["Passing", "S%", "FO%"].includes(field)) return (percentageValue(value) * 100).toFixed(1) + "%";
  if (field === "SV%") {
    const number = percentageValue(value);
    return number.toFixed(3);
  }
  if (field === "GAA") {
    const number = Number(value);
    return Number.isFinite(number) ? number.toFixed(2) : "—";
  }
  if (field === "GS") return clean(value) === "1" ? "Yes" : clean(value) === "0" ? "No" : "—";
  return clean(value);
}

function participantRows(rows, teamRow, gameId) {
  const unique = new Map();
  for (const row of rows) {
    if (!matchGame(row, gameId) || upper(row.Team) !== upper(teamRow.Team) ||
        upper(row.Opponent) !== upper(teamRow.Opponent)) continue;
    const playerId = normalizePlayerId(row["Player ID"]);
    if (!playerId) continue;
    unique.set(playerId, { ...row, "Player ID": playerId });
  }
  return [...unique.values()];
}

// Only official, mutually consistent final team rows qualify as a box score.
// Player rows are historical game participants, not today's active roster.
export function buildGameBoxScore(gameId, teamRows, skaterRows, goalieRows) {
  if (boxScoreGameId(gameId) == null) return null;
  const gameRows = teamRows.filter((row) => matchGame(row, gameId));
  const away = gameRows.findLast((row) => upper(row["H/A"]) === "A");
  const home = gameRows.findLast((row) => upper(row["H/A"]) === "H");
  if (!away || !home) return null;
  const awayTeam = teamByAbbreviation[upper(away.Team)];
  const homeTeam = teamByAbbreviation[upper(home.Team)];
  const scores = [away.Score, home.Score, away["Opp Score"], home["Opp Score"]];
  if (!awayTeam || !homeTeam || awayTeam === homeTeam ||
      upper(away.Opponent) !== homeTeam.abbreviation || upper(home.Opponent) !== awayTeam.abbreviation ||
      scores.some((score) => !hasValue(score) || !Number.isInteger(Number(score)) || Number(score) < 0) ||
      Number(away.Score) !== Number(home["Opp Score"]) || Number(home.Score) !== Number(away["Opp Score"]) ||
      Number(away.Score) === Number(home.Score)) return null;
  const side = (team, row) => ({
    team, row, score: Number(row.Score),
    skaters: participantRows(skaterRows, row, gameId),
    goalies: participantRows(goalieRows, row, gameId),
  });
  return {
    gameId, finish: upper(away.Finish || home.Finish) || "REG",
    source: upper(away.Source || home.Source),
    away: side(awayTeam, away), home: side(homeTeam, home),
  };
}

// Read-only, independent of replay retention and the simulator. Fetch only
// when the owner opens a box score; never add player sheet requests to schedule.
export async function getGameBoxScore(gameId, fetchSheet = fetchSeasonSheet) {
  const tabs = [SEASON_TABS.teamStats, SEASON_TABS.skaterStats, SEASON_TABS.goalieStats];
  const responses = await Promise.allSettled(tabs.map((tab) => fetchSheet(tab)));
  const unavailable = tabs.filter((_, index) => responses[index].status === "rejected");
  const rows = responses.map((response) => response.status === "fulfilled" ? response.value.rows : []);
  return {
    boxScore: buildGameBoxScore(gameId, ...rows),
    unavailable,
  };
}

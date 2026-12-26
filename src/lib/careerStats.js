import { historicalPlayers } from "../../data/playerHistory.js";

const gamesBySeason = { "2022-23": 82, "2023-24": 84, "2024-25": 82, "2025-26": 82 };

// Only scoring seasons establish historical skater appearances.
export const playersWithHistoricalGP = historicalPlayers.map(player => {
  if (player.role !== "Skater") return player;
  const seasons = player.seasons.map(row => ({
    ...row,
    gp: row.pts > 0 ? gamesBySeason[row.season] ?? 0 : 0,
  }));
  const gp = seasons.reduce((total, row) => total + row.gp, 0);
  return { ...player, seasons, career: { ...player.career, gp } };
});

const historicalGP = new Map(playersWithHistoricalGP.map(p => [p.id, p.career.gp]));

function statNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

export function mergeCareerStats(role, historicalCareer = {}, liveSeason = null) {
  if (role === "Goalie") {
    const shotsAgainst = statNumber(historicalCareer.sa) + statNumber(liveSeason?.shotsAgainst);
    const saves = statNumber(historicalCareer.sv) + statNumber(liveSeason?.saves);
    return {
      sa: shotsAgainst,
      sv: saves,
      svPct: shotsAgainst ? saves / shotsAgainst : 0,
    };
  }

  const goals = statNumber(historicalCareer.g) + statNumber(liveSeason?.goals);
  const assists = statNumber(historicalCareer.a) + statNumber(liveSeason?.assists);
  return {
    gp: statNumber(historicalCareer.gp) + statNumber(liveSeason?.gp),
    g: goals,
    a: assists,
    pts: goals + assists,
  };
}

export function mergePlayerCareer(player, seasonStats) {
  if (!player) return player;
  const liveSeason = player.role === "Goalie"
    ? seasonStats?.goalieById?.[player.id] || null
    : seasonStats?.skaterById?.[player.id] || null;
  const prior = player.role === "Goalie" ? player.career : {
    ...player.career,
    gp: historicalGP.get(player.id) ?? 0,
  };
  return {
    ...player,
    career: mergeCareerStats(player.role, prior, liveSeason),
  };
}

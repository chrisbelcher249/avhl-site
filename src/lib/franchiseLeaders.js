import { historicalPlayers } from "../../data/playerHistory.js";
import { regularSeasonHistory } from "../../data/history.js";

export const MIN_FRANCHISE_SHOTS = 250;
const lineage = new Map(regularSeasonHistory.map(r => [r.season + "/" + r.team, r.franchiseCode]));

export function franchiseLeaders(code, live, archive = historicalPlayers) {
  const totals = new Map();
  function credit(id, name, season, g = 0, a = 0, sv = 0, sa = 0) {
    const p = totals.get(id) || { id, name, seasons: new Set(), g: 0, a: 0, sv: 0, sa: 0 };
    p.seasons.add(season);
    p.g += g;
    p.a += a;
    p.sv += sv;
    p.sa += sa;
    totals.set(id, p);
  }
  for (const p of archive) {
    for (const s of p.seasons) {
      if (s.team && lineage.get(s.season + "/" + s.team) === code) {
        credit(p.id, p.name, s.season, s.g, s.a, s.sv, s.sa);
      }
    }
  }
  // These game rows already have duplicate player/game entries removed by seasonStats.
  // The aggregate team is only the most recent one, so filter individual appearances.
  for (const group of [live?.skaters, live?.goalies]) {
    for (const p of group || []) {
      for (const game of p.gameRows) {
        if (game.team === code) credit(p.playerId, p.name, "2026-27", game.goals, game.assists, game.saves, game.shotsAgainst);
      }
    }
  }

  const players = Array.from(totals.values(), p => ({
    ...p, seasons: [...p.seasons].sort(), pts: p.g + p.a, pct: p.sa ? p.sv / p.sa : 0,
  }));
  function top(key) {
    const sorted = players.filter(p => key === "pct" ? p.sa >= MIN_FRANCHISE_SHOTS : p[key] > 0)
      .sort((a, b) => b[key] - a[key] ||
        (key === "pct" ? b.sa - a.sa : key === "sv" ? b.pct - a.pct : key === "pts" ? b.g - a.g : b.pts - a.pts) ||
        a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    let rank = 0;
    return sorted.slice(0, 10).map((p, i) => {
      if (!i || sorted[i - 1][key] !== p[key]) rank = i + 1;
      return { ...p, rank };
    });
  }
  return { pts: top("pts"), g: top("g"), a: top("a"), pct: top("pct"), sv: top("sv") };
}

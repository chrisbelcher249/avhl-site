import { teams } from "../../data/teams.js";
import { historicalPlayers } from "../../data/playerHistory.js";
import { regularSeasonHistory } from "../../data/history.js";

// Steps are cumulative, regular-season milestones. The last number sets the close filter.
const skating = [["Goals", 50, 5], ["Assists", 50, 5], ["Points", 50, 5]];
const goaltending = [["Saves", 500, 100]];
const franchise = [["Wins", 50, 5], ["Games played", 100, 5], ["Goals for", 100, 10], ["Standings points", 100, 10]];
const byName = new Map(teams.map(t => [t.name, t.abbreviation]));
const history = new Map(historicalPlayers.map(p => [p.id, p.career]));

export function buildMilestones(stats, players) {
  const upcoming = [], reached = [];
  const roster = new Map(players.map(p => [p.id, p]));
  function track(id, name, code, categories, totals, rows, values) {
    const games = [...rows].sort((a,b) => a.gameId - b.gameId);
    const next = categories.map(([,step],i) =>
      !totals[i] && categories === skating ? 1 : (Math.floor(totals[i] / step) + 1) * step);
    for (const game of games) {
      const delta = values(game);
      categories.forEach(([stat, step], i) => {
        totals[i] += delta[i];
        while (totals[i] >= next[i]) {
          reached.push({ id, name, code: game.team, stat, target: next[i], value: totals[i],
            game: game.gameId, opponent: game.opponent, date: stats.scheduleById?.[game.gameId]?.date || "" });
          next[i] = next[i] === 1 ? step : next[i] + step;
        }
      });
    }
    if (!code) return;
    categories.forEach(([stat,,window],i) => {
      const left = next[i] - totals[i];
      upcoming.push({ id, name, code, stat, target: next[i], value: totals[i], left, close: left <= window });
    });
  }

  for (const group of [stats.skaters, stats.goalies]) {
    for (const p of group) {
      const current = roster.get(p.playerId);
      const code = current ? byName.get(current.currentTeam) : p.team;
      const base = history.get(p.playerId);
      const name = current?.name || p.name;
      if (group === stats.goalies) {
        track(p.playerId, name, code, goaltending, [base?.sv || 0], p.gameRows, g => [g.saves]);
      } else {
        track(p.playerId, name, code, skating, [base?.g || 0, base?.a || 0, base?.pts || 0],
          p.gameRows, g => [g.goals, g.assists, g.points]);
      }
    }
  }
  for (const team of teams) {
    const code = team.abbreviation;
    const prior = regularSeasonHistory.filter(s => s.franchiseCode === code);
    const totals = ["w","gp","gf","pts"].map(k => prior.reduce((n,s) => n + s[k],0));
    const games = new Map(stats.teamGameRows.filter(g => g.team === code).map(g => [g.gameId,g]));
    track(null, team.name, code, franchise, totals, games.values(), g => {
      const win = g.result === "W";
      const overtimeLoss = g.result === "L" && ["OT","SO"].includes(g.finish);
      return [Number(win), 1, g.score, win ? 2 : Number(overtimeLoss)];
    });
  }
  upcoming.sort((a,b) => a.left - b.left || b.target - a.target || a.name.localeCompare(b.name));
  reached.sort((a,b) => b.game - a.game || b.target - a.target || a.name.localeCompare(b.name));
  return { upcoming, reached };
}

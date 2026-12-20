import { calculateGoalieShutouts } from "./goalieShutouts.js";

function group(rows, key) {
  const result = new Map();
  for (const row of rows) {
    const id = key(row);
    if (!result.has(id)) result.set(id, []);
    result.get(id).push(row);
  }
  return result;
}

const gameKey = g => g.gameId + ":" + g.team;
const overtime = g => g.finish === "OT" || g.finish === "SO";

export function buildStreaks(stats) {
  const boards = { points: [], goals: [], assists: [], goalieWins: [], shutouts: [],
    wins: [], losses: [], teamPoints: [] };
  const completed = new Map(stats.teamGameRows.filter(g => ["W","L"].includes(g.result)).map(g => [gameKey(g),g]));
  const goalieGames = group(stats.goalies.flatMap(p => p.gameRows), gameKey);
  const shutouts = new Set();
  for (const [key, rows] of goalieGames) {
    if (!completed.has(key)) continue;
    const credits = calculateGoalieShutouts([completed.get(key)], rows);
    for (const id of credits.keys()) shutouts.add(key + ":" + id);
  }

  function scan(person, games, rules, describe) {
    const sorted = [...games].sort((a,b) => a.gameId - b.gameId);
    for (const [category, test] of Object.entries(rules)) {
      let run = [], best = null;
      function finish(active) {
        if (run.length >= 2 && (!best || run.length >= best.length || active)) {
          const first = run[0], last = run.at(-1);
          const record = { ...person, start: first.gameId, end: last.gameId, length: run.length,
            codes: [...new Set(run.map(g => g.team))], detail: describe(run), active };
          if (active) boards[category].push(record);
          if (!best || record.length >= best.length) best = record;
        }
        run = [];
      }
      for (const game of sorted) {
        const hit = test(game);
        if (hit === null) continue;
        if (hit) run.push(game);
        else finish(false);
      }
      finish(true);
      if (best) {
        best.best = true;
        if (!best.active) boards[category].push(best);
      }
    }
  }
  const sum = (games, key) => games.reduce((n,g) => n + g[key], 0);
  const player = p => ({ name: p.name, id: p.playerId });
  for (const p of stats.skaters) {
    scan(player(p), p.gameRows, {
      points: g => g.points > 0, goals: g => g.goals > 0, assists: g => g.assists > 0,
    }, r => sum(r,"goals") + " G · " + sum(r,"assists") + " A · " + sum(r,"points") + " PTS");
  }
  for (const p of stats.goalies) {
    scan(player(p), p.gameRows.filter(g => g.toi > 0), {
      goalieWins: g => g.goalieDecision ? g.goalieDecision === "W" : goalieGames.get(gameKey(g)).some(row => row.goalieDecision) ? null : false,
      shutouts: g => shutouts.has(gameKey(g) + ":" + p.playerId),
    }, r => sum(r,"saves") + " SV · " + sum(r,"goalsAgainst") + " GA");
  }
  for (const [code, games] of group(completed.values(), g => g.team)) {
    scan({ id: code, name: games[0].teamName || code }, games, {
      wins: g => g.result === "W",
      losses: g => g.result === "L",
      teamPoints: g => g.result === "W" || overtime(g),
    }, r => {
      const w = r.filter(g => g.result === "W").length;
      const otl = r.filter(g => g.result === "L" && overtime(g)).length;
      return [w,r.length-w-otl,otl].join("–") + " · " + (2*w+otl) + " PTS";
    });
  }
  for (const list of Object.values(boards)) {
    list.sort((a,b) => b.length-a.length || b.end-a.end || a.name.localeCompare(b.name));
  }
  return boards;
}

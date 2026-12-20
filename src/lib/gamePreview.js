import { teams, teamBySlug } from "../../data/teams.js";
import { regularSeasonHistory } from "../../data/history.js";
import { historicalPlayers } from "../../data/playerHistory.js";
import { gameHasResult } from "./scheduleFormat.js";
import { buildStreaks } from "./streaks.js";
import { buildMilestones } from "./milestones.js";

const lineage = new Map(regularSeasonHistory.map(r => [r.season + "/" + r.team, r.franchiseCode]));
const historic = new Map(historicalPlayers.map(p => [p.id, p.seasons]));
const teamCodes = new Map(teams.map(t => [t.name, t.abbreviation]));

export function headToHead(away, home, schedule, archive) {
  const a = away.abbreviation, b = home.abbreviation;
  const matches = (x,y) => (x===a && y===b) || (x===b && y===a);
  const all = [], season = [];
  for (const g of archive) {
    const code = name => lineage.get(g.season + "/" + name);
    if (matches(code(g.away),code(g.home))) all.push({winner: code(g.winner), extra: Boolean(g.ot)});
  }
  const meetings = schedule.filter(g => matches(teamBySlug[g.away]?.abbreviation, teamBySlug[g.home]?.abbreviation));
  for (const g of meetings.filter(gameHasResult)) {
    const result = {winner: teamBySlug[g.awayScore > g.homeScore ? g.away : g.home].abbreviation, extra: !!g.overtime};
    season.push(result);
    all.push(result);
  }
  function record(games, code) {
    const w = games.filter(g => g.winner === code).length;
    const otl = games.filter(g => g.winner !== code && g.extra).length;
    return [w,games.length-w-otl,otl].join("–");
  }
  return { meetings, total: all.length, played: season.length,
    all: [record(all,a), record(all,b)], season: [record(season,a), record(season,b)] };
}

export function formerClub(id, opponent, current) {
  const seasons = (historic.get(id) || []).filter(s => lineage.get(s.season + "/" + s.team) === opponent).map(s => s.season);
  if (current?.gameRows.some(g => g.team === opponent)) seasons.push("2026-27");
  return seasons;
}

export function matchupSides(game, stats, standings, players, injuries) {
  const streaks = buildStreaks(stats);
  const { upcoming } = buildMilestones(stats, players);
  const clubs = [teamBySlug[game.away],teamBySlug[game.home]];
  return clubs.map((team, i) => {
    const code = team.abbreviation, opponent = clubs[1-i].abbreviation;
    const roster = players.filter(p => teamCodes.get(p.currentTeam) === code);
    const ids = new Set(roster.map(p=>p.id));
    const record = standings.records[team.slug];
    const division = standings.league.filter(row=>row.team.division===team.division);
    const past = roster.map(p => ({
      id: p.id, name: p.name, seasons: formerClub(p.id, opponent, stats.skaterById[p.id] || stats.goalieById[p.id])
    })).filter(p=>p.seasons.length);
    const scorers = stats.skaters.filter(p => ids.has(p.playerId))
      .sort((x,y)=> y.points-x.points || y.goals-x.goals || x.name.localeCompare(y.name)).slice(0,5);
    const goalies = stats.goalies.filter(p => ids.has(p.playerId) && p.gp > 0)
      .sort((x,y)=>y.gp-x.gp || y.saves-x.saves);
    const hot = ["points","goals","assists"].flatMap(stat => streaks[stat]
      .filter(s => s.active && ids.has(s.id)).map(s=>({...s,stat}))).sort((x,y)=>y.length-x.length);
    const targets = upcoming.filter(m=>m.code===code && m.close);
    const points = streaks.teamPoints.find(s=>s.active && s.id===code);
    return { team, code, record, divisionRank: division.findIndex(r=>r.team.slug===team.slug)+1,
      special: stats.teamByAbbreviation[code], pointRun: points?.length || 0,
      past, scorers, goalies, hot, targets, injuries: injuries.byTeam?.[code] || [] };
  });
}

export function seriesScore(game) {
  if (!gameHasResult(game)) return "";
  const { awayScore, homeScore, finish } = game;
  const winner = teamBySlug[awayScore > homeScore ? game.away : game.home];
  const suffix = finish === "OT" || finish === "SO" ? " (" + finish + ")" : "";
  return Math.max(awayScore, homeScore) + "-" + Math.min(awayScore, homeScore) + " " + winner.abbreviation + suffix;
}

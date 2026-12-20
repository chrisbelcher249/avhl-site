import { regularSeasonHistory } from "../../data/history.js";
import { teams } from "../../data/teams.js";
import { minorTeams } from "../../data/minorTeams.js";

const clubs = new Map([...minorTeams, ...teams].map(team => [team.name, team]));
const logos = new Map(regularSeasonHistory.map(row => [
  row.season + "/" + row.team, clubs.get(row.currentFranchiseName)?.assets.logo
]));

export function historicalLogo(row) {
  return logos.get(row.season + "/" + row.team);
}

export function liveClubs(stats) {
  // Game logs display newest first. Order a copy and retain separate return stints.
  const games = (stats?.gameRows || []).filter(game => game.team).sort((a, b) => a.gameId - b.gameId);
  const stints = games.filter((game, index) => game.team !== games[index - 1]?.team);
  return stints.map(({ team: code, gameId }) => {
    const club = teams.find(team => team.abbreviation === code);
    return { firstGameId: gameId, name: club?.name || code, logo: club?.assets.logo };
  });
}

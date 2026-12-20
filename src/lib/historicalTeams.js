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
  const codes = new Set((stats?.gameRows || []).map(game => game.team).filter(Boolean));
  return [...codes].map(code => {
    const club = teams.find(team => team.abbreviation === code);
    return { name: club?.name || code, logo: club?.assets.logo };
  });
}

import { teams } from "../../data/teams.js";

const rosterNames = new Map(teams.map(team => [team.abbreviation, team.name]));
const key = value => String(value || "").normalize("NFD").toLowerCase().replace(/[^a-z0-9]/g, "");

export function teamCaptains(team, players) {
  if (!team?.captainNames) return [];
  const rosterName = rosterNames.get(team.abbreviation) || team.name;
  const roster = players.filter(player => player.currentTeam === rosterName);
  const leaders = [];
  team.captainNames.forEach((name, index) => {
    if (!key(name)) return;
    const matches = roster.filter(player => key(player.name) === key(name));
    if (matches.length !== 1 || leaders.some(p => p.id === matches[0].id)) return;
    const { id, name: fullName } = matches[0];
    leaders.push({ id, name: fullName, letter: index === 0 ? "C" : "A" });
  });
  return leaders;
}

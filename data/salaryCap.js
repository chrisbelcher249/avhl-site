import { players as bundledPlayers } from "./players.js";
import { teams } from "./teams.js";

export const salaryCapRules = {
  cap: 100_000_000,
  floor: 70_000_000,
  maximumSalary: 20_000_000,
  minimumSalary: 900_000,
};

export const rosterRules = {
  minimumForwards: 13,
  minimumDefensemen: 7,
  minimumGoalies: 3,
  maximumPlayers: 28,
};

function positionTokens(player) {
  return String(player.position || "")
    .toUpperCase()
    .split(/[\s/,]+/)
    .filter(Boolean);
}

function isDefenseman(player) {
  const positions = positionTokens(player);
  return positions.includes("LD") || positions.includes("RD") || positions.includes("D");
}

function isForward(player) {
  if (player.role !== "Skater") return false;
  const positions = positionTokens(player);
  if (positions.some((position) => ["LW", "C", "RW", "F"].includes(position))) return true;
  return !isDefenseman(player);
}


function sumOverall(players) {
  return players
    .map((player) => Number(player.overall))
    .filter((overall) => Number.isFinite(overall))
    .reduce((total, overall) => total + overall, 0);
}

function averageOverall(players) {
  const ratings = players
    .map((player) => Number(player.overall))
    .filter((overall) => Number.isFinite(overall));
  if (!ratings.length) return null;
  return ratings.reduce((total, overall) => total + overall, 0) / ratings.length;
}

function topAverageOverall(players, limit) {
  const ratings = players
    .map((player) => Number(player.overall))
    .filter((overall) => Number.isFinite(overall))
    .sort((a, b) => b - a)
    .slice(0, limit);
  if (!ratings.length) return null;
  return ratings.reduce((total, overall) => total + overall, 0) / ratings.length;
}

export function buildTeamRosterAndCap(playerList, teamName, options = {}) {
  const allRosterPlayers = playerList.filter((player) => player.currentTeam === teamName);
  const obligations = options.obligations || {};
  const pendingWaiverIds = new Set((options.pendingWaiverPlayerIds || []).map(String));
  const isWaived = player => Boolean(player.onWaivers || pendingWaiverIds.has(String(player.id)));
  const ltirPlayerIds = new Set((options.ltirPlayerIds || []).map(String));
  const waivedPlayers = allRosterPlayers.filter(isWaived);
  const pendingWaiverPlayers = waivedPlayers.map(player => ({ ...player, onWaivers: true, capHit: 0 }));
  // Expose each team's effective cap hit for roster displays, without changing
  // the authoritative contract AAV or the persistent retained-salary ledger.
  const rosterPlayers = allRosterPlayers
    .filter((player) => !isWaived(player) && !ltirPlayerIds.has(String(player.id)))
    .map((player) => {
      const retainedByOtherTeams = player.signedContract && !obligations.authoritativeCredits
        ? 0 : (obligations.retainedByPlayer?.[player.id]?.total || 0);
      return {
        ...player,
        capHit: player.aav == null ? null : Math.max(0, player.aav - retainedByOtherTeams),
        retainedByOtherTeams,
      };
    });
  const skaters = rosterPlayers.filter((player) => player.role === "Skater");
  const goalies = rosterPlayers.filter((player) => player.role === "Goalie");
  const forwards = skaters.filter(isForward);
  const defensemen = skaters.filter(isDefenseman);
  const abbreviation = teams.find((team) => team.name === teamName)?.abbreviation;
  const salaryBeforeAdjustments = allRosterPlayers.reduce((total, player) => total + (player.aav || 0), 0);
  const previouslyRetained = allRosterPlayers.reduce(
    (total, player) => total + (player.signedContract && !obligations.authoritativeCredits ? 0 : (obligations.retainedByPlayer?.[player.id]?.total || 0)), 0
  );
  const retainedSalary = obligations.retainedByTeam?.[abbreviation] || 0;
  const deadCap = obligations.deadCapByTeam?.[abbreviation] || 0;
  const waiverRelief = waivedPlayers.reduce((total, player) => total + Math.max(0, (player.aav || 0) -
    (player.signedContract && !obligations.authoritativeCredits ? 0 : (obligations.retainedByPlayer?.[player.id]?.total || 0))), 0);
  const ltirRelief = allRosterPlayers
    .filter((player) => !isWaived(player) && ltirPlayerIds.has(String(player.id)))
    .reduce((total, player) => total + Math.max(0, (player.aav || 0) - (player.signedContract && !obligations.authoritativeCredits ? 0 : (obligations.retainedByPlayer?.[player.id]?.total || 0))), 0);
  const payrollBeforeLtir = salaryBeforeAdjustments - previouslyRetained + retainedSalary + deadCap;
  const payroll = payrollBeforeLtir - ltirRelief - waiverRelief;
  const contractViolations = allRosterPlayers.filter(
    (player) => player.aav === null
      || player.aav < salaryCapRules.minimumSalary
      || player.aav > salaryCapRules.maximumSalary
  );

  const overCap = payroll > salaryCapRules.cap;
  // The $70M floor applies before temporary waiver and LTIR relief.
  const belowFloor = payrollBeforeLtir < salaryCapRules.floor;
  const effectiveBelowFloor = payroll < salaryCapRules.floor;
  const ltirFloorException = effectiveBelowFloor && !belowFloor && (ltirRelief + waiverRelief) > 0;
  const contractsCompliant = contractViolations.length === 0;
  const salaryCompliant = !overCap && !belowFloor && contractsCompliant && !options.capDataError;

  const forwardsCompliant = forwards.length >= rosterRules.minimumForwards;
  const defensemenCompliant = defensemen.length >= rosterRules.minimumDefensemen;
  const goaliesCompliant = goalies.length >= rosterRules.minimumGoalies;
  const rosterSizeCompliant = rosterPlayers.length <= rosterRules.maximumPlayers;
  const rosterCompliant = forwardsCompliant && defensemenCompliant && goaliesCompliant && rosterSizeCompliant;
  const compliant = salaryCompliant && rosterCompliant;
  const rosterSizeWaiverPending = false;
  const rosterActionRequired = !rosterCompliant;
  const waiverPending = pendingWaiverPlayers.length > 0;

  const issues = [];
  if (options.capDataError) issues.push("Cap accounting data unavailable");
  if (overCap) issues.push(`$${((payroll - salaryCapRules.cap) / 1_000_000).toFixed(2)}M over cap`);
  if (belowFloor) issues.push(`${((salaryCapRules.floor - payrollBeforeLtir) / 1_000_000).toFixed(2)}M below floor before relief`);
  if (!contractsCompliant) issues.push("Contract salary violation");
  if (!forwardsCompliant) issues.push(`Need ${rosterRules.minimumForwards - forwards.length} F`);
  if (!defensemenCompliant) issues.push(`Need ${rosterRules.minimumDefensemen - defensemen.length} D`);
  if (!goaliesCompliant) issues.push(`Need ${rosterRules.minimumGoalies - goalies.length} G`);
  if (!rosterSizeCompliant) issues.push(`${rosterPlayers.length - rosterRules.maximumPlayers} over roster max`);

  return {
    teamName,
    count: rosterPlayers.length,
    ltirCount: allRosterPlayers.length - rosterPlayers.length - pendingWaiverPlayers.length,
    waiverCount: pendingWaiverPlayers.length,
    displaySkaters: [...skaters, ...pendingWaiverPlayers.filter(player => player.role === "Skater")],
    displayGoalies: [...goalies, ...pendingWaiverPlayers.filter(player => player.role === "Goalie")],
    allRosterPlayers,
    skaters,
    goalies,
    forwards,
    defensemen,
    forwardsCount: forwards.length,
    defensemenCount: defensemen.length,
    averageOverall: topAverageOverall(rosterPlayers, 20),
    forwardAverageOverall: topAverageOverall(forwards, 12),
    defenseAverageOverall: topAverageOverall(defensemen, 6),
    goalieAverageOverall: topAverageOverall(goalies, 2),
    top20AverageOverall: topAverageOverall(rosterPlayers, 20),
    overallSum: sumOverall(rosterPlayers),
    forwardOverallSum: sumOverall(forwards),
    defenseOverallSum: sumOverall(defensemen),
    goalieOverallSum: sumOverall(goalies),
    payroll,
    payrollBeforeLtir,
    effectiveBelowFloor,
    ltirFloorException,
    capBreakdown: {
      rosterSalary: salaryBeforeAdjustments,
      salaryRetainedByOtherTeams: previouslyRetained,
      retainedSalary,
      deadCap,
      ltirRelief,
      waiverRelief,
    },
    capSpace: salaryCapRules.cap - payroll,
    floorPosition: payrollBeforeLtir - salaryCapRules.floor,
    contractViolations,
    contractsCompliant,
    salaryCompliant,
    overCap,
    belowFloor,
    forwardsCompliant,
    defensemenCompliant,
    goaliesCompliant,
    rosterSizeCompliant,
    rosterSizeWaiverPending,
    rosterActionRequired,
    pendingWaiverPlayers,
    waiverPending,
    rosterCompliant,
    compliant,
    issues,
    status: compliant ? "Fully compliant" : "Needs attention",
  };
}

export function getTeamRosterAndCap(teamName) {
  return buildTeamRosterAndCap(bundledPlayers, teamName);
}

export const teamRosterAndCapBySlug = Object.fromEntries(
  teams.map((team) => [team.slug, getTeamRosterAndCap(team.name)])
);

export const leagueCapSummary = {
  compliant: Object.values(teamRosterAndCapBySlug).filter((team) => team.compliant).length,
  overCap: Object.values(teamRosterAndCapBySlug).filter((team) => team.overCap).length,
  belowFloor: Object.values(teamRosterAndCapBySlug).filter((team) => team.belowFloor).length,
  rosterIssues: Object.values(teamRosterAndCapBySlug).filter((team) => !team.rosterCompliant).length,
};

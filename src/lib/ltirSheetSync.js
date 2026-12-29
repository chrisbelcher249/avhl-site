import { teams } from "../../data/teams";
import { getPlayers, PLAYER_SHEET_ID } from "@/lib/players";
import { getCurrentInjuryState } from "@/lib/injuries";
import { getLtirDesignations, ltirStorageStatus } from "@/lib/ltirStorage";
import { writeLtirSheetSnapshot } from "@/lib/googleSheetsWrite";

const teamByName = new Map(teams.map(team => [team.name, team.abbreviation]));

/** Match the website's existing LTIR eligibility rule, without changing any ledger. */
export async function getLtirSheetSnapshot(options = {}) {
  const checkedAt = new Date().toISOString();
  if (!ltirStorageStatus().configured) throw new Error("LTIR storage unavailable");
  const roster = await getPlayers();
  if (roster.source !== "live" || roster.waiverError || roster.signingError) throw new Error("Live roster unavailable");
  const [injuries, designations] = await Promise.all([
    getCurrentInjuryState(roster.players, options), getLtirDesignations()
  ]);
  if (injuries.scheduleError || injuries.storage?.configured === false) throw new Error("Live injury schedule unavailable");
  const rows = teams.map(team => ({ team: team.abbreviation, name: team.name, activeIds: [], pendingIds: [], waiverIds: [], status: "OK" }));
  const byTeam = new Map(rows.map(row => [row.team, row]));
  const players = new Map(roster.players.map(player => [String(player.id), player]));
  for (const player of roster.players) {
    if (!player.onWaivers) continue;
    const row = byTeam.get(teamByName.get(player.currentTeam));
    if (!row) throw new Error("Pending waiver has unknown owner");
    row.waiverIds.push(String(player.id));
  }
  const active = new Map((injuries.active || []).map(injury => [String(injury.playerId), injury]));
  for (const record of designations) {
    if (record.status !== "designated") continue;
    const id = String(record.playerId);
    const row = byTeam.get(record.team);
    const player = players.get(id);
    const currentTeam = teamByName.get(player?.currentTeam);
    if (!row) throw new Error("LTIR designation has unknown team");
    if (!player || currentTeam !== record.team) {
      row.status = "REVIEW";
      if (currentTeam && byTeam.has(currentTeam)) byTeam.get(currentTeam).status = "REVIEW";
      continue;
    }
    if (player.onWaivers) continue;
    const injury = active.get(id);
    if (injury && injury.storageKey === record.injuryKey && injury.gamesRemaining > 0 && injury.gamesMissed >= 10) row.activeIds.push(id);
    else row.pendingIds.push(id);
  }
  for (const row of rows) {
    row.activeIds.sort();
    row.pendingIds.sort();
    row.waiverIds.sort();
  }
  return { ok: true, checkedAt, teams: rows };
}
export async function syncLtirSheetSafely(options = {}) {
  try {
    const snapshot = await getLtirSheetSnapshot(options);
    return await writeLtirSheetSnapshot(snapshot, PLAYER_SHEET_ID);
  } catch (error) {
    console.error("LTIR sheet sync failed", error instanceof Error ? error.message : "Unknown error");
    return { ok: false, error: "LTIR sheet sync failed; verify the live LTIR snapshot before approving transactions." };
  }
}

import { teams } from "../../data/teams.js";
import { parseCsv, TRADE_SHEET_ID } from "./trades.js";

export const WAIVER_SHEET_GID = "290425403";
export const WAIVER_PENALTY_START_DATE = "2026-11-06";

// Cutoff uses the date waivers opened, not when they cleared.
// New undated commissioner entries are treated as post-cutoff.
export function isLegacyWaiver(record) {
  const raw = String(record?.submittedAt || "").trim();
  if (!raw) return false;
  // ISO dates in the tracker are league calendar dates, not server-local times.
  const isoDay = raw.match(/^\d{4}-\d{2}-\d{2}/)?.[0];
  if (isoDay) return isoDay < WAIVER_PENALTY_START_DATE;
  const date = new Date(raw);
  return !Number.isNaN(date.getTime()) && date.getTime() < Date.UTC(2026, 10, 6);
}
const WAIVER_CSV_URL = `https://docs.google.com/spreadsheets/d/${TRADE_SHEET_ID}/export?format=csv&gid=${WAIVER_SHEET_GID}`;
const teamByAbbreviation = new Map(teams.map((team) => [team.abbreviation, team]));

export function waiverPlayerKey(value) {
  return String(value || "").replace(/^\s*(?:F|D|G)\s+/i, "").trim().replace(/\s+/g, " ").toLowerCase();
}

export async function getWaiverRecords() {
  try {
    const response = await fetch(WAIVER_CSV_URL, { cache: "no-store" });
    if (!response.ok) throw new Error(`Waiver tracker returned HTTP ${response.status}`);
    const rows = parseCsv(await response.text());
    if (!rows.length) throw new Error("Waiver tracker has no header.");
    const headers = rows[0].map((cell) => String(cell || "").trim());
    const required = ["Team", "Player", "Outcome"];
    if (!required.every((name) => headers.includes(name))) throw new Error("Waiver tab must have Team, Player, and Outcome columns.");
    const field = (row, name) => String(row[headers.indexOf(name)] || "").trim();
    const records = rows.slice(1).map((row, index) => ({
      row: index + 2,
      team: field(row, "Team").toUpperCase(),
      player: field(row, "Player"),
      outcome: field(row, "Outcome"),
      claimedBy: headers.includes("Claimed By") ? field(row, "Claimed By").toUpperCase() : "",
      submittedAt: headers.includes("Submitted At") ? field(row, "Submitted At") : "",
    })).filter((entry) => entry.team && entry.player);
    return { records, error: null };
  } catch (error) {
    console.error("Unable to load AVHL waiver tracker", error);
    return { records: [], error: "The waiver tracker could not be loaded; cap obligations cannot be verified." };
  }
}

// The latest waiver event for a player supersedes every prior release or waiver,
// even across different teams. Keep all historical tracker rows for audit.
export function latestWaiverRecords(records) {
  const byKey = new Map();
  for (const record of [...(records || [])].sort((a, b) => Number(a.row) - Number(b.row))) byKey.set(waiverPlayerKey(record.player), record);
  return [...byKey.values()];
}

// Pending waivers preserve ownership but exclude the player from active roster and cap.
export function pendingWaiverPlayerIdsByTeam(players = [], records = []) {
  const byName = new Map();
  for (const player of players) {
    const key = waiverPlayerKey(player.name);
    if (!byName.has(key)) byName.set(key, []);
    byName.get(key).push(player);
  }
  const pending = {};
  for (const record of latestWaiverRecords(records)) {
    if (record.outcome !== "On Waivers" || isLegacyWaiver(record)) continue;
    const team = teamByAbbreviation.get(record.team);
    const matches = byName.get(waiverPlayerKey(record.player)) || [];
    if (!team || matches.length !== 1 || !(matches[0].currentTeam === team.name || matches[0].currentTeam === "Pending UFA")) continue;
    const id = String(matches[0].id);
    const ids = (pending[record.team] ||= []);
    if (!ids.includes(id)) ids.push(id);
  }
  return pending;
}

export function applyWaiverOutcomes(players, records) {
  const warnings = [];
  const updated = (players || []).map((player) => ({ ...player }));
  const byName = new Map();
  for (const player of updated) {
    const key = waiverPlayerKey(player.name);
    if (!byName.has(key)) byName.set(key, []);
    byName.get(key).push(player);
  }
  for (const record of latestWaiverRecords(records)) {
    // Historical waiver submissions remain visible but never change the live roster.
    if (isLegacyWaiver(record)) continue;
    const matches = byName.get(waiverPlayerKey(record.player)) || [];
    if (matches.length !== 1) {
      warnings.push(`Waivers row ${record.row}: player "${record.player}" is ${matches.length ? "ambiguous" : "not in the live roster"}.`);
      continue;
    }
    const player = matches[0];
    const original = teamByAbbreviation.get(record.team);
    if (!original) {
      warnings.push(`Waivers row ${record.row}: unknown originating team ${record.team}.`);
      continue;
    }
    if (record.outcome === "On Waivers") {
      // Legacy bot writes "Pending UFA"; newer writes preserve the owning club.
      if (player.currentTeam === original.name || player.currentTeam === "Pending UFA") {
        player.currentTeam = original.name;
        player.onWaivers = true;
        player.waiverRow = record.row;
      } else {
        warnings.push("Waivers row " + record.row + ": pending player " + record.player + " has a different confirmed roster assignment.");
      }
    }
    if (record.outcome === "Claimed") {
      const destination = teamByAbbreviation.get(record.claimedBy);
      if (!destination || destination.abbreviation === original.abbreviation) {
        warnings.push(`Waivers row ${record.row}: Claimed requires a valid, different Claiming Team in "Claimed By".`);
        continue;
      }
      // Claims may be logged before the authoritative roster update. Do not
      // add a player to a team (or remove from the original team) until the
      // Player Ratings processor has confirmed the move. This also prevents
      // the website from bypassing the active roster limit or LTIR checks.
      if (player.currentTeam === original.name) {
        warnings.push(`Waivers row ${record.row}: ${record.player} still belongs to ${original.name} in Player Ratings; awaiting a confirmed claim.`);
      }
    }
    // Cleared, claimed, and traded transactions never overwrite a confirmed
    // roster assignment. In particular, the original club may re-sign a UFA.
    // The processor must update Player Ratings at the time the waiver resolves.
  }
  return { players: updated, warnings };
}

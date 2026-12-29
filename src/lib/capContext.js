import { getTrades } from "./trades";
import { pendingWaiverPlayerIdsByTeam } from "./waivers";
import { loadCapSheet } from "./capSheetLedger";
import { readCapLedgerValues } from "./googleSheetsWrite";
import { PLAYER_SHEET_ID } from "./players";
import { getLtirDesignations, ltirStorageStatus } from "./ltirStorage";
import { teams } from "../../data/teams";

const teamByName = new Map(teams.map((team) => [team.name, team]));

// Lineup eligibility depends on live roster/injuries and persistent LTIR state,
// not on the financial spreadsheet. Do not read cap accounting for lineup edits.
export async function getLtirContext(players = [], injuryState = null, waiverError = null, signingError = null) {
  const designationsResult = await getLtirDesignations().then((records) => ({ records, error: null })).catch((error) => {
    console.error("Unable to read LTIR state", error);
    return { records: [], error: "LTIR records temporarily unavailable." };
  });
  const warnings = [];
  const ltirPlayerIdsByTeam = {};
  const ltirPendingByTeam = {};
  const activeInjuries = new Map((injuryState?.active || []).map((injury) => [String(injury.playerId), injury]));
  const playerById = new Map(players.map((player) => [String(player.id), player]));
  const designations = designationsResult.records;

  for (const record of designations) {
    if (record.status !== "designated") continue;
    const player = playerById.get(String(record.playerId));
    if (!player) {
      warnings.push(`LTIR player ${record.playerId} no longer exists in roster database.`);
      continue;
    }
    const currentAbbreviation = teamByName.get(player.currentTeam)?.abbreviation;
    if (currentAbbreviation !== record.team) {
      warnings.push(`LTIR: ${player.name} is no longer on ${record.team}; designation must be reconciled.`);
      continue;
    }
    if (player.onWaivers) continue;
    const injury = activeInjuries.get(String(player.id));
    const eligible = injury && injury.storageKey === record.injuryKey && injury.gamesRemaining > 0 && injury.gamesMissed >= 10;
    if (eligible) {
      (ltirPlayerIdsByTeam[record.team] ||= []).push(String(player.id));
    } else {
      (ltirPendingByTeam[record.team] ||= []).push({
        playerId: String(player.id),
        playerName: player.name,
        expectedReturnGameId: record.expectedReturnGameId,
        expectedReturnDate: record.expectedReturnDate,
      });
    }
  }

  const storage = ltirStorageStatus();
  const error = waiverError || signingError || designationsResult.error ||
    (injuryState?.scheduleError ? "Injury schedule data is unavailable." : null) ||
    (!storage.configured ? "Persistent LTIR storage is not configured." : null);
  return { designations, ltirPlayerIdsByTeam, ltirPendingByTeam, warnings, error, storage };
}

export async function getCapContext(players = [], waiverRecords = [], injuryState = null, waiverError = null, signingError = null, options = {}) {
  const [tradeResult, ltir] = await Promise.all([
    getTrades(),
    getLtirContext(players, injuryState, waiverError, signingError),
  ]);
  // The structured spreadsheet ledger remains the sole financial source.
  const obligations = await loadCapSheet(players, tradeResult.trades, waiverRecords, () => readCapLedgerValues(PLAYER_SHEET_ID));
  const warnings = [...obligations.warnings, ...obligations.errors, ...ltir.warnings];
  const ledgerError = obligations.errors.length || obligations.warnings.length
    ? "The official financial ledger requires review." : null;
  const error = ltir.error || tradeResult.error || ledgerError;
  const capSheetAudit = options.auditSheet ? { snapshots: obligations.ledger.length, errors: obligations.errors, warnings: obligations.warnings } : null;
  const pendingWaiversByTeam = waiverError ? {} : pendingWaiverPlayerIdsByTeam(players, waiverRecords);
  return { ...ltir, obligations, capSheetAudit, warnings, error, pendingWaiversByTeam };
}

export function teamCapOptions(teamAbbreviation, context) {
  return {
    obligations: context?.obligations || {},
    ltirPlayerIds: context?.ltirPlayerIdsByTeam?.[teamAbbreviation] || [],
    pendingWaiverPlayerIds: context?.pendingWaiversByTeam?.[teamAbbreviation] || [],
    capDataError: Boolean(context?.error),
  };
}

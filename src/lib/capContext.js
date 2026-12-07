import { getTrades } from "./trades";
import { loadCapSheet } from "./capSheetLedger";
import { readCapLedgerValues } from "./googleSheetsWrite";
import { PLAYER_SHEET_ID } from "./players";
import { getLtirDesignations, ltirStorageStatus } from "./ltirStorage";
import { teams } from "../../data/teams";

const teamByName = new Map(teams.map((team) => [team.name, team]));

export async function getCapContext(players = [], waiverRecords = [], injuryState = null, waiverError = null, signingError = null, options = {}) {
  const [tradeResult, designationsResult] = await Promise.all([
    getTrades(),
    getLtirDesignations().then((records) => ({ records, error: null })).catch((error) => {
      console.error("Unable to read LTIR state", error);
      return { records: [], error: "LTIR records temporarily unavailable." };
    }),
  ]);
  // The structured spreadsheet ledger is the sole financial source.
  // Never reconstruct historical obligations from a mutable player roster.
  const obligations = await loadCapSheet(players, tradeResult.trades, waiverRecords, () => readCapLedgerValues(PLAYER_SHEET_ID));
  const warnings = [...obligations.warnings, ...obligations.errors];
  const ledgerError = obligations.errors.length || obligations.warnings.length
    ? "The official financial ledger requires review." : null;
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

  const error = waiverError || signingError || tradeResult.error || designationsResult.error || ledgerError ||
    (!ltirStorageStatus().configured ? "Persistent LTIR storage is not configured." : null);

  const capSheetAudit = options.auditSheet ? { snapshots: obligations.ledger.length, errors: obligations.errors, warnings: obligations.warnings } : null;
  return {
    obligations,
    capSheetAudit,
    designations,
    ltirPlayerIdsByTeam,
    ltirPendingByTeam,
    warnings,
    error,
    storage: ltirStorageStatus(),
  };
}

export function teamCapOptions(teamAbbreviation, context) {
  return {
    obligations: context?.obligations || {},
    ltirPlayerIds: context?.ltirPlayerIdsByTeam?.[teamAbbreviation] || [],
    capDataError: Boolean(context?.error),
  };
}

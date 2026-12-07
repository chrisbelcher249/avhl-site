import { teams } from "../../data/teams.js";
import { parseCsv } from "./trades.js";
import { waiverPlayerKey, latestWaiverRecords, isLegacyWaiver } from "./waivers.js";

const teamByName = new Map(teams.map(team => [team.name, team.abbreviation]));
const sheetUrl = "https://docs.google.com/spreadsheets/d/1TK2gNvYwXGb_eoVyITBjsgVqZ5m6QnQje6qQtZtxv64/export?format=csv&gid=260327003";
const clean = value => String(value ?? "").trim();
const playerId = value => /^\d{1,4}$/.test(clean(value)) ? clean(value).padStart(4, "0") : "";
function number(value) {
  const raw = clean(value).replace(/[$,]/g, "");
  return raw && /^-?\d+(?:\.\d+)?$/.test(raw) ? Number(raw) : NaN;
}
function percent(value) {
  const raw = clean(value);
  return raw.endsWith("%") ? number(raw.slice(0, -1)) / 100 : number(raw);
}
const add = (map, key, amount) => { map[key] = (map[key] || 0) + amount; };
const validTerm = (start, years, end) => Number.isInteger(start) && start >= 2026 &&
  Number.isInteger(years) && years > 0 && end === start + years - 1;
const active = (start, end, season) => start <= season && season <= end;

export function parseCapSheetLedger(csv, players = [], trades = [], waivers = []) {
  const rows = parseCsv(csv);
  const headerIndex = rows.findIndex(r => r[0] === "Player ID" && r[7] === "Annual dead cap" && r[10] === "Player ID");
  const header = rows[headerIndex] || [];
  if (rows[0]?.[0] !== "Team" || header[0] !== "Player ID" ||
      header[7] !== "Annual dead cap" || header[10] !== "Player ID" ||
      header[18] !== "Annual retained" || header[20] !== "Live credit team" ||
      header[21] !== "Trade #") throw new Error("Unexpected Cap sheet ledger schema");
  const season = number(rows[1]?.[12]);
  if (!Number.isInteger(season) || season < 2026) throw new Error("Invalid Cap sheet season");
  const errors = [], warnings = [], retainedByTeam = {}, retainedByPlayer = {},
    deadCapByTeam = {}, creditByTeam = {}, ledger = [];
  const deadKeys = new Set(), retentionKeys = new Set(), deadNames = new Set(),
    retentionNames = new Set(), retentionGroups = new Map();
  const playerMap = new Map(players.map(p => [playerId(p.id), p]));
  for (let i = headerIndex + 1; i < rows.length; i++) {
    const r = rows[i], row = i + 1;
    if (clean(r[0]) || clean(r[1])) {
      const id = playerId(r[0]), name = clean(r[1]), team = teamByName.get(clean(r[2]));
      const basis = number(r[3]), start = number(r[4]), years = number(r[5]),
        rate = percent(r[6]), amount = number(r[7]), end = number(r[8]);
      const key = [id, team, start].join(":");
      if (!id || !name || !team || !(basis > 0) || rate !== 0.25 ||
          !validTerm(start, years, end) || amount !== Math.round(basis * rate) ||
          deadKeys.has(key)) { errors.push("Invalid or duplicate dead-cap snapshot at row " + row); continue; }
      deadKeys.add(key);
      if (!active(start, end, season)) continue;
      deadNames.add(team + ":" + waiverPlayerKey(name));
      add(deadCapByTeam, team, amount);
      ledger.push({ type: "release", team, playerId: id, playerName: name, annualCharge: amount,
        yearsLeft: end - season + 1, startsSeasonYear: start, expiresAfterSeasonYear: end, sourceRow: row });
    }
    if (clean(r[10]) || clean(r[11])) {
      const id = playerId(r[10]), name = clean(r[11]), team = teamByName.get(clean(r[12]));
      const recipient = teamByName.get(clean(r[13])), basis = number(r[14]), rate = percent(r[15]),
        start = number(r[16]), years = number(r[17]), amount = number(r[18]),
        end = number(r[19]), creditName = clean(r[20]), tradeNumber = number(r[21]);
      const key = [tradeNumber, id, team].join(":");
      if (!id || !name || !team || !recipient || team === recipient || !(basis > 0) ||
          !(rate > 0 && rate <= 0.5) || !validTerm(start, years, end) ||
          amount !== Math.round(basis * rate) || !Number.isInteger(tradeNumber) || tradeNumber <= 0 ||
          retentionKeys.has(key)) { errors.push("Invalid or duplicate retention snapshot at row " + row); continue; }
      retentionKeys.add(key);
      if (!active(start, end, season)) continue;
      retentionNames.add([tradeNumber, team, waiverPlayerKey(name)].join(":"));
      const groupKey = [id, end].join(":");
      const group = retentionGroups.get(groupKey) || [];
      group.push({ tradeNumber, team, basis, amount, row }); retentionGroups.set(groupKey, group);
      add(retainedByTeam, team, amount);
      const credit = teamByName.get(creditName);
      if (credit) {
        const player = playerMap.get(id);
        if (players.length && (!player || player.currentTeam !== creditName)) {
          errors.push("Retention credit does not match live roster at row " + row);
        }
        add(creditByTeam, credit, amount);
        const entry = retainedByPlayer[id] ||= { total: 0, entries: [] };
        entry.total += amount;
        entry.entries.push({ team, amount, tradeNumber });
      } else if (creditName !== "UFA") errors.push("Unresolved retention credit at row " + row);
      ledger.push({ type: "retained", team, playerId: id, playerName: name, annualCharge: amount,
        yearsLeft: end - season + 1, startsSeasonYear: start, expiresAfterSeasonYear: end, tradeNumber, sourceRow: row });
    }
  }
  for (const group of retentionGroups.values()) {
    group.sort((a,b) => a.tradeNumber - b.tradeNumber);
    if (group.length > 2 || (group.length === 2 &&
        (group[0].team === group[1].team || group[1].basis !== group[0].basis - group[0].amount))) {
      errors.push("Invalid sequential retention basis at row " + group[group.length - 1].row);
    }
  }
  // Validate the ledger against independently calculated sheet summary columns.
  const seen = new Set();
  for (const r of rows.slice(1, 41)) {
    const team = teamByName.get(clean(r[0]));
    if (!team || seen.has(team)) { errors.push("Missing or duplicate official team in summary"); continue; }
    seen.add(team);
    if (number(r[4]) !== (deadCapByTeam[team] || 0) ||
        number(r[5]) !== (retainedByTeam[team] || 0) ||
        number(r[6]) !== (creditByTeam[team] || 0)) errors.push("Ledger totals disagree with sheet summary for " + team);
  }
  if (seen.size !== teams.length) errors.push("Sheet summary does not cover every official team");
  // Detect completed transactions that lack financial snapshots, without guessing
  // their historical AAV from a player's mutable current contract.
  const pattern = /^(?:[FDG]\s+)?(.+?)\s*[—–-]\s*([A-Z]{2,4})\s+retains\s+(\d+(?:\.\d+)?)%\s*(?:of\s+remaining)?\s*$/i;
  for (const trade of trades) {
    const date = new Date(trade.date);
    const tradeSeason = date.getUTCMonth() >= 6 ? date.getUTCFullYear() : date.getUTCFullYear() - 1;
    if (tradeSeason !== season) continue;
    for (const raw of clean(trade.salaryRetention).split(/[;\n]+/).filter(Boolean)) {
      const m = clean(raw).match(pattern);
      if (!m || !retentionNames.has([trade.number, m[2].toUpperCase(), waiverPlayerKey(m[1])].join(":"))) {
        warnings.push("Trade #" + trade.number + " requires a verified retention snapshot");
      }
    }
  }
  for (const w of latestWaiverRecords(waivers)) {
    if (w.outcome === "Cleared" && !isLegacyWaiver(w) &&
        !deadNames.has(w.team + ":" + waiverPlayerKey(w.player))) {
      warnings.push("Waivers row " + w.row + " requires a verified release snapshot: " + w.player);
    }
  }
  return { season, retainedByPlayer, retainedByTeam, deadCapByTeam, creditByTeam, ledger, errors, warnings };
}

export function compareCapLedgers(sheet, legacy, players) {
  const mismatches = [];
  for (const team of teams) {
    const code = team.abbreviation;
    const legacyCredit = players.filter(p => p.currentTeam === team.name && !p.signedContract)
      .reduce((sum,p) => sum + (legacy.retainedByPlayer?.[p.id]?.total || 0), 0);
    if ((sheet.deadCapByTeam[code] || 0) !== (legacy.deadCapByTeam?.[code] || 0) ||
        (sheet.retainedByTeam[code] || 0) !== (legacy.retainedByTeam?.[code] || 0) ||
        (sheet.creditByTeam[code] || 0) !== legacyCredit) mismatches.push(code);
  }
  return { total: teams.length, matched: teams.length - mismatches.length, mismatches,
    errors: sheet.errors, warnings: sheet.warnings, snapshots: sheet.ledger.length };
}

export async function auditCapSheet(legacy, players, trades, waivers) {
  try {
    const response = await fetch(sheetUrl, { cache: "no-store", signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error("Cap sheet HTTP " + response.status);
    const sheet = parseCapSheetLedger(await response.text(), players, trades, waivers);
    return compareCapLedgers(sheet, legacy, players);
  } catch (error) {
    return { total: teams.length, matched: null, mismatches: [],
      errors: [error.message || "Cap sheet unavailable"], warnings: [], snapshots: null };
  }
}

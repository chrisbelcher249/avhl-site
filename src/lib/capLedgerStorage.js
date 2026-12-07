import fs from "node:fs/promises";
import path from "node:path";
import { latestWaiverRecords, waiverPlayerKey, isLegacyWaiver } from "./waivers";

const HASH_KEY = "avhl:dead-cap:v1";
const DEV_FILE = path.join(process.cwd(), ".avhl-dead-cap.dev.json");
const RETAINED_HASH_KEY = "avhl:retained-cap:v1";
const RETAINED_DEV_FILE = path.join(process.cwd(), ".avhl-retained-cap.dev.json");

function redis() {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_KV_REST_API_TOKEN;
  return url && token ? { url: url.replace(/\/+$/, ""), token } : null;
}

function mode() {
  if (redis()) return "redis";
  return process.env.NODE_ENV === "production" ? "unavailable" : "file";
}

async function execute(parts) {
  const config = redis();
  if (!config) throw new Error("Persistent dead-cap ledger is unavailable.");
  const response = await fetch(config.url, {
    method: "POST",
    headers: { Authorization: `Bearer ${config.token}`, "Content-Type": "application/json" },
    body: JSON.stringify(parts), cache: "no-store",
  });
  if (!response.ok) throw new Error(`Dead-cap ledger returned HTTP ${response.status}.`);
  const payload = await response.json();
  if (payload?.error) throw new Error(payload.error);
  return payload?.result;
}

function parseHash(value) {
  if (!value) return {};
  if (!Array.isArray(value) && typeof value === "object") return value;
  const output = {};
  for (let i = 0; i < value.length; i += 2) if (value[i] != null) output[String(value[i])] = value[i + 1];
  return output;
}

async function readRecords(hashKey = HASH_KEY, devFile = DEV_FILE) {
  if (mode() === "unavailable") throw new Error("Persistent cap ledger is unavailable.");
  if (mode() === "redis") return parseHash(await execute(["HGETALL", hashKey]));
  try { return JSON.parse(await fs.readFile(devFile, "utf8")); }
  catch (error) { if (error?.code === "ENOENT") return {}; throw error; }
}

async function writeOnce(key, record, hashKey = HASH_KEY, devFile = DEV_FILE) {
  if (mode() === "redis") {
    await execute(["HSETNX", hashKey, key, JSON.stringify(record)]);
    return;
  }
  const current = await readRecords(hashKey, devFile);
  if (!current[key]) {
    current[key] = record;
    await fs.writeFile(devFile, `${JSON.stringify(current, null, 2)}\n`, "utf8");
  }
}

function seasonStartYear(today = new Date()) {
  const month = today.getUTCMonth() + 1;
  return month >= 7 ? today.getUTCFullYear() : today.getUTCFullYear() - 1;
}

export async function reconcileDeadCapLedger(releases = [], waiverRecords = []) {
  const currentSeasonYear = seasonStartYear();
  const activeRows = new Map(
    latestWaiverRecords(waiverRecords).filter((record) => record.outcome === "Cleared" && !isLegacyWaiver(record))
      .map((record) => [String(record.row), record]),
  );
  // On the first confirmed release, freeze the salary share and remaining term.
  // Future changes to a player's roster, AAV, and contract years cannot change
  // this recorded liability. The original contract document is never edited.
  for (const release of releases.filter((entry) => entry.type === "release")) {
    const raw = activeRows.get(String(release.waiverRow));
    if (!raw) continue;
    const key = `waiver-row-${release.waiverRow}`;
    await writeOnce(key, {
      key,
      playerId: String(release.playerId),
      playerName: release.playerName,
      team: release.team,
      annualCharge: release.annualCharge,
      originalRemainingSeasons: release.yearsLeft,
      startsSeasonYear: currentSeasonYear,
      expiresAfterSeasonYear: currentSeasonYear + release.yearsLeft - 1,
      waiverRow: release.waiverRow,
      recordedAt: new Date().toISOString(),
    });
  }
  // Backfill the verified waiver #77 snapshot: the live roster had already
  // cleared Guzda's contract fields before the website could freeze the charge.
  // Source: Dec 1 roster backup ($950k, one remaining season) and Cap ledger.
  const guzda = activeRows.get("77");
  if (guzda?.team === "IOA" && waiverPlayerKey(guzda.player) === waiverPlayerKey("Mack Guzda") &&
      currentSeasonYear === 2026) {
    await writeOnce("waiver-row-77", {
      key: "waiver-row-77",
      playerId: "1909",
      playerName: "Mack Guzda",
      team: "IOA",
      annualCharge: 237500,
      originalRemainingSeasons: 1,
      startsSeasonYear: 2026,
      expiresAfterSeasonYear: 2026,
      waiverRow: 77,
      recordedAt: new Date().toISOString(),
    });
  }
  const stored = await readRecords();
  const deadCapByTeam = {};
  const activeLedger = [];
  const warnings = [];
  for (const [key, encoded] of Object.entries(stored)) {
    let record;
    try { record = typeof encoded === "string" ? JSON.parse(encoded) : encoded; }
    catch { warnings.push(`Malformed saved dead-cap entry: ${key}`); continue; }
    const row = activeRows.get(String(record.waiverRow));
    if (!row || row.team !== record.team || waiverPlayerKey(row.player) !== waiverPlayerKey(record.playerName)) continue;
    if (record.expiresAfterSeasonYear < currentSeasonYear) continue;
    if (!Number.isFinite(record.annualCharge) || record.annualCharge < 0) {
      warnings.push(`Invalid saved dead-cap amount for ${record.playerName}.`);
      continue;
    }
    deadCapByTeam[record.team] = (deadCapByTeam[record.team] || 0) + record.annualCharge;
    activeLedger.push({ ...record, type: "release", yearsLeft: record.expiresAfterSeasonYear - currentSeasonYear + 1 });
  }
  return { deadCapByTeam, activeLedger, warnings };
}

export async function reconcileRetainedCapLedger(retentions = [], trades = []) {
  const currentSeasonYear = seasonStartYear();
  const activeTrades = new Map((trades || []).filter((trade) => String(trade.salaryRetention || "").trim())
    .map((trade) => [Number(trade.number), trade]));

  for (const item of retentions.filter((entry) => entry.type === "retained")) {
    const trade = activeTrades.get(Number(item.tradeNumber));
    if (!trade) continue;
    const key = `trade-${item.tradeNumber}:${item.playerId}:${item.team}`;
    const tradeDate = new Date(trade.date);
    const beginning = Number.isNaN(tradeDate.getTime()) ? currentSeasonYear : seasonStartYear(tradeDate);
    if (!(item.yearsLeft > 0)) continue;
    await writeOnce(key, {
      key,
      playerId: String(item.playerId),
      playerName: item.playerName,
      team: item.team,
      annualCharge: item.annualCharge,
      originalRemainingSeasons: item.yearsLeft,
      startsSeasonYear: beginning,
      expiresAfterSeasonYear: beginning + item.yearsLeft - 1,
      tradeNumber: item.tradeNumber,
      recordedAt: new Date().toISOString(),
    }, RETAINED_HASH_KEY, RETAINED_DEV_FILE);
  }

  const stored = await readRecords(RETAINED_HASH_KEY, RETAINED_DEV_FILE);

  // Reconcile the audited original Granlund retention against trade #356.
  // The contract was $6M for five seasons starting in 2026, and WSH
  // retained 25%. Normalize any stale/duplicate snapshots for this event
  // to a single $1.5M obligation; the MON event (#364) is independent.
  const granlundTrade = activeTrades.get(356);
  if (granlundTrade && /Mikael Granlund\s*[—–-]\s*WSH\s+retains\s+25%\s*$/i.test(granlundTrade.salaryRetention)) {
    const key = "trade-356:0005:WSH";
    let canonical = null;
    for (const [storedKey, encoded] of Object.entries(stored)) {
      let record;
      try { record = typeof encoded === "string" ? JSON.parse(encoded) : encoded; }
      catch { continue; }
      if (record.team === "WSH" &&
          (String(record.playerId).padStart(4, "0") === "0005" ||
           waiverPlayerKey(record.playerName) === waiverPlayerKey("Mikael Granlund"))) {
        if (storedKey === key) canonical = record;
        delete stored[storedKey];
      }
    }
    const corrected = {
      ...canonical, key, playerId: "0005", playerName: "Mikael Granlund",
      team: "WSH", annualCharge: 1500000, originalRemainingSeasons: 5,
      startsSeasonYear: 2026, expiresAfterSeasonYear: 2030, tradeNumber: 356,
      recordedAt: canonical?.recordedAt || new Date().toISOString(),
    };
    if (!canonical || Object.entries(corrected).some(([field, value]) => canonical[field] !== value)) {
      if (mode() === "redis") {
        await execute(["HSET", RETAINED_HASH_KEY, key, JSON.stringify(corrected)]);
      } else {
        stored[key] = corrected;
        await fs.writeFile(RETAINED_DEV_FILE, `${JSON.stringify(stored, null, 2)}\n`, "utf8");
      }
    }
    stored[key] = corrected;
  }
  const retainedByTeam = {};
  const retainedByPlayer = {};
  const activeLedger = [];
  const warnings = [];

  for (const [key, encoded] of Object.entries(stored)) {
    let record;
    try { record = typeof encoded === "string" ? JSON.parse(encoded) : encoded; }
    catch { warnings.push(`Malformed retained salary record: ${key}`); continue; }
    const trade = activeTrades.get(Number(record.tradeNumber));
    if (!trade) continue;
    if (!String(trade.salaryRetention).toUpperCase().includes(`${record.team} RETAINS`)) continue;
    if (record.expiresAfterSeasonYear < currentSeasonYear) continue;

    if (!Number.isFinite(record.annualCharge) || record.annualCharge <= 0) {
      warnings.push(`Invalid retained salary for ${record.playerName}.`);
      continue;
    }
    const playerId = String(record.playerId);
    retainedByTeam[record.team] = (retainedByTeam[record.team] || 0) + record.annualCharge;
    if (!retainedByPlayer[playerId]) retainedByPlayer[playerId] = { total: 0, entries: [] };
    retainedByPlayer[playerId].total += record.annualCharge;
    retainedByPlayer[playerId].entries.push({
      team: record.team, amount: record.annualCharge, tradeNumber: record.tradeNumber,
    });
    activeLedger.push({ ...record, type: "retained", yearsLeft: record.expiresAfterSeasonYear - currentSeasonYear + 1 });
  }
  return { retainedByTeam, retainedByPlayer, activeLedger, warnings };
}

import crypto from "node:crypto";
import { SEASON_SHEET_ID, SEASON_TABS } from "@/lib/seasonSheets";
const SHEETS_SCOPE = "https://www.googleapis.com/auth/spreadsheets", TOKEN_URL = "https://oauth2.googleapis.com/token";
const base64Url = (value) => Buffer.from(value).toString("base64url");
const spreadsheetId = () => process.env.AVHL_SEASON_SHEET_ID || SEASON_SHEET_ID;
function credentials() { const clientEmail = String(process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL || "").trim(); const privateKey = String(process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY || "").replace(/\\n/g, "\n").trim(); if (!clientEmail || !privateKey) throw new Error("Google Sheets write credentials are not configured."); return { clientEmail, privateKey }; }
async function accessToken() { const { clientEmail, privateKey } = credentials(); const now = Math.floor(Date.now() / 1000); const unsigned = `${base64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${base64Url(JSON.stringify({ iss: clientEmail, scope: SHEETS_SCOPE, aud: TOKEN_URL, iat: now, exp: now + 3600 }))}`; const signer = crypto.createSign("RSA-SHA256"); signer.update(unsigned); signer.end(); const assertion = `${unsigned}.${signer.sign(privateKey).toString("base64url")}`; const response = await fetch(TOKEN_URL, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }), cache: "no-store" }); const payload = await response.json().catch(() => ({})); if (!response.ok || !payload.access_token) throw new Error(payload.error_description || payload.error || `Google OAuth returned HTTP ${response.status}`); return payload.access_token; }
async function sheetsRequest(path, options = {}, targetSpreadsheetId = spreadsheetId()) { const token = await accessToken(); const response = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${targetSpreadsheetId}${path}`, { ...options, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(options.headers || {}) }, cache: "no-store" }); const payload = await response.json().catch(() => ({})); if (!response.ok) throw new Error(payload?.error?.message || `Google Sheets API returned HTTP ${response.status}`); return payload; }
const a1Tab = (tab) => `'${String(tab).replace(/'/g, "''")}'`;
const columnARange = (tab) => `${a1Tab(tab)}!A:A`;
function lastUsedRow(values = []) { let last = 0; values.forEach((row, index) => { if (String(row?.[0] ?? "").trim() !== "") last = index + 1; }); return last; }
export async function getOfficialWriteState() { const tabs = [SEASON_TABS.teamStats, SEASON_TABS.skaterStats, SEASON_TABS.goalieStats]; const query = [...tabs.map((tab) => `ranges=${encodeURIComponent(columnARange(tab))}`), `ranges=${encodeURIComponent(`${a1Tab(SEASON_TABS.skaterStats)}!P1`)}`, `ranges=${encodeURIComponent(`${a1Tab(SEASON_TABS.skaterStats)}!X1`)}`, `ranges=${encodeURIComponent(`${a1Tab(SEASON_TABS.goalieStats)}!S1`)}`, `ranges=${encodeURIComponent(`${a1Tab(SEASON_TABS.goalieStats)}!T1`)}`, `ranges=${encodeURIComponent(`${a1Tab(SEASON_TABS.skaterStats)}!Y1`)}`, `ranges=${encodeURIComponent(`${a1Tab(SEASON_TABS.goalieStats)}!U1`)}`].join("&"); const payload = await sheetsRequest(`/values:batchGet?majorDimension=ROWS&${query}`); const state = {}; tabs.forEach((tab, index) => { const values = payload.valueRanges?.[index]?.values || []; state[tab] = { gameIds: new Set(values.slice(1).map((row) => String(row?.[0] ?? "").trim()).filter(Boolean)), nextRow: Math.max(2, lastUsedRow(values) + 1) }; });
  // P is now true puck possession time (PPT) for new games. Older rows
  // still contain legacy PP TOI in P; X identifies whether a row's P is
  // real PPT ("v2") or holds a real PPT from the temporary dual-column
  // release (a clock value). This prevents old PP TOI from being misread
  // as puck possession on the website without modifying historic rows.
  const oldHeader = String(payload.valueRanges?.[tabs.length]?.values?.[0]?.[0] || "").trim().toUpperCase();
  const nextHeader = String(payload.valueRanges?.[tabs.length + 1]?.values?.[0]?.[0] || "").trim().toUpperCase();
  if (!["PPT", "PP TOI"].includes(oldHeader) || !["", "PPT", "PPT PROVENANCE"].includes(nextHeader)) {
    throw new Error("Skater Stats P1/X1 headers do not match expected formats; official stats were not written. Review the header before retrying.");
  }
    const goalieStarterHeader = String(payload.valueRanges?.[tabs.length + 2]?.values?.[0]?.[0] || "").trim().toUpperCase();
  if (!["", "GS"].includes(goalieStarterHeader)) throw new Error("Goalie Stats S1 must be blank or GS before official stats can be saved.");
  const decisionHeader = String(payload.valueRanges?.[tabs.length + 3]?.values?.[0]?.[0] || "").trim().toUpperCase();
  if (!["", "DECISION"].includes(decisionHeader)) throw new Error("Goalie Stats T1 must be blank or Decision.");
  for (const index of [4, 5]) {
    const header = String(payload.valueRanges?.[tabs.length + index]?.values?.[0]?.[0] || "").trim().toUpperCase();
    if (!["", "POSITION ID"].includes(header)) throw new Error("Position ID header conflicts with existing data; official stats were not written.");
  }
  return state; }
const rangeForRows = (tab, startRow, rowCount, endColumn) => `${a1Tab(tab)}!A${startRow}:${endColumn}${startRow + rowCount - 1}`;
export async function writeOfficialGameRows({ gameId, teamRows, skaterRows, goalieRows }) { if (!teamRows?.length || !skaterRows?.length || !goalieRows?.length) throw new Error("Official game rows are incomplete."); if (goalieRows.some((row) => row.length !== 21 || ![19, 20].includes(row[20]))) throw new Error("Expected goalie stats through Position ID in U."); if (skaterRows.some((row) => row.length !== 25 || !Number.isInteger(row[24]) || row[24] < 1 || row[24] > 18)) throw new Error("Expected skater stats through Position ID in Y."); const state = await getOfficialWriteState(); const id = String(gameId); for (const tab of [SEASON_TABS.teamStats, SEASON_TABS.skaterStats, SEASON_TABS.goalieStats]) if (state[tab].gameIds.has(id)) throw new Error(`Game ${id} has already been submitted to ${tab}.`); const data = [ { range: `${a1Tab(SEASON_TABS.skaterStats)}!P1`, majorDimension: "ROWS", values: [["PPT"]] }, { range: `${a1Tab(SEASON_TABS.skaterStats)}!X1`, majorDimension: "ROWS", values: [["PPT Provenance"]] }, { range: `${a1Tab(SEASON_TABS.goalieStats)}!S1`, majorDimension: "ROWS", values: [["GS"]] }, { range: `${a1Tab(SEASON_TABS.goalieStats)}!T1`, majorDimension: "ROWS", values: [["Decision"]] }, { range: `${a1Tab(SEASON_TABS.skaterStats)}!Y1`, majorDimension: "ROWS", values: [["Position ID"]] }, { range: `${a1Tab(SEASON_TABS.goalieStats)}!U1`, majorDimension: "ROWS", values: [["Position ID"]] }, { range: rangeForRows(SEASON_TABS.teamStats, state[SEASON_TABS.teamStats].nextRow, teamRows.length, "U"), majorDimension: "ROWS", values: teamRows }, { range: rangeForRows(SEASON_TABS.skaterStats, state[SEASON_TABS.skaterStats].nextRow, skaterRows.length, "Y"), majorDimension: "ROWS", values: skaterRows }, { range: rangeForRows(SEASON_TABS.goalieStats, state[SEASON_TABS.goalieStats].nextRow, goalieRows.length, "U"), majorDimension: "ROWS", values: goalieRows } ]; const result = await sheetsRequest("/values:batchUpdate", { method: "POST", body: JSON.stringify({ valueInputOption: "RAW", data }) }); return { gameId: id, teamRows: teamRows.length, skaterRows: skaterRows.length, goalieRows: goalieRows.length, updatedRanges: result.responses?.map((r) => r.updatedRange) || [] }; }

/** Write only dedicated LTIR/waiver snapshot inputs; never touch formulas or contracts. */
export async function writeLtirSheetSnapshot(snapshot, targetSpreadsheetId) {
  const range = "Cap!W1:X41";
  const current = await sheetsRequest("/values/" + encodeURIComponent(range), {}, targetSpreadsheetId);
  const values = current.values || [];
  if (values.length !== 41 || values[0]?.[0] !== "Team" || values[0]?.[1] !== "Team code") {
    throw new Error("Cap LTIR team map/header does not match the expected layout.");
  }
  const waiverHeader = await sheetsRequest("/values/" + encodeURIComponent("Cap!AR1"), {}, targetSpreadsheetId);
  if (waiverHeader.values?.[0]?.[0] !== "On-waiver player IDs") throw new Error("Cap waiver snapshot column is not configured.");
  const byCode = new Map(snapshot.teams.map(row => [row.team, row]));
  const used = new Set();
  const rows = values.slice(1).map(([name, code]) => {
    const row = byCode.get(code);
    if (!row || row.name !== name || used.has(code)) throw new Error("Cap LTIR team map does not match the official teams.");
    used.add(code);
    return [row.activeIds.join("|"), row.pendingIds.join("|"), snapshot.checkedAt, row.status];
  });
  if (used.size !== 40 || byCode.size !== 40) throw new Error("LTIR snapshot does not cover all 40 teams.");
  const result = await sheetsRequest("/values:batchUpdate", { method: "POST", body: JSON.stringify({
    valueInputOption: "RAW", data: [{ range: "Cap!Y2:AB41", majorDimension: "ROWS", values: rows },
      { range: "Cap!AR2:AR41", majorDimension: "ROWS", values: values.slice(1).map(([,code]) => [byCode.get(code).waiverIds.join("|")]) }]
  }) }, targetSpreadsheetId);
  if (result.responses?.length !== 2 || result.responses.some(response => response.updatedRows !== 40)) throw new Error("LTIR sheet did not acknowledge all 40 rows.");
  return { ok: true, checkedAt: snapshot.checkedAt, teams: 40 };
}

/** Read raw numbers so a formatted 28.5% retention cannot be rounded to 29%. */
export async function readCapLedgerValues(targetSpreadsheetId) {
  const range = "Cap!A1:V";
  const data = await sheetsRequest("/values/" + encodeURIComponent(range) + "?valueRenderOption=UNFORMATTED_VALUE", {}, targetSpreadsheetId);
  if (!Array.isArray(data.values)) throw new Error("Cap ledger is empty");
  return data.values;
}


// Grid starts with 728 verified games. Read only appended stats, plus one
// overlapping game per tab so the boundary is safe with or without a header.
export async function readGridTail(baseGame) {
  const ranges = [
    [SEASON_TABS.teamStats, 2, "H"],
    [SEASON_TABS.skaterStats, 36, "K"],
    [SEASON_TABS.goalieStats, 4, "Q"],
  ].map(([tab, rows, col]) =>
    "ranges=" + encodeURIComponent(a1Tab(tab) + "!A" + ((baseGame - 1) * rows + 1) + ":" + col)
  );
  const result = await sheetsRequest("/values:batchGet?valueRenderOption=UNFORMATTED_VALUE&" + ranges.join("&"));
  if (result.valueRanges?.length !== 3) throw Error("Missing grid source");
  return result.valueRanges.map(range => range.values || []);
}

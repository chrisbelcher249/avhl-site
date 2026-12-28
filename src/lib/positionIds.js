import { normalizePlayerId } from "./seasonSheets.js";

// Pregame even-strength assignment, not listed natural position or in-game usage.
export function lineupPositionIds(team, summary) {
  const skaters = [...(team?.forwards || []), ...(team?.defense || [])];
  const goalies = team?.goalies || [];
  const fail = () => { throw new Error("Invalid or incomplete frozen lineup for " + (team?.abbreviation || "team") + "; Position IDs cannot be verified."); };
  if (team?.forwards?.length !== 12 || team?.defense?.length !== 6 || goalies.length !== 2) fail();
  const slots = new Map(), used = new Set();
  for (const player of [...skaters, ...goalies]) {
    let slot;
    const f = ["LW", "C", "RW"].indexOf(player.position);
    const d = ["LD", "RD"].indexOf(player.position);
    if (f >= 0 && Number.isInteger(player.line) && player.line >= 1 && player.line <= 4) slot = (player.line - 1) * 3 + f + 1;
    else if (d >= 0 && Number.isInteger(player.pair) && player.pair >= 1 && player.pair <= 3) slot = 13 + (player.pair - 1) * 2 + d;
    else if (goalies.includes(player) && typeof player.starter === "boolean") slot = player.starter ? 19 : 20;
    if (!slot || !player.id || slots.has(player.id) || used.has(slot)) fail();
    slots.set(player.id, { slot, player });
    used.add(slot);
  }
  const rows = [...(summary?.skaters || []), ...(summary?.goalies || [])];
  if (slots.size !== 20 || rows.length !== 20 || new Set(rows.map(row => row.id)).size !== 20) fail();
  for (const row of rows) {
    const match = slots.get(row.id);
    if (!match) fail();
    if (match.player.avhlId != null && normalizePlayerId(match.player.avhlId) !== normalizePlayerId(row.avhlId || row.id)) fail();
    if (match.slot <= 18 && (!summary.skaters.includes(row) || row.position !== match.player.position)) fail();
    if (match.slot >= 19 && (!summary.goalies.includes(row) || row.starter !== (match.slot === 19))) fail();
  }
  return new Map([...slots].map(([id, value]) => [id, value.slot]));
}

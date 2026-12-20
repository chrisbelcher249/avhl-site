import { gameHasResult } from "./scheduleFormat.js";

// Compare calendar days, independent of the UTC offset on either side of DST.
export function previewAvailable(game, today) {
  if (!today || !game?.date || gameHasResult(game)) return false;
  const days = (Date.parse(game.date) - Date.parse(today)) / 86400000;
  return days >= 0 && days <= 7;
}

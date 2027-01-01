// Compact, regular-season player totals for the current roster. Season
// indexes are keyed by player ID, so traded players retain their season totals.
export function rosterSeasonLine(player, stats) {
  const goalie = player.role === "Goalie";
  const live = goalie ? stats.goalieById?.[player.id] : stats.skaterById?.[player.id];
  const missing = stats.error ? null : 0;

  if (goalie) {
    return {
      gp: live?.gp ?? missing,
      sa: live?.shotsAgainst ?? missing,
      sv: live?.saves ?? missing,
      svPct: live?.shotsAgainst > 0 ? live.savePct : null,
    };
  }
  return {
    gp: live?.gp ?? missing,
    g: live?.goals ?? missing,
    a: live?.assists ?? missing,
    pts: live?.points ?? missing,
  };
}

// Validate NEW official submissions only. Existing archive reads never call this.
export function validateSimReplayTimeline(events) {
  const injured = new Set();
  const started = new Set();
  const ended = new Set();
  let previous = null;
  let overtimeGoalTime = null;
  const fail = (message) => { throw new Error(`Official sim replay rejected: ${message} Refresh the simulator and generate a new game.`); };
  const key = (id) => id == null ? null : String(id);
  for (const event of events) {
    const period = event.period;
    const time = event.absoluteTime;
    if (!Number.isFinite(time) || (previous && time < previous.absoluteTime - 0.001)) fail("invalid event clock.");
    if (typeof period === "number" && previous?.period === period &&
        time - previous.absoluteTime > 20.001) fail("more than 20 seconds between play events.");
    if (period >= 1 && period <= 4 && Number.isInteger(period)) {
      const start = (period - 1) * 1200;
      const length = period === 4 ? 300 : 1200;
      // A sudden-death OT game sets the final display clock to zero after the
      // winning goal, but must not fabricate a full five-minute overtime.
      const suddenDeathFinal = period === 4 && event.type === "final" &&
        overtimeGoalTime !== null && Math.abs(time - overtimeGoalTime) <= 0.001;
      if (!suddenDeathFinal && (!Number.isFinite(event.clock) || Math.abs(event.clock - (length - (time - start))) > 0.01 ||
          event.clock < -0.001 || event.clock > length + 0.001)) fail(`period ${period} contains missing or inconsistent game time.`);
      if (period === 4 && event.type === "goal") overtimeGoalTime = time;
      if (event.type === "period-start") {
        if (started.has(period) || Math.abs(time - start) > 0.001) fail(`period ${period} begins at the wrong time.`);
        started.add(period);
      }
      if (event.type === "period-end") {
        if (!started.has(period) || ended.has(period) || Math.abs(time - start - length) > 0.001) fail(`period ${period} ended early.`);
        ended.add(period);
      }
    }
    if (period === "SO" && !ended.has(4)) fail("shootout began before overtime was completed.");
    if (event.type === "injury") {
      if (!key(event.playerId)) fail("injury missing a player.");
      injured.add(key(event.playerId));
    } else if (injured.size) {
      if (injured.has(key(event.playerId)) ||
          (event.type !== "goalie-change" && injured.has(key(event.secondaryPlayerId))) ||
          (Array.isArray(event.details?.assists) && event.details.assists.some(id => injured.has(key(id)))) ||
          injured.has(key(event.spatial?.puckCarrierId)) ||
          Object.values(event.spatial?.onIce || {}).some(ids => ids.some(id => injured.has(key(id))))) {
        fail("an injured player participated after the injury.");
      }
    }
    previous = event;
  }
  for (const period of [1, 2, 3]) {
    if (!started.has(period) || !ended.has(period)) fail(`period ${period} is incomplete.`);
  }
  if (started.has(4) && !ended.has(4) &&
      (overtimeGoalTime === null || previous?.period !== 4 || Math.abs(previous.absoluteTime - overtimeGoalTime) > 0.001)) {
    fail("overtime ended without a winning goal or a completed clock.");
  }
}

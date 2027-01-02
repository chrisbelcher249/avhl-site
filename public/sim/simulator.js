/*
  AVHL Game Simulator V7.1.1
  ----------------------
  Plain JavaScript, no packages, and intentionally separated from the UI.

  Core design:
  - The score is never chosen first.
  - The game advances chronologically through connected hockey events.
  - Every on-ice player has an approximate x/y position and movement state.
  - Shots, attempts, hits, penalties, and faceoffs receive exact rink coordinates.
  - Goal replays preserve all players actually on the ice, including both goalies.
  - Randomness is constrained by physically and tactically plausible ranges.
  - V6 consumes the live AVHL CSV ratings directly and models seeded injuries.
*/

const AVHL_ENGINE_VERSION = "V7.1.1";

// Keep these in sync with lineupRecords.js (tested by the strategy regression).
// Older saved matchups lacking a policy exactly retain the V7.1.0 thresholds.
const AVHL_DEFAULT_GOALIE_PULL_STRATEGY = Object.freeze({
  oneGoal: 120, twoGoals: 160, threeGoals: 180, fourPlusGoals: null, powerPlayEarlier: true
});
const AVHL_GOALIE_PULL_TIMES = [30, 60, 90, 120, 150, 160, 180, 210, 240, 270, 300, 330, 360];
function normalizeSimGoaliePullStrategy(raw) {
  if (raw === undefined) return { ...AVHL_DEFAULT_GOALIE_PULL_STRATEGY };
  const keys = ["oneGoal", "twoGoals", "threeGoals", "fourPlusGoals"];
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || Object.keys(raw).length !== 5 ||
      !keys.every(key => Object.hasOwn(raw, key) && (raw[key] === null || AVHL_GOALIE_PULL_TIMES.includes(raw[key]))) ||
      typeof raw.powerPlayEarlier !== "boolean") {
    throw new Error("Invalid goalie pull strategy. Refresh the latest owner lineups.");
  }
  return { oneGoal: raw.oneGoal, twoGoals: raw.twoGoals, threeGoals: raw.threeGoals, fourPlusGoals: raw.fourPlusGoals, powerPlayEarlier: raw.powerPlayEarlier };
}

const AVHL_RINK = (typeof window !== "undefined" && window.AVHL_RINK_GEOMETRY) || {
  width: 200,
  height: 85,
  goalLines: { low: 11, high: 189 },
  blueLines: { low: 75, high: 125 },
  faceoffSpots: {
    center: { x: 100, y: 42.5 },
    lowLeft: { x: 31, y: 22 },
    lowRight: { x: 31, y: 63 },
    highLeft: { x: 169, y: 22 },
    highRight: { x: 169, y: 63 }
  }
};

class SeededRandom {
  constructor(seed = Date.now()) {
    const numericSeed = Number(seed);
    this.seed = Number.isFinite(numericSeed) ? numericSeed >>> 0 : Date.now() >>> 0;
  }

  next() {
    let x = (this.seed += 0x6D2B79F5);
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  }

  chance(probability) {
    return this.next() < Math.max(0, Math.min(1, probability));
  }

  integer(min, max) {
    return Math.floor(this.next() * (max - min + 1)) + min;
  }

  range(min, max) {
    return min + this.next() * (max - min);
  }

  choice(items) {
    return items[Math.floor(this.next() * items.length)];
  }

  weightedChoice(items, weightFunction) {
    if (!items.length) return null;
    const weights = items.map((item) => Math.max(0.0001, Number(weightFunction(item)) || 0.0001));
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    let roll = this.next() * total;

    for (let index = 0; index < items.length; index += 1) {
      roll -= weights[index];
      if (roll <= 0) return items[index];
    }

    return items.at(-1);
  }

  normal(mean = 0, standardDeviation = 1) {
    const u1 = Math.max(this.next(), 1e-9);
    const u2 = Math.max(this.next(), 1e-9);
    const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    return mean + z * standardDeviation;
  }
}

class AVHLGameSimulator {
  constructor(data, seed = Date.now(), options = {}) {
    if (!data?.home || !data?.away) {
      throw new Error("AVHLGameSimulator requires home and away team data.");
    }

    this.random = new SeededRandom(seed);
    this.headless = Boolean(options?.headless);
    this.seed = this.random.seed;
    // Injury rolls use a separate deterministic stream so adding medical logic
    // does not perturb ordinary hockey RNG until an injury actually changes personnel.
    this.injuryRandom = new SeededRandom(AVHLGameSimulator.hashString(`${this.seed}:injuries:v6`));
    this.rawData = this.clone(data);
    this.homeId = data.home.id;
    this.awayId = data.away.id;
    this.teams = {
      [this.homeId]: this.buildTeam(data.home, true),
      [this.awayId]: this.buildTeam(data.away, false)
    };
    this.events = [];
    this.eventId = 0;
  }

  clone(value) {
    if (typeof structuredClone === "function") return structuredClone(value);
    return JSON.parse(JSON.stringify(value));
  }

  static hashString(value) {
    let hash = 2166136261;
    for (const character of value) {
      hash ^= character.charCodeAt(0);
      hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
  }

  clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  opponent(teamId) {
    return teamId === this.homeId ? this.awayId : this.homeId;
  }

  periodLabel(period) {
    if (period === 1) return "1st";
    if (period === 2) return "2nd";
    if (period === 3) return "3rd";
    if (period === 4) return "OT";
    return "SO";
  }

  formatClock(seconds) {
    const rounded = Math.max(0, Math.floor(seconds + 0.0001));
    const minutes = Math.floor(rounded / 60);
    return `${minutes}:${String(rounded % 60).padStart(2, "0")}`;
  }

  ratingFrom(player, labels, fallback = null) {
    const ratings = player?.ratings ?? {};
    for (const label of labels) {
      const value = Number(ratings[label]);
      if (Number.isFinite(value)) return this.clamp(value, 40, 99);
    }
    const overall = Number(player?.overall);
    const resolved = Number.isFinite(fallback) ? fallback : Number.isFinite(overall) ? overall : 80;
    return this.clamp(resolved, 40, 99);
  }

  positionFamiliarity(player) {
    const listed = String(player?.listedPosition || player?.position || "")
      .toUpperCase()
      .split(/[\/,\s-]+/)
      .filter(Boolean);
    const assigned = String(player?.position || "").toUpperCase();
    if (!assigned || !listed.length || listed.includes(assigned)) return 1;
    if (["LD", "RD"].includes(assigned) && listed.includes("D")) return 1;
    // AVHL 2026-27 rule: a skater may play anywhere in their broad position
    // group, but unfamiliar F slots / defense sides receive a 3% familiarity hit
    // to awareness, passing and puck-control ratings.
    return 0.97;
  }

  applyFamiliarity(value, player) {
    return Math.round(value * this.positionFamiliarity(player) * 10) / 10;
  }

  buildTeam(rawTeam, isHome) {
    const forwards = rawTeam.forwards.map((player) => this.buildSkater(player, rawTeam.id));
    const defense = rawTeam.defense.map((player) => this.buildSkater(player, rawTeam.id));
    const starterRaw = rawTeam.goalies.find((goalie) => goalie.starter) ?? rawTeam.goalies[0];
    const backupRaw = rawTeam.goalies.find((goalie) => goalie.id !== starterRaw.id) ?? rawTeam.goalies[1];
    const goalie = this.buildGoalie(starterRaw, rawTeam.id);
    const backup = backupRaw ? this.buildGoalie(backupRaw, rawTeam.id) : null;
    const players = [...forwards, ...defense];
    const playerById = Object.fromEntries(players.map((player) => [player.id, player]));

    const forwardLines = [1, 2, 3, 4].map((line) =>
      forwards.filter((player) => player.line === line).map((player) => player.id)
    );
    const defensePairs = [1, 2, 3].map((pair) =>
      defense.filter((player) => player.pair === pair).map((player) => player.id)
    );

    const powerPlayPool = [...players].sort((a, b) => this.powerPlayScore(b) - this.powerPlayScore(a));
    const penaltyKillForwards = forwards
      .slice()
      .sort((a, b) => this.penaltyKillScore(b) - this.penaltyKillScore(a));
    const penaltyKillDefense = defense
      .slice()
      .sort((a, b) => this.penaltyKillScore(b) - this.penaltyKillScore(a));
    const overtimeForwards = forwards
      .slice()
      .sort((a, b) => this.overtimeScore(b) - this.overtimeScore(a));
    const overtimeDefense = defense
      .slice()
      .sort((a, b) => this.overtimeScore(b) - this.overtimeScore(a));

    const automaticPp1 = this.makePowerPlayUnit(powerPlayPool.slice(0, 8));
    const automaticPp2 = this.makePowerPlayUnit(powerPlayPool.filter((player) => !automaticPp1.includes(player.id)));
    const automaticPk1 = [
      ...penaltyKillForwards.slice(0, 2).map((player) => player.id),
      ...penaltyKillDefense.slice(0, 2).map((player) => player.id)
    ];
    const automaticPk2 = [
      ...penaltyKillForwards.slice(2, 4).map((player) => player.id),
      ...penaltyKillDefense.slice(2, 4).map((player) => player.id)
    ];
    const requestedUnit = (ids, required) => {
      const resolved = [...new Set((ids ?? []).filter((id) => playerById[id]))];
      return resolved.length === required ? resolved : null;
    };
    const pp1 = requestedUnit(rawTeam.specialTeams?.pp1, 5) ?? automaticPp1;
    const pp2 = requestedUnit(rawTeam.specialTeams?.pp2, 5) ?? automaticPp2;
    const pk1 = requestedUnit(rawTeam.specialTeams?.pk1, 4) ?? automaticPk1;
    const pk2 = requestedUnit(rawTeam.specialTeams?.pk2, 4) ?? automaticPk2;

    // Owner sets the opening five. Rank all remaining dressed skaters for
    // sudden-death attempts without reusing anyone until every eligible
    // skater has shot (defensemen must be eligible too).
    const requestedShootout = [...new Set((rawTeam.shootoutOrder ?? [])
      .filter((id) => playerById[id]))].slice(0, 5);
    const automaticShootout = players
      .slice()
      .sort((a, b) => this.shootoutScore(b) - this.shootoutScore(a))
      .map((player) => player.id);
    const shootoutOrder = [...new Set([...requestedShootout, ...automaticShootout])];

    const goaliePullStrategy = normalizeSimGoaliePullStrategy(
      rawTeam.goaliePullStrategy !== undefined ? rawTeam.goaliePullStrategy : rawTeam.lineupRecord?.goaliePullStrategy
    );
    if (rawTeam.lineupRecord?.goaliePullStrategy !== undefined &&
        JSON.stringify(goaliePullStrategy) !== JSON.stringify(normalizeSimGoaliePullStrategy(rawTeam.lineupRecord.goaliePullStrategy))) {
      throw new Error("Goalie pull strategy does not match the saved lineup. Refresh before simulating.");
    }

    return {
      id: rawTeam.id,
      name: rawTeam.name,
      city: rawTeam.city ?? "",
      fullName: rawTeam.fullName ?? `${rawTeam.city ? `${rawTeam.city} ` : ""}${rawTeam.name}`,
      abbreviation: rawTeam.abbreviation ?? rawTeam.name.slice(0, 3).toUpperCase(),
      arenaName: rawTeam.arenaName ?? "AVHL Arena",
      mascotName: rawTeam.mascotName ?? "",
      primaryColor: rawTeam.primaryColor ?? "#888888",
      secondaryColor: rawTeam.secondaryColor ?? "#ffffff",
      tertiaryColor: rawTeam.tertiaryColor ?? "#ffffff",
      numberColor: rawTeam.numberColor ?? rawTeam.secondaryColor ?? "#ffffff",
      assets: rawTeam.assets ?? {},
      isHome,
      forwards,
      defense,
      players,
      playerById,
      goalies: [goalie, backup].filter(Boolean),
      starterId: goalie.id,
      goalie,
      backup,
      forwardLines,
      defensePairs,
      specialTeams: { pp1, pp2, pk1, pk2 },
      overtimeUnits: (() => {
        const requested = (rawTeam.overtimeUnits ?? [])
          .slice(0, 2)
          .map((unit) => [...new Set((unit ?? []).filter((id) => playerById[id]))])
          .filter((unit) => unit.length === 3);
        if (requested.length === 2) return requested;
        return [
          [overtimeForwards[0]?.id, overtimeForwards[1]?.id, overtimeDefense[0]?.id].filter(Boolean),
          [overtimeForwards[2]?.id, overtimeForwards[3]?.id, overtimeDefense[1]?.id].filter(Boolean)
        ];
      })(),
      shootoutOrder,
      goaliePullStrategy,
      lineupRevision: Number(rawTeam.lineupRevision) || 0,
      lineupUpdatedAt: rawTeam.lineupUpdatedAt || null,
      lineupSource: rawTeam.lineupSource || "automatic"
    };
  }

  buildSkater(player, teamId) {
    const tier = player.position.includes("D") ? player.pair : player.line;
    const r = (...labels) => this.ratingFrom(player, labels);
    const familiarity = this.positionFamiliarity(player);
    const familiarityAdjusted = (value) => Math.round(value * familiarity * 10) / 10;
    const assignedDefense = ["LD", "RD"].includes(String(player.position || "").toUpperCase());

    return {
      ...player,
      teamId,
      usageTier: tier,
      overall: Number.isFinite(Number(player.overall)) ? Number(player.overall) : r("Overall"),
      deking: r("Deking"),
      handEye: r("Hand Eye", "Hand-Eye"),
      passing: familiarityAdjusted(r("Passing")),
      puckControl: familiarityAdjusted(r("Puck Control")),
      discipline: r("Discipline"),
      offensiveAwareness: assignedDefense ? r("Off. Awareness", "Offensive Awareness") : familiarityAdjusted(r("Off. Awareness", "Offensive Awareness")),
      poise: r("Poise"),
      slapShotAccuracy: r("Slap Shot Accuracy", "Slap Shot Acc."),
      slapShotPower: r("Slap Shot Power"),
      wristShotAccuracy: r("Wrist Shot Accuracy", "Wrist Shot Acc."),
      wristShotPower: r("Wrist Shot Power"),
      defensiveAwareness: familiarityAdjusted(r("Def. Awareness", "Defensive Awareness")),
      faceoffs: r("Faceoffs"),
      shotBlocking: r("Shot Blocking"),
      stickChecking: assignedDefense ? familiarityAdjusted(r("Stick Checking")) : r("Stick Checking"),
      acceleration: r("Acceleration"),
      agility: r("Agility"),
      balance: r("Balance"),
      endurance: r("Endurance"),
      speed: r("Speed"),
      aggressiveness: r("Aggressiveness"),
      bodyChecking: r("Body Checking"),
      durability: r("Durability"),
      fightingSkill: r("Fighting Skill"),
      strength: r("Strength"),
      age: Number.isFinite(Number(player.age)) ? Number(player.age) : null,
      heightIn: Number.isFinite(Number(player.heightIn)) ? Number(player.heightIn) : null,
      weight: Number.isFinite(Number(player.weight)) ? Number(player.weight) : null,
      positionFamiliarity: familiarity,
      ratingSource: Object.keys(player.ratings || {}).length ? "avhl-csv" : "overall-fallback",
      fatigue: 0,
      stats: this.blankSkaterStats()
    };
  }

  buildGoalie(goalie, teamId) {
    const r = (...labels) => this.ratingFrom(goalie, labels);
    return {
      ...goalie,
      teamId,
      position: "G",
      overall: Number.isFinite(Number(goalie.overall)) ? Number(goalie.overall) : r("Overall"),
      angles: r("Angles"),
      breakaway: r("Breakaway"),
      fiveHole: r("Five Hole"),
      gloveHigh: r("Glove High"),
      gloveLow: r("Glove Low"),
      stickHigh: r("Stick High"),
      stickLow: r("Stick Low"),
      passing: r("Passing"),
      poise: r("Poise"),
      pokeCheck: r("Poke Check"),
      puckPlayingFrequency: r("Puck Playing Freq.", "Puck Playing Frequency"),
      reboundControl: r("Rebound Control"),
      recover: r("Recover"),
      aggressiveness: r("Aggressiveness"),
      agility: r("Agility"),
      durability: r("Durability"),
      endurance: r("Endurance"),
      speed: r("Speed"),
      vision: r("Vision"),
      age: Number.isFinite(Number(goalie.age)) ? Number(goalie.age) : null,
      heightIn: Number.isFinite(Number(goalie.heightIn)) ? Number(goalie.heightIn) : null,
      weight: Number.isFinite(Number(goalie.weight)) ? Number(goalie.weight) : null,
      ratingSource: Object.keys(goalie.ratings || {}).length ? "avhl-csv" : "overall-fallback",
      fatigue: 0,
      stats: this.blankGoalieStats()
    };
  }

  blankSkaterStats() {
    return {
      goals: 0,
      assists: 0,
      points: 0,
      shots: 0,
      attempts: 0,
      misses: 0,
      blocksAgainst: 0,
      hits: 0,
      giveaways: 0,
      takeaways: 0,
      faceoffWins: 0,
      faceoffLosses: 0,
      penaltyMinutes: 0,
      plusMinus: 0,
      powerPlayGoals: 0,
      shorthandedGoals: 0,
      toi: 0,
      evToi: 0,
      puckPossessionTime: 0,
      shToi: 0,
      otToi: 0,
      shifts: 0,
      longestShift: 0,
      currentShift: 0
    };
  }

  blankGoalieStats() {
    return {
      shotsAgainst: 0,
      saves: 0,
      goalsAgainst: 0,
      toi: 0,
      shootoutShotsAgainst: 0,
      shootoutSaves: 0,
      shootoutGoalsAgainst: 0,
      emptyNetGoals: 0,
      penaltyMinutes: 0,
      goals: 0,
      assists: 0,
      points: 0
    };
  }

  // V7: elite ability should not be a nearly-linear lottery ticket.
  // Exceptional hands/vision/puck skill earn a bigger share of *real* touches
  // and completed passing plays, without creating goals or assists out of thin air.
  eliteCreationFactor(player) {
    const score =
      player.offensiveAwareness * 0.29 +
      player.passing * 0.27 +
      player.puckControl * 0.20 +
      player.deking * 0.12 +
      player.overall * 0.12;
    return this.clamp(Math.exp((score - 84) * 0.087), 0.52, 3.55);
  }

  eliteFinishAdjustment(player) {
    const score =
      player.wristShotAccuracy * 0.32 +
      player.slapShotAccuracy * 0.16 +
      player.offensiveAwareness * 0.24 +
      player.handEye * 0.16 +
      player.overall * 0.12;
    return this.clamp(0.016 * (Math.exp((score - 86) * 0.074) - 1), -0.009, 0.026);
  }

  powerPlayScore(player) {
    return (
      player.offensiveAwareness * 1.25 +
      player.passing * 1.1 +
      player.puckControl +
      player.wristShotAccuracy +
      player.slapShotAccuracy * 0.8 +
      player.handEye * 0.75 +
      player.poise * 0.65 +
      player.speed * 0.35
    );
  }

  penaltyKillScore(player) {
    return (
      player.defensiveAwareness * 1.25 +
      player.stickChecking * 1.1 +
      player.shotBlocking +
      player.endurance * 0.7 +
      player.speed * 0.55 +
      player.discipline * 0.55 +
      player.faceoffs * 0.45
    );
  }

  overtimeScore(player) {
    return (
      player.speed +
      player.acceleration +
      player.puckControl +
      player.passing * 0.75 +
      player.offensiveAwareness +
      player.defensiveAwareness * 0.55 +
      player.poise * 0.6
    );
  }

  shootoutScore(player) {
    return (
      player.deking * 1.2 +
      player.puckControl +
      player.poise +
      player.wristShotAccuracy +
      player.handEye * 0.5
    );
  }

  makePowerPlayUnit(pool) {
    const forwards = pool.filter((player) => !player.position.includes("D"));
    const defense = pool.filter((player) => player.position.includes("D"));
    const unit = [...forwards.slice(0, 4), ...defense.slice(0, 1)];

    if (unit.length < 5) {
      const remaining = pool.filter((player) => !unit.includes(player));
      unit.push(...remaining.slice(0, 5 - unit.length));
    }

    return unit.map((player) => player.id);
  }

  resetStats() {
    Object.values(this.teams).forEach((team) => {
      team.players.forEach((player) => {
        player.stats = this.blankSkaterStats();
        player.fatigue = 0;
      });
      for (const goalie of team.goalies) {
        goalie.stats = this.blankGoalieStats();
        goalie.fatigue = 0;
      }
      team.goalie = team.goalies.find((goalie) => goalie.id === team.starterId) ?? team.goalies[0];
      team.backup = team.goalies.find((goalie) => goalie.id !== team.goalie?.id) ?? null;
    });
  }

  createInitialState() {
    return {
      period: 1,
      periodLength: 1200,
      clock: 1200,
      absoluteTime: 0,
      score: { [this.homeId]: 0, [this.awayId]: 0 },
      shots: { [this.homeId]: 0, [this.awayId]: 0 },
      attempts: { [this.homeId]: 0, [this.awayId]: 0 },
      hits: { [this.homeId]: 0, [this.awayId]: 0 },
      faceoffs: { [this.homeId]: 0, [this.awayId]: 0 },
      pim: { [this.homeId]: 0, [this.awayId]: 0 },
      passAttempts: { [this.homeId]: 0, [this.awayId]: 0 },
      passCompletions: { [this.homeId]: 0, [this.awayId]: 0 },
      timeOnAttack: { [this.homeId]: 0, [this.awayId]: 0 },
      powerPlayOpportunities: { [this.homeId]: 0, [this.awayId]: 0 },
      powerPlayGoals: { [this.homeId]: 0, [this.awayId]: 0 },
      powerPlayTime: { [this.homeId]: 0, [this.awayId]: 0 },
      shorthandedGoals: { [this.homeId]: 0, [this.awayId]: 0 },
      activePenalties: [],
      // Tracks the extra skaters allowed to stay on after OT penalties expire
      // until the next whistle (e.g., 4v3 becomes 4v4, then 3v3 at stoppage).
      otCarryoverSkaters: null,
      injuries: [],
      possessionTeam: null,
      puckCarrierId: null,
      puck: { x: 100, y: 42.5 },
      zone: "NZ",
      lastContext: "faceoff",
      assistQueue: [],
      onIce: { [this.homeId]: [], [this.awayId]: [] },
      goaliePulled: { [this.homeId]: false, [this.awayId]: false },
      currentForwardLine: { [this.homeId]: 0, [this.awayId]: 0 },
      currentDefensePair: { [this.homeId]: 0, [this.awayId]: 0 },
      forwardRotationIndex: { [this.homeId]: 0, [this.awayId]: 0 },
      defenseRotationIndex: { [this.homeId]: 0, [this.awayId]: 0 },
      specialRotationIndex: { [this.homeId]: 0, [this.awayId]: 0 },
      otRotationIndex: { [this.homeId]: 0, [this.awayId]: 0 },
      shiftAge: { [this.homeId]: 0, [this.awayId]: 0 },
      shiftTarget: {
        [this.homeId]: this.random.range(38, 53),
        [this.awayId]: this.random.range(38, 53)
      },
      positions: {},
      movementOverrides: {},
      loosePuckChase: null,
      nextFaceoff: null,
      reboundDepth: 0,
      gameOver: false,
      shootout: null
    };
  }

  snapshotTotals(state) {
    return {
      period: state.period,
      clock: state.clock,
      score: { ...state.score },
      shots: { ...state.shots },
      attempts: { ...state.attempts },
      hits: { ...state.hits },
      faceoffs: { ...state.faceoffs },
      pim: { ...state.pim },
      passAttempts: { ...state.passAttempts },
      passCompletions: { ...state.passCompletions },
      timeOnAttack: { ...state.timeOnAttack },
      powerPlayOpportunities: { ...state.powerPlayOpportunities },
      powerPlayGoals: { ...state.powerPlayGoals },
      powerPlayTime: { ...state.powerPlayTime },
      shorthandedGoals: { ...state.shorthandedGoals },
      strength: this.strengthLabel(state)
    };
  }

  addEvent(state, type, text, options = {}) {
    // Reject impossible future games in both full and headless modes. The
    // injury announcement itself and the outgoing goalie in a replacement
    // announcement describe the injury, not subsequent participation.
    if (type !== "injury" && state.injuries?.length) {
      const injured = new Set(state.injuries.map((entry) => entry.playerId));
      for (const teamId of [this.homeId, this.awayId]) {
        if (state.onIce[teamId].some((id) => injured.has(id)) ||
            (this.goalieOnIce(state, teamId) && injured.has(this.teams[teamId].goalie.id))) {
          throw new Error("Simulation invariant: injured player remains on the ice.");
        }
      }
      if (injured.has(options.playerId) ||
          (type !== "goalie-change" && injured.has(options.secondaryPlayerId)) ||
          options.details?.assists?.some((id) => injured.has(id))) {
        throw new Error("Simulation invariant: injured player credited with a new play.");
      }
    }
    const previous = this.events.at(-1);
    if (typeof state.period === "number" && previous?.period === state.period &&
        state.absoluteTime - previous.absoluteTime > 20.001) {
      throw new Error(`Simulation invariant: ${this.periodLabel(state.period)} had over 20 seconds without a play event.`);
    }
    // Monte Carlo odds runs use the exact same hockey engine, but do not need
    // heavyweight presentation payloads (spatial snapshots, replay data, text,
    // or full stat snapshots). Keep only the tiny event history needed by the
    // simulation itself for one-timer/rebound context.
    if (this.headless) {
      const event = {
        id: ++this.eventId,
        type,
        teamId: options.teamId ?? null,
        playerId: options.playerId ?? null,
        secondaryPlayerId: options.secondaryPlayerId ?? null,
        outcome: options.outcome ?? null,
        details: options.details ?? null,
        period: state.period,
        absoluteTime: state.absoluteTime,
      };
      this.events.push(event);
      return event;
    }

    const event = {
      id: ++this.eventId,
      type,
      text,
      teamId: options.teamId ?? null,
      playerId: options.playerId ?? null,
      secondaryPlayerId: options.secondaryPlayerId ?? null,
      location: options.location ? { ...options.location } : null,
      mapType: options.mapType ?? null,
      outcome: options.outcome ?? null,
      details: options.details ? this.clone(options.details) : null,
      replay: options.replay ?? null,
      spatial: options.spatial ?? this.captureSpatialState(state),
      periodLabel: this.periodLabel(state.period),
      clockText: this.formatClock(state.clock),
      absoluteTime: state.absoluteTime,
      ...this.snapshotTotals(state)
    };
    this.events.push(event);
    return event;
  }

  attackDirection(teamId, period) {
    const homeAttacksPositive = period === 1 || period === 3;
    if (teamId === this.homeId) return homeAttacksPositive ? 1 : -1;
    return homeAttacksPositive ? -1 : 1;
  }

  ownGoalX(teamId, period) {
    return this.attackDirection(teamId, period) === 1 ? 8 : 192;
  }

  attackingGoalX(teamId, period) {
    return this.attackDirection(teamId, period) === 1 ? 192 : 8;
  }

  zoneForTeam(x, teamId, period) {
    const direction = this.attackDirection(teamId, period);
    if (direction === 1) {
      if (x < 75) return "DZ";
      if (x > 125) return "OZ";
      return "NZ";
    }
    if (x > 125) return "DZ";
    if (x < 75) return "OZ";
    return "NZ";
  }

  captureSpatialState(state) {
    const positions = {};
    for (const [id, pos] of Object.entries(state.positions ?? {})) {
      positions[id] = { x: pos.x, y: pos.y, vx: pos.vx ?? 0, vy: pos.vy ?? 0 };
    }
    return {
      puck: { ...(state.puck ?? { x: 100, y: 42.5 }) },
      puckCarrierId: state.puckCarrierId ?? null,
      possessionTeam: state.possessionTeam ?? null,
      onIce: {
        [this.homeId]: [...(state.onIce?.[this.homeId] ?? [])],
        [this.awayId]: [...(state.onIce?.[this.awayId] ?? [])]
      },
      positions
    };
  }

  attackingBlueLine(teamId, period) {
    return this.attackDirection(teamId, period) === 1 ? AVHL_RINK.blueLines.high : AVHL_RINK.blueLines.low;
  }

  isBeyondLine(x, lineX, direction, margin = 0) {
    return direction === 1 ? x > lineX + margin : x < lineX - margin;
  }

  isBeforeLine(x, lineX, direction, margin = 0) {
    return direction === 1 ? x < lineX - margin : x > lineX + margin;
  }

  spatialOffsideOffenders(state, teamId) {
    const direction = this.attackDirection(teamId, state.period);
    const blueLine = this.attackingBlueLine(teamId, state.period);
    if (!this.isBeforeLine(state.puck.x, blueLine, direction, -0.05)) return [];
    return state.onIce[teamId].filter((id) => {
      if (id === state.puckCarrierId) return false;
      const pos = state.positions[id];
      return pos && this.isBeyondLine(pos.x, blueLine, direction, 0.35);
    });
  }

  whistleForOffside(state, teamId, offenderIds = []) {
    const direction = this.attackDirection(teamId, state.period);
    const line = this.attackingBlueLine(teamId, state.period);
    const neutralSpotX = direction === 1 ? 120 : 80;
    const y = state.puck.y < 42.5 ? 22 : 63;
    const offender = offenderIds.length ? this.getPlayerById(offenderIds[0]) : null;
    this.addEvent(
      state,
      "offside",
      offender
        ? `${offender.name} enters the zone ahead of the puck. Offside.`
        : `${this.teams[teamId].name} are offside at the blue line.`,
      {
        teamId,
        playerId: offender?.id ?? null,
        location: { x: line, y },
        details: { offenderIds: [...offenderIds], blueLineX: line, spatialRule: true }
      }
    );
    state.possessionTeam = null;
    state.puckCarrierId = null;
    state.assistQueue = [];
    state.puck = { x: line, y };
    state.nextFaceoff = { x: neutralSpotX, y, reason: "offside" };
    state.lastContext = "offside";
    return true;
  }

  recentEvent(predicate, maxAgeSeconds = 2.25, state = null) {
    const now = state?.absoluteTime ?? this.events.at(-1)?.absoluteTime ?? 0;
    for (let i = this.events.length - 1; i >= 0; i -= 1) {
      const event = this.events[i];
      if (now - event.absoluteTime > maxAgeSeconds) break;
      if (predicate(event)) return event;
    }
    return null;
  }

  isBreakawayState(state, teamId, carrierId = state.puckCarrierId) {
    const carrier = this.getPlayerById(carrierId);
    const carrierPos = state.positions[carrierId] ?? state.puck;
    if (!carrier || !carrierPos) return false;
    const direction = this.attackDirection(teamId, state.period);
    const defendingTeamId = this.opponent(teamId);
    const goalX = this.attackingGoalX(teamId, state.period);
    const defenders = state.onIce[defendingTeamId]
      .map((id) => ({ id, player: this.teams[defendingTeamId].playerById[id], pos: state.positions[id] }))
      .filter((entry) => entry.player && entry.pos);
    const defendersBetween = defenders.filter((entry) => {
      const ahead = direction === 1 ? entry.pos.x > carrierPos.x : entry.pos.x < carrierPos.x;
      const lateralGap = Math.abs(entry.pos.y - carrierPos.y);
      return ahead && lateralGap < 18;
    });
    const frontDepth = (goalX - carrierPos.x) * direction;
    return frontDepth > 4 && frontDepth < 72 && defendersBetween.length === 0;
  }

  validateShotContext(state, teamId, shooter, requestedContext) {
    let context = requestedContext ?? state.lastContext ?? "cycle";
    const now = state.absoluteTime;
    if (context === "one-timer") {
      const setup = this.recentEvent(
        (event) => event.type === "pass" && event.teamId === teamId && event.secondaryPlayerId === shooter.id,
        1.65,
        state
      );
      if (!setup) context = "cycle";
    }
    if (context === "rebound") {
      const save = this.recentEvent(
        (event) => event.type === "shot" && event.outcome === "save" && event.teamId === teamId && event.details?.reboundLocation,
        2.2,
        state
      );
      if (!save) context = "cycle";
    }
    if (context === "breakaway" && !this.isBreakawayState(state, teamId, shooter.id)) {
      context = "rush";
    }
    if (context === "rush" && this.isBreakawayState(state, teamId, shooter.id)) {
      context = "breakaway";
    }
    return context;
  }

  strengthCounts(state) {
    if (state.period === 4) {
      if (state.otCarryoverSkaters) return { ...state.otCarryoverSkaters };
      const homePenalties = state.activePenalties.filter(
        (penalty) => penalty.teamId === this.homeId && penalty.affectsStrength && penalty.remaining > 0
      ).length;
      const awayPenalties = state.activePenalties.filter(
        (penalty) => penalty.teamId === this.awayId && penalty.affectsStrength && penalty.remaining > 0
      ).length;
      // NHL-style 3v3 overtime: a manpower advantage ADDS attackers to
      // the other club (4v3 or 5v3); no club ever drops to two skaters.
      const differential = awayPenalties - homePenalties;
      return {
        [this.homeId]: 3 + Math.min(2, Math.max(0, differential)),
        [this.awayId]: 3 + Math.min(2, Math.max(0, -differential))
      };
    }
    const counts = { [this.homeId]: 5, [this.awayId]: 5 };
    for (const teamId of [this.homeId, this.awayId]) {
      const active = state.activePenalties.filter(
        (penalty) => penalty.teamId === teamId && penalty.affectsStrength && penalty.remaining > 0
      ).length;
      counts[teamId] = Math.max(3, 5 - active);
    }
    return counts;
  }

  skaterCounts(state) {
    const counts = this.strengthCounts(state);
    for (const teamId of [this.homeId, this.awayId]) {
      if (state.goaliePulled?.[teamId]) counts[teamId] += 1;
    }
    return counts;
  }

  strengthLabel(state) {
    if (state.period === "SO") return "Shootout";
    const counts = this.skaterCounts(state);
    return `${counts[this.awayId]}-on-${counts[this.homeId]}`;
  }

  teamSituation(state, teamId) {
    // Special-teams classification is based only on penalties. Pulling the
    // goalie adds an attacker but must not create fake PP time/goals.
    const counts = this.strengthCounts(state);
    const opponentId = this.opponent(teamId);
    if (counts[teamId] > counts[opponentId]) return "PP";
    if (counts[teamId] < counts[opponentId]) return "PK";
    return state.period === 4 ? "OT" : "EV";
  }

  // V7: play selection is tactical. A penalty kill prioritizes safe clears
  // and puck management; the power play uses its extra passing/shooting lanes.
  // OT has more space and favors skill possessions instead of five-on-five hits.
  possessionTactics(state, teamId) {
    const situation = this.teamSituation(state, teamId);
    if (situation === "PP") return {
      shoot: 0.47, pass: 0.75, hit: 0.79, takeaway: 0.841, penalty: 0.856, cycle: 0.985
    };
    if (situation === "PK") return {
      shoot: 0.115, pass: 0.44, hit: 0.61, takeaway: 0.77, penalty: 0.785, cycle: 0.94
    };
    if (state.period === 4) return {
      shoot: 0.50, pass: 0.78, hit: 0.81, takeaway: 0.865, penalty: 0.88, cycle: 0.985
    };
    return {
      shoot: 0.325, pass: 0.59, hit: 0.76, takeaway: 0.84, penalty: 0.855, cycle: 0.96
    };
  }

  goalieOnIce(state, teamId) {
    return !state.goaliePulled?.[teamId];
  }

  goaliePullThreshold(state, teamId) {
    if (state.period !== 3 || state.clock <= 0) return null;
    const deficit = state.score[this.opponent(teamId)] - state.score[teamId];
    if (deficit < 1) return null;
    const strategy = this.teams[teamId].goaliePullStrategy;
    const key = deficit === 1 ? "oneGoal" : deficit === 2 ? "twoGoals" : deficit === 3 ? "threeGoals" : "fourPlusGoals";
    const base = strategy[key];
    if (base === null) return null;
    return base + (strategy.powerPlayEarlier && this.teamSituation(state, teamId) === "PP" ? 30 : 0);
  }

  shouldPullGoalie(state, teamId) {
    const threshold = this.goaliePullThreshold(state, teamId);
    if (!threshold || state.clock > threshold) return false;
    if (this.teamSituation(state, teamId) === "PK") return false;

    // Once committed, keep the extra attacker out until the score/penalty
    // situation changes. Before the first pull, wait for controlled possession
    // or an offensive-zone draw so the goalie is not abandoned on a turnover.
    if (state.goaliePulled?.[teamId]) return true;
    if (state.possessionTeam === teamId) return true;
    if (state.nextFaceoff) {
      const direction = this.attackDirection(teamId, state.period);
      const offensiveDepth = (state.nextFaceoff.x - 100) * direction;
      return offensiveDepth >= 22;
    }
    return false;
  }

  setGoaliePulled(state, teamId, pulled) {
    state.goaliePulled ??= { [this.homeId]: false, [this.awayId]: false };
    if (Boolean(state.goaliePulled[teamId]) === Boolean(pulled)) return false;

    const team = this.teams[teamId];
    state.goaliePulled[teamId] = Boolean(pulled);
    if (pulled) {
      delete state.positions[team.goalie.id];
      if (state.movementOverrides) delete state.movementOverrides[team.goalie.id];
    }

    this.setOnIce(state, teamId, this.chooseUnit(state, teamId, false), true);
    if (!pulled) this.ensureCurrentPositions(state, teamId);

    const counts = this.skaterCounts(state);
    this.addEvent(
      state,
      pulled ? "goalie-pull" : "goalie-return",
      pulled
        ? `${team.name} pull ${team.goalie.name} for an extra attacker (${counts[teamId]} skaters).`
        : `${team.goalie.name} returns to the ${team.name} net.`,
      {
        teamId,
        playerId: team.goalie.id,
        details: { pulled: Boolean(pulled), skaters: counts[teamId], strength: this.strengthLabel(state) }
      }
    );
    return true;
  }

  updateGoaliePulls(state) {
    if (!state.goaliePulled) return;
    for (const teamId of [this.homeId, this.awayId]) {
      const shouldPull = this.shouldPullGoalie(state, teamId);
      if (shouldPull !== Boolean(state.goaliePulled[teamId])) {
        this.setGoaliePulled(state, teamId, shouldPull);
      }
    }
  }

  isInjured(state, playerId) {
    return Boolean(playerId && state.injuries?.some((injury) => injury.playerId === playerId));
  }

  unavailablePlayerIds(state, teamId) {
    const ids = new Set(
      state.activePenalties
        .filter((penalty) => penalty.teamId === teamId && penalty.playerId && penalty.remaining > 0)
        .map((penalty) => penalty.playerId)
    );
    for (const injury of state.injuries ?? []) {
      if (injury.teamId === teamId && injury.playerId) ids.add(injury.playerId);
    }
    return ids;
  }

  injuryRiskMultiplier(player) {
    const durability = Number(player?.durability) || 80;
    const fatigue = this.clamp(Number(player?.fatigue) || 0, 0, 1);
    const age = Number(player?.age);
    const durabilityFactor = 1 + (82 - durability) * 0.035;
    const fatigueFactor = 1 + fatigue * 0.55;
    const ageFactor = Number.isFinite(age) ? 1 + Math.max(0, age - 30) * 0.008 : 1;
    return this.clamp(durabilityFactor * fatigueFactor * ageFactor, 0.48, 2.15);
  }

  injuryBodyArea(cause, player) {
    const pools = {
      hit: [["Upper body", 30], ["Lower body", 30], ["Shoulder", 14], ["Head", 10], ["Back", 8], ["Hand/Wrist", 8]],
      block: [["Hand/Wrist", 31], ["Foot/Ankle", 29], ["Lower body", 20], ["Upper body", 12], ["Knee", 8]],
      fight: [["Hand/Wrist", 31], ["Upper body", 28], ["Head", 20], ["Shoulder", 12], ["Lower body", 9]],
      fatigue: [["Lower body", 45], ["Groin/Hip", 24], ["Back", 17], ["Upper body", 8], ["Knee", 6]],
      goalie: [["Lower body", 34], ["Groin/Hip", 27], ["Knee", 13], ["Upper body", 13], ["Head", 7], ["Hand/Wrist", 6]]
    };
    const pool = pools[cause] ?? pools.hit;
    return this.injuryRandom.weightedChoice(pool, ([, weight]) => weight)[0];
  }

  injuryDuration(player, impact = 1) {
    const durability = Number(player?.durability) || 80;
    const age = Number(player?.age);
    const durabilityShift = this.clamp((82 - durability) * 0.006, -0.08, 0.16);
    const impactShift = this.clamp((impact - 1) * 0.07, -0.05, 0.13);
    const ageShift = Number.isFinite(age) ? this.clamp(Math.max(0, age - 31) * 0.0025, 0, 0.035) : 0;
    const roll = this.injuryRandom.next() + durabilityShift + impactShift + ageShift;

    if (roll < 0.46) return { severity: "day-to-day", gamesMissed: this.injuryRandom.integer(1, 2) };
    if (roll < 0.78) return { severity: "minor", gamesMissed: this.injuryRandom.integer(3, 5) };
    if (roll < 0.94) return { severity: "moderate", gamesMissed: this.injuryRandom.integer(6, 12) };
    if (roll < 0.99) return { severity: "major", gamesMissed: this.injuryRandom.integer(13, 24) };
    return { severity: "severe", gamesMissed: this.injuryRandom.integer(25, 45) };
  }

  substituteInjuredGoalie(state, teamId, injuredGoalie) {
    const team = this.teams[teamId];
    const replacement = team.goalies.find(
      (goalie) => goalie.id !== injuredGoalie.id && !(state.injuries ?? []).some((injury) => injury.playerId === goalie.id)
    );
    if (!replacement) return false;

    const oldPosition = state.positions[injuredGoalie.id] ?? this.defaultPositionForPlayer(state, teamId, injuredGoalie.id, 0);
    team.goalie = replacement;
    team.backup = injuredGoalie;
    state.positions[replacement.id] = { ...oldPosition, vx: 0, vy: 0 };
    delete state.positions[injuredGoalie.id];
    this.addEvent(
      state,
      "goalie-change",
      `${replacement.name} replaces ${injuredGoalie.name} in goal after the injury.`,
      { teamId, playerId: replacement.id, secondaryPlayerId: injuredGoalie.id, location: { x: oldPosition.x, y: oldPosition.y } }
    );
    return true;
  }

  registerInjury(state, player, cause, impact = 1, location = state.puck, extra = {}) {
    if (!player || (state.injuries ?? []).some((injury) => injury.playerId === player.id)) return null;
    if (player.position === "G") {
      const team = this.teams[player.teamId];
      const healthyBackup = team.goalies.some(
        (goalie) => goalie.id !== player.id && !(state.injuries ?? []).some((injury) => injury.playerId === goalie.id)
      );
      if (!healthyBackup) return null;
    }

    const duration = this.injuryDuration(player, impact);
    const bodyArea = this.injuryBodyArea(cause, player);
    const injury = {
      id: `injury-${this.eventId + 1}-${player.id}`,
      teamId: player.teamId,
      playerId: player.id,
      avhlId: player.avhlId ?? null,
      playerName: player.name,
      position: player.position,
      cause,
      bodyArea,
      severity: duration.severity,
      gamesMissed: duration.gamesMissed,
      durability: player.durability,
      fatigue: Math.round((player.fatigue || 0) * 1000) / 1000,
      period: state.period,
      clock: state.clock,
      clockText: this.formatClock(state.clock),
      absoluteTime: state.absoluteTime,
      impact: Math.round(impact * 1000) / 1000,
      ...extra
    };
    state.injuries.push(injury);

    this.addEvent(
      state,
      "injury",
      `INJURY — ${player.name}: ${bodyArea}, expected to miss ${duration.gamesMissed} game${duration.gamesMissed === 1 ? "" : "s"}.`,
      {
        teamId: player.teamId,
        playerId: player.id,
        location: location ? { ...location } : null,
        outcome: duration.severity,
        details: this.clone(injury)
      }
    );

    if (state.movementOverrides) delete state.movementOverrides[player.id];
    state.assistQueue = state.assistQueue.filter((id) => id !== player.id);
    if (player.position === "G") {
      this.substituteInjuredGoalie(state, player.teamId, player);
    } else {
      // Clear injured puck possession BEFORE rebuilding units. Otherwise the
      // safe-change carrier exception returns the injured skater to the ice.
      if (state.puckCarrierId === player.id) {
        state.possessionTeam = null;
        state.puckCarrierId = null;
        state.assistQueue = [];
      }
      this.refreshUnits(state, false);
      delete state.positions[player.id];
    }
    return injury;
  }

  maybeCauseInjury(state, player, { cause = "hit", baseProbability = 0, impact = 1, location = state.puck, extra = {} } = {}) {
    if (!player || baseProbability <= 0) return null;
    if ((state.injuries ?? []).some((injury) => injury.playerId === player.id)) return null;
    const probability = this.clamp(baseProbability * this.injuryRiskMultiplier(player) * this.clamp(impact, 0.35, 2.8), 0, 0.12);
    if (!this.injuryRandom.chance(probability)) return null;
    return this.registerInjury(state, player, cause, impact, location, { probability: Math.round(probability * 1000000) / 1000000, ...extra });
  }

  maybeShiftInjuries(state, teamId, outgoingIds) {
    const team = this.teams[teamId];
    for (const id of outgoingIds) {
      const player = team.playerById[id];
      if (!player || id === state.puckCarrierId || player.stats.currentShift < 50 || player.fatigue < 0.075) continue;
      const workload = this.clamp(Math.pow(player.stats.currentShift / 55, 1.35) * (0.45 + player.fatigue * 1.3), 0.45, 3.2);
      this.maybeCauseInjury(state, player, {
        cause: "fatigue",
        baseProbability: 0.000075,
        impact: workload,
        location: state.positions[player.id] ?? state.puck,
        extra: { shiftSeconds: Math.round(player.stats.currentShift * 10) / 10 }
      });
    }
  }

  maybeGoalieCollisionInjury(state, goalie, shot) {
    const close = ["crease", "low slot", "goal line", "behind net"].includes(shot.region);
    if (!close && shot.context !== "breakaway") return null;
    let baseProbability = 0.00035;
    if (shot.technique.includes("jam") || shot.technique.includes("wraparound")) baseProbability = 0.0018;
    else if (shot.region === "crease") baseProbability = 0.00115;
    else if (shot.context === "breakaway") baseProbability = 0.00075;
    const impact = this.clamp(0.75 + shot.pressure * 0.35 + (shot.technique.includes("jam") ? 0.5 : 0), 0.6, 1.8);
    return this.maybeCauseInjury(state, goalie, {
      cause: "goalie",
      baseProbability,
      impact,
      location: { x: this.ownGoalX(goalie.teamId, state.period), y: 42.5 },
      extra: { shotRegion: shot.region, shotTechnique: shot.technique }
    });
  }

  tryGoaliePuckPlay(state, goalie, reboundLocation, attackingTeamId) {
    if (!goalie || !reboundLocation || state.nextFaceoff) return false;
    const defendingTeamId = goalie.teamId;
    const pressure = this.localPressure(state, goalie, attackingTeamId);
    const willingness = this.clamp(
      0.12 + (goalie.puckPlayingFrequency - 75) * 0.012 + (goalie.poise - 80) * 0.003 - pressure * 0.22,
      0.04,
      0.56
    );
    if (!this.random.chance(willingness)) return false;

    const recipient = this.chooseOnIcePlayer(
      state,
      defendingTeamId,
      (player) => player.defensiveAwareness * 0.4 + player.passing * 0.28 + player.puckControl * 0.2 + player.speed * 0.12
    );
    if (!recipient) return false;
    const success = this.clamp(
      0.72 + (goalie.passing - 80) * 0.009 + (goalie.poise - 80) * 0.004 - pressure * 0.18,
      0.48,
      0.93
    );
    if (!this.random.chance(success)) return false;

    const pickup = state.positions[recipient.id] ?? reboundLocation;
    state.puck = { x: pickup.x, y: pickup.y };
    this.setPossession(state, defendingTeamId, recipient.id, true);
    state.lastContext = "goalie-play";
    this.addEvent(
      state,
      "goalie-play",
      `${goalie.name} settles the puck and moves it to ${recipient.name}.`,
      {
        teamId: defendingTeamId,
        playerId: goalie.id,
        secondaryPlayerId: recipient.id,
        location: { ...state.puck },
        details: { willingness, successProbability: success, pressure }
      }
    );
    return true;
  }

  chooseUnit(state, teamId, forceRotate = false) {
    const team = this.teams[teamId];
    const situation = this.teamSituation(state, teamId);
    const unavailable = this.unavailablePlayerIds(state, teamId);
    let desired = [];

    if (situation === "OT") {
      if (forceRotate) state.otRotationIndex[teamId] += 1;
      desired = team.overtimeUnits[state.otRotationIndex[teamId] % team.overtimeUnits.length] ?? [];
    } else if (situation === "PP") {
      if (forceRotate) state.specialRotationIndex[teamId] += 1;
      // Most NHL power-play time belongs to the first unit. Preserve
      // every owner's PP assignments and rotate PP1 / PP1 / PP2.
      desired = state.specialRotationIndex[teamId] % 3 === 2
        ? team.specialTeams.pp2
        : team.specialTeams.pp1;
    } else if (situation === "PK") {
      if (forceRotate) state.specialRotationIndex[teamId] += 1;
      desired = state.specialRotationIndex[teamId] % 2 === 0
        ? team.specialTeams.pk1
        : team.specialTeams.pk2;
    } else {
      const forwardPattern = [0, 1, 0, 2, 1, 0, 3, 1, 2];
      const defensePattern = [0, 1, 0, 2, 1];
      if (forceRotate) {
        state.forwardRotationIndex[teamId] += 1;
        state.defenseRotationIndex[teamId] += 1;
      }
      const lineIndex = forwardPattern[state.forwardRotationIndex[teamId] % forwardPattern.length];
      const pairIndex = defensePattern[state.defenseRotationIndex[teamId] % defensePattern.length];
      state.currentForwardLine[teamId] = lineIndex;
      state.currentDefensePair[teamId] = pairIndex;
      desired = [...team.forwardLines[lineIndex], ...team.defensePairs[pairIndex]];
    }

    const needed = this.skaterCounts(state)[teamId];
    const eligible = desired.filter((id) => !unavailable.has(id));
    const remaining = team.players
      .filter((player) => !unavailable.has(player.id) && !eligible.includes(player.id))
      .sort((a, b) => {
        const extraAttackerBonusA = state.goaliePulled?.[teamId] && !a.position.includes("D") ? 18 : 0;
        const extraAttackerBonusB = state.goaliePulled?.[teamId] && !b.position.includes("D") ? 18 : 0;
        const scoreA = (situation === "PK" ? this.penaltyKillScore(a) : this.powerPlayScore(a)) + extraAttackerBonusA;
        const scoreB = (situation === "PK" ? this.penaltyKillScore(b) : this.powerPlayScore(b)) + extraAttackerBonusB;
        return scoreB - scoreA;
      })
      .map((player) => player.id);

    return [...eligible, ...remaining].slice(0, needed);
  }

  setOnIce(state, teamId, playerIds, countShift = true) {
    const team = this.teams[teamId];
    const previous = new Set(state.onIce[teamId]);
    const resolvedIds = playerIds.filter((id) => !this.isInjured(state, id));

    // A puck carrier cannot disappear during a line change. If a safe-change
    // decision selects a unit without the active carrier, keep that player on
    // and replace the final skater in the proposed unit for this shift only.
    if (
      state.possessionTeam === teamId &&
      state.puckCarrierId &&
      team.playerById[state.puckCarrierId] &&
      !this.isInjured(state, state.puckCarrierId) &&
      !resolvedIds.includes(state.puckCarrierId)
    ) {
      resolvedIds[Math.max(0, resolvedIds.length - 1)] = state.puckCarrierId;
    }

    state.onIce[teamId] = [...new Set(resolvedIds)];

    if (countShift) {
      for (const id of state.onIce[teamId]) {
        const player = team.playerById[id];
        if (!previous.has(id) && player) {
          player.stats.shifts += 1;
          player.stats.currentShift = 0;
        }
      }
    }

    state.shiftAge[teamId] = 0;
    state.shiftTarget[teamId] = this.random.range(38, 55);
    this.ensureCurrentPositions(state, teamId);
  }

  refreshUnits(state, forceRotate = false) {
    for (const teamId of [this.homeId, this.awayId]) {
      const desired = this.chooseUnit(state, teamId, forceRotate);
      const changed = desired.join("|") !== state.onIce[teamId].join("|");
      if (changed) this.setOnIce(state, teamId, desired, true);
    }
  }

  relativeDepthFromOwnGoal(state, teamId, point = state.puck) {
    const direction = this.attackDirection(teamId, state.period);
    return (point.x - this.ownGoalX(teamId, state.period)) * direction;
  }

  deepZonePlayActive(state) {
    if (state.nextFaceoff) return false;
    // Treat any live puck below the dots as unsafe for a five-man line swap,
    // including rebound scrambles where possession is temporarily null.
    const lowDepth = Math.abs(state.puck.x - AVHL_RINK.goalLines.low);
    const highDepth = Math.abs(state.puck.x - AVHL_RINK.goalLines.high);
    return Math.min(lowDepth, highDepth) <= 34;
  }

  goalCageRects(padding = 0) {
    const halfWidth = 4.2 + padding;
    const depth = 4.4 + padding;
    const centerY = AVHL_RINK.height / 2;
    return [
      {
        end: "low",
        minX: AVHL_RINK.goalLines.low - depth,
        maxX: AVHL_RINK.goalLines.low + padding,
        minY: centerY - halfWidth,
        maxY: centerY + halfWidth,
        frontX: AVHL_RINK.goalLines.low + padding
      },
      {
        end: "high",
        minX: AVHL_RINK.goalLines.high - padding,
        maxX: AVHL_RINK.goalLines.high + depth,
        minY: centerY - halfWidth,
        maxY: centerY + halfWidth,
        frontX: AVHL_RINK.goalLines.high - padding
      }
    ];
  }

  pointInsideRect(point, rect) {
    return point.x > rect.minX && point.x < rect.maxX && point.y > rect.minY && point.y < rect.maxY;
  }

  constrainPlayerPoint(previous, proposed, player = null) {
    const goalie = player?.position === "G";
    const minX = goalie ? 4 : 2.5;
    const maxX = goalie ? 196 : 197.5;
    const minY = goalie ? 2.5 : 2.5;
    const maxY = goalie ? 82.5 : 82.5;
    const padding = goalie ? 0.35 : 0.8;
    const epsilon = 0.03;
    const point = {
      x: this.clamp(proposed.x, minX, maxX),
      y: this.clamp(proposed.y, minY, maxY)
    };

    for (const rect of this.goalCageRects(padding)) {
      if (!this.pointInsideRect(point, rect)) continue;

      // Preserve the side from which the player approached the cage. This
      // makes the goal frame a real obstruction while still allowing skating
      // behind the net by going around either post.
      if (previous && previous.x <= rect.minX) point.x = rect.minX - epsilon;
      else if (previous && previous.x >= rect.maxX) point.x = rect.maxX + epsilon;
      else if (previous && previous.y <= rect.minY) point.y = rect.minY - epsilon;
      else if (previous && previous.y >= rect.maxY) point.y = rect.maxY + epsilon;
      else if (goalie) point.x = rect.end === "low" ? rect.maxX + epsilon : rect.minX - epsilon;
      else {
        const exits = [
          { axis: "x", value: rect.minX - epsilon, distance: Math.abs(point.x - rect.minX) },
          { axis: "x", value: rect.maxX + epsilon, distance: Math.abs(rect.maxX - point.x) },
          { axis: "y", value: rect.minY - epsilon, distance: Math.abs(point.y - rect.minY) },
          { axis: "y", value: rect.maxY + epsilon, distance: Math.abs(rect.maxY - point.y) }
        ].sort((a, b) => a.distance - b.distance);
        point[exits[0].axis] = exits[0].value;
      }
    }
    return point;
  }

  constrainLivePuckPoint(previous, proposed) {
    const point = {
      x: this.clamp(proposed.x, 1, 199),
      y: this.clamp(proposed.y, 1, 84)
    };
    const epsilon = 0.03;
    for (const rect of this.goalCageRects(0.05)) {
      if (!this.pointInsideRect(point, rect)) continue;
      if (previous && previous.x <= rect.minX) point.x = rect.minX - epsilon;
      else if (previous && previous.x >= rect.maxX) point.x = rect.maxX + epsilon;
      else if (previous && previous.y <= rect.minY) point.y = rect.minY - epsilon;
      else if (previous && previous.y >= rect.maxY) point.y = rect.maxY + epsilon;
      else {
        const exits = [
          { axis: "x", value: rect.minX - epsilon, distance: Math.abs(point.x - rect.minX) },
          { axis: "x", value: rect.maxX + epsilon, distance: Math.abs(rect.maxX - point.x) },
          { axis: "y", value: rect.minY - epsilon, distance: Math.abs(point.y - rect.minY) },
          { axis: "y", value: rect.maxY + epsilon, distance: Math.abs(rect.maxY - point.y) }
        ].sort((a, b) => a.distance - b.distance);
        point[exits[0].axis] = exits[0].value;
      }
    }
    return point;
  }

  routeAnchorAroundNet(current, target, player = null) {
    const padding = player?.position === "G" ? 0.35 : 0.8;
    const constrainedTarget = this.constrainPlayerPoint(current, target, player);
    for (const rect of this.goalCageRects(padding)) {
      if (!this.segmentIntersectsRect(current, constrainedTarget, rect)) continue;

      const currentInFront = rect.end === "low" ? current.x >= rect.maxX : current.x <= rect.minX;
      const targetBehind = rect.end === "low" ? constrainedTarget.x < rect.minX : constrainedTarget.x > rect.maxX;
      const currentBehind = rect.end === "low" ? current.x <= rect.minX : current.x >= rect.maxX;
      const targetInFront = rect.end === "low" ? constrainedTarget.x > rect.maxX : constrainedTarget.x < rect.minX;
      if (!(currentInFront && targetBehind) && !(currentBehind && targetInFront)) continue;

      const lowerRoute = Math.abs(current.y - rect.minY) <= Math.abs(current.y - rect.maxY);
      return {
        x: currentInFront
          ? (rect.end === "low" ? rect.maxX + 0.45 : rect.minX - 0.45)
          : (rect.end === "low" ? rect.minX - 0.45 : rect.maxX + 0.45),
        y: lowerRoute ? rect.minY - 1.25 : rect.maxY + 1.25
      };
    }
    return constrainedTarget;
  }

  separatePlayerProposals(state, proposals, active, dt) {
    const entries = active.map((entry) => ({ ...entry, point: proposals.get(entry.id) })).filter((entry) => entry.point);
    const priority = (entry) => entry.player.position === "G" ? 5 : entry.id === state.puckCarrierId ? 3 : 1;

    // Three light relaxation passes remove impossible same-coordinate piles
    // without turning ordinary board battles and net-front contact into a
    // collection of evenly spaced dots.
    for (let iteration = 0; iteration < 3; iteration += 1) {
      for (let aIndex = 0; aIndex < entries.length; aIndex += 1) {
        for (let bIndex = aIndex + 1; bIndex < entries.length; bIndex += 1) {
          const a = entries[aIndex];
          const b = entries[bIndex];
          const sameTeam = a.teamId === b.teamId;
          const goalieContact = a.player.position === "G" || b.player.position === "G";
          const minimum = sameTeam ? (goalieContact ? 4.8 : 4.4) : (goalieContact ? 3.8 : 3.25);
          let dx = b.point.x - a.point.x;
          let dy = b.point.y - a.point.y;
          let distance = Math.hypot(dx, dy);
          if (distance >= minimum) continue;
          if (distance < 0.001) {
            const angle = (AVHLGameSimulator.hashString(`${a.id}:${b.id}`) % 6283) / 1000;
            dx = Math.cos(angle);
            dy = Math.sin(angle);
            distance = 1;
          }
          const ux = dx / distance;
          const uy = dy / distance;
          const overlap = minimum - distance;
          const aPriority = priority(a);
          const bPriority = priority(b);
          const totalPriority = aPriority + bPriority;
          const moveA = overlap * (bPriority / totalPriority);
          const moveB = overlap * (aPriority / totalPriority);
          const aPrevious = state.positions[a.id] ?? a.point;
          const bPrevious = state.positions[b.id] ?? b.point;
          const nextA = this.constrainPlayerPoint(aPrevious, {
            x: a.point.x - ux * moveA,
            y: a.point.y - uy * moveA
          }, a.player);
          const nextB = this.constrainPlayerPoint(bPrevious, {
            x: b.point.x + ux * moveB,
            y: b.point.y + uy * moveB
          }, b.player);
          Object.assign(a.point, nextA);
          Object.assign(b.point, nextB);
        }
      }
    }

    for (const entry of entries) {
      const previous = state.positions[entry.id] ?? entry.point;
      entry.point.vx = (entry.point.x - previous.x) / Math.max(0.001, dt);
      entry.point.vy = (entry.point.y - previous.y) / Math.max(0.001, dt);
    }
  }

  maybeChangeLines(state, safeOpportunity = false) {
    let changed = false;
    const deepLivePlay = this.deepZonePlayActive(state);
    for (const teamId of [this.homeId, this.awayId]) {
      const overdue = state.shiftAge[teamId] >= state.shiftTarget[teamId];
      const veryOverdue = state.shiftAge[teamId] >= state.shiftTarget[teamId] + 14;

      // V5.1 changes whole units at once, so never wholesale-swap a unit while
      // the puck is established below the dots. Tired defenders stay engaged
      // until the puck reaches a genuinely safe area or a whistle occurs.
      if (deepLivePlay && !state.nextFaceoff) continue;

      if ((safeOpportunity && overdue) || veryOverdue) {
        const outgoing = [...state.onIce[teamId]];
        this.maybeShiftInjuries(state, teamId, outgoing);
        this.setOnIce(state, teamId, this.chooseUnit(state, teamId, true), true);
        changed = true;
      }
    }
    return changed;
  }

  ensureCurrentPositions(state, teamId) {
    const team = this.teams[teamId];
    const activeIds = [...state.onIce[teamId], ...(this.goalieOnIce(state, teamId) ? [team.goalie.id] : [])];
    if (!this.goalieOnIce(state, teamId)) delete state.positions[team.goalie.id];
    for (const [index, id] of activeIds.entries()) {
      if (!state.positions[id]) {
        state.positions[id] = this.defaultPositionForPlayer(state, teamId, id, index);
      }
    }
  }

  defaultPositionForPlayer(state, teamId, playerId, index = 0) {
    const team = this.teams[teamId];
    const player = playerId === team.goalie.id ? team.goalie : team.playerById[playerId];
    const direction = this.attackDirection(teamId, state.period);
    const ownGoal = this.ownGoalX(teamId, state.period);

    if (player?.position === "G") {
      return { x: ownGoal + direction * 3, y: 42.5, vx: 0, vy: 0 };
    }

    const faceoffX = state.puck.x;
    const forward = player && !player.position.includes("D");
    const xOffset = forward ? 8 + (index % 3) * 3 : -10 - (index % 2) * 4;
    const ySlots = [24, 42.5, 61, 31, 54];
    let x = this.clamp(faceoffX + direction * xOffset, 5, 195);
    if (
      state.possessionTeam === teamId &&
      this.zoneForTeam(state.puck.x, teamId, state.period) === "NZ"
    ) {
      const blueLine = this.attackingBlueLine(teamId, state.period);
      const cap = blueLine - direction * 1.4;
      x = direction === 1 ? Math.min(x, cap) : Math.max(x, cap);
    }
    return {
      x,
      y: ySlots[index % ySlots.length],
      vx: 0,
      vy: 0
    };
  }

  initializePeriodPositions(state) {
    state.positions = {};
    for (const teamId of [this.homeId, this.awayId]) {
      this.ensureCurrentPositions(state, teamId);
    }
    state.puck = { x: 100, y: 42.5 };
  }

  offensiveZoneForwardAnchor(state, teamId, player) {
    const direction = this.attackDirection(teamId, state.period);
    const goalLineX = direction === 1 ? AVHL_RINK.goalLines.high : AVHL_RINK.goalLines.low;
    const puck = state.puck;
    const team = this.teams[teamId];
    const forwards = state.onIce[teamId]
      .map((id) => team.playerById[id])
      .filter((candidate) => candidate && !candidate.position.includes("D"));
    const nonCarrier = forwards.filter((candidate) => candidate.id !== state.puckCarrierId);
    const roleIndex = Math.max(0, nonCarrier.findIndex((candidate) => candidate.id === player.id));
    const puckSide = puck.y < 42.5 ? -1 : 1;

    // Settled offense keeps clear levels. The puck carrier may work below the
    // goal line, but teammates recover to net-front, slot, and high support
    // instead of all drifting behind the cage. Actual broken plays can still
    // temporarily violate these anchors because movement remains continuous.
    if (roleIndex === 0) {
      return {
        x: this.clamp(goalLineX - direction * 7.5, 8, 192),
        y: this.clamp(42.5 - puckSide * 6.5, 31, 54)
      };
    }
    if (roleIndex === 1) {
      return {
        x: this.clamp(goalLineX - direction * 23, 8, 192),
        y: this.clamp(42.5 + puckSide * 2.5, 30, 55)
      };
    }
    return {
      x: this.clamp(goalLineX - direction * 31, 8, 192),
      y: this.clamp(42.5 + puckSide * 14, 18, 67)
    };
  }

  defensiveZoneStructureAnchor(state, teamId, player) {
    const direction = this.attackDirection(teamId, state.period);
    const ownGoal = this.ownGoalX(teamId, state.period);
    const team = this.teams[teamId];
    const opponentId = this.opponent(teamId);
    const opponent = this.teams[opponentId];
    const ownSkaters = state.onIce[teamId]
      .map((id) => team.playerById[id])
      .filter(Boolean);
    const defenders = ownSkaters
      .filter((candidate) => candidate.position.includes("D"))
      .sort((a, b) => {
        const sideDifference = (state.positions[a.id]?.y ?? 42.5) - (state.positions[b.id]?.y ?? 42.5);
        return Math.abs(sideDifference) > 0.1 ? sideDifference : a.id.localeCompare(b.id);
      });
    const forwards = ownSkaters.filter((candidate) => !candidate.position.includes("D"));
    const attackers = state.onIce[opponentId]
      .map((id) => ({ player: opponent.playerById[id], pos: state.positions[id] }))
      .filter((entry) => entry.player && entry.pos)
      .map((entry) => {
        const depth = this.relativeDepthFromOwnGoal(state, teamId, entry.pos);
        const centrality = Math.abs(entry.pos.y - 42.5);
        const carrierBonus = entry.player.id === state.puckCarrierId ? 24 : 0;
        const behindBonus = depth < 3 ? 10 : 0;
        const score = 120 - Math.max(-8, depth) * 1.55 - centrality * 0.72 + carrierBonus + behindBonus;
        return { ...entry, depth, score };
      })
      .filter((entry) => entry.depth <= 45)
      .sort((a, b) => b.score - a.score);

    const markPoint = (threat, separation = 3.2, laneOffset = 0) => {
      if (!threat) return null;
      if (threat.depth < 3.5) {
        const fallbackSign = laneOffset < 0 ? -1 : 1;
        const side = Math.abs(threat.pos.y - 42.5) > 1.2
          ? (threat.pos.y < 42.5 ? -1 : 1)
          : fallbackSign;
        return {
          x: this.clamp(ownGoal + direction * 3.2, 5, 195),
          y: this.clamp(42.5 + side * 6.4 + laneOffset * 0.35, 8, 77)
        };
      }
      let x = threat.pos.x - direction * separation;
      if ((x - ownGoal) * direction < 2.8) x = ownGoal + direction * 2.8;
      return {
        x: this.clamp(x, 5, 195),
        y: this.clamp(threat.pos.y + (42.5 - threat.pos.y) * 0.12 + laneOffset, 8, 77)
      };
    };

    // The center / best defensive forward becomes the low forward. This creates
    // the third low layer that was missing from V5.1's flat three-forward line.
    const lowForward = [...forwards].sort((a, b) => {
      const scoreA = a.defensiveAwareness + (a.position === "C" ? 20 : 0);
      const scoreB = b.defensiveAwareness + (b.position === "C" ? 20 : 0);
      return scoreB - scoreA;
    })[0];
    const otherForwards = forwards.filter((candidate) => candidate.id !== lowForward?.id);

    // Assign one pressure player and give every other low defender a distinct
    // responsibility. V5.1 selected each destination independently; when the
    // threats were close together, the whole unit could chase the same dot.
    const carrierThreat = attackers.find((threat) => threat.player.id === state.puckCarrierId) ?? null;
    const lowGroup = [...defenders, ...(lowForward ? [lowForward] : [])];
    const pressurePlayer = carrierThreat
      ? [...lowGroup].sort((a, b) => {
          const scoreFor = (candidate) => {
            const pos = state.positions[candidate.id] ?? { x: ownGoal + direction * 15, y: 42.5 };
            const distance = Math.hypot(pos.x - carrierThreat.pos.x, pos.y - carrierThreat.pos.y);
            return distance - candidate.defensiveAwareness * 0.035 - (candidate.position.includes("D") ? 0.35 : 0);
          };
          return scoreFor(a) - scoreFor(b) || a.id.localeCompare(b.id);
        })[0]
      : null;
    const assignments = new Map();
    const claimedThreats = new Set();

    if (pressurePlayer && carrierThreat) {
      const pressureLane = carrierThreat.pos.y < 42.5 ? 1.25 : -1.25;
      assignments.set(pressurePlayer.id, markPoint(carrierThreat, 4.4, pressureLane));
      claimedThreats.add(carrierThreat.player.id);
    }

    defenders.forEach((defender, rank) => {
      if (assignments.has(defender.id)) return;
      const defenderY = state.positions[defender.id]?.y ?? (rank === 0 ? 34 : 51);
      const threat = attackers
        .filter((candidate) => !claimedThreats.has(candidate.player.id))
        .map((candidate) => ({
          candidate,
          value: candidate.score - Math.abs(candidate.pos.y - defenderY) * 0.6
        }))
        .sort((a, b) => b.value - a.value)[0]?.candidate ?? null;
      if (threat) {
        claimedThreats.add(threat.player.id);
        assignments.set(defender.id, markPoint(threat, 6.1, rank === 0 ? -1.6 : 1.6));
      } else {
        assignments.set(defender.id, {
          x: this.clamp(ownGoal + direction * 11.5, 8, 192),
          y: rank === 0 ? 34 : 51
        });
      }
    });

    if (lowForward && !assignments.has(lowForward.id)) {
      const threat = attackers
        .filter((candidate) => !claimedThreats.has(candidate.player.id))
        .map((candidate) => ({
          candidate,
          value: candidate.score + Math.max(0, 16 - Math.abs(candidate.pos.y - 42.5) * 0.9)
        }))
        .sort((a, b) => b.value - a.value)[0]?.candidate ?? null;
      if (threat) {
        claimedThreats.add(threat.player.id);
        assignments.set(lowForward.id, markPoint(threat, 7.4, 0));
      } else {
        assignments.set(lowForward.id, {
          x: this.clamp(ownGoal + direction * 20, 8, 192),
          y: this.clamp(42.5 + (state.puck.y - 42.5) * 0.18, 31, 54)
        });
      }
    }

    if (assignments.has(player.id)) return assignments.get(player.id);

    const supportRank = Math.max(0, otherForwards.findIndex((candidate) => candidate.id === player.id));
    if (supportRank === 0) {
      return {
        x: this.clamp(ownGoal + direction * 31, 8, 192),
        y: this.clamp(42.5 + (state.puck.y - 42.5) * 0.34, 22, 63)
      };
    }
    return {
      x: this.clamp(ownGoal + direction * 45, 8, 192),
      y: this.clamp(42.5 + (state.puck.y - 42.5) * 0.16, 20, 65)
    };
  }

  playerRoleAnchor(state, teamId, player, index) {
    const override = state.movementOverrides?.[player.id];
    if (override && (!Number.isFinite(override.expiresAt) || state.absoluteTime <= override.expiresAt + 1e-6)) {
      let allowOverride = true;
      if (state.possessionTeam === teamId && this.zoneForTeam(state.puck.x, teamId, state.period) === "OZ") {
        const direction = this.attackDirection(teamId, state.period);
        const goalLineX = direction === 1 ? AVHL_RINK.goalLines.high : AVHL_RINK.goalLines.low;
        const beyondGoalLine = (point) => direction === 1 ? point.x > goalLineX : point.x < goalLineX;
        const currentLowCount = state.onIce[teamId].filter((id) => {
          const pos = state.positions[id];
          return pos && beyondGoalLine(pos);
        }).length;

        // Overrides represent a specific chase/carry action, but they should not
        // perpetuate a broken formation indefinitely. Once multiple attackers
        // are already below the line, non-carriers recover to their structure.
        if (beyondGoalLine(override) && player.id !== state.puckCarrierId && currentLowCount >= 2) {
          allowOverride = false;
        }
        // Defensemen may pinch, but they do not continue a scripted carry behind
        // the cage during settled possession. If one gets trapped low, his role
        // anchor now brings him back above the goal line naturally.
        if (beyondGoalLine(override) && player.position.includes("D")) {
          allowOverride = false;
        }
      }
      if (allowOverride) return { x: override.x, y: override.y };
    }
    const direction = this.attackDirection(teamId, state.period);
    const possessing = state.possessionTeam === teamId;
    const puck = state.puck;
    const zone = this.zoneForTeam(puck.x, teamId, state.period);
    const isDefense = player.position.includes("D");
    const isGoalie = player.position === "G";
    const isCarrier = state.puckCarrierId === player.id;

    if (isGoalie) {
      const ownGoal = this.ownGoalX(teamId, state.period);
      const puckDistance = Math.abs(puck.x - ownGoal);
      const aggressionDepth = (player.aggressiveness - 80) * 0.025;
      const angleDiscipline = (player.angles - 80) * 0.012;
      const depth = possessing
        ? 2.25
        : this.clamp(2.55 + (70 - Math.min(70, puckDistance)) * 0.018 + aggressionDepth - angleDiscipline * 0.35, 2.35, 4.75);
      return {
        x: ownGoal + direction * depth,
        y: this.clamp(42.5 + (puck.y - 42.5) * (0.15 + (player.angles - 80) * 0.0012), 35, 50)
      };
    }

    if (possessing) {
      if (isCarrier) {
        if (zone === "NZ") {
          const blueLine = this.attackingBlueLine(teamId, state.period);
          return {
            x: this.clamp(blueLine - direction * 2.2, 8, 192),
            y: this.clamp(puck.y + (42.5 - puck.y) * 0.08, 8, 77)
          };
        }
        if (zone === "DZ") {
          return {
            x: this.clamp(puck.x + direction * 10, 8, 192),
            y: this.clamp(puck.y + (42.5 - puck.y) * 0.06, 8, 77)
          };
        }
        const attackingGoal = this.attackingGoalX(teamId, state.period);
        const frontDepth = (attackingGoal - puck.x) * direction;
        const centerOffset = puck.y - 42.5;
        const routeSign = Math.abs(centerOffset) > 1.4
          ? (centerOffset < 0 ? -1 : 1)
          : (AVHLGameSimulator.hashString(player.id) % 2 === 0 ? -1 : 1);

        // A carrier reaching the middle of the cage may not continue skating
        // straight through the net or park indefinitely while every defender
        // converges. Work laterally toward a post; from behind the goal, stay
        // behind it until a route around the side is available.
        if (!isDefense && frontDepth < -0.2) {
          return {
            x: this.clamp(attackingGoal + direction * 3.5, 2.5, 197.5),
            y: this.clamp(42.5 + routeSign * 10.2, 7, 78)
          };
        }
        if (!isDefense && frontDepth < 14 && Math.abs(centerOffset) < 9.5) {
          return {
            x: this.clamp(attackingGoal - direction * 3.8, 2.5, 197.5),
            y: this.clamp(42.5 + routeSign * 9.2, 7, 78)
          };
        }
        if (isDefense) {
          const deepestDefenseX = attackingGoal - direction * 18;
          const desiredX = puck.x + direction * 2.5;
          return {
            x: this.clamp(direction === 1 ? Math.min(desiredX, deepestDefenseX) : Math.max(desiredX, deepestDefenseX), 8, 192),
            y: this.clamp(puck.y + (42.5 - puck.y) * 0.18, 12, 73)
          };
        }
        const cyclePhase = (state.absoluteTime + (AVHLGameSimulator.hashString(player.id) % 19)) * 0.42;
        return {
          x: this.clamp(puck.x + direction * 5.5, 8, 192),
          y: this.clamp(puck.y + (42.5 - puck.y) * 0.04 + Math.sin(cyclePhase) * 1.6, 7, 78)
        };
      }

      if (isDefense) {
        const pairIndex = index % 2;
        const supportDepth = zone === "OZ" ? 20 : zone === "NZ" ? 18 : 14;
        let supportX = puck.x - direction * supportDepth;
        if (zone === "OZ") {
          const blueLine = this.attackingBlueLine(teamId, state.period);
          // Offensive defensemen hold the point INSIDE the blue line. They do
          // not drift into the neutral zone and then magically shoot from there.
          const insidePoint = blueLine + direction * 4.2;
          supportX = direction === 1 ? Math.max(supportX, insidePoint) : Math.min(supportX, insidePoint);
        }
        return {
          x: this.clamp(supportX, 10, 190),
          y: pairIndex === 0 ? 24 : 61
        };
      }

      if (zone === "OZ") {
        return this.offensiveZoneForwardAnchor(state, teamId, player);
      }

      const forwardIndex = index % 3;
      const laneY = [21, 42.5, 64][forwardIndex];
      let targetX = puck.x + direction * [6, 10, 3][forwardIndex];
      if (zone === "NZ") {
        const blueLine = this.attackingBlueLine(teamId, state.period);
        const awarenessBuffer = 1.2 + this.clamp((player.offensiveAwareness - 75) * 0.04, 0, 1.4);
        const cap = blueLine - direction * awarenessBuffer;
        targetX = direction === 1 ? Math.min(targetX, cap) : Math.max(targetX, cap);
      }
      return {
        x: this.clamp(targetX, 8, 192),
        y: this.clamp(laneY + (puck.y - 42.5) * 0.12, 8, 77)
      };
    }

    const ownGoal = this.ownGoalX(teamId, state.period);
    if (zone === "DZ" && state.possessionTeam === this.opponent(teamId)) {
      return this.defensiveZoneStructureAnchor(state, teamId, player);
    }

    if (isDefense) {
      const slotY = index % 2 === 0 ? 34 : 51;
      const puckBias = this.clamp((puck.x - ownGoal) * direction, 0, 55);
      return {
        x: this.clamp(ownGoal + direction * (15 + puckBias * 0.2), 8, 192),
        y: this.clamp(slotY + (puck.y - slotY) * 0.18, 18, 67)
      };
    }

    const defensiveY = [24, 42.5, 61][index % 3];
    const supportX = ownGoal + direction * 45;
    return {
      x: this.clamp(supportX, 8, 192),
      y: this.clamp(defensiveY + (puck.y - defensiveY) * 0.12, 12, 73)
    };
  }

  updatePositions(state, seconds, context = "play") {
    const dt = Math.max(0, seconds);
    if (dt <= 0) return;
    if (state.movementOverrides) {
      for (const [id, override] of Object.entries(state.movementOverrides)) {
        if (Number.isFinite(override.expiresAt) && state.absoluteTime > override.expiresAt + 1e-6) delete state.movementOverrides[id];
      }
    }
    const active = [];
    const proposals = new Map();

    const steerVelocity = (current, anchor, player) => {
      const goalie = player.position === "G";
      const speedRating = player.speed;
      const accelRating = goalie ? player.agility : player.acceleration;
      const fatigue = this.clamp(player.fatigue || 0, 0, 1);
      const maxSpeed = (goalie
        ? 11.7 + (speedRating - 70) * 0.09
        : 21.5 + (speedRating - 70) * 0.16) * (1 - fatigue * (goalie ? 0.08 : 0.12));
      const maxAccel = (goalie
        ? 9.7 + (accelRating - 70) * 0.085
        : 11.5 + (accelRating - 70) * 0.11) * (1 - fatigue * (goalie ? 0.1 : 0.16));
      const dx = anchor.x - current.x;
      const dy = anchor.y - current.y;
      const distance = Math.hypot(dx, dy);
      if (distance < 0.08) return { vx: current.vx * 0.78, vy: current.vy * 0.78 };

      const desiredSpeed = Math.min(maxSpeed, Math.max(2.2, distance * 1.4));
      const desiredAngle = Math.atan2(dy, dx);
      const currentSpeed = Math.hypot(current.vx ?? 0, current.vy ?? 0);
      let currentAngle = currentSpeed > 0.25 ? Math.atan2(current.vy, current.vx) : desiredAngle;
      let diff = Math.atan2(Math.sin(desiredAngle - currentAngle), Math.cos(desiredAngle - currentAngle));
      const agility = player.agility ?? 80;
      const turnRate = goalie
        ? this.clamp(2.65 + (agility - 75) * 0.028 - currentSpeed * 0.018, 2.2, 3.75)
        : this.clamp(2.75 + (agility - 75) * 0.032 - currentSpeed * 0.047, 1.15, 3.65);
      diff = this.clamp(diff, -turnRate * dt, turnRate * dt);
      const steeredAngle = currentAngle + diff;
      const targetVx = Math.cos(steeredAngle) * desiredSpeed;
      const targetVy = Math.sin(steeredAngle) * desiredSpeed;
      let dvx = targetVx - (current.vx ?? 0);
      let dvy = targetVy - (current.vy ?? 0);
      const deltaV = Math.hypot(dvx, dvy);
      const maxDeltaV = maxAccel * dt;
      if (deltaV > maxDeltaV && deltaV > 0) {
        dvx *= maxDeltaV / deltaV;
        dvy *= maxDeltaV / deltaV;
      }
      let vx = (current.vx ?? 0) + dvx;
      let vy = (current.vy ?? 0) + dvy;
      const speed = Math.hypot(vx, vy);
      if (speed > maxSpeed) {
        vx *= maxSpeed / speed;
        vy *= maxSpeed / speed;
      }
      if (context === "stoppage") {
        vx *= 0.72;
        vy *= 0.72;
      }
      return { vx, vy };
    };

    for (const teamId of [this.homeId, this.awayId]) {
      const team = this.teams[teamId];
      const ids = [...state.onIce[teamId], ...(this.goalieOnIce(state, teamId) ? [team.goalie.id] : [])];
      ids.forEach((id, index) => {
        const player = id === team.goalie.id ? team.goalie : team.playerById[id];
        const current = state.positions[id] ?? this.defaultPositionForPlayer(state, teamId, id, index);
        const rawAnchor = this.playerRoleAnchor(state, teamId, player, index);
        const anchor = this.routeAnchorAroundNet(current, rawAnchor, player);
        const velocity = steerVelocity(current, anchor, player);
        let newX = current.x + velocity.vx * dt;
        let newY = current.y + velocity.vy * dt;

        const toAnchorX = anchor.x - current.x;
        const toAnchorY = anchor.y - current.y;
        const movedX = newX - current.x;
        const movedY = newY - current.y;
        if (movedX * toAnchorX + movedY * toAnchorY > toAnchorX * toAnchorX + toAnchorY * toAnchorY) {
          newX = anchor.x;
          newY = anchor.y;
        }

        const constrained = this.constrainPlayerPoint(current, { x: newX, y: newY }, player);
        proposals.set(id, {
          x: constrained.x,
          y: constrained.y,
          vx: velocity.vx,
          vy: velocity.vy
        });
        active.push({ id, teamId, player });
      });
    }

    this.separatePlayerProposals(state, proposals, active, dt);
    for (const { id } of active) state.positions[id] = proposals.get(id);

    const puckCarrier = this.getPlayerById(state.puckCarrierId);
    if (puckCarrier && state.positions[puckCarrier.id]) {
      const carrierPosition = state.positions[puckCarrier.id];
      const velocity = { vx: carrierPosition.vx ?? 0, vy: carrierPosition.vy ?? 0 };
      const speed = Math.hypot(velocity.vx, velocity.vy);
      const ux = speed > 0.3 ? velocity.vx / speed : this.attackDirection(puckCarrier.teamId, state.period);
      const uy = speed > 0.3 ? velocity.vy / speed : 0;
      const attachedPuck = {
        x: this.clamp(carrierPosition.x + ux * 1.25, 1, 199),
        y: this.clamp(carrierPosition.y + uy * 1.25, 1, 84)
      };
      // While the puck is attached to a carrier it cannot appear inside the
      // physical goal cage. Goals enter the net only during a shot flight.
      state.puck = this.constrainLivePuckPoint(state.puck, attachedPuck);
    }

    for (const id of Object.keys(state.positions)) {
      if (!proposals.has(id)) delete state.positions[id];
    }
  }

  incrementToi(state, seconds) {
    const counts = this.strengthCounts(state);
    for (const teamId of [this.homeId, this.awayId]) {
      const team = this.teams[teamId];
      const opponentId = this.opponent(teamId);
      const situation = counts[teamId] > counts[opponentId]
        ? "PP"
        : counts[teamId] < counts[opponentId]
          ? "SH"
          : state.period === 4
            ? "OT"
            : "EV";

      if (situation === "PP") state.powerPlayTime[teamId] += seconds;

      // Count controlled puck possession for the actual carrier, not merely
      // time on ice or team offensive-zone time. Called for each 0.1-second
      // live-clock step; loose pucks and shootouts earn no possession time.
      if (state.possessionTeam === teamId && state.puckCarrierId &&
          state.onIce[teamId].includes(state.puckCarrierId)) {
        const carrier = team.playerById[state.puckCarrierId];
        if (carrier) carrier.stats.puckPossessionTime += seconds;
      }

      for (const id of state.onIce[teamId]) {
        const player = team.playerById[id];
        if (!player) continue;
        player.stats.toi += seconds;
        player.stats.currentShift += seconds;
        player.stats.longestShift = Math.max(player.stats.longestShift, player.stats.currentShift);
        if (situation === "SH") player.stats.shToi += seconds;
        else if (situation === "OT") player.stats.otToi += seconds;
        else if (situation === "EV") player.stats.evToi += seconds;
        player.fatigue = this.clamp(
          player.fatigue + seconds * (0.00192 - (player.endurance - 70) * 0.000011),
          0,
          1
        );
      }

      for (const player of team.players) {
        if (!state.onIce[teamId].includes(player.id)) {
          player.fatigue = this.clamp(player.fatigue - seconds * 0.0028, 0, 1);
          player.stats.currentShift = 0;
        }
      }

      if (this.goalieOnIce(state, teamId)) {
        team.goalie.stats.toi += seconds;
        team.goalie.fatigue = this.clamp(
          team.goalie.fatigue + seconds * (0.00009 - (team.goalie.endurance - 70) * 0.00000055),
          0,
          1
        );
      } else {
        team.goalie.fatigue = this.clamp(team.goalie.fatigue - seconds * 0.0012, 0, 1);
      }
      state.shiftAge[teamId] += seconds;
    }

    // NHL-style time on attack: active possession while the puck is in the
    // possessing team's offensive zone. Clock is already known to be running.
    const possessionTeam = state.possessionTeam;
    if (possessionTeam && this.zoneForTeam(state.puck.x, possessionTeam, state.period) === "OZ") {
      state.timeOnAttack[possessionTeam] += seconds;
    }
  }

  decrementPenalties(state, seconds) {
    const expired = [];
    const before = state.period === 4 ? this.strengthCounts(state) : null;
    for (const penalty of state.activePenalties) {
      if (penalty.remaining <= 0) continue;
      penalty.remaining -= seconds;
      if (penalty.remaining <= 0) {
        penalty.remaining = 0;
        expired.push(penalty);
      }
    }
    if (expired.length) {
      state.activePenalties = state.activePenalties.filter((penalty) => penalty.remaining > 0);
      if (before) {
        // In OT the penalized club adds a skater when the penalty ends;
        // both teams keep any resulting extra skaters until a whistle.
        // With offsetting minors at 3v3, simply recalculate the net
        // manpower advantage instead.
        if (state.otCarryoverSkaters ||
            before[this.homeId] !== before[this.awayId]) {
          const after = { ...before };
          for (const penalty of expired) {
            if (penalty.affectsStrength) {
              after[penalty.teamId] = Math.min(5, after[penalty.teamId] + 1);
            }
          }
          state.otCarryoverSkaters = after;
        }
      }
      this.refreshUnits(state, false);
    }
    return expired;
  }

  advanceClock(state, requestedSeconds, context = "play", stopWhen = null) {
    if (state.period === "SO") return [];
    const totalSeconds = Math.min(Math.max(0, requestedSeconds), state.clock);
    if (totalSeconds <= 0) return [];

    const expired = [];
    let remaining = totalSeconds;
    while (remaining > 0.0001 && state.clock > 0) {
      const step = Math.min(0.1, remaining, state.clock);
      const enforceLiveEntry = context === "play" || context === "entry";
      const entryTeam = enforceLiveEntry ? state.possessionTeam : null;
      const entryDirection = entryTeam ? this.attackDirection(entryTeam, state.period) : 0;
      const entryLine = entryTeam ? this.attackingBlueLine(entryTeam, state.period) : 0;
      const puckWasBeforeEntryLine = entryTeam
        ? this.isBeforeLine(state.puck.x, entryLine, entryDirection, -0.05)
        : false;
      const entryOffenders = puckWasBeforeEntryLine
        ? state.onIce[entryTeam].filter((id) => {
            if (id === state.puckCarrierId) return false;
            const pos = state.positions[id];
            return pos && this.isBeyondLine(pos.x, entryLine, entryDirection, 0.35);
          })
        : [];
      this.incrementToi(state, step);
      const stepExpired = this.decrementPenalties(state, step);
      for (const penalty of stepExpired) {
        if (!expired.some((entry) => entry.id === penalty.id)) expired.push(penalty);
      }
      state.clock -= step;
      state.absoluteTime += step;
      this.updatePositions(state, step, context);

      // Controlled carries can cross the blue line during a multi-second
      // possession interval, before the next high-level event is selected.
      // Enforce offside at that actual sub-step instead of waiting for a later
      // pass/shot decision to notice the stale zone.
      const crossedEntryLine = entryTeam &&
        puckWasBeforeEntryLine &&
        this.isBeyondLine(state.puck.x, entryLine, entryDirection, -0.05);
      if (crossedEntryLine && entryOffenders.length) {
        this.whistleForOffside(state, entryTeam, entryOffenders);
        remaining = 0;
        break;
      }

      if (stopWhen && stopWhen()) break;
      remaining -= step;
    }

    for (const penalty of expired) {
      this.addEvent(
        state,
        "penalty-end",
        `${this.teams[penalty.teamId].name} return to full strength as the ${penalty.type.toLowerCase()} penalty expires.`,
        { teamId: penalty.teamId }
      );
    }

    return expired;
  }

  setMovementOverride(state, playerId, location, duration = 1) {
    if (!playerId || !location) return;
    state.movementOverrides ??= {};
    state.movementOverrides[playerId] = {
      x: this.clamp(location.x, 2.5, 197.5),
      y: this.clamp(location.y, 2.5, 82.5),
      expiresAt: state.absoluteTime + Math.max(0.05, duration)
    };
  }

  advancePuckFlight(state, from, to, requestedSeconds, context = "puck-flight") {
    if (state.period === "SO") {
      state.puck = { ...to };
      return [];
    }
    const totalSeconds = Math.min(Math.max(0, requestedSeconds), state.clock);
    if (totalSeconds <= 0) {
      state.puck = { ...to };
      return [];
    }

    state.possessionTeam = null;
    state.puckCarrierId = null;
    state.puck = { ...from };
    const expired = [];
    let elapsed = 0;
    let remaining = totalSeconds;
    while (remaining > 0.0001 && state.clock > 0) {
      const step = Math.min(0.1, remaining, state.clock);
      this.incrementToi(state, step);
      const stepExpired = this.decrementPenalties(state, step);
      for (const penalty of stepExpired) {
        if (!expired.some((entry) => entry.id === penalty.id)) expired.push(penalty);
      }
      state.clock -= step;
      state.absoluteTime += step;
      elapsed += step;
      this.updatePositions(state, step, context);
      const u = this.clamp(elapsed / totalSeconds, 0, 1);
      // Pucks do not ease in/out while passing; keep a nearly constant travel speed.
      state.puck = {
        x: from.x + (to.x - from.x) * u,
        y: from.y + (to.y - from.y) * u
      };
      remaining -= step;
    }
    state.puck = { ...to };

    for (const penalty of expired) {
      this.addEvent(
        state,
        "penalty-end",
        `${this.teams[penalty.teamId].name} return to full strength as the ${penalty.type.toLowerCase()} penalty expires.`,
        { teamId: penalty.teamId }
      );
    }
    return expired;
  }

  closestPointOnSegment(point, start, end) {
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const lengthSq = dx * dx + dy * dy;
    if (lengthSq <= 1e-6) return { x: start.x, y: start.y, u: 0, distance: Math.hypot(point.x - start.x, point.y - start.y) };
    const u = this.clamp(((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSq, 0, 1);
    const x = start.x + dx * u;
    const y = start.y + dy * u;
    return { x, y, u, distance: Math.hypot(point.x - x, point.y - y) };
  }

  segmentIntersectsRect(from, to, rect) {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    let t0 = 0;
    let t1 = 1;
    const checks = [
      [-dx, from.x - rect.minX],
      [dx, rect.maxX - from.x],
      [-dy, from.y - rect.minY],
      [dy, rect.maxY - from.y]
    ];
    for (const [p, q] of checks) {
      if (Math.abs(p) < 1e-9) {
        if (q < 0) return false;
        continue;
      }
      const r = q / p;
      if (p < 0) {
        if (r > t1) return false;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return false;
        if (r < t1) t1 = r;
      }
    }
    return t0 <= t1 && t1 >= 0 && t0 <= 1;
  }

  passIntersectsNet(from, to) {
    const halfWidth = 4.2;
    const depth = 4.4;
    const centerY = 42.5;
    const lowRect = {
      minX: AVHL_RINK.goalLines.low - depth,
      maxX: AVHL_RINK.goalLines.low + 0.7,
      minY: centerY - halfWidth,
      maxY: centerY + halfWidth
    };
    const highRect = {
      minX: AVHL_RINK.goalLines.high - 0.7,
      maxX: AVHL_RINK.goalLines.high + depth,
      minY: centerY - halfWidth,
      maxY: centerY + halfWidth
    };
    return this.segmentIntersectsRect(from, to, lowRect) || this.segmentIntersectsRect(from, to, highRect);
  }

  choosePassInterceptor(state, defendingTeamId, from, to) {
    const team = this.teams[defendingTeamId];
    const candidates = state.onIce[defendingTeamId]
      .map((id) => {
        const player = team.playerById[id];
        const position = state.positions[id];
        if (!player || !position) return null;
        const lane = this.closestPointOnSegment(position, from, to);
        const score = lane.distance - (player.defensiveAwareness - 80) * 0.045 - (player.stickChecking - 80) * 0.025;
        return { player, position, lane, score };
      })
      .filter(Boolean)
      .filter((entry) => entry.lane.u > 0.08 && entry.lane.u < 0.94 && entry.lane.distance <= 9.5)
      .sort((a, b) => a.score - b.score);
    return candidates[0] ?? null;
  }

  estimatePuckRecoveryTime(state, player, location) {
    const position = state.positions[player.id];
    if (!position) return 9;
    const dx = location.x - position.x;
    const dy = location.y - position.y;
    const distance = Math.max(0.2, Math.hypot(dx, dy));
    const ux = dx / distance;
    const uy = dy / distance;
    const toward = Math.max(0, (position.vx ?? 0) * ux + (position.vy ?? 0) * uy);
    const maxSpeed = (21.5 + (player.speed - 70) * 0.16) * (1 - player.fatigue * 0.1);
    const accel = (11.5 + (player.acceleration - 70) * 0.11) * (1 - player.fatigue * 0.14);
    const effectiveV = Math.min(maxSpeed, toward);
    const time = accel > 0.01
      ? (-effectiveV + Math.sqrt(Math.max(0, effectiveV * effectiveV + 2 * accel * distance))) / accel
      : distance / Math.max(1, maxSpeed);
    const awareness = player.position.includes("D") ? player.defensiveAwareness : player.offensiveAwareness;
    const handlingAdjustment = (84 - player.agility) * 0.0025 + (84 - player.balance) * 0.0018;
    return Math.max(0.12, time + this.clamp((84 - awareness) * 0.004 + handlingAdjustment, -0.06, 0.16));
  }

  resolveLoosePuck(state, location, attackingTeamId, reason = "loose puck") {
    location = this.constrainLivePuckPoint(state.puck, location);
    state.puck = { ...location };
    state.possessionTeam = null;
    state.puckCarrierId = null;

    // Track the SAME unresolved puck across possession steps. The closest
    // skater may be physically blocked by the net or other players; a new
    // pursuer is preferable to repeating an identical failed route forever.
    const maximumChaseSeconds = 12;
    const prior = state.loosePuckChase;
    const chase = prior && prior.period === state.period &&
      Math.hypot(prior.location.x - location.x, prior.location.y - location.y) < 0.5
      ? prior
      : { period: state.period, location: { ...location }, started: state.absoluteTime, failedIds: [], attempts: 0 };
    state.loosePuckChase = chase;
    const remainingBudget = () => Math.max(0, maximumChaseSeconds - (state.absoluteTime - chase.started));
    const whistle = () => {
      if (state.clock <= 0.0001) return null;
      state.assistQueue = [];
      state.loosePuckChase = null;
      for (const id of chase.failedIds) delete state.movementOverrides?.[id];
      const spots = AVHL_RINK.faceoffSpots;
      const high = location.x > AVHL_RINK.blueLines.high;
      const low = location.x < AVHL_RINK.blueLines.low;
      const left = location.y < AVHL_RINK.height / 2;
      const spot = high ? (left ? spots.highLeft : spots.highRight) :
        low ? (left ? spots.lowLeft : spots.lowRight) : spots.center;
      state.nextFaceoff = { ...spot, reason: "puck tied up" };
      state.lastContext = "stoppage";
      this.addEvent(state, "stoppage", "The loose puck becomes tied up in traffic. The officials whistle play dead.", {
        location: { ...location },
        details: { reason: "puck tied up", recoveryAttempts: chase.attempts, recoverySeconds: state.absoluteTime - chase.started }
      });
      return null;
    };
    if (remainingBudget() <= 0.0001 || chase.attempts >= 6) return whistle();

    // Normal safe-change rules still apply; after a stalled pursuit in a
    // safe area, overdue shifts can rotate instead of exhausting one unit.
    if (chase.attempts > 0) this.maybeChangeLines(state, true);

    const candidates = [];
    for (const teamId of [this.homeId, this.awayId]) {
      const team = this.teams[teamId];
      for (const id of state.onIce[teamId]) {
        const player = team.playerById[id];
        if (!player || !state.positions[id] || this.isInjured(state, id)) continue;
        const manpowerRecovery = this.teamSituation(state, teamId) === "PP" ? 0.958 : 1;
        const time = this.estimatePuckRecoveryTime(state, player, location) * manpowerRecovery + this.random.range(0, 0.11);
        candidates.push({ teamId, player, time });
      }
    }
    candidates.sort((a, b) => a.time - b.time);
    const pursuer = candidates.find((candidate) => !chase.failedIds.includes(candidate.player.id)) ??
      candidates[0];
    if (!pursuer) return whistle();
    chase.attempts += 1;

    // A puck is reachable at ANY physical substep, not only at the end of a
    // guessed ETA. A skating player could previously pass within stick reach
    // and then move away before the engine checked, losing a real pickup.
    // Allow whichever eligible player physically reaches it first; never
    // award possession through the net or teleport a player to the puck.
    const cages = this.goalCageRects(0);
    const clearReach = (position) => !cages.some(rect => this.segmentIntersectsRect(position, location, rect));
    let winner = null;
    let coveringGoalie = null;
    const checkPickup = () => {
      let closest = null;
      for (const teamId of [this.homeId, this.awayId]) {
        const team = this.teams[teamId];
        for (const id of state.onIce[teamId]) {
          const player = team.playerById[id], position = state.positions[id];
          if (!player || !position || this.isInjured(state, id)) continue;
          const distance = Math.hypot(position.x - location.x, position.y - location.y);
          if (distance <= 5.25 && (!closest || distance < closest.distance) && clearReach(position)) {
            closest = { teamId, player, distance, position: { ...position } };
          }
        }
      }
      if (closest) {
        winner = closest;
        return true;
      }
      // An unclaimed puck immediately in front of a goalie can be covered
      // legally. No fictional save or shot is credited for the loose puck.
      for (const teamId of [this.homeId, this.awayId]) {
        const goalie = this.teams[teamId].goalie, position = state.positions[goalie.id];
        const goalX = this.ownGoalX(teamId, state.period);
        const direction = this.attackDirection(teamId, state.period);
        const inFront = (location.x - goalX) * direction >= 0;
        if (this.goalieOnIce(state, teamId) && position && !this.isInjured(state, goalie.id) &&
            inFront && Math.hypot(location.x - goalX, location.y - 42.5) <= 9 &&
            Math.hypot(position.x - location.x, position.y - location.y) <= 3.5 && clearReach(position)) {
          coveringGoalie = goalie;
          return true;
        }
      }
      return false;
    };
    const pursuitStart = state.absoluteTime;
    const initialPosition = state.positions[pursuer.player.id];
    const initialDistance = Math.hypot(initialPosition.x - location.x, initialPosition.y - location.y);
    let chaseTime = Math.min(remainingBudget(), this.clamp(pursuer.time * 1.25, 0.18, 3.8));
    this.setMovementOverride(state, pursuer.player.id, location, chaseTime + 0.18);
    this.advanceClock(state, chaseTime, "loose-puck", checkPickup);
    let position = state.positions[pursuer.player.id];
    let remaining = position ? Math.hypot(position.x - location.x, position.y - location.y) : Infinity;
    // Give a genuinely approaching pursuer time to finish the recovery
    // instead of discarding momentum after a rigid ETA expires.
    if (!winner && !coveringGoalie && remaining < initialDistance - 1 && state.clock > 0.2 &&
        remainingBudget() > 0.0001 && state.onIce[pursuer.teamId].includes(pursuer.player.id)) {
      const extra = Math.min(remainingBudget(), this.clamp(remaining / 12 + 0.5, 0.35, 2.2));
      this.setMovementOverride(state, pursuer.player.id, location, extra + 0.16);
      this.advanceClock(state, extra, "loose-puck", checkPickup);
    }
    chaseTime = state.absoluteTime - pursuitStart;
    if (coveringGoalie) {
      delete state.movementOverrides?.[pursuer.player.id];
      state.assistQueue = [];
      state.loosePuckChase = null;
      state.nextFaceoff = { ...this.faceoffLocationForStoppage(state, coveringGoalie.teamId, location.y), reason: "loose puck covered" };
      this.addEvent(state, "stoppage", `${coveringGoalie.name} covers the loose puck for a whistle.`, {
        teamId: coveringGoalie.teamId, playerId: coveringGoalie.id, location: { ...location },
        details: { reason: "loose puck covered", recoverySeconds: state.absoluteTime - chase.started }
      });
      return null;
    }
    if (!winner) {
      state.puck = { ...location };
      chase.failedIds.push(pursuer.player.id);
      delete state.movementOverrides?.[pursuer.player.id];
      if (remainingBudget() <= 0.0001 || chase.attempts >= 6) return whistle();
      return null;
    }
    delete state.movementOverrides?.[pursuer.player.id];
    state.puck = { x: winner.position.x, y: winner.position.y };
    this.setPossession(state, winner.teamId, winner.player.id, winner.teamId !== attackingTeamId);
    state.lastContext = winner.teamId === attackingTeamId ? "recovery" : "turnover";
    this.addEvent(
      state,
      "recovery",
      `${winner.player.name} reaches the ${reason} and takes possession.`,
      {
        teamId: winner.teamId,
        playerId: winner.player.id,
        location: { ...state.puck },
        details: { reason, looseLocation: { ...location }, recoveryTime: chaseTime }
      }
    );
    return winner;
  }

  chooseTakeawayPlayer(state, defendingTeamId, carrierId, maxDistance = 10.5) {
    const carrierPos = state.positions[carrierId] ?? state.puck;
    const team = this.teams[defendingTeamId];
    const candidates = state.onIce[defendingTeamId]
      .map((id) => {
        const player = team.playerById[id];
        const pos = state.positions[id];
        if (!player || !pos) return null;
        const distance = Math.hypot(pos.x - carrierPos.x, pos.y - carrierPos.y);
        if (distance > maxDistance) return null;
        const score = player.stickChecking * 0.45 + player.defensiveAwareness * 0.35 + player.speed * 0.2 - distance * 2.2;
        return { player, distance, score };
      })
      .filter(Boolean)
      .sort((a, b) => b.score - a.score);
    return candidates[0] ?? null;
  }

  getPlayerById(playerId) {
    if (!playerId) return null;
    for (const team of Object.values(this.teams)) {
      if (team.playerById[playerId]) return team.playerById[playerId];
      const goalie = team.goalies.find((candidate) => candidate.id === playerId);
      if (goalie) return goalie;
    }
    return null;
  }

  shortName(player) {
    if (!player?.name) return "Unknown";
    const parts = player.name.trim().split(/\s+/);
    return `${parts[0][0]}. ${parts.slice(1).join(" ")}`;
  }

  setPossession(state, teamId, playerId, resetAssists = false) {
    if (this.isInjured(state, playerId)) {
      throw new Error("Simulation invariant: injured player cannot acquire puck possession.");
    }
    state.loosePuckChase = null;
    if (state.possessionTeam && state.possessionTeam !== teamId) {
      state.assistQueue = [];
    }
    if (resetAssists) state.assistQueue = [];
    state.possessionTeam = teamId;
    state.puckCarrierId = playerId;
    state.zone = this.zoneForTeam(state.puck.x, teamId, state.period);
  }

  addAssistCandidate(state, playerId) {
    if (!playerId || this.isInjured(state, playerId)) return;
    const player = this.getPlayerById(playerId);
    if (!player || player.teamId !== state.possessionTeam) return;
    state.assistQueue = state.assistQueue.filter((id) => id !== playerId);
    state.assistQueue.push(playerId);
    state.assistQueue = state.assistQueue.slice(-2);
  }

  chooseOnIcePlayer(state, teamId, weightFunction, filters = () => true) {
    const team = this.teams[teamId];
    const pool = state.onIce[teamId]
      .filter((id) => !this.isInjured(state, id))
      .map((id) => team.playerById[id])
      .filter(Boolean)
      .filter(filters);
    return this.random.weightedChoice(pool, weightFunction);
  }

  chooseCenter(state, teamId) {
    const team = this.teams[teamId];
    const onIce = state.onIce[teamId].map((id) => team.playerById[id]).filter(Boolean);
    const centers = onIce.filter((player) => player.position === "C");
    const pool = centers.length ? centers : onIce;
    return this.random.weightedChoice(pool, (player) => player.faceoffs + player.poise * 0.25);
  }

  positionPlayersForFaceoff(state, location, centers = {}) {
    const clampPoint = (point, goalie = false) => ({
      x: this.clamp(point.x, goalie ? 4 : 3, goalie ? 196 : 197),
      y: this.clamp(point.y, goalie ? 33 : 3, goalie ? 52 : 82),
      vx: 0,
      vy: 0
    });

    for (const teamId of [this.homeId, this.awayId]) {
      const team = this.teams[teamId];
      const direction = this.attackDirection(teamId, state.period);
      const center = centers[teamId];
      const skaters = state.onIce[teamId]
        .map((id) => team.playerById[id])
        .filter(Boolean);
      const forwards = skaters.filter((player) => !player.position.includes("D") && player.id !== center?.id);
      const defense = skaters.filter((player) => player.position.includes("D") && player.id !== center?.id);
      const behind = -direction;

      if (center) {
        state.positions[center.id] = clampPoint({ x: location.x + behind * 1.55, y: location.y });
      }

      const wingOffsets = [
        { x: behind * 3.2, y: -7.2 },
        { x: behind * 3.2, y: 7.2 },
        { x: behind * 7.2, y: 0 }
      ];
      forwards.forEach((player, index) => {
        const offset = wingOffsets[index] ?? { x: behind * (5 + index * 1.8), y: (index % 2 ? 1 : -1) * 9 };
        state.positions[player.id] = clampPoint({ x: location.x + offset.x, y: location.y + offset.y });
      });

      const defenseOffsets = [
        { x: behind * 13.5, y: -10.5 },
        { x: behind * 13.5, y: 10.5 },
        { x: behind * 17, y: 0 }
      ];
      defense.forEach((player, index) => {
        const offset = defenseOffsets[index] ?? { x: behind * (14 + index * 2), y: (index % 2 ? 1 : -1) * 12 };
        state.positions[player.id] = clampPoint({ x: location.x + offset.x, y: location.y + offset.y });
      });

      if (this.goalieOnIce(state, teamId)) {
        const goalieX = this.ownGoalX(teamId, state.period) + direction * 3;
        state.positions[team.goalie.id] = clampPoint({ x: goalieX, y: 42.5 }, true);
      } else {
        delete state.positions[team.goalie.id];
      }
    }
    state.puck = { ...location };
  }

  simulateFaceoff(state, location, reason = "stoppage") {
    // Correct any temporary 4v4 / 5v4 / 5v5 OT formation at the whistle,
    // before selecting the on-ice units for the faceoff.
    if (state.period === 4) state.otCarryoverSkaters = null;
    state.loosePuckChase = null;
    this.maybeChangeLines(state, true);
    this.refreshUnits(state, false);
    state.puck = { ...location };

    const homeCenter = this.chooseCenter(state, this.homeId);
    const awayCenter = this.chooseCenter(state, this.awayId);
    this.positionPlayersForFaceoff(state, location, { [this.homeId]: homeCenter, [this.awayId]: awayCenter });
    const homeScore =
      homeCenter.faceoffs * 0.68 +
      homeCenter.strength * 0.12 +
      homeCenter.balance * 0.1 +
      homeCenter.poise * 0.1 +
      this.random.normal(0, 8);
    const awayScore =
      awayCenter.faceoffs * 0.68 +
      awayCenter.strength * 0.12 +
      awayCenter.balance * 0.1 +
      awayCenter.poise * 0.1 +
      this.random.normal(0, 8);
    const winnerTeamId = homeScore >= awayScore ? this.homeId : this.awayId;
    const loserTeamId = this.opponent(winnerTeamId);
    const winner = winnerTeamId === this.homeId ? homeCenter : awayCenter;
    const loser = loserTeamId === this.homeId ? homeCenter : awayCenter;
    const margin = Math.abs(homeScore - awayScore);
    const outcome = margin > 10 ? "clean" : margin > 3 ? "tied-up" : "scramble";

    winner.stats.faceoffWins += 1;
    loser.stats.faceoffLosses += 1;
    state.faceoffs[winnerTeamId] += 1;

    let collector = winner;
    if (outcome !== "clean") {
      collector = this.chooseOnIcePlayer(
        state,
        winnerTeamId,
        (player) => player.offensiveAwareness + player.acceleration + player.balance,
        (player) => player.id !== winner.id
      ) ?? winner;
    }

    state.assistQueue = [];
    this.setPossession(state, winnerTeamId, collector.id, true);
    state.puck = { ...location };
    state.lastContext = "faceoff";
    this.addEvent(
      state,
      "faceoff",
      outcome === "clean"
        ? `${winner.name} wins the draw cleanly.`
        : outcome === "tied-up"
          ? `${winner.name} ties up ${loser.name}; ${collector.name} collects the puck.`
          : `${winner.name} comes out of a faceoff scramble with possession.`,
      {
        teamId: winnerTeamId,
        playerId: winner.id,
        secondaryPlayerId: collector.id,
        location,
        mapType: "faceoff",
        outcome,
        details: { reason }
      }
    );
    state.nextFaceoff = null;
  }

  faceoffLocationForStoppage(state, defendingTeamId, sideY = state.puck.y) {
    const attackDirection = this.attackDirection(this.opponent(defendingTeamId), state.period);
    const highEnd = attackDirection === 1;
    const leftSide = sideY < AVHL_RINK.height / 2;
    const spot = highEnd
      ? (leftSide ? AVHL_RINK.faceoffSpots.highLeft : AVHL_RINK.faceoffSpots.highRight)
      : (leftSide ? AVHL_RINK.faceoffSpots.lowLeft : AVHL_RINK.faceoffSpots.lowRight);
    return { ...spot };
  }

  choosePassRecipient(state, teamId, passer, purpose = "cycle", options = {}) {
    return this.chooseOnIcePlayer(
      state,
      teamId,
      (player) => {
        const position = state.positions[player.id];
        const passerPosition = state.positions[passer.id];
        const separation = position && passerPosition
          ? this.clamp(Math.hypot(position.x - passerPosition.x, position.y - passerPosition.y), 4, 45)
          : 18;
        const base =
          player.offensiveAwareness * 0.42 +
          player.puckControl * 0.25 +
          player.speed * 0.14 +
          player.handEye * (purpose === "one-timer" ? 0.18 : 0.06) +
          player.poise * 0.07 +
          separation * 0.8;
        // Passing lanes prefer genuinely skilled creators. The final pass into
        // shooting position prefers a forward while still permitting a strong
        // defenseman to step up, preserving the physical player coordinates.
        const finalPassBias = purpose === "one-timer"
          ? (player.position.includes("D") ? 0.68 : 1.28)
          : 1;
        return base * this.eliteCreationFactor(player) * finalPassBias;
      },
      (player) => {
        if (player.id === passer.id) return false;
        if ((options.excludeRecipientIds || []).includes(player.id)) return false;
        const position = state.positions[player.id];
        if (!position) return false;
        const puckZone = this.zoneForTeam(state.puck.x, teamId, state.period);
        if (["cycle", "one-timer"].includes(purpose) && puckZone === "OZ") {
          if (this.zoneForTeam(position.x, teamId, state.period) !== "OZ") return false;
          const passerPosition = state.positions[passer.id] ?? state.puck;
          if (this.passIntersectsNet(passerPosition, position)) return false;
        }
        return true;
      }
    );
  }

  simulatePass(state, teamId, purpose = "cycle", options = {}) {
    const team = this.teams[teamId];
    const passer = team.playerById[state.puckCarrierId] ?? this.chooseOnIcePlayer(
      state,
      teamId,
      (player) => player.puckControl + player.passing
    );
    if (!passer) return false;
    const recipient = this.choosePassRecipient(state, teamId, passer, purpose, options);
    if (!recipient) {
      state.unresolvedPlay = { kind: "pass", reason: "no eligible lane", purpose };
      return false;
    }

    // On an entry pass, an attacker who is already across while the puck is
    // still in the neutral zone creates a real offside rather than a replay fix.
    if (purpose === "entry") {
      const offenders = this.spatialOffsideOffenders(state, teamId);
      if (offenders.length) {
        this.whistleForOffside(state, teamId, offenders);
        return false;
      }
    }

    const from = { ...(state.positions[passer.id] ?? state.puck) };
    const recipientPosition = state.positions[recipient.id];
    if (!recipientPosition) return false;
    const to = { x: recipientPosition.x, y: recipientPosition.y };

    // A pass cannot phase through the back or side of either cage. If the
    // straight lane intersects the net body, the carrier keeps possession and
    // the offense has to work around it on a later action.
    if (this.passIntersectsNet(from, to)) {
      state.lastContext = "cycle";
      this.addEvent(
        state,
        "possession",
        `${passer.name} has no clean lane through the cage and keeps possession below the goal line.`,
        {
          teamId,
          playerId: passer.id,
          location: { ...from },
          details: { purpose, rejectedPassLane: true, passFrom: from, passTo: to, netCollision: true }
        }
      );
      return false;
    }

    // Do not let a pass called "cycle" or "one-timer" quietly become an
    // unpoliced zone entry because the puck moved during the preceding clock
    // interval. Any pass that carries the puck from outside the offensive zone
    // to a receiver inside it is an entry for offside purposes, regardless of
    // the semantic label chosen by the possession decision tree.
    const fromZone = this.zoneForTeam(from.x, teamId, state.period);
    const toZone = this.zoneForTeam(to.x, teamId, state.period);
    const crossesAttackingBlueLine = fromZone !== "OZ" && toZone === "OZ";
    if (crossesAttackingBlueLine) {
      const offenders = this.spatialOffsideOffenders(state, teamId);
      if (offenders.length) {
        this.whistleForOffside(state, teamId, offenders);
        return false;
      }
      purpose = "entry";
    }

    const defendingTeamId = this.opponent(teamId);
    const laneDefender = this.choosePassInterceptor(state, defendingTeamId, from, to);
    const pressure = this.localPressure(state, passer, defendingTeamId);
    state.passAttempts[teamId] += 1;

    const defenderSkill = laneDefender
      ? laneDefender.player.defensiveAwareness * 0.62 + laneDefender.player.stickChecking * 0.38
      : 80;
    const passerSkill =
      passer.passing * 0.54 +
      passer.puckControl * 0.20 +
      passer.poise * 0.15 +
      passer.offensiveAwareness * 0.11;
    const lanePenalty = laneDefender ? this.clamp((7 - laneDefender.lane.distance) * 0.018, 0, 0.10) : 0;
    const situation = this.teamSituation(state, teamId);
    const manpowerPassing = situation === "PP" ? 0.069 : situation === "PK" ? -0.035 : state.period === 4 ? 0.042 : 0;
    const successProbability = this.clamp(
      0.75 +
      (["cycle", "one-timer"].includes(purpose) ? 0.075 : 0) +
      (passerSkill - 82) * 0.009 -
      pressure * 0.17 -
      (defenderSkill - 82) * 0.0032 -
      passer.fatigue * 0.045 -
      lanePenalty +
      manpowerPassing,
      0.42,
      0.965
    );

    const distance = Math.hypot(to.x - from.x, to.y - from.y);
    const passSpeed = this.clamp(52 + (passer.passing - 75) * 0.75 + (purpose === "one-timer" ? 9 : 0), 46, 78);
    const fullFlight = this.clamp(distance / passSpeed, 0.12, 0.62);

    if (!options.forceComplete && !this.random.chance(this.formProbability(state,passer,recipient,successProbability))) {
      passer.stats.giveaways += 1;
      const canIntercept = laneDefender && laneDefender.lane.distance <= 6.5;
      const interception = canIntercept && this.random.chance(
        this.clamp(
          0.52 +
          (laneDefender.player.defensiveAwareness - 80) * 0.008 +
          (laneDefender.player.stickChecking - 80) * 0.007 +
          (laneDefender.player.handEye - 80) * 0.003 +
          (6.5 - laneDefender.lane.distance) * 0.05,
          0.36,
          0.91
        )
      );

      if (interception) {
        const point = { x: laneDefender.lane.x, y: laneDefender.lane.y };
        const flightSeconds = Math.max(0.1, fullFlight * laneDefender.lane.u);
        this.setMovementOverride(state, laneDefender.player.id, point, flightSeconds + 0.22);
        this.advancePuckFlight(state, from, point, flightSeconds, "pass");
        laneDefender.player.stats.takeaways += 1;
        const defenderPos = state.positions[laneDefender.player.id] ?? point;
        state.puck = { x: defenderPos.x, y: defenderPos.y };
        this.setPossession(state, defendingTeamId, laneDefender.player.id, true);
        state.lastContext = "turnover";
        this.addEvent(
          state,
          "turnover",
          `${laneDefender.player.name} steps into ${passer.name}'s passing lane and intercepts the puck.`,
          {
            teamId: defendingTeamId,
            playerId: laneDefender.player.id,
            secondaryPlayerId: passer.id,
            location: { ...state.puck },
            details: { passFrom: from, passTo: to, interceptionPoint: point, purpose }
          }
        );
        return false;
      }

      const missAngle = this.random.range(0, Math.PI * 2);
      const missDistance = this.random.range(4, 10);
      let loose = {
        x: this.clamp(to.x + Math.cos(missAngle) * missDistance, 2.5, 197.5),
        y: this.clamp(to.y + Math.sin(missAngle) * missDistance, 2.5, 82.5)
      };
      if (this.passIntersectsNet(from, loose)) {
        // A missed feed near the cage goes wide of the netting rather than
        // travelling through it. Preserve the end of the rink but push the
        // loose puck outside the cage's lateral footprint.
        const side = loose.y < 42.5 ? -1 : 1;
        loose = { x: loose.x, y: this.clamp(42.5 + side * 8.5, 2.5, 82.5) };
      }
      this.advancePuckFlight(state, from, loose, fullFlight, "pass");
      this.addEvent(
        state,
        "pass-miss",
        `${passer.name}'s pass misses ${recipient.name} and stays loose.`,
        {
          teamId,
          playerId: passer.id,
          secondaryPlayerId: recipient.id,
          location: { ...loose },
          details: { purpose, passFrom: from, passTo: to, looseLocation: loose }
        }
      );
      this.resolveLoosePuck(state, loose, teamId, "missed pass");
      return false;
    }

    // Credit the passer before the puck goes into flight. advancePuckFlight()
    // intentionally clears possession while the puck is loose, so adding the
    // assist candidate after the flight silently rejected every completed pass.
    this.addAssistCandidate(state, passer.id);
    this.advancePuckFlight(state, from, to, fullFlight, "pass");
    state.passCompletions[teamId] += 1;
    this.setPossession(state, teamId, recipient.id, false);
    const pickup = state.positions[recipient.id] ?? to;
    state.puck = { x: pickup.x, y: pickup.y };
    state.lastContext = purpose;
    this.addEvent(
      state,
      "pass",
      purpose === "entry"
        ? `${passer.name} connects with ${recipient.name} across the blue line.`
        : purpose === "one-timer"
          ? `${passer.name} slides the puck into ${recipient.name}'s shooting lane.`
          : `${passer.name} moves the puck to ${recipient.name}.`,
      {
        teamId,
        playerId: passer.id,
        secondaryPlayerId: recipient.id,
        location: { ...state.puck },
        details: { purpose, passFrom: from, passTo: to, flightSeconds: fullFlight }
      }
    );
    return true;
  }

  prepareScoringChance(state, teamId, baseContext = "cycle") {
    const assistRoll = this.random.next();
    const plannedAssistCount = assistRoll < 0.06 ? 0 : assistRoll < 0.22 ? 1 : 2;
    const setupAssistIds = [];

    for (let passIndex = 0; passIndex < plannedAssistCount; passIndex += 1) {
      if (passIndex > 0 && state.clock > 1.2) {
        this.advanceClock(state, this.random.range(0.45, 0.95), "play");
        if (state.clock <= 0 || state.nextFaceoff || state.possessionTeam !== teamId) return null;
      }

      let completed = false;
      // Net geometry or a transient lane/offside constraint can reject a
      // specific recipient even when this scoring sequence calls for a pass.
      // Retry a few legal recipients; the pass itself remains a real spatial
      // event and is what the replay later shows as the assist.
      for (let attempt = 0; attempt < 4 && !completed; attempt += 1) {
        const passerId = state.puckCarrierId;
        completed = this.simulatePass(
          state,
          teamId,
          passIndex === plannedAssistCount - 1 ? "one-timer" : "cycle",
          {
            forceComplete: true,
            excludeRecipientIds: [...setupAssistIds]
          }
        ) === true;
        if (completed) {
          if (passerId && !setupAssistIds.includes(passerId)) setupAssistIds.push(passerId);
          break;
        }
        if (state.nextFaceoff || state.possessionTeam !== teamId) return null;
      }
      if (!completed) return null;
    }

    const oneTimerSetup = setupAssistIds.length > 0 && this.random.chance(0.34);
    if (oneTimerSetup && state.clock > 0.8) {
      this.advanceClock(state, this.random.range(0.4, 0.9), "shot");
      if (state.clock <= 0 || state.nextFaceoff || state.possessionTeam !== teamId) return null;
    }

    return {
      context: oneTimerSetup ? "one-timer" : baseContext,
      plannedAssistCount,
      forcedAssistIds: setupAssistIds.slice().reverse()
    };
  }

  localPressure(state, player, defendingTeamId) {
    const playerPosition = state.positions[player.id] ?? state.puck;
    const defenders = state.onIce[defendingTeamId]
      .map((id) => this.teams[defendingTeamId].playerById[id])
      .filter(Boolean);
    let pressure = 0;
    for (const defender of defenders) {
      const defenderPosition = state.positions[defender.id];
      if (!defenderPosition) continue;
      const distance = Math.hypot(
        defenderPosition.x - playerPosition.x,
        defenderPosition.y - playerPosition.y
      );
      if (distance < 6) pressure += 0.48;
      else if (distance < 11) pressure += 0.26;
      else if (distance < 17) pressure += 0.1;
    }
    return this.clamp(pressure, 0, 1);
  }

  movePuckTowardZone(state, teamId, targetZone, carrier) {
    const direction = this.attackDirection(teamId, state.period);
    const current = state.positions[carrier.id] ?? state.puck;
    let targetX = current.x;
    if (targetZone === "OZ") targetX = direction === 1 ? this.random.range(132, 154) : this.random.range(46, 68);
    if (targetZone === "NZ") targetX = this.random.range(82, 118);
    if (targetZone === "DZ") targetX = direction === 1 ? this.random.range(35, 68) : this.random.range(132, 165);
    const targetY = this.clamp(current.y + this.random.normal(0, 7), 7, 78);
    const target = { x: targetX, y: targetY };
    const distance = Math.hypot(target.x - current.x, target.y - current.y);
    const carrySpeed = this.clamp(17 + (carrier.speed - 78) * 0.12, 14, 22.5);
    const travelTime = this.clamp(distance / carrySpeed, 0.28, 1.65);
    this.setMovementOverride(state, carrier.id, target, travelTime + 0.15);
    this.advanceClock(state, travelTime, targetZone === "OZ" ? "entry" : "carry");
    if (state.nextFaceoff) return { target, travelTime, stopped: true };
    const arrived = state.positions[carrier.id] ?? target;
    state.puck = { x: arrived.x, y: arrived.y };
    state.zone = this.zoneForTeam(state.puck.x, teamId, state.period);
    return { target, travelTime };
  }

  simulateZoneEntry(state, teamId, dumpIn = false) {
    const team = this.teams[teamId];
    const carrier = team.playerById[state.puckCarrierId] ?? this.chooseOnIcePlayer(
      state,
      teamId,
      (player) => player.speed + player.puckControl + player.offensiveAwareness
    );
    const defendingTeamId = this.opponent(teamId);
    const defender = this.chooseOnIcePlayer(
      state,
      defendingTeamId,
      (player) => player.defensiveAwareness + player.stickChecking + player.speed
    );

    if (dumpIn) {
      const direction = this.attackDirection(teamId, state.period);
      const blueLine = this.attackingBlueLine(teamId, state.period);
      // Dump-ins still require the puck to enter before attacking skaters who are already across.
      const offenders = this.spatialOffsideOffenders(state, teamId);
      if (offenders.length) return this.whistleForOffside(state, teamId, offenders);

      const from = { ...(state.positions[carrier.id] ?? state.puck) };
      const destination = {
        x: direction === 1 ? this.random.range(176, 194) : this.random.range(6, 24),
        y: this.random.chance(0.5) ? this.random.range(5, 19) : this.random.range(66, 80)
      };
      const dumpDistance = Math.hypot(destination.x - from.x, destination.y - from.y);
      const flightSeconds = this.clamp(dumpDistance / 72, 0.28, 1.05);
      this.advancePuckFlight(state, from, destination, flightSeconds, "dump-in");
      this.addEvent(
        state,
        "dump-in",
        `${carrier.name} sends the puck deep and both teams race to retrieve it.`,
        {
          teamId,
          playerId: carrier.id,
          location: { ...destination },
          details: { blueLineX: blueLine, spatialEntry: true, from, destination, flightSeconds }
        }
      );
      const winner = this.resolveLoosePuck(state, destination, teamId, "dump-in");
      state.lastContext = winner?.teamId === teamId ? "forecheck" : "retrieval";
      return;
    }

    // True spatial offside check: the puck must be first across the attacking blue line.
    const offenders = this.spatialOffsideOffenders(state, teamId);
    if (offenders.length) return this.whistleForOffside(state, teamId, offenders);

    const carrierEntrySkill =
      carrier.speed * 0.22 + carrier.acceleration * 0.14 + carrier.agility * 0.12 +
      carrier.puckControl * 0.22 + carrier.deking * 0.19 + carrier.offensiveAwareness * 0.11;
    const defenderEntrySkill =
      defender.speed * 0.14 + defender.acceleration * 0.10 + defender.agility * 0.10 +
      defender.stickChecking * 0.24 + defender.defensiveAwareness * 0.25 +
      defender.bodyChecking * 0.11 + defender.balance * 0.06;
    const situation = this.teamSituation(state, teamId);
    const strengthAdjustment = situation === "PP" ? 0.07 : situation === "PK" ? -0.10 : state.period === 4 ? 0.045 : 0;
    const eliteEntryAdjustment = this.clamp((this.eliteCreationFactor(carrier) - 1) * 0.018, -0.014, 0.045);
    const entryProbability = this.clamp(
      0.58 + (carrierEntrySkill - defenderEntrySkill) * 0.012 - carrier.fatigue * 0.055 + defender.fatigue * 0.035 +
        strengthAdjustment + eliteEntryAdjustment,
      0.25,
      0.91
    );

    if (this.random.chance(entryProbability)) {
      const movement = this.movePuckTowardZone(state, teamId, "OZ", carrier);
      if (movement.stopped || state.nextFaceoff) return true;
      const breakaway = this.isBreakawayState(state, teamId, carrier.id);
      state.lastContext = breakaway ? "breakaway" : this.random.chance(state.period === 4 ? 0.56 : 0.3) ? "rush" : "entry";
      this.addEvent(
        state,
        "entry",
        breakaway
          ? `${carrier.name} gets in behind the defense with control.`
          : `${carrier.name} gains the offensive zone with control.`,
        {
          teamId,
          playerId: carrier.id,
          location: { ...state.puck },
          details: { spatialEntry: true, breakaway, blueLineX: this.attackingBlueLine(teamId, state.period) }
        }
      );
      if (state.clock > 2 && this.random.chance(breakaway ? 0.72 : state.lastContext === "rush" ? 0.42 : 0.24)) {
        this.advanceClock(state, this.random.range(breakaway ? 0.75 : 1.2, breakaway ? 1.6 : 2.8), "shot");
        if (state.clock <= 0 || state.nextFaceoff || state.possessionTeam !== teamId) return true;
        const scoringSetup = this.prepareScoringChance(state, teamId, state.lastContext);
        if (scoringSetup) this.simulateShot(state, teamId, scoringSetup);
      }
      return;
    }

    defender.stats.takeaways += 1;
    carrier.stats.giveaways += 1;
    this.setPossession(state, defendingTeamId, defender.id, true);
    const position = state.positions[defender.id];
    if (position) state.puck = { x: position.x, y: position.y };
    state.lastContext = "turnover";
    this.addEvent(
      state,
      "turnover",
      `${defender.name} stands up ${carrier.name} at the blue line and takes the puck away.`,
      {
        teamId: defendingTeamId,
        playerId: defender.id,
        secondaryPlayerId: carrier.id,
        location: { ...state.puck }
      }
    );
  }

  simulateBreakout(state, teamId) {
    const team = this.teams[teamId];
    const carrier = team.playerById[state.puckCarrierId] ?? this.chooseOnIcePlayer(
      state,
      teamId,
      (player) => player.passing + player.puckControl + player.defensiveAwareness
    );
    const pressure = this.localPressure(state, carrier, this.opponent(teamId));
    const breakoutSkill =
      carrier.passing * 0.32 + carrier.puckControl * 0.24 + carrier.poise * 0.16 +
      carrier.defensiveAwareness * 0.12 + carrier.agility * 0.08 + carrier.acceleration * 0.08;
    const success = this.random.chance(
      this.clamp(
        0.71 + (breakoutSkill - 82) * 0.011 - pressure * 0.21 - carrier.fatigue * 0.05 +
        (this.teamSituation(state, teamId) === "PP" ? 0.055 : 0),
        0.4,
        0.94
      )
    );

    if (success) {
      this.movePuckTowardZone(state, teamId, "NZ", carrier);
      state.lastContext = "breakout";
      this.addEvent(
        state,
        "breakout",
        `${carrier.name} carries the puck out through the neutral zone.`,
        { teamId, playerId: carrier.id, location: { ...state.puck } }
      );
    } else {
      const opponentId = this.opponent(teamId);
      const forechecker = this.chooseOnIcePlayer(
        state,
        opponentId,
        (player) => player.aggressiveness + player.speed + player.stickChecking
      );
      carrier.stats.giveaways += 1;
      forechecker.stats.takeaways += 1;
      this.setPossession(state, opponentId, forechecker.id, true);
      const position = state.positions[forechecker.id];
      if (position) state.puck = { x: position.x, y: position.y };
      state.lastContext = "forecheck-turnover";
      this.addEvent(
        state,
        "turnover",
        `${forechecker.name} forces a turnover on the forecheck.`,
        {
          teamId: opponentId,
          playerId: forechecker.id,
          secondaryPlayerId: carrier.id,
          location: { ...state.puck }
        }
      );
    }
  }

  chooseShotRegion(state, shooter, context) {
    const weights = {
      crease: 0.06,
      "low slot": 0.18,
      "high slot": 0.21,
      "left circle": 0.17,
      "right circle": 0.17,
      point: 0.17,
      "goal line": 0.03,
      "behind net": 0.01
    };

    if (shooter.position.includes("D")) {
      weights.point += 0.42;
      weights["high slot"] -= 0.08;
      weights["low slot"] -= 0.08;
      weights.crease = 0.01;
    }
    if (context === "rebound") {
      weights.crease += 0.35;
      weights["low slot"] += 0.25;
      weights.point = 0.01;
    }
    if (context === "rush" || context === "breakaway") {
      weights["low slot"] += 0.24;
      weights["high slot"] += 0.12;
      weights.point = 0.03;
    }
    if (context === "cycle") {
      weights["left circle"] += 0.08;
      weights["right circle"] += 0.08;
      weights["goal line"] += 0.04;
    }

    const entries = Object.entries(weights).filter(([, weight]) => weight > 0);
    return this.random.weightedChoice(entries, ([, weight]) => weight)[0];
  }

  coordinateForRegion(teamId, period, region) {
    const positive = this.attackDirection(teamId, period) === 1;
    const samplePositive = () => {
      switch (region) {
        case "crease":
          return { x: this.random.range(184, 190), y: this.random.range(34, 51) };
        case "low slot":
          return { x: this.random.range(168, 184), y: this.random.range(25, 60) };
        case "high slot":
          return { x: this.random.range(149, 168), y: this.random.range(27, 58) };
        case "left circle":
          return { x: this.random.range(151, 174), y: this.random.range(9, 29) };
        case "right circle":
          return { x: this.random.range(151, 174), y: this.random.range(56, 76) };
        case "point":
          return { x: this.random.range(128, 150), y: this.random.range(12, 73) };
        case "goal line":
          return {
            x: this.random.range(180, 191),
            y: this.random.chance(0.5) ? this.random.range(6, 23) : this.random.range(62, 79)
          };
        case "behind net":
          return { x: this.random.range(192, 198), y: this.random.range(19, 66) };
        default:
          return { x: this.random.range(150, 180), y: this.random.range(15, 70) };
      }
    };
    const point = samplePositive();
    return positive ? point : { x: 200 - point.x, y: 85 - point.y };
  }

  regionFromCoordinate(teamId, period, location) {
    const positive = this.attackDirection(teamId, period) === 1;
    const x = positive ? location.x : 200 - location.x;
    const y = positive ? location.y : 85 - location.y;
    if (x > 189) return "behind net";
    if (x >= 184 && x <= 189 && y >= 33 && y <= 52) return "crease";
    if (x >= 168 && x < 184 && y >= 24 && y <= 61) return "low slot";
    if (x >= 149 && x < 168 && y >= 26 && y <= 59) return "high slot";
    if (x >= 150 && x < 178 && y < 32) return "left circle";
    if (x >= 150 && x < 178 && y > 53) return "right circle";
    if (x >= 127 && x < 151) return "point";
    if (x >= 180 && (y < 33 || y > 52)) return "goal line";
    return "outside";
  }

  chooseShotTechnique(shooter, region, context, state = null) {
    const choices = [];
    const add = (name, weight) => choices.push({ name, weight });
    const validContext = state ? this.validateShotContext(state, shooter.teamId, shooter, context) : context;
    const recentSetupPass = state
      ? this.recentEvent((event) => event.type === "pass" && event.teamId === shooter.teamId && event.secondaryPlayerId === shooter.id, 1.65, state)
      : null;
    const recentSave = state
      ? this.recentEvent((event) => event.type === "shot" && event.outcome === "save" && event.teamId === shooter.teamId && event.details?.reboundLocation, 2.2, state)
      : null;

    if (region === "behind net") {
      // Context labels never override physical shot geometry. Even a rush that
      // carries beyond the goal line must come around a post.
      add("wraparound", 6.0);
    } else if (validContext === "rebound" && recentSave) {
      add("rebound wrist shot", 3.5);
      add("jam attempt", region === "crease" ? 2.4 : 1.1);
      add("backhand", 1.6);
      add("snap shot", 1.1);
    } else if (validContext === "breakaway") {
      add("wrist shot", 2.2);
      add("backhand", 1.5);
      add("deke", 2.3 + (shooter.deking - 80) * 0.05);
    } else if (region === "point") {
      add("slap shot", 3.5 + (shooter.slapShotPower - 80) * 0.04);
      add("wrist shot", 1.5);
      if (validContext === "one-timer" && recentSetupPass) add("one-timer", 4.2);
    } else if (region === "crease") {
      add("jam attempt", 3.3);
      add("backhand", 1.8);
      add("wrist shot", 1.1);
      if (recentSave) add("tip", 0.7 + (shooter.handEye - 80) * 0.025);
    } else if (region === "goal line") {
      add("wraparound", 2.6);
      add("wrist shot", 1.35);
      add("backhand", 0.7);
    } else {
      add("wrist shot", 3.2 + (shooter.wristShotAccuracy - 80) * 0.03);
      add("snap shot", 2.8);
      add("slap shot", 1.05 + (shooter.slapShotPower - 80) * 0.02);
      add("backhand", 0.75);
      if (validContext === "one-timer" && recentSetupPass) add("one-timer", 4.6);
    }

    return this.random.weightedChoice(choices, (choice) => choice.weight).name;
  }

  shotAccuracyRating(shooter, technique) {
    if (technique.includes("slap")) return shooter.slapShotAccuracy;
    if (technique.includes("tip") || technique.includes("jam")) return shooter.handEye;
    if (technique.includes("deke")) return (shooter.deking + shooter.puckControl) / 2;
    return shooter.wristShotAccuracy;
  }

  shotPowerRating(shooter, technique) {
    if (technique.includes("slap") || technique.includes("one-timer")) return shooter.slapShotPower;
    if (technique.includes("tip") || technique.includes("jam")) return shooter.strength;
    return shooter.wristShotPower;
  }

  placePlayersForShot(state, teamId, shooter, origin) {
    // V5.1: never move players during zero clock time just to stage a shot.
    // The shot is taken from the factual live position already reached by the
    // simulation. This avoids same-timestamp spatial jumps in goal replays.
    const current = state.positions[shooter.id] ?? { x: origin.x, y: origin.y, vx: 0, vy: 0 };
    state.positions[shooter.id] = { ...current, x: origin.x, y: origin.y };
    state.puck = { ...origin };
    state.puckCarrierId = shooter.id;
  }

  chooseBlocker(state, defendingTeamId, shotOrigin, attackingGoal) {
    const defenders = state.onIce[defendingTeamId]
      .map((id) => this.teams[defendingTeamId].playerById[id])
      .filter(Boolean);
    const lineLength = Math.hypot(attackingGoal.x - shotOrigin.x, attackingGoal.y - shotOrigin.y) || 1;

    return this.random.weightedChoice(defenders, (player) => {
      const position = state.positions[player.id];
      if (!position) return 0.1;
      const cross = Math.abs(
        (attackingGoal.y - shotOrigin.y) * position.x -
        (attackingGoal.x - shotOrigin.x) * position.y +
        attackingGoal.x * shotOrigin.y -
        attackingGoal.y * shotOrigin.x
      ) / lineLength;
      const laneWeight = this.clamp(18 - cross, 0.1, 18);
      return laneWeight * (player.shotBlocking + player.defensiveAwareness) * 0.01;
    });
  }

  targetOpenness(state, shooter, goalie, origin) {
    const goaliePosition = state.positions[goalie.id] ?? {
      x: this.ownGoalX(goalie.teamId, state.period),
      y: 42.5,
      vx: 0,
      vy: 0
    };
    const lateral = this.clamp((goaliePosition.y - 42.5) / 10, -1, 1);
    const moving = this.clamp(goaliePosition.vy / 3, -1, 1);
    const shooterBelowCenter = origin.y > 42.5;
    const base = {
      "glove high": 0.45,
      "glove low": 0.45,
      "stick high": 0.45,
      "stick low": 0.45,
      "five-hole": 0.28
    };

    const gloveSideSign = shooterBelowCenter ? -1 : 1;
    base["glove high"] += (-lateral * gloveSideSign + -moving * gloveSideSign) * 0.16;
    base["glove low"] += (-lateral * gloveSideSign) * 0.12;
    base["stick high"] += (lateral * gloveSideSign + moving * gloveSideSign) * 0.16;
    base["stick low"] += (lateral * gloveSideSign) * 0.12;
    base["five-hole"] += Math.abs(moving) * 0.2 + Math.abs(lateral) * 0.08;

    const pressure = this.localPressure(state, shooter, goalie.teamId);
    const visionAdvantage = (shooter.offensiveAwareness - goalie.vision) * 0.003;
    for (const target of Object.keys(base)) {
      base[target] = this.clamp(base[target] + visionAdvantage - pressure * 0.04 + this.random.normal(0, 0.03), 0.08, 0.88);
    }
    return base;
  }

  chooseIntendedAndActualTarget(state, shooter, goalie, origin, technique, pressure) {
    const openness = this.targetOpenness(state, shooter, goalie, origin);
    const targets = Object.keys(openness);
    const region = this.regionFromCoordinate(shooter.teamId, state.period, origin);
    const hasTimeToAim = pressure < 0.58 && !["point", "behind net"].includes(region) && !technique.includes("tip");
    let intended = null;

    if (hasTimeToAim) {
      const intelligence = this.clamp(
        (shooter.offensiveAwareness * 0.58 + shooter.poise * 0.42 - 70) / 28,
        0.1,
        1
      );
      intended = this.random.weightedChoice(targets, (target) =>
        0.25 + openness[target] * (0.8 + intelligence * 2.2)
      );
    }

    const accuracy = this.shotAccuracyRating(shooter, technique);
    const execution = this.clamp(
      0.48 +
      (accuracy - 75) * 0.018 +
      (shooter.poise - 80) * 0.006 -
      pressure * 0.24 -
      shooter.fatigue * 0.12,
      0.22,
      0.92
    );

    let actual = intended ?? this.random.choice(targets);
    if (!this.random.chance(execution)) {
      const targetFamilies = {
        "glove high": ["glove low", "five-hole", "stick high"],
        "glove low": ["glove high", "five-hole", "stick low"],
        "stick high": ["stick low", "five-hole", "glove high"],
        "stick low": ["stick high", "five-hole", "glove low"],
        "five-hole": ["glove low", "stick low", "glove high", "stick high"]
      };
      actual = this.random.choice(targetFamilies[actual]);
    }

    return { intended, actual, openness, execution };
  }

  goalieAttributeForTarget(goalie, target) {
    const map = {
      "glove high": goalie.gloveHigh,
      "glove low": goalie.gloveLow,
      "stick high": goalie.stickHigh,
      "stick low": goalie.stickLow,
      "five-hole": goalie.fiveHole
    };
    return map[target] ?? goalie.overall;
  }

  baseGoalProbability(region, context, technique) {
    const regionBase = {
      crease: 0.18,
      "low slot": 0.137,
      "high slot": 0.08,
      "left circle": 0.061,
      "right circle": 0.061,
      point: 0.03,
      "goal line": 0.036,
      "behind net": 0.017,
      outside: 0.023
    };
    let probability = regionBase[region] ?? 0.05;
    if (context === "rebound") probability += 0.07;
    if (context === "breakaway") probability = Math.max(probability, 0.19);
    if (context === "rush") probability += 0.025;
    if (context === "forecheck-turnover") probability += 0.03;
    if (technique.includes("one-timer")) probability += 0.025;
    if (technique.includes("tip")) probability += 0.035;
    if (technique.includes("wraparound")) probability += 0.01;
    if (technique.includes("jam")) probability += 0.018;
    return probability;
  }

  formProbability(state, a, b, probability, shot=false) {
    if (!a.formSnapshot || !b.formSnapshot || state.period > 3 ||
      Object.values(state.onIce).some(ids=>ids.length!==5) ||
      !this.goalieOnIce(state,a.teamId) || !this.goalieOnIce(state,this.opponent(a.teamId))) return probability;
    const effect=(player,other,goalie=false)=>{
      const [v,n]=player.formSnapshot.pairs[other.avhlId] || [0,0];
      const limit=goalie ? .005 : n>=100 ? .05 : n>=50 ? .03 : n>=25 ? .02 : n>=10 ? .01 : .005;
      return v/100*(v<0 ? .5 : 1)*limit;
    };
    let delta=(a.formSnapshot.m-70+(shot ? 70-b.formSnapshot.m : b.formSnapshot.m-70))*.0003;
    if (shot) {
      for (const id of state.onIce[b.teamId]) delta-=effect(b,this.teams[b.teamId].playerById[id],true)/2;
    } else delta+=effect(a,b);
    return Math.min(.99,probability*(1+this.clamp(delta,-.04,.055)));
  }

  calculateGoalProbability(state, shooter, goalie, shot) {
    const targetRating = this.goalieAttributeForTarget(goalie, shot.actualTarget);
    let shooterSkill =
      this.shotAccuracyRating(shooter, shot.technique) * 0.42 +
      this.shotPowerRating(shooter, shot.technique) * 0.17 +
      shooter.offensiveAwareness * 0.20 +
      shooter.poise * 0.16 +
      shooter.handEye * 0.05;

    if (shot.technique.includes("deke")) {
      shooterSkill = shooter.deking * 0.38 + shooter.puckControl * 0.27 + shooter.poise * 0.18 + shooter.wristShotAccuracy * 0.10 + shooter.handEye * 0.07;
    } else if (shot.technique.includes("tip") || shot.technique.includes("jam")) {
      shooterSkill = shooter.handEye * 0.38 + shooter.strength * 0.18 + shooter.puckControl * 0.14 + shooter.offensiveAwareness * 0.18 + shooter.poise * 0.12;
    } else if (shot.technique.includes("one-timer")) {
      shooterSkill += (shooter.handEye - 80) * 0.12;
    }

    let goalieSkill =
      targetRating * 0.38 +
      goalie.angles * 0.20 +
      goalie.vision * (shot.screened ? 0.19 : 0.08) +
      goalie.poise * 0.11 +
      goalie.agility * 0.08 +
      goalie.recover * (shot.context === "rebound" ? 0.17 : 0.04);

    if (shot.context === "breakaway" || shot.technique.includes("deke")) {
      const breakawayDefense =
        goalie.breakaway * 0.52 + goalie.pokeCheck * 0.23 + goalie.agility * 0.10 +
        goalie.speed * 0.07 + goalie.poise * 0.05 + goalie.aggressiveness * 0.03;
      goalieSkill = goalieSkill * 0.55 + breakawayDefense * 0.45;
    }

    const openness = shot.openness[shot.actualTarget] ?? 0.4;
    const situation = this.teamSituation(state, shooter.teamId);
    const specialTeams = situation === "PP" ? 0.034 : situation === "PK" ? -0.009 : state.period === 4 ? 0.021 : 0;
    const pressurePenalty = shot.pressure * 0.018;
    const screenBonus = shot.screened ? 0.022 : 0;
    const fatigueAdjustment = (goalie.fatigue - shooter.fatigue) * 0.016;
    const base = this.baseGoalProbability(shot.region, shot.context, shot.technique);
    // D shots are usually released through more traffic and from farther
    // out. A spatial high-danger chance remains dangerous for any position.
    const defenseShotAdjustment = shooter.position.includes("D")
      ? (shot.region === "point" ? -0.018 : shot.region === "high slot" ? -0.024 : -0.027)
      : 0.004;
    const eliteFinish = this.eliteFinishAdjustment(shooter);
    // V7: individual glove/stick target abilities and goalie overall are
    // meaningful even against the league's stronger shot creation. This
    // changes genuine save probabilities, not scoring credits or wins.
    // Center the goalie-skill modifier on the tested league's starter level.
    // Preserve differentiation without inadvertently suppressing league scoring
    // and inflating shutouts through an overly strong blanket goalie bonus.
    // V7 trial: higher-rated starters gain a small *nonlinear* advantage,
    // analogous to elite skater creation, without modifying any player rating.
    // The capped curve leaves mid-tier results almost unchanged and makes
    // 90+ overall shot-stoppers increasingly difficult to beat.
    const eliteGoalieEdge = this.clamp(
      0.0016 * Math.expm1((goalie.overall - 85) * 0.18) - 0.0003,
      -0.003,
      0.0075
    );
    const goalieTalentEdge = this.clamp(
      (goalie.overall - 87) * 0.00145 +
      (targetRating - 87) * 0.00045 +
      eliteGoalieEdge,
      -0.024,
      0.024
    );
    return this.clamp(
      base +
      (shooterSkill - goalieSkill) * 0.0022 -
      goalieTalentEdge +
      defenseShotAdjustment + eliteFinish +
      (openness - 0.4) * 0.055 +
      specialTeams +
      screenBonus +
      fatigueAdjustment -
      pressurePenalty,
      0.01,
      0.34
    );
  }

  calculateReboundLocation(state, shot, goalie, saveType, outcome) {
    const goalX = this.ownGoalX(goalie.teamId, state.period);
    const directionAwayFromGoal = goalX < 100 ? 1 : -1;
    const incomingAngle = Math.atan2(shot.origin.y - 42.5, shot.origin.x - goalX);
    let angleCenter = incomingAngle + Math.PI;
    let angleSpread = 0.45;
    let distanceMin = 4;
    let distanceMax = 13;

    if (saveType === "pad") {
      angleCenter = shot.origin.y < 42.5 ? Math.PI / 2 : -Math.PI / 2;
      angleSpread = 0.72;
      distanceMin = outcome === "dangerous" ? 4 : 9;
      distanceMax = outcome === "dangerous" ? 15 : 24;
    } else if (saveType === "blocker") {
      angleCenter = shot.actualTarget.includes("stick") ? (shot.origin.y < 42.5 ? Math.PI / 2 : -Math.PI / 2) : angleCenter;
      angleSpread = 0.58;
      distanceMin = 7;
      distanceMax = 22;
    } else if (saveType === "body") {
      angleCenter = directionAwayFromGoal === 1 ? 0 : Math.PI;
      angleSpread = 0.75;
      distanceMin = 2;
      distanceMax = 9;
    } else if (saveType === "glove-drop") {
      angleCenter = directionAwayFromGoal === 1 ? 0 : Math.PI;
      angleSpread = 0.5;
      distanceMin = 1.5;
      distanceMax = 6;
    }

    const control = this.clamp((goalie.reboundControl - 70) / 26, 0, 1);
    if (outcome === "controlled") {
      angleSpread *= 0.45 + (1 - control) * 0.3;
      distanceMin += 4;
      distanceMax += 6;
    } else {
      angleSpread *= 1.05 + (1 - control) * 0.4;
      distanceMax += (1 - control) * 5;
    }

    const angle = angleCenter + this.random.normal(0, angleSpread / 2.5);
    const distance = this.random.range(distanceMin, distanceMax);
    const start = {
      x: goalX + directionAwayFromGoal * 3,
      y: this.clamp(42.5 + this.random.normal(0, 5), 31, 54)
    };
    return {
      x: this.clamp(start.x + Math.cos(angle) * distance, 3, 197),
      y: this.clamp(start.y + Math.sin(angle) * distance, 3, 82)
    };
  }

  decideReboundWinner(state, location, attackingTeamId) {
    const candidates = [];
    for (const teamId of [this.homeId, this.awayId]) {
      const team = this.teams[teamId];
      for (const id of state.onIce[teamId]) {
        const player = team.playerById[id];
        const position = state.positions[id];
        if (!player || !position) continue;
        const distance = Math.max(1, Math.hypot(position.x - location.x, position.y - location.y));
        const towardPuck = position.vx * (location.x - position.x) + position.vy * (location.y - position.y);
        const momentumBonus = this.clamp(towardPuck / 10, -4, 6);
        const awareness = teamId === attackingTeamId ? player.offensiveAwareness : player.defensiveAwareness;
        const score =
          (player.acceleration * 0.32 + player.speed * 0.23 + awareness * 0.26 + player.balance * 0.09) /
          Math.pow(distance, 0.72) +
          momentumBonus +
          this.random.normal(0, 2.5);
        candidates.push({ player, teamId, score, distance });
      }
    }
    candidates.sort((a, b) => b.score - a.score);
    return candidates[0];
  }

  resolveSaveOutcome(state, goalie, shot) {
    const target = shot.actualTarget;
    let saveType = "body";
    if (target.includes("glove")) saveType = this.random.chance(0.68) ? "glove" : "body";
    else if (target.includes("stick high")) saveType = "blocker";
    else if (target.includes("stick low") || target === "five-hole") saveType = "pad";

    const reboundControl = this.clamp((goalie.reboundControl - 70) / 26, 0, 1);
    const recovery = this.clamp((goalie.recover - 70) / 26, 0, 1);
    let coverProbability =
      0.33 + reboundControl * 0.17 +
      (goalie.poise - 80) * 0.0022 +
      (goalie.vision - 80) * (shot.screened ? 0.0018 : 0.0008);
    if (saveType === "glove") coverProbability += 0.18;
    if (shot.context === "rebound") coverProbability -= 0.13;
    if (shot.screened) coverProbability -= 0.07;
    coverProbability = this.clamp(coverProbability, 0.24, 0.68);

    let controlledProbability =
      0.19 + reboundControl * 0.14 + recovery * 0.05 +
      (goalie.poise - 80) * 0.0015 - goalie.fatigue * 0.025;
    if (saveType === "pad" || saveType === "blocker") controlledProbability += 0.03;
    controlledProbability = this.clamp(controlledProbability, 0.18, 0.36);

    // Elite goalies should suppress dangerous rebounds, not eliminate them.
    // The previous probabilities could add to >1.0 for a highly rated goalie,
    // making a dangerous rebound essentially impossible. Preserve at least a
    // modest live-puck tail, with screens/rebound scrambles raising it.
    const minimumDangerous = this.clamp(
      0.10 + (shot.screened ? 0.05 : 0) + (shot.context === "rebound" ? 0.06 : 0),
      0.10,
      0.22
    );
    controlledProbability = Math.min(controlledProbability, 1 - coverProbability - minimumDangerous);

    const roll = this.random.next();
    if (roll < coverProbability) return { outcome: "covered", saveType: saveType === "glove" ? "glove" : saveType };
    if (roll < coverProbability + controlledProbability) {
      return {
        outcome: "controlled",
        saveType: saveType === "glove" ? "glove-drop" : saveType
      };
    }
    return {
      outcome: "dangerous",
      saveType: saveType === "glove" ? "glove-drop" : saveType
    };
  }

  shotDescription(shot) {
    const contextText = shot.context === "rebound" && !shot.technique.startsWith("rebound")
      ? "rebound "
      : shot.context === "breakaway"
        ? "breakaway "
        : "";
    return `${contextText}${shot.technique} from the ${shot.region}`;
  }

  releaseMinorAfterPowerPlayGoal(state, scoringTeamId) {
    const defendingTeamId = this.opponent(scoringTeamId);
    const countsBefore = this.strengthCounts(state);
    if (countsBefore[scoringTeamId] <= countsBefore[defendingTeamId]) return;
    const releasable = state.activePenalties.find(
      (penalty) =>
        penalty.teamId === defendingTeamId &&
        penalty.affectsStrength &&
        penalty.releasableOnGoal &&
        penalty.remaining > 0
    );
    if (!releasable) return;

    if (releasable.originalDuration === 240 && releasable.remaining > 120) {
      releasable.remaining = 120;
    } else {
      releasable.remaining = 0;
      state.activePenalties = state.activePenalties.filter((penalty) => penalty !== releasable);
    }
    this.refreshUnits(state, false);
  }

  createGoalReplay(state, scoringTeamId, scorer, assists, shot) {
    if (this.headless) return null;
    const tracks = [];
    for (const teamId of [scoringTeamId, this.opponent(scoringTeamId)]) {
      const team = this.teams[teamId];
      const goalie = this.goalieOnIce(state, teamId) ? team.goalie : null;
      const ids = [...state.onIce[teamId]];
      // A previous shift can still own a credit. Include that player for
      // the setup only, never invent a touch for the replacement skater.
      if (teamId === scoringTeamId) {
        for (const key of [scorer.id, ...assists]) if (!ids.includes(key)) ids.push(key);
      }
      if (goalie) ids.push(goalie.id);
      for (const playerId of ids) {
        const player = playerId === goalie?.id ? goalie : team.playerById[playerId];
        tracks.push({ playerId, teamId, number: player?.number, name: player?.name,
          position: player?.position, speed: player?.speed, acceleration: player?.acceleration,
          setupOnly: playerId !== scorer.id && !state.onIce[teamId].includes(playerId) && player !== goalie,
          isGoalie: playerId === goalie?.id });
      }
    }
    return AVHLGameSimulator.choreographGoal({
      id: 'goal-' + (this.eventId + 1), scoringTeamId, scorerId: scorer.id,
      tracks, assists, shot, direction: this.attackDirection(scoringTeamId, state.period),
      history: this.events.slice(-10), shotPower: this.shotPowerRating(scorer, shot.technique)
    });
  }

  // Presentation only. Reconstruct skating between known touches without
  // advancing the game clock or consuming any of the game's random stream.
  static choreographGoal({ id, scoringTeamId, scorerId, tracks, assists, shot, direction, history, shotPower = 80 }) {
    const fps = 30, goal = 6, duration = 8, mid = 42.5;
    const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
    const mix = (a, b, u) => a + (b - a) * u;
    const point = (x, y) => ({ x, y });
    const blend = (a, b, u) => point(mix(a.x, b.x, u), mix(a.y, b.y, u));
    const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
    const ease = value => {
      const u = clamp(value, 0, 1);
      return u * u * (3 - 2 * u);
    };
    // Work in a single attacking direction. Reflect back for the rink renderer.
    const flip = p => point(direction > 0 ? p.x : 200 - p.x, p.y);
    const origin = flip(shot.origin);
    const random = key => (AVHLGameSimulator.hashString([id, scorerId, origin.x, key].join('|')) >>> 0) / 4294967296;
    const side = origin.y < mid ? -1 : 1;
    const depth = 189-origin.x, width = Math.abs(origin.y-mid);
    const goalie = tracks.find(p => p.teamId !== scoringTeamId && p.isGoalie);
    const sharp = width >= 12 && depth <= .4*width && shot.technique !== 'wraparound';
    const wrap = shot.technique === 'wraparound' || (depth <= 0 && !sharp);
    const rebound = shot.context === 'rebound' || shot.technique?.includes('rebound');
    const instant = ['one-timer', 'tip'].includes(shot.technique);
    const rush = ['breakaway', 'entry', 'rush'].includes(shot.context) || shot.technique === 'deke';
    const aim = { 'glove high': -4, 'stick high': 4, 'glove low': -2, 'stick low': 2 };
    // A low shot along the goal line needs a change of direction. Plan
    // that contact before timing the shot, without changing the recorded
    // origin, technique, target metadata or scoring decision.
    const highShot = shot.actualTarget?.endsWith('high');
    const bank = sharp && goalie && !shot.emptyNet && (depth <= 1 || (!highShot && depth <= 4));
    const near = sharp && !bank && (highShot || depth < 5);
    const finish = bank ? 'bank' : sharp && !shot.emptyNet && goalie ?
      (near ? 'short-side' : 'far-side') : wrap ? 'wraparound' : null;
    const target = point(189, mid + (sharp ? side*(bank ? 2 : near ? 4.8 : -3.6) :
      wrap ? side*3.8 : aim[shot.actualTarget] ?? 0));
    // Bend outside the drawn goal frame for a wrap or a puck coming
    // from behind the line. The post-side edge of the goalie is the
    // contact point for a bank, followed by a slower carom into the net.
    const bend = bank || wrap || depth <= 0;
    const post = point(bank ? 186.5 : 187.6, mid + side*(bank ? 7.2 : 7.8));
    const speed = wrap ? 49 : clamp(105 + (shotPower - 75) * 1.5, 90, 146);
    const flight = Math.max(.1, bend ?
      dist(origin,post)/speed + dist(post,target)/(bank ? 39 : speed) : dist(origin,target)/speed);
    const release = goal - flight;
    const chain = [...assists].reverse().concat(scorerId);
    const selfRebound = rebound && !assists.length && !shot.emptyNet && !wrap;
    if (selfRebound) chain.unshift(scorerId);
    const attackers = tracks.filter(p => p.teamId === scoringTeamId && !p.isGoalie);
    const defenders = tracks.filter(p => p.teamId !== scoringTeamId && !p.isGoalie);
    const actors = chain.map(key => attackers.find(p => p.playerId === key));
    const shooter = actors.at(-1);
    const recent = [...history].reverse();
    const saved = recent.find(e => e.type === 'shot' && e.outcome === 'save' && e.teamId === scoringTeamId);
    // Use real pass origins where the event log provides a playable lane.
    // Some events are co-timed, so reserve separate travel and control time.
    const anchors = [origin];
    for (let i = chain.length - 2; i >= 0; --i) {
      const logged = recent.find(e => e.type === 'pass' && e.teamId === scoringTeamId &&
        e.playerId === chain[i] && e.secondaryPlayerId === chain[i + 1]);
      const raw = rebound && i === chain.length - 2 ? saved?.location : logged?.details?.passFrom;
      const next = anchors[0];
      const flank = next.y < mid ? 1 : -1;
      let p = raw && flip(raw);
      if (!p || dist(p, next) < 16 || dist(p, next) > 68 || p.x > 184 || p.x < 129) {
        p = point(clamp(next.x + (next.x < 151 ? 23 : -17) + random(i) * 10, 132, 180),
          mid + flank * (13 + random('lane' + i) * 19));
      }
      anchors.unshift(p);
    }
    const touches = chain.map((playerId, i) => ({ playerId, anchor: anchors[i], start: 0, end: release }));
    const plays = [];
    for (let i = touches.length - 1; i > 0; --i) {
      const to = touches[i], from = touches[i - 1], last = i === touches.length - 1;
      const carom = last && rebound && !shot.emptyNet && !wrap;
      const control = last ? (instant ? .045 : carom ? .27 : rush ? 1.6 : wrap ? 1.25 : .72 + random('hold') * .48) : 1.15;
      to.start = to.end - control;
      const travel = carom ? .86 : clamp(dist(from.anchor, to.anchor) / 66, .36, 1.05);
      from.end = to.start - travel;
      plays.unshift({ type: carom ? 'rebound' : 'pass', playerId: from.playerId,
        secondaryPlayerId: to.playerId, t: from.end, arrival: to.start });
    }

    // Each route is a continuous arc through its touch. Support rotates
    // toward the play, weak-side forwards cut in and the high D hold the line.
    const body = point(Math.min(185, origin.x - 3.2), origin.y);
    if (origin.x > 181 && Math.abs(origin.y-mid) < 9) {
      body.y = mid + side * Math.max(8, Math.abs(origin.y-mid) + 2.4);
    }
    if (wrap) Object.assign(body, point(Math.min(196, origin.x), mid + side * Math.max(10, Math.abs(origin.y - mid) + 3)));
    const drive = !wrap && !rebound && !instant &&
      (sharp || ['wrist shot','snap shot','slap shot','backhand'].includes(shot.technique));
    // On the wing the puck comes off the inside of the skater's arc.
    // Keep space for the stick, including when the boards limit the turn.
    if (sharp) {
      body.x = origin.x - (width > 33 ? 3.1 : 1.7);
      body.y = mid + side*Math.min(38,width+2.6);
    }
    const focus = t => {
      let p = anchors[0];
      plays.forEach((pass, i) => {
        p = blend(p, anchors[i + 1], ease((t - pass.t + .45) / (pass.arrival - pass.t + .9)));
      });
      return p;
    };
    // Assign jobs to the actual unit, including forwards playing the point.
    // A credit from a previous shift doesn't change the manpower situation.
    const unit = attackers.filter(p => !p.setupOnly);
    const n = unit.length, m = defenders.length;
    const extra = n >= 6 && !tracks.some(p => p.isGoalie && p.teamId === scoringTeamId);
    const pp = n > m && !extra, short = n < m && !shot.emptyNet;
    const transition = !wrap && !rebound && (rush || short || shot.emptyNet || origin.x < 123);
    const steal = ['forecheck-turnover','turnover','recovery'].includes(shot.context);
    const draw = shot.context === 'faceoff' && recent.find(e => e.type === 'faceoff');
    const dot = draw && draw.teamId === scoringTeamId && draw.location &&
      (draw.secondaryPlayerId || draw.playerId) === chain[0] && flip(draw.location);
    const faceoff = dot && dot.x > 125 && !transition && touches[0].end > 2.3;
    const screen = !shot.emptyNet && !wrap && !rebound && origin.x < 180 &&
      unit.find(p => p !== shooter && p.playerId === shot.screeningPlayerId);
    const attack = transition ? (shot.emptyNet ? 'empty-net' : short ? 'counter' : 'rush') :
      extra ? 'extra-attacker' : pp ? (n === 4 ? 'diamond' : '1-3-1') :
      n === 3 ? 'rotation' : n === 4 ? 'four-wide' : steal ? 'forecheck' : 'cycle';
    const defense = transition ? 'gap' : pp ? (m === 3 ? 'triangle' : 'box') :
      m <= 4 ? 'match' : extra ? 'collapse' : 'box-plus-one';
    const pace = p => clamp(1 + ((p.speed ?? 83) - 83)*.009 + ((p.acceleration ?? 83)-83)*.006, .8, 1.15);
    const high = p => /D$/.test(p.position);
    const rank = p => high(p) ? 0 : p.position === 'C' ? 1 : 2;
    defenders.sort((a,b) => rank(a)-rank(b));
    const slot = (x,y) => point(x,mid + side*y);
    const formation = {
      '1-3-1': [[134,0],[158,28],[158,-28],[164,0],[180,-2]],
      'diamond': [[135,0],[159,26],[159,-26],[180,0]],
      'extra-attacker': [[135,15],[138,-17],[162,30],[164,-28],[171,1],[181,-2]],
      rotation: [[141,-7],[163,26],[177,-15]],
      'four-wide': [[136,-18],[148,24],[176,17],[172,-19]],
      forecheck: [[135,22],[139,-17],[154,4],[178,-6],[183,25]],
      cycle: [[135,21],[137,-21],[161,-10],[179,-4],[180,27]]
    };
    const lanes = (transition ? [[178,-9],[170,20],[151,-23],[118,12],[106,-14],[137,22]] :
      formation[attack]).map(([x,y]) => slot(x,y));
    const jobs = new Map();
    function assign(p, target, bias = 0) {
      if (!lanes.length) return;
      const cost = a => dist(a,target) + (high(p) ? a.x-135 : 0)*bias;
      const best = lanes.reduce((a,b) => cost(a)<cost(b) ? a : b);
      jobs.set(p,lanes.splice(lanes.indexOf(best),1)[0]);
    }
    if (screen) assign(screen,slot(181,0));
    for (const p of [...new Set(actors)].reverse()) {
      if (!p.setupOnly && !jobs.has(p)) assign(p,p === shooter ? body : anchors[actors.indexOf(p)]);
    }
    const support = unit.filter(p => !actors.includes(p) && p !== screen).sort((a,b) => rank(a)-rank(b));
    for (const p of support) assign(p,high(p) ? slot(132,p.position === 'LD' ? -20 : 20) : slot(179,0),1);
    const scale = transition ? 1 : pp && m === 3 ? .49 : pp || extra ? .68 : n <= 4 ? 1.48 :
      .86 + .5*random('tempo');
    // Start settled units in distinct lanes before moving into the
    // recorded passes. Avoid assigning two receivers to the same flank.
    if (pp || extra) {
      for (const [p,job] of jobs) {
        const i = actors.indexOf(p);
        if (i>=0 && p!==shooter) Object.assign(anchors[i],blend(anchors[i],job,.7));
      }
    }
    if (transition && plays.length) {
      // Keep passing options staggered as the carrier crosses the line.
      plays.forEach((play,i) => {
        anchors[i].x = clamp(body.x - (release-play.t)*12,137+i*7,169);
      });
    }
    const entry = Math.max(0,touches[0].end - (anchors[0].x-125)/20);
    const goalieRoute = t => {
      const read = focus(t - (shot.screened ? .48 : .21));
      const angle = Math.atan2(read.y-mid, Math.max(1,189-read.x));
      const push = ease((t-release+.04)/(flight+.3));
      const depth = 1.5 + (1-push)*4.3*ease((185-read.x)/21);
      let q = point(188.3-depth*Math.cos(angle),mid+5.5*Math.sin(angle)+push*(target.y-mid)*.56);
      if (wrap) q = blend(q,slot(187.6,6.3),ease((t-release+1.5)/1.3));
      if (sharp && !rebound) {
        const recover = ease((t-goal)/.55);
        const seal = bank ? slot(187,4.6) : near ? slot(186,2.4) : slot(187.1,5.3);
        q = blend(q,blend(seal,slot(187,2.1),recover),ease((t-release+1.45)/1.25));
      }
      if (rebound && plays.length) {
        const save = plays.at(-1).t+.38;
        const pad = point(184.5,mid+clamp((anchors.at(-2).y-mid)*.22,-5,5));
        q = blend(q,pad,ease((t-save+.5)/.5)*(1-ease((t-save-.12)/.85)));
      }
      return q;
    };
    // A screen must actually intersect the goalie's view. When the passer
    // screens too, the pass has to originate close enough to get there.
    const sight = screen && blend(goalieRoute(release),origin,clamp(8/dist(goalieRoute(release),origin),.18,.57));
    const starts = new Map();
    if (faceoff) {
      const center = unit.find(p => p.playerId === draw.playerId) || actors[0];
      starts.set(center,point(dot.x-3.6,dot.y));
      if (center !== actors[0]) starts.set(actors[0],point(dot.x-8,dot.y+Math.sign(mid-dot.y)*10));
      const opponent = defenders.find(p => p.position === 'C') || defenders[0];
      starts.set(opponent,point(dot.x+3.6,dot.y));
      for (const group of [unit,defenders]) {
        const sign = group===unit ? -1 : 1;
        group.filter(p => !starts.has(p)).sort((a,b)=>rank(a)-rank(b)).forEach((p,j) => {
          const lane = j%2 ? 1 : -1;
          starts.set(p,point(dot.x+sign*(j<2 ? (sign<0 ? 28 : 12) : 4),
            clamp(dot.y+lane*(j<2 ? 17 : 10),6,79)));
        });
      }
    }
    // Build skating arcs backwards from each player's touch. The point
    // holds, a weak-side cutter accelerates, and the passer follows through.
    const attackRoute = (p,t) => {
      const job = jobs.get(p) || slot(145,0);
      const i = actors.indexOf(p), key = p.playerId;
      const touch = p === shooter ? touches.at(-1) : touches[i];
      const dt = t-(touch?.end ?? release), back = Math.max(0,-dt);
      const gap = Math.max(0,release-t);
      const aim = p === shooter ? body : touch?.anchor || job;
      const phase = random(key)*Math.PI*2, speed = pace(p);
      const wave = Math.sin(phase + t*1.25);
      let q;
      if (transition) {
        const lone = shot.context === 'breakaway' && !assists.length;
        const finish = lone && p!==shooter ? Math.min(aim.x,body.x-26) : aim.x;
        const stride = (17+random(key+'rush')*6)*speed;
        const skatingTime = Math.max(.6,(touch?.end ?? release)-entry);
        const drive = i===0 ? stride : clamp((finish-117)/skatingTime,2,stride);
        const run = dt < 0 ? -drive*Math.min(skatingTime,back) -
          stride*Math.max(0,back-skatingTime)/(1+.038*Math.max(0,back-skatingTime)) :
          Math.min(181-finish,stride*dt*.72);
        q = point(finish+run, aim.y + (mid-aim.y)*ease(back/6)*.65 +
          8*Math.sin(dt*1.21)*Math.cos(phase));
      } else if (p === shooter && wrap) {
        q = point(aim.x-32*ease((back-.45)/4.4),aim.y+(mid+side*33-aim.y)*ease(back/3));
      } else if (touch) {
        const feed = aim.x < 147;
        const glide = 1-Math.exp(-back/2.65);
        const lead = (feed ? -6 : 24+random(key+'lead')*17)*scale*speed;
        q = point(aim.x-lead*glide+3*Math.sin(dt),
          aim.y+((mid-aim.y)*.72+18*Math.cos(phase))*glide*scale+6*Math.sin(dt*1.42)*scale);
        if (dt>0) {
          const follow = ease(dt/2.65);
          q = blend(q,job,.58*follow);
          q.x += Math.min(181-aim.x,8)*Math.sin(dt*1.3)*scale;
          q.y += 7*scale*Math.sin(dt*1.6+phase)*ease(dt/.75);
        }
      } else {
        const cut = job.x>155;
        const travel = (cut ? 21+random(key+'cut')*12 : 5)*scale*speed;
        const arrive = 1-Math.exp(-gap/1.42);
        q = point(job.x-travel*arrive+3*wave,job.y + (cut ? Math.sign(job.y-mid)*16 : 7)*arrive*scale+
          6*wave*scale + (focus(t-.22).y-mid)*.14);
        if (steal && cut) q = blend(q,slot(181,25),.68*ease(gap/3));
      }
      if (p===shooter && drive && gap < 2.1) {
        // Decelerate into a cut. The final tangent points toward the
        // shooting lane instead of carrying the player away from the net.
        const stride = (transition ? 12 : sharp ? 7 : 6)*speed;
        const lane = sharp ? 1.9 : Math.min(1,Math.abs(aim.y-mid)/22);
        const turn = Math.min(lane*stride*gap,Math.max(0,38-Math.abs(aim.y-mid)));
        const curl = point(aim.x - stride*gap*(sharp && width<33 ? .57 : 1.1) - 3*gap*gap,
          aim.y + side*turn*(sharp ? .53 : .76));
        q = blend(q,curl,ease((2.1-gap)/1.35));
      }
      if (p===screen) q = blend(q,sight,ease((2.45-gap)/2.15));
      return q;
    };
    const threats = [...unit].sort((a,b) => (b===screen ? 200 : jobs.get(b)?.x||0)-(a===screen ? 200 : jobs.get(a)?.x||0));
    const cover = (p,t) => {
      const j = defenders.indexOf(p), gap = release-t;
      const f = focus(t-.28), swing = clamp((f.y-mid)/19,-1,1);
      const wave = Math.cos(t*1.36+random(p.playerId)*6.28);
      const drift = speed => wave*speed*pace(p)*scale;
      if (transition) {
        const lone = shot.context === 'breakaway' && !assists.length;
        const trailer = j>=2 || lone || shot.emptyNet;
        const end = trailer ? body.x-16-8*j : Math.min(181,body.x+7-j*5);
        const lane = mid + (j%2 ? -1 : 1)*(j<2 ? 10 : 18);
        return point(end-(trailer ? 23 : 18)*pace(p)*gap/(1+gap*.035),
          mix(lane,f.y,j===0 ? .55 : .21)+drift(5));
      }
      // A checker stays goal-side of the closest net threat, even when the
      // puck rotates high. On a kill the other skaters guard the seams.
      const mark = threats[j%threats.length];
      const man = attackRoute(mark,t-.13);
      const inside = point(man.x + (man.x>180 ? -2 : 2.8),man.y + (man.y>mid ? -3 : 3));
      if (defense==='match') return blend(inside,point(177,mid),.12+.06*j);
      if (pp) {
        const [x,y] = (m===3 ? [[178,-9],[178,9],[157,0]] :
          [[176,-11],[176,11],[155,-12],[155,12]])[j] || [165,0];
        const press = ((y*swing>0 || !y) && (x>170)===(f.x>167)) ? .34 : .08;
        const q = blend(point(x+drift(3),mid+y+swing*6+drift(4)),f,press);
        return j===0 && screen ? blend(q,inside,.9*ease(2-gap)) : q;
      }
      if (j===0) {
        const crease = point(179+drift(3),mid+swing*6+drift(4));
        return blend(crease,inside,screen ? .98 : .9*ease((man.x-149)/21));
      }
      if (j===1) return blend(point(172+drift(6),mid+drift(11)),point(Math.min(183,f.x+4),f.y),.56);
      if (j===2) return point(165+swing*4+drift(6),mid+swing*8+drift(9));
      const flank = j===3 ? -1 : 1;
      const step = ease((160-f.x)/23)*(.5+.5*flank*swing);
      return point(151-12*step+drift(8)+(extra ? 9 : 0),
        mid+flank*(11+6*step)+swing*7+drift(8));
    };
    const route = (p,t) => {
      if (p.isGoalie) return p===goalie ? goalieRoute(t) : point(14,mid+(focus(t).y-mid)*.08);
      const u = Math.min(t,release);
      let q = p.teamId === scoringTeamId ? attackRoute(p,u) : cover(p,u);
      if (starts.has(p)) q = blend(starts.get(p),q,ease((t-.32)/Math.min(3.5,touches[0].end-.22)));
      return q;
    };
    // Solve the whole shift together on a small control mesh. Spread each
    // collision correction through neighboring times before resampling it.
    const bound = (p, player) => {
      p.x = clamp(p.x, 4, 196);
      p.y = clamp(p.y, 4, 81);
      const corner = point(clamp(p.x, 21, 179), clamp(p.y, 21, 64));
      const radius = dist(p, corner);
      if (radius > 17) Object.assign(p, blend(corner, p, 17 / radius));
      if (!player.isGoalie) {
        if ((wrap || sharp) && player === shooter) {
          if (p.x > 184) p.y = mid + side * Math.max(9.8, side * (p.y - mid));
        } else {
          const limit = player === shooter ? 185 : 182;
          p.x = Math.min(p.x, limit + (187-limit) * ease((Math.abs(p.y-mid)-4) / 11));
        }
      }
      return p;
    };
    const hz = 10, count = duration * hz;
    const paths = tracks.map(p => {
      const end = route(p, release);
      const prev = route(p, release - .15);
      return Array.from({length: count + 1}, (_, k) => {
        const t = k / hz, dt = Math.max(0, t - release);
        let pos = route(p, t);
        if (dt && !p.isGoalie) {
          // Preserve momentum through the shot, then curl toward teammates.
          pos = blend(end, prev, -(1 - Math.exp(-dt * 1.55)) / (.15 * 1.55));
          const regroup = ease((t - goal - .18) / 2.35);
          const meet = point(clamp(body.x, 134, 177), clamp(body.y, 18, 67));
          pos = blend(pos, meet, regroup * Math.min(.53, 14 / Math.max(1, dist(pos,meet))) *
            (p.teamId === scoringTeamId ? 1 : .12));
        }
        if (p.teamId === scoringTeamId && !p.isGoalie) {
          if (transition) {
            const carrier = actors[0];
            if (p !== carrier && t < touches[0].end) {
              const lead = route(carrier,t).x;
              pos.x = Math.min(pos.x,lead - 6 + 60*ease((lead-123)/48));
            }
          } else if (pos.x < 135) pos.x = 135 - 7 * Math.tanh((135 - pos.x) / 7);
        }
        return bound(pos, p);
      });
    });
    // Resolve a pair's closest approach across a time neighborhood, so
    // skaters choose a side before contact instead of swapping places.
    const separate = (i,j,k,dx,dy) => {
      const weight = p => p.isGoalie ? .01 : p === shooter || p === screen ? .001 : actors.includes(p) ? .43 : 1;
      const a = weight(tracks[i]), b = weight(tracks[j]);
      for (let h = Math.max(0,k-17); h <= Math.min(count,k+17); h++) {
        const amount = .88 * ease(1 - Math.abs(h-k)/18) / (a+b);
        paths[i][h].x += dx * amount * a;
        paths[i][h].y += dy * amount * a;
        paths[j][h].x -= dx * amount * b;
        paths[j][h].y -= dy * amount * b;
      }
    };
    for (let iter = 0; iter < 20; iter++) {
      for (let i = 0; i < paths.length; i++) {
        for (let j = 0; j < i; j++) {
          const gap = tracks[i].isGoalie || tracks[j].isGoalie ? 5.8 :
            tracks[i].teamId === tracks[j].teamId ? 5.9 : 3.55;
          let best = gap, k = -1;
          for (let h = 0; h <= count; h++) {
            const r = dist(paths[i][h],paths[j][h]);
            if (r < best) { best = r; k = h; }
          }
          if (k < 0) continue;
          const a = paths[i][k], b = paths[j][k];
          let angle = Math.atan2(a.y - b.y, a.x - b.x);
          if (tracks[i].isGoalie && a.x > 170 && b.x >= a.x-1 && !wrap) {
            angle = Math.atan2(a.y - b.y, 3);
          }
          separate(i,j,k,Math.cos(angle)*(gap-best),Math.sin(angle)*(gap-best));
        }
      }
      // Resolve close approaches in time as well as space. A defender
      // crossing half a second after the puck has gone needs no correction.
      for (const [idx,play] of plays.entries()) {
        if (play.type !== 'pass') continue;
        const from = actors[idx], to = actors[idx+1];
        const releaseAt = (p,t) => {
          const h = Math.floor(t*hz), path = paths[tracks.indexOf(p)];
          return blend(path[h],path[h+1],t*hz-h);
        };
        const start = releaseAt(from,play.t), end = releaseAt(to,play.arrival);
        const stickAt = (q,i,t) => {
          const dest = anchors[i+1] || target;
          const theta = Math.atan2(dest.y-q.y,dest.x-q.x)+Math.sin(t*5+i)*.24;
          return point(q.x+3.55*Math.cos(theta),q.y+3.55*Math.sin(theta));
        };
        const a = stickAt(start,idx,play.t);
        const b = to===shooter && instant ? origin : stickAt(end,idx+1,play.arrival);
        const length = Math.max(.1,dist(a,b));
        const normal = point((b.y-a.y)/length,(a.x-b.x)/length);
        tracks.forEach((p,i) => {
          if (p===from || p===to || p.isGoalie) return;
          let best = 4.1, k = -1, offset = 0;
          for (let h=Math.ceil(play.t*hz); h<=play.arrival*hz; h++) {
            const q=paths[i][h], puck=blend(a,b,(h/hz-play.t)/(play.arrival-play.t));
            const delta=dist(puck,q);
            if (delta>=best) continue;
            best=delta; k=h;
            offset=(q.x-puck.x)*normal.x+(q.y-puck.y)*normal.y;
          }
          if (k<0) return;
          const shift = ((offset<0 ? -4.5 : 4.5)-offset) *
            (p===shooter || p===screen ? .15 : .6);
          for (let h=Math.max(0,k-12); h<=Math.min(count,k+12); h++) {
            const amount = shift * ease(1-Math.abs(h-k)/13);
            paths[i][h].x += amount*normal.x;
            paths[i][h].y += amount*normal.y;
          }
        });
      }
      paths.forEach((path, i) => {
        const smooth = path.map((p,k) => !k || k === count ? p :
          blend(p, blend(path[k-1],path[k+1],.5), .66));
        smooth.forEach((p,k) => { path[k] = bound(p, tracks[i]); });
      });
    }
    // Filter the small steering corrections over ~0.6 seconds.
    for (const path of paths) {
      const smoothed = path.map((p,k) => {
        const out = point(0,0);
        let weight = 0;
        for (let j=-6; j<=6; ++j) {
          const w = Math.exp(-j*j/12), q = path[clamp(k+j,0,count)];
          out.x += w*q.x; out.y += w*q.y; weight += w;
        }
        return point(out.x/weight,out.y/weight);
      });
      path.splice(0, path.length, ...smoothed);
    }
    // Preserve the release point even when contact has crowded the slot.
    const shooterPath = paths[tracks.indexOf(shooter)];
    const offset = shooterPath[Math.round(release * hz)];
    const dx = body.x - offset.x, dy = body.y - offset.y;
    shooterPath.forEach((q,k) => {
      const w = ease(1 - Math.abs(k/hz-release)/1.4);
      q.x += dx*w;
      q.y += dy*w;
      bound(q,shooter);
    });
    // Pin the sight line after steering. Spread corrections over adjacent
    // samples and cap travel in both directions around the instant of release.
    const pivot = Math.round(release*hz);
    paths.forEach((path,i) => {
      const p = tracks[i];
      if (starts.has(p)) {
        const start = starts.get(p), dx=start.x-path[0].x, dy=start.y-path[0].y;
        path.forEach((q,k) => {
          const w = ease(1-k/15);
          q.x+=dx*w; q.y+=dy*w;
          bound(q,p);
        });
      }
      if (p===screen) {
        const delta = point(sight.x-path[pivot].x,sight.y-path[pivot].y);
        path.forEach((q,k) => {
          const w = ease(1-Math.abs(k-pivot)/16);
          q.x += delta.x*w; q.y += delta.y*w;
          bound(q,p);
        });
      }
      const stride = (p.isGoalie ? 23 : clamp(31*pace(p),26,35))/hz;
      for (const step of [-1,1]) {
        for (let k=pivot+step; k>=0 && k<=count; k+=step) {
          const prev=path[k-step], length=dist(prev,path[k]);
          if (length>stride) path[k]=blend(prev,path[k],stride/length);
        }
      }
    });
    // Carry the puck across the blue line once. Keep receivers behind
    // the puck through entry and prevent an early pass back to neutral ice.
    if (transition) {
      const lead = paths[tracks.indexOf(actors[0])];
      const receive = Math.floor(touches[0].end*hz);
      for (const p of unit) {
        const path = paths[tracks.indexOf(p)];
        if (path!==lead) {
          for (let k=receive; k>=0; k--) {
            const limit = lead[k].x-5+38*ease((lead[k].x-125)/18);
            path[k].x = Math.max(6,Math.min(path[k].x,limit));
          }
        }
        const i=actors.indexOf(p);
        if (path!==lead) {
          for (let k=1; k<=count; k++) path[k].x=Math.min(path[k].x,path[k-1].x+2.55);
        }
        if (i<0 || (i===0 && !plays.length)) continue;
        const start = Math.max(0,Math.floor(touches[i].start*hz)-1);
        const end = Math.min(pivot,Math.ceil(touches[i].end*hz));
        for (let k=i===0 ? receive : start; k<=end; k++) {
          const limit = p===shooter ? Math.min(131,body.x+Math.max(0,pivot-k)*.55) : 131;
          path[k].x=Math.max(path[k].x,limit);
        }
        for (let k=end+1; k<=count; k++) {
          path[k].x=Math.max(path[k].x,path[k-1].x-2.55);
        }
        for (let k=(i===0 ? receive : start)-1; k>=0; k--) {
          path[k].x=Math.max(path[k].x,path[k+1].x-2.75);
        }
      }
      for (const p of unit) {
        const path=paths[tracks.indexOf(p)];
        // Ease into and out of the blue-line hold without an abrupt
        // change of velocity when the puck crosses.
        const pivot = p===shooter ? Math.round(release*hz) : -1;
        for (let it=0;it<4;it++) {
          const smooth=path.map((q,k) => !k || k===count || k===pivot ? q :
            blend(q,blend(path[k-1],path[k+1],.5),.65));
          path.splice(0,path.length,...smooth);
        }
        for (const step of [-1,1]) {
          const start=pivot<0 ? Math.round(entry*hz) : pivot;
          for (let k=start+step;k>=0 && k<=count;k+=step) {
            const prev=path[k-step],length=dist(prev,path[k]);
            if (length>3.15) path[k]=blend(prev,path[k],3.15/length);
          }
        }
      }
      // The line hold can slow an attacker into a backchecker's path.
      // Steer the backchecker around the encounter without moving the puck.
      for (const checker of defenders) {
        const path = paths[tracks.indexOf(checker)];
        for (const skater of unit) {
          const other = paths[tracks.indexOf(skater)];
          let k=-1, gap=2.6;
          path.forEach((q,h) => {
            const r=dist(q,other[h]);
            if (r<gap) { gap=r; k=h; }
          });
          if (k<0) continue;
          const angle = Math.atan2(path[k].y-other[k].y,path[k].x-other[k].x);
          for (let h=Math.max(0,k-12);h<=Math.min(count,k+12);h++) {
            const push=(3.4-gap)*ease(1-Math.abs(k-h)/13);
            path[h].x+=Math.cos(angle)*push;
            path[h].y+=Math.sin(angle)*push;
            bound(path[h],checker);
          }
        }
      }
    }
    // Pin the goalie's outside edge to a bank. Ease the slide across
    // the preceding frames, including recovery from the first save.
    const cross = bend ? release + flight * dist(origin,post) /
      (dist(origin,post)+dist(post,target)*(bank ? speed/39 : 1)) : release;
    if (bank) {
      const path=paths[tracks.indexOf(goalie)];
      const seal=slot(187,4.65);
      path.forEach((q,k) => {
        const delta=k/hz-cross;
        const w=ease((delta+1.12)/.95)*(1-ease((delta-.15)/.85));
        path[k]=blend(q,seal,w);
      });
    }
    const at = (p,t) => {
      const path = paths[tracks.indexOf(p)];
      const n = clamp(t * hz, 0, count), k = Math.min(count - 1, Math.floor(n));
      const u = n - k, a = path[k], b = path[k+1];
      const before = path[k-1] || blend(a,b,-1), after = path[k+2] || blend(b,a,-1);
      const pos = blend(a,b,ease(u));
      for (const axis of ['x','y']) {
        pos[axis] += .5 * u * (1-u) * ((1-u)*(b[axis]-before[axis]) - u*(after[axis]-a[axis]));
      }
      return pos;
    };

    // A moving stick controls the puck only during possession. Lock both
    // ends of every flight to the solved tracks, including a one-touch shot.
    const stick = (i,t) => {
      const p = at(actors[i], t);
      const toward = anchors[i+1] || target;
      const angle = Math.atan2(toward.y - p.y, toward.x - p.x);
      const sweep = Math.sin(t * 5 + i) * .24;
      let tip = point(p.x + 3.55 * Math.cos(angle + sweep), p.y + 3.55 * Math.sin(angle + sweep));
      if (i === chain.length - 1) {
        const lock = ease((t - release + .48) / .48);
        const end = at(shooter,release);
        tip = blend(tip, point(p.x + origin.x-end.x, p.y + origin.y-end.y), lock);
      }
      return tip;
    };

    plays.forEach((play,i) => {
      // Short bump passes should take less time than cross-ice feeds.
      if (play.type==='pass') {
        const length=dist(stick(i,play.t),stick(i+1,play.arrival));
        const later=Math.max(play.t,play.arrival-Math.max(.11,length/48));
        if (dist(stick(i,later),stick(i+1,play.arrival))>2) play.t=later;
        else play.t=play.arrival-.06; // adjacent sticks, direct handoff
      }
      play.from = stick(i, play.t);
      play.location = stick(i+1, play.arrival);
      if (play.type === 'rebound' && goalie) {
        play.saveTime = play.t + .38;
        play.save = at(goalie, play.saveTime);
      }
    });
    // Route feeds and rebounds around the outside of the post when
    // the receiver is below the line. Never cut through the side net.
    const feed = (from,to,u) => {
      if (to.x<=188 || side*(to.y-mid)<7) return blend(from,to,u);
      const corner=slot(186.5,9);
      const frac=dist(from,corner)/Math.max(.01,dist(from,corner)+dist(corner,to));
      const x=to.x-from.x;
      if (x<=0 || side*(mix(from.y,to.y,(188-from.x)/x)-mid)>8) return blend(from,to,u);
      return u<frac ? blend(from,corner,u/frac) : blend(corner,to,(u-frac)/(1-frac));
    };
    const puckAt = t => {
      if (faceoff && t<.65) return blend(dot,stick(0,t),ease((t-.18)/.47));
      if (t >= goal) {
        const dt = t - goal;
        return point(189 + (dt < .12 ? dt * 28 : 2.1 + 1.26 * Math.exp(-6 * (dt-.12))),
          mix(target.y, mid + (target.y-mid) * .7, ease(dt/.45)));
      }
      if (t >= release) {
        if (bend && t < cross) return blend(origin, post, (t-release)/(cross-release));
        return blend(bend ? post : origin, target, (t-cross)/(goal-cross));
      }
      for (let i=0; i<plays.length; i++) {
        const play = plays[i];
        if (t < play.t) return stick(i,t);
        if (t < play.arrival) {
          if (play.save) return t <= play.saveTime ?
            blend(play.from,play.save,(t-play.t)/(play.saveTime-play.t)) :
            feed(play.save,play.location,(t-play.saveTime)/(play.arrival-play.saveTime));
          return feed(play.from,play.location,(t-play.t)/(play.arrival-play.t));
        }
      }
      return stick(chain.length-1,t);
    };
    // Track the solved puck rather than anticipating the next passer.
    // A goalie looking through traffic picks up a lateral feed later.
    if (goalie && !rebound && !wrap && !bank) {
      const path=paths[tracks.indexOf(goalie)];
      let lateral=path[0].y;
      path.forEach((q,k) => {
        const t=k/hz;
        if (t>release+.35) return;
        const read = puckAt(Math.max(0,Math.min(release,t-(shot.screened ? .32 : .14))));
        const desired=mid+5.4*Math.sin(Math.atan2(read.y-mid,Math.max(1,189-read.x)));
        lateral+=clamp((desired-lateral)*.54,-1.95,1.95);
        const trackWeight = sharp ? ease((release-t)/1.2) : 1;
        q.y=mix(q.y,lateral,trackWeight*(screen ? .56 : .92)*ease((release+.35-t)/.6));
      });
    }
    const times = [...new Set([...Array.from({length: duration*fps+1}, (_,k) => k/fps),
      ...plays.flatMap(p => [p.t,p.arrival,p.saveTime]), release, cross, goal+.12]
      .filter(Number.isFinite))].sort((a,b) => a-b);
    const livePuck = t => {
      const q=puckAt(t);
      if (t<release && q.x>188 && Math.abs(q.y-mid)<7 && (sharp || wrap)) {
        q.x=188;
      }
      return q;
    };
    const sample = fn => times.map(t => ({t, ...flip(fn(t))}));
    return {
      id, template: 'possession-v3', scoringTeamId, scorerId,
      finish, ...(bank ? { bankContact: {t:cross, ...flip(post)} } : {}),
      tactics: { attack, defense, faceoff: Boolean(faceoff), drawWinner: faceoff ? draw.playerId : null, screen: screen?.playerId ?? null },
      framesPerSecond: fps, durationSeconds: duration, buildupSeconds: goal,
      goalType: rebound ? 'rebound' : wrap ? 'wraparound' : shot.technique,
      sequence: [...plays.map(p => ({...p, teamId: scoringTeamId, from: flip(p.from),
        location: flip(p.location), save: p.save && flip(p.save)})),
        {type:'shot', t:release, teamId:scoringTeamId, playerId:scorerId, outcome:'goal',
          location:{...shot.origin}, purpose:shot.technique, context:shot.context}],
      tracks: tracks.map(p => ({...p, role:p === shooter ? 'scorer' : actors.includes(p) ? 'assist' : 'other',
        ...(p.setupOnly ? { exitsAt: touches[actors.indexOf(p)].end + .48 } : {}),
        keyframes:sample(t => at(p,t))})),
      puck:sample(livePuck),
      shot:{...shot, flightSeconds:flight, shotSpeedFps:speed},
      postGoalPuck:{outcome:'settles-in-net', shotPower},
      goalLight:{end:direction > 0 ? 'high':'low', activatesAt:goal, deactivatesAt:duration}
    };
  }

  simulateShot(state, teamId, options = {}) {
    const team = this.teams[teamId];
    const defendingTeamId = this.opponent(teamId);
    const defendingTeam = this.teams[defendingTeamId];
    const requestedContext = options.context ?? state.lastContext ?? "cycle";
    const shooter = options.shooter ?? team.playerById[state.puckCarrierId] ?? this.chooseOnIcePlayer(
      state,
      teamId,
      (player) =>
        player.offensiveAwareness * 0.7 +
        player.wristShotAccuracy * 0.55 +
        player.slapShotAccuracy * 0.35 +
        (5 - player.usageTier) * 6
    );
    if (!shooter || this.isInjured(state, shooter.id)) return { goal: false, stopped: false };

    const context = this.validateShotContext(state, teamId, shooter, requestedContext);
    const currentPosition = state.positions[shooter.id] ?? state.puck;
    const requestedOrigin = options.origin ? { ...options.origin } : {
      x: this.clamp(currentPosition.x, 2, 198),
      y: this.clamp(currentPosition.y, 2, 83)
    };
    const origin = this.constrainPlayerPoint(currentPosition, requestedOrigin, shooter);
    if (this.zoneForTeam(origin.x, teamId, state.period) !== "OZ") {
      // V5.1 refuses to manufacture an offensive shot from the neutral or
      // defensive zone. Keep possession live and let the team re-enter.
      this.setPossession(state, teamId, shooter.id, false);
      state.puck = { ...origin };
      state.lastContext = "regroup";
      this.addEvent(
        state,
        "possession",
        `${shooter.name} pulls up outside the offensive zone and keeps possession.`,
        { teamId, playerId: shooter.id, location: { ...origin }, details: { shotAbortedOutsideOZ: true } }
      );
      return { goal: false, stopped: false };
    }
    let region = this.regionFromCoordinate(teamId, state.period, origin);
    if (region === "outside") {
      const direction = this.attackDirection(teamId, state.period);
      const attackX = direction === 1 ? origin.x : 200 - origin.x;
      const attackY = direction === 1 ? origin.y : 85 - origin.y;
      if (attackX >= 145 && attackY >= 27 && attackY <= 58) region = "high slot";
      else if (attackX >= 145 && attackY < 42.5) region = "left circle";
      else if (attackX >= 145) region = "right circle";
      else region = shooter.position.includes("D") ? "point" : "high slot";
    }
    if (context === "breakaway" && region === "point") region = "high slot";
    this.placePlayersForShot(state, teamId, shooter, origin);
    const technique = this.chooseShotTechnique(shooter, region, context, state);
    const pressure = this.localPressure(state, shooter, defendingTeamId);
    const attackingGoalX = this.attackingGoalX(teamId, state.period);
    const screenCandidate = this.chooseOnIcePlayer(
      state,
      teamId,
      (player) => {
        const pos = state.positions[player.id];
        if (!pos || player.id === shooter.id) return 0.1;
        const netDistance = Math.hypot(pos.x - attackingGoalX, pos.y - 42.5);
        const heightBonus = Number.isFinite(player.heightIn) ? (player.heightIn - 72) * 0.7 : 0;
        return Math.max(0.1, player.strength * 0.34 + player.handEye * 0.24 + player.offensiveAwareness * 0.22 + player.balance * 0.12 + heightBonus - netDistance * 0.55);
      },
      (player) => player.id !== shooter.id
    );
    const screenSkill = screenCandidate
      ? screenCandidate.strength * 0.34 + screenCandidate.handEye * 0.24 + screenCandidate.offensiveAwareness * 0.24 + screenCandidate.balance * 0.18
      : 80;
    const screened = this.random.chance(
      this.clamp(
        0.15 + (region === "point" ? 0.23 : 0) + (region.includes("circle") ? 0.055 : 0) + (screenSkill - 80) * 0.003,
        0.06,
        0.5
      )
    );
    const goalie = defendingTeam.goalie;
    const emptyNet = !this.goalieOnIce(state, defendingTeamId);
    const goalPoint = { x: this.attackingGoalX(teamId, state.period), y: 42.5 };
    const blocker = this.chooseBlocker(state, defendingTeamId, origin, goalPoint);
    const shotPower = this.shotPowerRating(shooter, technique);
    const blockerSkill = blocker.shotBlocking * 0.48 + blocker.defensiveAwareness * 0.30 + blocker.balance * 0.12 + blocker.poise * 0.10;
    const releaseSkill = shooter.offensiveAwareness * 0.45 + shotPower * 0.35 + shooter.poise * 0.20;
    const blockProbability = this.clamp(
      0.20 +
      (blockerSkill - releaseSkill) * 0.0052 +
      pressure * 0.09 -
      (context === "breakaway" ? 0.2 : 0) -
      (technique.includes("jam") ? 0.12 : 0),
      0.02,
      0.40
    );

    shooter.stats.attempts += 1;
    state.attempts[teamId] += 1;

    if (this.random.chance(blockProbability)) {
      blocker.stats.blocksAgainst += 1;
      const blockLocation = {
        x: this.clamp((origin.x + goalPoint.x) / 2 + this.random.normal(0, 4), 2, 198),
        y: this.clamp((origin.y + goalPoint.y) / 2 + this.random.normal(0, 4), 2, 83)
      };
      state.puck = blockLocation;
      state.possessionTeam = null;
      state.puckCarrierId = null;
      this.addEvent(
        state,
        "shot-attempt",
        `${blocker.name} blocks ${shooter.name}'s ${technique} from the ${region}.`,
        {
          teamId,
          playerId: shooter.id,
          secondaryPlayerId: blocker.id,
          location: origin,
          mapType: "attempt",
          outcome: "blocked",
          details: { region, technique, context, blockLocation, shotPower }
        }
      );
      const blockImpact = this.clamp(
        0.72 + (shotPower - 80) * 0.022 - (blocker.shotBlocking - 80) * 0.006 + pressure * 0.18,
        0.45,
        1.75
      );
      this.maybeCauseInjury(state, blocker, {
        cause: "block",
        baseProbability: 0.0028,
        impact: blockImpact,
        location: blockLocation,
        extra: { shooterId: shooter.id, shotPower: Math.round(shotPower * 10) / 10 }
      });
      this.resolveLoosePuck(state, blockLocation, teamId, "blocked shot");
      return { goal: false, stopped: false };
    }

    const target = emptyNet
      ? { intended: "open net", actual: "open net", openness: 1, execution: 1 }
      : this.chooseIntendedAndActualTarget(state, shooter, goalie, origin, technique, pressure);
    const accuracy = this.shotAccuracyRating(shooter, technique);
    const onNetProbability = this.clamp(
      0.72 +
      (emptyNet ? -0.055 : 0) +
      (accuracy - 80) * 0.008 +
      (shooter.poise - 80) * 0.003 -
      pressure * 0.11 -
      shooter.fatigue * 0.06,
      0.52,
      emptyNet ? 0.95 : 0.88
    );
    const postProbability = this.clamp(0.026 + (accuracy - 80) * 0.0007, 0.018, 0.045);

    if (!this.random.chance(onNetProbability)) {
      const hitPost = this.random.chance(postProbability / Math.max(0.01, 1 - onNetProbability));
      const outcome = hitPost ? "post" : "missed";
      shooter.stats.misses += 1;
      const missSide = this.random.chance(0.5) ? "wide" : "high";
      const missLocation = {
        x: goalPoint.x,
        y: this.clamp(42.5 + this.random.normal(missSide === "wide" ? 0 : -2, hitPost ? 7 : 15), 3, 82)
      };
      state.puck = hitPost
        ? {
            x: this.clamp(goalPoint.x - this.attackDirection(teamId, state.period) * this.random.range(3, 10), 2, 198),
            y: this.clamp(missLocation.y + this.random.normal(0, 7), 3, 82)
          }
        : {
            x: this.clamp(goalPoint.x - this.attackDirection(teamId, state.period) * this.random.range(-2, 8), 2, 198),
            y: this.clamp(missLocation.y, 3, 82)
          };
      const looseLocation = { ...state.puck };
      state.possessionTeam = null;
      state.puckCarrierId = null;
      state.lastContext = hitPost ? "post-rebound" : "miss-recovery";
      this.addEvent(
        state,
        "shot-attempt",
        hitPost
          ? `${shooter.name}'s ${technique} from the ${region} rings off the post.`
          : `${shooter.name} sends a ${technique} ${missSide} from the ${region}.`,
        {
          teamId,
          playerId: shooter.id,
          location: origin,
          mapType: "attempt",
          outcome,
          details: {
            region,
            technique,
            context,
            intendedTarget: target.intended,
            missLocation
          }
        }
      );
      this.resolveLoosePuck(state, looseLocation, teamId, hitPost ? "post rebound" : "missed shot");
      return { goal: false, stopped: false };
    }

    shooter.stats.shots += 1;
    state.shots[teamId] += 1;
    if (!emptyNet) goalie.stats.shotsAgainst += 1;

    const shot = {
      origin,
      region,
      technique,
      context,
      pressure,
      screened,
      intendedTarget: target.intended,
      actualTarget: target.actual,
      openness: target.openness,
      execution: target.execution,
      emptyNet
    };
    const goalProbability = emptyNet ? 1 : this.formProbability(state,shooter,goalie,this.calculateGoalProbability(state, shooter, goalie, shot),true);

    if (this.random.chance(goalProbability)) {
      const scoringSituation = this.teamSituation(state, teamId);
      const defendingTeamId = this.opponent(teamId);

      if (scoringSituation === "PP") {
        shooter.stats.powerPlayGoals += 1;
        state.powerPlayGoals[teamId] += 1;
      } else if (scoringSituation === "PK") {
        shooter.stats.shorthandedGoals += 1;
        state.shorthandedGoals[teamId] += 1;
      }

      // NHL +/- excludes power-play goals but includes even-strength, OT and
      // shorthanded goals. Goalies are not part of the skater on-ice arrays.
      if (scoringSituation !== "PP") {
        for (const id of state.onIce[teamId]) {
          const player = this.teams[teamId].playerById[id];
          if (player) player.stats.plusMinus += 1;
        }
        for (const id of state.onIce[defendingTeamId]) {
          const player = this.teams[defendingTeamId].playerById[id];
          if (player) player.stats.plusMinus -= 1;
        }
      }

      state.score[teamId] += 1;
      shooter.stats.goals += 1;
      shooter.stats.points += 1;
      if (emptyNet) goalie.stats.emptyNetGoals += 1;
      else goalie.stats.goalsAgainst += 1;
      const forcedAssistIds = Array.isArray(options.forcedAssistIds)
        ? options.forcedAssistIds
            .filter((id) => id && id !== shooter.id && team.playerById[id] && !this.isInjured(state, id))
            .filter((id, index, array) => array.indexOf(id) === index)
            .slice(0, 2)
        : null;
      const assistIds = forcedAssistIds ?? state.assistQueue
        .filter((id) => id !== shooter.id && !this.isInjured(state, id))
        .filter((id, index, array) => array.indexOf(id) === index)
        .slice(-2)
        .reverse();
      assistIds.forEach((id) => {
        const player = team.playerById[id];
        if (player) {
          player.stats.assists += 1;
          player.stats.points += 1;
        }
      });
      const replay = this.createGoalReplay(state, teamId, shooter, assistIds, {
        ...shot, screeningPlayerId: screened ? screenCandidate?.id ?? null : null
      });
      const assistText = assistIds.length
        ? ` Assists: ${assistIds.map((id) => this.shortName(team.playerById[id])).join(", ")}.`
        : " Unassisted.";
      this.addEvent(
        state,
        "goal",
        emptyNet
          ? `GOAL — ${shooter.name} scores into the empty net on a ${this.shotDescription(shot)}.${assistText}`
          : `GOAL — ${shooter.name} scores on a ${this.shotDescription(shot)}.${assistText}`,
        {
          teamId,
          playerId: shooter.id,
          location: origin,
          mapType: "shot",
          outcome: "goal",
          details: {
            ...shot,
            goalProbability,
            goalieAttributeUsed: emptyNet ? null : shot.actualTarget,
            screeningPlayerId: screened ? screenCandidate?.id ?? null : null,
            plannedAssistCount: Number.isInteger(options.plannedAssistCount) ? options.plannedAssistCount : null,
            assists: assistIds
          },
          replay
        }
      );
      if (!emptyNet) this.maybeGoalieCollisionInjury(state, goalie, shot);
      this.releaseMinorAfterPowerPlayGoal(state, teamId);
      state.assistQueue = [];
      state.possessionTeam = null;
      state.puckCarrierId = null;
      state.puck = { x: 100, y: 42.5 };
      state.nextFaceoff = { x: 100, y: 42.5, reason: "goal" };
      state.lastContext = "goal";
      return { goal: true, stopped: true };
    }

    goalie.stats.saves += 1;
    const save = this.resolveSaveOutcome(state, goalie, shot);
    const reboundLocation = save.outcome === "covered"
      ? null
      : this.calculateReboundLocation(state, shot, goalie, save.saveType, save.outcome);
    const saveText = save.outcome === "covered"
      ? `${goalie.name} tracks ${shooter.name}'s ${technique} from the ${region} and covers it.`
      : save.outcome === "controlled"
        ? `${goalie.name} steers ${shooter.name}'s ${technique} safely away from the slot.`
        : `${goalie.name} stops ${shooter.name}, but leaves a dangerous rebound.`;

    this.addEvent(
      state,
      "shot",
      saveText,
      {
        teamId,
        playerId: shooter.id,
        secondaryPlayerId: goalie.id,
        location: origin,
        mapType: "shot",
        outcome: "save",
        details: {
          ...shot,
          goalProbability,
          saveOutcome: save.outcome,
          saveType: save.saveType,
          goalieAttributeUsed: shot.actualTarget,
          screeningPlayerId: screened ? screenCandidate?.id ?? null : null,
          reboundLocation
        }
      }
    );

    const goalieInjury = this.maybeGoalieCollisionInjury(state, goalie, shot);

    if (save.outcome === "covered") {
      state.possessionTeam = null;
      state.puckCarrierId = null;
      state.assistQueue = [];
      state.puck = { x: this.ownGoalX(defendingTeamId, state.period), y: 42.5 };
      state.nextFaceoff = {
        ...this.faceoffLocationForStoppage(state, defendingTeamId, origin.y),
        reason: "covered save"
      };
      state.lastContext = "stoppage";
      return { goal: false, stopped: true };
    }

    if (save.outcome === "controlled" && !goalieInjury && this.tryGoaliePuckPlay(state, goalie, reboundLocation, teamId)) {
      return { goal: false, stopped: false };
    }

    state.puck = reboundLocation;
    state.possessionTeam = null;
    state.puckCarrierId = null;
    const winner = this.resolveLoosePuck(state, reboundLocation, teamId, "rebound");
    if (!winner) return { goal: false, stopped: false };
    // Any saved shot that is recovered by the attacking team is a legitimate
    // previous offensive touch. Preserve it for a possible rebound assist,
    // not only on the subset classified as "dangerous" rebounds.
    if (winner.teamId === teamId) this.addAssistCandidate(state, shooter.id);
    state.lastContext = winner.teamId === teamId ? "rebound" : "rebound-recovery";

    if (
      save.outcome === "dangerous" &&
      winner.teamId === teamId &&
      (options.reboundDepth ?? 0) < 2 &&
      state.clock > 1
    ) {
      this.advanceClock(state, this.random.range(0.7, 1.8), "shot");
      const priorAssistIds = Array.isArray(options.forcedAssistIds)
        ? options.forcedAssistIds
        : state.assistQueue.slice().reverse();
      const reboundAssistIds = [shooter.id, ...priorAssistIds]
        .filter((id) => id && id !== winner.player.id && team.playerById[id])
        .filter((id, index, array) => array.indexOf(id) === index)
        .slice(0, 2);
      return this.simulateShot(state, teamId, {
        context: "rebound",
        shooter: winner.player,
        reboundDepth: (options.reboundDepth ?? 0) + 1,
        plannedAssistCount: reboundAssistIds.length,
        forcedAssistIds: reboundAssistIds
      });
    }

    return { goal: false, stopped: false };
  }

  penaltyCatalog() {
    return {
      "Tripping": { group: "stick", weight: 1.4 },
      "Slashing": { group: "stick", weight: 1.05 },
      "Elbowing": { group: "hit", weight: 0.35 },
      "High Sticking": { group: "stick", weight: 0.8 },
      "Cross Checking": { group: "hit", weight: 0.75 },
      "Boarding": { group: "hit", weight: 0.4 },
      "Charging": { group: "hit", weight: 0.35 },
      "Delay of Game": { group: "rule", weight: 0.45 },
      "Holding": { group: "stick", weight: 0.9 },
      "Hooking": { group: "stick", weight: 1.2 },
      "Interference": { group: "hit", weight: 0.95 },
      "Too Many Men": { group: "bench", weight: 0.32 },
      "Goaltender Interference": { group: "net", weight: 0.28 },
      "Roughing": { group: "scrum", weight: 0.48 },
      "Unsportsmanlike Conduct": { group: "scrum", weight: 0.14 }
    };
  }

  choosePenaltyType(context) {
    const catalog = this.penaltyCatalog();
    const entries = Object.entries(catalog);
    return this.random.weightedChoice(entries, ([, info]) => {
      let multiplier = 1;
      if (context === "stick" && info.group === "stick") multiplier = 3.2;
      if (context === "hit" && info.group === "hit") multiplier = 3.4;
      if (context === "line-change" && info.group === "bench") multiplier = 8;
      if (context === "net" && info.group === "net") multiplier = 8;
      if (context === "scrum" && info.group === "scrum") multiplier = 6;
      return info.weight * multiplier;
    })[0];
  }

  callPenalty(state, offenderTeamId, context = "random", location = state.puck) {
    const team = this.teams[offenderTeamId];
    const type = this.choosePenaltyType(context);
    let offender = null;
    if (type !== "Too Many Men") {
      offender = this.chooseOnIcePlayer(
        state,
        offenderTeamId,
        (player) =>
          (101 - player.discipline) * 0.8 +
          player.aggressiveness * (context === "hit" ? 0.35 : 0.12) +
          this.random.range(0, 10)
      );
    }

    let duration = 120;
    let severity = "minor";
    let releasableOnGoal = true;
    let affectsStrength = true;

    if (type === "High Sticking" && this.random.chance(0.055)) {
      duration = 240;
      severity = "double minor";
    }
    if (["Boarding", "Charging", "Cross Checking"].includes(type) && this.random.chance(0.018)) {
      duration = 300;
      severity = "major";
      releasableOnGoal = false;
    }

    const penalty = {
      id: `penalty-${this.eventId + 1}`,
      teamId: offenderTeamId,
      playerId: offender?.id ?? null,
      type,
      severity,
      originalDuration: duration,
      remaining: duration,
      releasableOnGoal,
      affectsStrength
    };
    const beforeOtPenalty = state.period === 4 && state.otCarryoverSkaters
      ? this.strengthCounts(state)
      : null;
    state.activePenalties.push(penalty);
    if (beforeOtPenalty && affectsStrength) {
      // If OT is temporarily 4v4 or 5v5 after an earlier penalty
      // expired, a new penalty changes that on-ice configuration.
      const otherTeamId = this.opponent(offenderTeamId);
      if (beforeOtPenalty[offenderTeamId] > 3) beforeOtPenalty[offenderTeamId] -= 1;
      else beforeOtPenalty[otherTeamId] = Math.min(5, beforeOtPenalty[otherTeamId] + 1);
      state.otCarryoverSkaters = beforeOtPenalty;
    }
    if (affectsStrength) {
      const beneficiaryId = this.opponent(offenderTeamId);
      // A double minor represents two consecutive minor opportunities; other
      // strength-changing penalties count as one opportunity in this prototype.
      state.powerPlayOpportunities[beneficiaryId] += severity === "double minor" ? 2 : 1;
    }
    state.pim[offenderTeamId] += duration / 60;
    if (offender) offender.stats.penaltyMinutes += duration / 60;
    this.refreshUnits(state, false);
    const offenderText = offender ? offender.name : team.name;
    this.addEvent(
      state,
      "penalty",
      `${offenderText} is called for ${type.toLowerCase()} — ${severity === "minor" ? "2:00" : severity === "double minor" ? "4:00" : "5:00"}.`,
      {
        teamId: offenderTeamId,
        playerId: offender?.id ?? null,
        location: { ...location },
        mapType: "penalty",
        outcome: type,
        details: { severity, duration, context }
      }
    );
    state.assistQueue = [];
    state.possessionTeam = null;
    state.puckCarrierId = null;
    state.nextFaceoff = {
      ...this.faceoffLocationForStoppage(state, offenderTeamId, location.y),
      reason: "penalty"
    };
  }

  simulateHit(state, hitterTeamId) {
    const victimTeamId = this.opponent(hitterTeamId);
    const victim = this.teams[victimTeamId].playerById[state.puckCarrierId] ?? null;
    if (!victim || !state.positions[victim.id]) return;

    const victimPos = state.positions[victim.id];
    const hitterTeam = this.teams[hitterTeamId];
    const candidates = state.onIce[hitterTeamId]
      .map((id) => {
        const player = hitterTeam.playerById[id];
        const pos = state.positions[id];
        if (!player || !pos) return null;
        const distance = Math.hypot(pos.x - victimPos.x, pos.y - victimPos.y);
        if (distance > 22.0) return null;
        const score =
          player.bodyChecking * 0.36 + player.strength * 0.22 + player.aggressiveness * 0.16 +
          player.speed * 0.10 + player.acceleration * 0.08 + player.balance * 0.08 - distance * 1.8;
        return { player, distance, score };
      })
      .filter(Boolean)
      .sort((a, b) => b.score - a.score);
    const candidate = candidates[0];
    if (!candidate) {
      state.unresolvedPlay = { kind: "check", reason: "no opponent within reach" };
      return;
    }
    const hitter = candidate.player;

    const closeSpeed = Math.max(12, 17 + (hitter.speed - 80) * 0.12 + (hitter.acceleration - 80) * 0.08);
    const closeTime = this.clamp(candidate.distance / closeSpeed, 0.16, 1.05);
    this.setMovementOverride(state, hitter.id, victimPos, closeTime + 0.12);
    this.advanceClock(state, closeTime, "hit");
    const currentVictim = state.positions[victim.id] ?? victimPos;
    const currentHitter = state.positions[hitter.id] ?? currentVictim;
    const contactDistance = Math.hypot(currentHitter.x - currentVictim.x, currentHitter.y - currentVictim.y);
    if (contactDistance > 9.5) {
      state.unresolvedPlay = { kind: "check", reason: "missed contact", hitterId: hitter.id, contactDistance };
      return;
    }

    const location = { x: currentVictim.x, y: currentVictim.y };
    const legalScore =
      hitter.bodyChecking * 0.34 + hitter.discipline * 0.32 + hitter.balance * 0.12 + hitter.poise * 0.08 + hitter.strength * 0.14 +
      this.random.normal(0, 10);
    const dangerousScore =
      hitter.aggressiveness * 0.39 + (101 - hitter.discipline) * 0.31 + hitter.bodyChecking * 0.12 + hitter.strength * 0.08 +
      this.random.normal(0, 10);

    const weightDifference = (Number(hitter.weight) || 200) - (Number(victim.weight) || 200);
    const impact = this.clamp(
      0.78 +
      (hitter.bodyChecking - 80) * 0.018 +
      (hitter.strength - 80) * 0.012 +
      (hitter.speed - 80) * 0.008 +
      (hitter.aggressiveness - 80) * 0.006 +
      weightDifference * 0.004 -
      (victim.balance - 80) * 0.012 -
      (victim.strength - 80) * 0.006,
      0.42,
      2.25
    );

    if (dangerousScore > legalScore + 13 && this.random.chance(0.36)) {
      this.callPenalty(state, hitterTeamId, "hit", location);
      this.maybeCauseInjury(state, victim, {
        cause: "hit",
        baseProbability: 0.0052,
        impact: impact * 1.18,
        location,
        extra: { hitterId: hitter.id, penalizedHit: true }
      });
      return;
    }

    hitter.stats.hits += 1;
    state.hits[hitterTeamId] += 1;
    const hitterForce = hitter.bodyChecking * 0.46 + hitter.strength * 0.27 + hitter.balance * 0.08 + hitter.speed * 0.08 + hitter.aggressiveness * 0.11;
    const victimResistance = victim.balance * 0.40 + victim.puckControl * 0.31 + victim.strength * 0.17 + victim.agility * 0.12;
    const turnoverProbability = this.clamp(
      0.31 + (hitterForce - victimResistance) * 0.0105 + victim.fatigue * 0.055,
      0.14,
      0.66
    );
    const turnover = this.random.chance(turnoverProbability);
    this.addEvent(
      state,
      "hit",
      turnover
        ? `${hitter.name} separates ${victim.name} from the puck.`
        : `${hitter.name} finishes a hit on ${victim.name}.`,
      {
        teamId: hitterTeamId,
        playerId: hitter.id,
        secondaryPlayerId: victim.id,
        location,
        mapType: "hit",
        outcome: turnover ? "loose-puck" : "hit",
        details: { spatialHit: true, closingDistance: candidate.distance, contactDistance, impact, turnoverProbability }
      }
    );

    const injury = this.maybeCauseInjury(state, victim, {
      cause: "hit",
      baseProbability: 0.0040,
      impact,
      location,
      extra: { hitterId: hitter.id, turnover }
    });

    if (turnover || injury) {
      victim.stats.giveaways += turnover ? 1 : 0;
      const loose = {
        x: this.clamp(location.x + this.random.normal(0, 3.2), 2.5, 197.5),
        y: this.clamp(location.y + this.random.normal(0, 3.2), 2.5, 82.5)
      };
      state.puck = loose;
      state.possessionTeam = null;
      state.puckCarrierId = null;
      this.resolveLoosePuck(state, loose, victimTeamId, injury ? "puck left loose after injury" : "puck knocked loose by hit");
    }

    if (this.random.chance(0.0012)) {
      this.simulateFight(state, hitterTeamId, victimTeamId, location);
    }
  }

  simulateFight(state, teamAId, teamBId, location) {
    const fighterA = this.chooseOnIcePlayer(
      state,
      teamAId,
      (player) => player.fightingSkill * 0.42 + player.aggressiveness * 0.25 + player.strength * 0.23 + player.balance * 0.06 + player.poise * 0.04
    );
    const fighterB = this.chooseOnIcePlayer(
      state,
      teamBId,
      (player) => player.fightingSkill * 0.42 + player.aggressiveness * 0.25 + player.strength * 0.23 + player.balance * 0.06 + player.poise * 0.04
    );
    for (const fighter of [fighterA, fighterB]) {
      fighter.stats.penaltyMinutes += 5;
      state.pim[fighter.teamId] += 5;
      state.activePenalties.push({
        id: `fight-${fighter.id}-${this.eventId + 1}`,
        teamId: fighter.teamId,
        playerId: fighter.id,
        type: "Fighting",
        severity: "major",
        originalDuration: 300,
        remaining: 300,
        releasableOnGoal: false,
        affectsStrength: false
      });
    }
    this.addEvent(
      state,
      "fight",
      `${fighterA.name} and ${fighterB.name} drop the gloves. Both receive five-minute fighting majors.`,
      {
        teamId: teamAId,
        playerId: fighterA.id,
        secondaryPlayerId: fighterB.id,
        location: { ...location },
        details: { duration: 300 }
      }
    );
    for (const [fighter, opponent] of [[fighterA, fighterB], [fighterB, fighterA]]) {
      const fightImpact = this.clamp(
        0.75 + (opponent.fightingSkill - 80) * 0.015 + (opponent.strength - 80) * 0.01 - (fighter.balance - 80) * 0.006,
        0.5,
        1.65
      );
      this.maybeCauseInjury(state, fighter, {
        cause: "fight",
        baseProbability: 0.014,
        impact: fightImpact,
        location,
        extra: { opponentId: opponent.id }
      });
    }
    state.possessionTeam = null;
    state.puckCarrierId = null;
    state.assistQueue = [];
    state.nextFaceoff = { x: 100, y: 42.5, reason: "fight" };
  }

  simulateClear(state, teamId) {
    const team = this.teams[teamId];
    const previousPossessionTeam = state.possessionTeam;
    const clearer = team.playerById[state.puckCarrierId] ?? this.chooseOnIcePlayer(
      state,
      teamId,
      (player) => player.defensiveAwareness + player.strength + player.passing
    );
    this.setPossession(state, teamId, clearer.id, previousPossessionTeam !== teamId);

    const direction = this.attackDirection(teamId, state.period);
    const origin = { ...(state.positions[clearer.id] ?? state.puck) };
    const goalLineX = direction === 1 ? AVHL_RINK.goalLines.high : AVHL_RINK.goalLines.low;
    const fromOwnSideOfCenter = direction === 1 ? origin.x < 100 : origin.x > 100;
    const pressure = this.localPressure(state, clearer, this.opponent(teamId));
    const clearReleasePower = clearer.position.includes("D")
      ? clearer.slapShotPower * 0.65 + clearer.wristShotPower * 0.35
      : clearer.wristShotPower * 0.65 + clearer.slapShotPower * 0.35;
    const clearPower =
      124 +
      (clearer.strength - 80) * 0.46 +
      (clearer.passing - 80) * 0.30 +
      (clearReleasePower - 80) * 0.32 +
      (clearer.poise - 80) * 0.16 -
      clearer.fatigue * 12 -
      pressure * 10 +
      this.random.normal(0, 15);
    const travel = this.clamp(clearPower, 64, 176);
    const rawDestinationX = origin.x + direction * travel;
    const crossedGoalLine = direction === 1 ? rawDestinationX >= goalLineX : rawDestinationX <= goalLineX;
    const touchedProbability = this.clamp(0.18 + pressure * 0.24 + (clearer.passing - 80) * 0.002, 0.08, 0.46);
    const touched = this.random.chance(touchedProbability);
    const shorthanded = this.teamSituation(state, teamId) === "PK";
    const icing = fromOwnSideOfCenter && crossedGoalLine && !touched && !shorthanded;

    state.puck = {
      x: this.clamp(rawDestinationX, 1, 199),
      y: this.clamp(origin.y + this.random.normal(0, 7.5), 5, 80)
    };

    if (icing) {
      this.addEvent(
        state,
        "icing",
        `${clearer.name}'s clearing attempt crosses the far goal line untouched for icing.`,
        {
          teamId,
          playerId: clearer.id,
          location: { ...state.puck },
          details: { origin, destination: { ...state.puck }, crossedGoalLine: true, touched: false, spatialRule: true }
        }
      );
      state.possessionTeam = null;
      state.puckCarrierId = null;
      state.assistQueue = [];
      state.nextFaceoff = {
        ...this.faceoffLocationForStoppage(state, teamId, state.puck.y),
        reason: "icing"
      };
      state.lastContext = "icing";
      return;
    }

    if (touched) {
      const opponentId = this.opponent(teamId);
      const receiver = this.chooseOnIcePlayer(
        state,
        opponentId,
        (player) => player.defensiveAwareness + player.speed + player.puckControl
      );
      this.setPossession(state, opponentId, receiver.id, true);
      if (state.positions[receiver.id]) state.puck = { x: state.positions[receiver.id].x, y: state.positions[receiver.id].y };
      state.lastContext = "clear-retrieval";
      this.addEvent(
        state,
        "clear",
        `${clearer.name} sends it down ice and ${receiver.name} takes over.`,
        { teamId, playerId: clearer.id, secondaryPlayerId: receiver.id, location: { ...state.puck }, details: { origin, touched: true } }
      );
      return;
    }

    const resultingZone = this.zoneForTeam(state.puck.x, teamId, state.period);
    state.lastContext = resultingZone === "OZ" ? "dump-in" : "clear";
    state.puckCarrierId = null;
    state.possessionTeam = null;
    this.addEvent(
      state,
      "clear",
      `${clearer.name} clears the puck ${resultingZone === "OZ" ? "deep into the offensive zone" : "through the neutral zone"}.`,
      { teamId, playerId: clearer.id, location: { ...state.puck }, details: { origin, destination: { ...state.puck }, spatialRule: true } }
    );
    // Continue from a loose puck with an actual retrieval race.
    this.resolveLoosePuck(state, { ...state.puck }, teamId, resultingZone === "OZ" ? "dump-in" : "clear");
  }

  simulatePossessionStep(state) {
    this.updateGoaliePulls(state);

    if (state.nextFaceoff) {
      this.simulateFaceoff(state, state.nextFaceoff, state.nextFaceoff.reason);
      return;
    }

    if (!state.possessionTeam || !state.puckCarrierId) {
      // A live loose puck stays live. Faceoffs now require an actual stoppage.
      this.resolveLoosePuck(state, { ...state.puck }, null, "loose puck");
      return;
    }

    const teamId = state.possessionTeam;
    const opponentId = this.opponent(teamId);
    let zone = this.zoneForTeam(state.puck.x, teamId, state.period);
    state.zone = zone;
    const dt = zone === "OZ"
      ? this.random.range(4.0, 8.6)
      : zone === "NZ"
        ? this.random.range(6, 12.5)
        : this.random.range(5, 11.5);
    // Continuous puck recovery restores previously lost playing time. Pace
    // possession decisions slightly more deliberately to keep aggregate shot
    // and goal volume close to the existing V7 calibration. Every second
    // still advances physical movement, fatigue, possession and penalties.
    this.advanceClock(state, dt * 1.08, "play");
    if (state.clock <= 0 || state.nextFaceoff) return;

    // A possession step can last several seconds. The puck may legitimately
    // change zones during that interval, so never execute an OZ/NZ/DZ decision
    // from a stale zone classification sampled before the clock advanced.
    zone = this.zoneForTeam(state.puck.x, teamId, state.period);
    state.zone = zone;
    this.maybeChangeLines(state, zone !== "OZ" && this.random.chance(0.35));
    const roll = this.random.next();
    const tactics = this.possessionTactics(state, teamId);
    const situation = this.teamSituation(state, teamId);

    if (zone === "OZ") {
      if (roll < tactics.shoot) {
        // Every primary scoring chance gets an explicit 6/16/78 assist
        // setup, built from actual completed passes so the scorer/assist
        // credits and the replay are the same play rather than separate rolls.
        const scoringSetup = this.prepareScoringChance(state, teamId, state.lastContext);
        if (!scoringSetup) return;
        this.simulateShot(state, teamId, scoringSetup);
      } else if (roll < tactics.pass) {
        this.simulatePass(state, teamId, "cycle");
      } else if (roll < tactics.hit) {
        this.simulateHit(state, opponentId);
      } else if (roll < tactics.takeaway) {
        const carrier = this.teams[teamId].playerById[state.puckCarrierId];
        const takeaway = carrier ? this.chooseTakeawayPlayer(state, opponentId, carrier.id, 9.5) : null;
        if (takeaway) {
          const carrierPos = state.positions[carrier.id] ?? state.puck;
          const closeTime = this.clamp(takeaway.distance / 18, 0.18, 0.55);
          this.setMovementOverride(state, takeaway.player.id, carrierPos, closeTime + 0.12);
          this.advanceClock(state, closeTime, "takeaway");
          takeaway.player.stats.takeaways += 1;
          carrier.stats.giveaways += 1;
          const position = state.positions[takeaway.player.id] ?? carrierPos;
          state.puck = { x: position.x, y: position.y };
          this.setPossession(state, opponentId, takeaway.player.id, true);
          state.lastContext = "turnover";
          this.addEvent(
            state,
            "turnover",
            `${takeaway.player.name} closes on ${carrier.name} and strips the puck in the defensive zone.`,
            {
              teamId: opponentId,
              playerId: takeaway.player.id,
              secondaryPlayerId: carrier.id,
              location: { ...state.puck },
              details: { spatialTakeaway: true, closingDistance: takeaway.distance }
            }
          );
        } else {
          this.addEvent(state, "possession", `${carrier.name} keeps possession under pressure.`, { teamId, playerId: carrier.id, location: { ...state.puck } });
        }
      } else if (roll < tactics.penalty) {
        this.callPenalty(state, this.random.chance(0.72) ? opponentId : teamId, this.random.chance(0.65) ? "stick" : "net", state.puck);
      } else if (roll < tactics.cycle) {
        const carrier = this.teams[teamId].playerById[state.puckCarrierId];
        const current = state.positions[carrier.id] ?? state.puck;
        const direction = this.attackDirection(teamId, state.period);
        let targetX = current.x + direction * this.random.range(-3, 5);
        if (carrier.position.includes("D")) {
          const goalLineX = direction === 1 ? AVHL_RINK.goalLines.high : AVHL_RINK.goalLines.low;
          const deepestDefenseX = goalLineX - direction * 18;
          targetX = direction === 1 ? Math.min(targetX, deepestDefenseX) : Math.max(targetX, deepestDefenseX);
        }
        const target = {
          x: this.clamp(targetX, 3, 197),
          y: this.clamp(current.y + this.random.normal(0, 10), 4, 81)
        };
        const carryTime = this.clamp(Math.hypot(target.x - current.x, target.y - current.y) / 13, 0.35, 1.15);
        this.setMovementOverride(state, carrier.id, target, carryTime + 0.12);
        this.advanceClock(state, carryTime, "cycle");
        const position = state.positions[carrier.id] ?? target;
        state.puck = { x: position.x, y: position.y };
        state.lastContext = "cycle";
        this.addEvent(
          state,
          "possession",
          `${carrier.name} protects the puck and continues the offensive-zone cycle.`,
          { teamId, playerId: carrier.id, location: { ...state.puck }, details: { carryTarget: target } }
        );
      } else {
        this.simulateClear(state, opponentId);
      }
      return;
    }

    if (zone === "NZ") {
      // 3v3 skaters prioritize controlled entries. Penalty killers favor
      // clearing dumps while the man advantage favors controlled entry.
      if (situation === "OT" && roll < 0.62) {
        this.simulateZoneEntry(state, teamId, false);
      } else if (situation === "OT" && roll < 0.67) {
        this.simulatePass(state, teamId, "entry");
      } else if (situation === "PK" && roll < 0.12) {
        this.simulateZoneEntry(state, teamId, false);
      } else if (situation === "PK" && roll < 0.56) {
        this.simulateZoneEntry(state, teamId, true);
      } else if (situation === "PP" && roll < 0.62) {
        this.simulateZoneEntry(state, teamId, false);
      } else if (roll < 0.36) {
        this.simulateZoneEntry(state, teamId, false);
      } else if (roll < 0.515) {
        this.simulateZoneEntry(state, teamId, true);
      } else if (roll < 0.7) {
        this.simulatePass(state, teamId, "entry");
      } else if (roll < 0.82) {
        // The old 38% branch asked the carrier's OWN teammate to hit him;
        // simulateHit correctly declined, silently wasting the entire step.
        // Preserve the original split between a defensive challenge and
        // uncontested controlled movement, without inventing an extra hit.
        if (this.random.chance(0.62)) this.simulateHit(state, opponentId);
        else state.unresolvedPlay = { kind: "carry", reason: "controlled regroup" };
      } else if (roll < 0.925) {
        const carrier = this.teams[teamId].playerById[state.puckCarrierId];
        const takeaway = carrier ? this.chooseTakeawayPlayer(state, opponentId, carrier.id, 11.5) : null;
        if (takeaway) {
          const carrierPos = state.positions[carrier.id] ?? state.puck;
          const closeTime = this.clamp(takeaway.distance / 20, 0.18, 0.58);
          this.setMovementOverride(state, takeaway.player.id, carrierPos, closeTime + 0.12);
          this.advanceClock(state, closeTime, "takeaway");
          takeaway.player.stats.takeaways += 1;
          carrier.stats.giveaways += 1;
          const position = state.positions[takeaway.player.id] ?? carrierPos;
          state.puck = { x: position.x, y: position.y };
          this.setPossession(state, opponentId, takeaway.player.id, true);
          state.lastContext = "turnover";
          this.addEvent(
            state,
            "turnover",
            `${takeaway.player.name} closes the gap and forces a neutral-zone turnover.`,
            {
              teamId: opponentId,
              playerId: takeaway.player.id,
              secondaryPlayerId: carrier.id,
              location: { ...state.puck },
              details: { spatialTakeaway: true, closingDistance: takeaway.distance }
            }
          );
        } else {
          this.addEvent(state, "possession", `${carrier.name} escapes the pressure and keeps the puck moving.`, { teamId, playerId: carrier.id, location: { ...state.puck } });
        }
      } else {
        const carrier = this.teams[teamId].playerById[state.puckCarrierId];
        const direction = this.attackDirection(teamId, state.period);
        const blueLine = this.attackingBlueLine(teamId, state.period);
        const targetX = blueLine - direction * this.random.range(5, 11);
        const current = state.positions[carrier.id] ?? state.puck;
        const target = {
          x: this.clamp(targetX, 78, 122),
          y: this.clamp(current.y + this.random.normal(0, 5), 10, 75)
        };
        const regroupTime = this.clamp(Math.hypot(target.x - current.x, target.y - current.y) / 15, 0.4, 1.25);
        this.setMovementOverride(state, carrier.id, target, regroupTime + 0.12);
        this.advanceClock(state, regroupTime, "regroup");
        const position = state.positions[carrier.id] ?? target;
        state.puck = { x: position.x, y: position.y };
        state.lastContext = "regroup";
        this.addEvent(
          state,
          "possession",
          `${carrier.name} regroups in the neutral zone while teammates tag up.`,
          { teamId, playerId: carrier.id, location: { ...state.puck }, details: { carryTarget: target } }
        );
      }
      return;
    }

    if (situation === "OT" && roll < 0.64) {
      this.simulateBreakout(state, teamId);
    } else if (situation === "PK" && roll < 0.12) {
      this.simulateBreakout(state, teamId);
    } else if (situation === "PK" && roll < 0.60) {
      this.simulateClear(state, teamId);
    } else if (situation === "PP" && roll < 0.69) {
      this.simulateBreakout(state, teamId);
    } else if (roll < 0.4) {
      this.simulateBreakout(state, teamId);
    } else if (roll < 0.6) {
      this.simulatePass(state, teamId, "breakout");
    } else if (roll < 0.78) {
      this.simulateClear(state, teamId);
    } else if (roll < 0.86) {
      this.simulateHit(state, opponentId);
    } else if (roll < 0.96) {
      const carrier = this.teams[teamId].playerById[state.puckCarrierId];
      const takeaway = carrier ? this.chooseTakeawayPlayer(state, opponentId, carrier.id, 10) : null;
      if (takeaway) {
        const carrierPos = state.positions[carrier.id] ?? state.puck;
        const closeTime = this.clamp(takeaway.distance / 18, 0.2, 0.62);
        this.setMovementOverride(state, takeaway.player.id, carrierPos, closeTime + 0.15);
        this.advanceClock(state, closeTime, "forecheck");
        takeaway.player.stats.takeaways += 1;
        carrier.stats.giveaways += 1;
        const position = state.positions[takeaway.player.id] ?? carrierPos;
        state.puck = { x: position.x, y: position.y };
        this.setPossession(state, opponentId, takeaway.player.id, true);
        state.lastContext = "forecheck-turnover";
        this.addEvent(
          state,
          "turnover",
          `${takeaway.player.name} closes from the forecheck and creates a dangerous turnover.`,
          {
            teamId: opponentId,
            playerId: takeaway.player.id,
            secondaryPlayerId: carrier.id,
            location: { ...state.puck },
            details: { spatialTakeaway: true, closingDistance: takeaway.distance }
          }
        );
      } else {
        this.addEvent(state, "possession", `${carrier.name} absorbs the forecheck and keeps possession.`, { teamId, playerId: carrier.id, location: { ...state.puck } });
      }
    } else if (roll < 0.975) {
      this.callPenalty(state, teamId, this.random.chance(0.72) ? "stick" : "random", state.puck);
    } else {
      const carrier = this.teams[teamId].playerById[state.puckCarrierId];
      this.addEvent(
        state,
        "possession",
        `${carrier.name} circles back and waits for support.`,
        { teamId, playerId: carrier.id, location: { ...state.puck } }
      );
    }
  }

  recordRetainedPossession(state, startPuck) {
    const teamId = state.possessionTeam;
    const carrier = teamId && this.teams[teamId]?.playerById[state.puckCarrierId];
    if (!carrier || this.isInjured(state, carrier.id) || !state.onIce[teamId].includes(carrier.id)) return;
    const zone = this.zoneForTeam(state.puck.x, teamId, state.period);
    const zoneName = { OZ: "offensive zone", NZ: "neutral zone", DZ: "defensive zone" }[zone];
    const priorZone = this.zoneForTeam(startPuck.x, teamId, state.period);
    const displacement = Math.hypot(state.puck.x - startPuck.x, state.puck.y - startPuck.y);
    const decision = state.unresolvedPlay || {};
    const hitter = decision.hitterId && this.getPlayerById(decision.hitterId);
    let text;
    if (decision.reason === "missed contact" && hitter && !this.isInjured(state, hitter.id)) {
      text = `${carrier.name} eludes ${hitter.name}'s attempted check and keeps the puck in the ${zoneName}.`;
    } else if (decision.kind === "pass") {
      text = `${carrier.name} finds no available passing lane and retains control in the ${zoneName}.`;
    } else if (zone !== priorZone) {
      text = `${carrier.name} carries the puck into the ${zoneName}.`;
    } else if (displacement >= 3) {
      text = `${carrier.name} skates with control in the ${zoneName}${decision.kind === "check" ? " beyond the defender's reach" : ""}.`;
    } else {
      text = `${carrier.name} retains control in the ${zoneName}${decision.kind === "check" ? " as the defense holds its lanes" : ""}.`;
    }
    // Report the ACTUAL result of a failed action or executed movement. No
    // pass, shot, hit, turnover, RNG draw or extra clock time is manufactured.
    this.addEvent(state, "possession", text, {
      teamId, playerId: carrier.id, location: { ...state.puck },
      details: { retainedPossession: true, decision, from: startPuck, to: { ...state.puck }, displacement }
    });
  }

  simulatePeriod(state, period, lengthSeconds, overtime = false) {
    state.period = period;
    const periodStartedAt = state.absoluteTime;
    state.loosePuckChase = null;
    state.periodLength = lengthSeconds;
    state.clock = lengthSeconds;
    state.nextFaceoff = null;
    state.possessionTeam = null;
    state.puckCarrierId = null;
    state.assistQueue = [];
    state.puck = { x: 100, y: 42.5 };
    state.lastContext = "faceoff";
    state.goaliePulled[this.homeId] = false;
    state.goaliePulled[this.awayId] = false;
    state.activePenalties = state.activePenalties.filter((penalty) => penalty.remaining > 0);
    state.otCarryoverSkaters = null;
    this.refreshUnits(state, true);
    this.initializePeriodPositions(state);
    this.addEvent(
      state,
      "period-start",
      `${this.periodLabel(period)} period begins.`,
      { location: { x: 100, y: 42.5 } }
    );
    this.simulateFaceoff(state, { x: 100, y: 42.5 }, "period start");

    // V7: no hard event-count timeout may silently fast-forward the clock.
    // Long stoppage/faceoff sequences can legitimately require >1,200 actions.
    // Only actual clock movement can complete regulation or non-scoring OT.
    let periodSteps = 0;
    let stagnantSteps = 0;
    const maximumSteps = Math.max(10000, Math.ceil(lengthSeconds * 12));
    while (state.clock > 0.0001) {
      const clockBefore = state.clock;
      const scoreBefore = { ...state.score };
      const eventBefore = this.events.length;
      const startPuck = { ...state.puck };
      state.unresolvedPlay = null;
      this.simulatePossessionStep(state);
      periodSteps += 1;
      if (!Number.isFinite(state.clock) || !Number.isFinite(state.absoluteTime)) {
        throw new Error("Simulation invariant: invalid period clock.");
      }
      // Each completed possession decision must resolve visibly even when a
      // defender cannot make contact or a proposed pass has no legal lane.
      // This records real, already-simulated movement/control, not filler.
      const incidentalEvents = this.events.slice(eventBefore).every(e =>
        ["goalie-pull", "goalie-return", "penalty-end"].includes(e.type));
      if (state.clock > 0.0001 && !state.nextFaceoff && state.clock < clockBefore - 0.000001 &&
          incidentalEvents && state.absoluteTime - this.events.at(-1).absoluteTime > 2 &&
          state.possessionTeam && state.puckCarrierId) {
        this.recordRetainedPossession(state, startPuck);
      }
      if (overtime && (state.score[this.homeId] !== scoreBefore[this.homeId] || state.score[this.awayId] !== scoreBefore[this.awayId])) {
        state.clock = 0;
        return true;
      }
      // Repeated zero-time stoppages should never exhaust the old 1,200
      // action budget. Keep simulation moving in small, physically tracked
      // increments rather than deleting all unplayed minutes.
      if (state.clock >= clockBefore - 0.000001) {
        stagnantSteps += 1;
        if (stagnantSteps >= 24) {
          this.advanceClock(state, Math.min(0.25, state.clock), "play");
          stagnantSteps = 0;
        }
      } else {
        stagnantSteps = 0;
      }
      if (periodSteps > maximumSteps && state.clock > 0.0001) {
        // Never publish an invalid final score or replay with missing minutes.
        throw new Error(
          `Simulation could not finish ${this.periodLabel(period)} period: ${this.formatClock(state.clock)} remaining after ${periodSteps} steps.`
        );
      }
    }

    if (Math.abs(state.absoluteTime - periodStartedAt - lengthSeconds) > 0.001) {
      throw new Error("Simulation invariant: period elapsed time does not match its scheduled length.");
    }
    state.clock = 0;
    this.addEvent(state, "period-end", `${this.periodLabel(period)} period ends.`);
    return false;
  }

  simulateShootoutAttempt(state, teamId, shooter, attemptNumber) {
    const opponentId = this.opponent(teamId);
    const goalie = this.teams[opponentId].goalie;
    goalie.stats.shootoutShotsAgainst += 1;
    const shooterScore =
      shooter.deking * 0.28 +
      shooter.puckControl * 0.18 +
      shooter.poise * 0.24 +
      shooter.wristShotAccuracy * 0.2 +
      shooter.handEye * 0.1;
    const goalieScore =
      goalie.breakaway * 0.34 +
      goalie.angles * 0.18 +
      goalie.pokeCheck * 0.16 +
      goalie.poise * 0.18 +
      goalie.agility * 0.14;
    const goalProbability = this.clamp(0.31 + (shooterScore - goalieScore) * 0.006, 0.16, 0.48);
    const scored = this.random.chance(goalProbability);
    if (scored) goalie.stats.shootoutGoalsAgainst += 1;
    else goalie.stats.shootoutSaves += 1;
    state.shootout.attempts[teamId] += 1;
    if (scored) state.shootout.goals[teamId] += 1;

    const direction = this.attackDirection(teamId, 3);
    const location = {
      x: direction === 1 ? this.random.range(171, 184) : this.random.range(16, 29),
      y: this.random.range(31, 54)
    };
    this.addEvent(
      state,
      "shootout-attempt",
      scored
        ? `${shooter.name} scores in the shootout.`
        : `${shooter.name} is stopped by ${goalie.name} in the shootout.`,
      {
        teamId,
        playerId: shooter.id,
        secondaryPlayerId: goalie.id,
        location,
        mapType: "shot",
        outcome: scored ? "goal" : "save",
        details: { attemptNumber, goalProbability, shootout: true }
      }
    );
    return scored;
  }

  shootoutClinched(state, completedRegulationAttempts) {
    const homeGoals = state.shootout.goals[this.homeId];
    const awayGoals = state.shootout.goals[this.awayId];
    const homeRemaining = Math.max(0, 3 - state.shootout.attempts[this.homeId]);
    const awayRemaining = Math.max(0, 3 - state.shootout.attempts[this.awayId]);
    if (!completedRegulationAttempts) {
      if (homeGoals > awayGoals + awayRemaining) return this.homeId;
      if (awayGoals > homeGoals + homeRemaining) return this.awayId;
      return null;
    }
    return homeGoals === awayGoals ? null : homeGoals > awayGoals ? this.homeId : this.awayId;
  }

  shootoutShooterForRound(state, teamId, round) {
    const team = this.teams[teamId];
    const unavailable = this.unavailablePlayerIds(state, teamId);
    const eligibleOrder = team.shootoutOrder.filter((id) => !unavailable.has(id));
    if (!eligibleOrder.length) throw new Error(`No eligible shootout skaters for ${team.name}.`);
    return team.playerById[eligibleOrder[(round - 1) % eligibleOrder.length]];
  }

  simulateShootout(state) {
    state.period = "SO";
    state.clock = 0;
    state.shootout = {
      goals: { [this.homeId]: 0, [this.awayId]: 0 },
      attempts: { [this.homeId]: 0, [this.awayId]: 0 }
    };
    this.addEvent(state, "shootout-start", "The game moves to a three-round shootout.");
    const firstTeamId = this.random.chance(0.5) ? this.homeId : this.awayId;
    const secondTeamId = this.opponent(firstTeamId);

    for (let round = 0; round < 3; round += 1) {
      for (const teamId of [firstTeamId, secondTeamId]) {
        const shooter = this.shootoutShooterForRound(state, teamId, round + 1);
        this.simulateShootoutAttempt(state, teamId, shooter, round + 1);
        const winner = this.shootoutClinched(state, false);
        if (winner) {
          state.score[winner] += 1;
          this.addEvent(state, "shootout", `${this.teams[winner].name} clinch the shootout early.`, { teamId: winner });
          return winner;
        }
      }
    }

    let winner = this.shootoutClinched(state, true);
    let suddenDeathRound = 4;
    // Continue paired sudden-death rounds until one team actually wins.
    // All eligible shooters are used before anyone repeats.
    while (!winner) {
      for (const teamId of [firstTeamId, secondTeamId]) {
        const shooter = this.shootoutShooterForRound(state, teamId, suddenDeathRound);
        this.simulateShootoutAttempt(state, teamId, shooter, suddenDeathRound);
      }
      const homeGoals = state.shootout.goals[this.homeId];
      const awayGoals = state.shootout.goals[this.awayId];
      if (homeGoals !== awayGoals) winner = homeGoals > awayGoals ? this.homeId : this.awayId;
      suddenDeathRound += 1;
    }

    state.score[winner] += 1;
    this.addEvent(state, "shootout", `${this.teams[winner].name} win the shootout.`, { teamId: winner });
    return winner;
  }

  buildFinalSummary(state) {
    const skaters = Object.values(this.teams).flatMap((team) => team.players);
    const leaders = skaters
      .filter((player) => player.stats.points > 0)
      .sort((a, b) => b.stats.points - a.stats.points || b.stats.goals - a.stats.goals)
      .slice(0, 8)
      .map((player) => ({
        id: player.id,
        teamId: player.teamId,
        name: player.name,
        number: player.number,
        goals: player.stats.goals,
        assists: player.stats.assists,
        points: player.stats.points
      }));

    const skaterRows = {};
    const goalieRows = {};
    const teamStats = {};
    const injuryByPlayerId = Object.fromEntries((state.injuries ?? []).map((injury) => [injury.playerId, injury]));

    for (const teamId of [this.awayId, this.homeId]) {
      const team = this.teams[teamId];
      skaterRows[teamId] = team.players.map((player) => ({
        id: player.id,
        avhlId: player.avhlId ?? null,
        name: player.name,
        number: player.number,
        position: player.position,
        listedPosition: player.listedPosition ?? player.position,
        overall: player.overall,
        positionFamiliarity: player.positionFamiliarity,
        injury: injuryByPlayerId[player.id] ? this.clone(injuryByPlayerId[player.id]) : null,
        ...this.clone(player.stats)
      }));

      goalieRows[teamId] = team.goalies.map((goalie) => ({
        id: goalie.id,
        avhlId: goalie.avhlId ?? null,
        name: goalie.name,
        number: goalie.number,
        starter: goalie.id === team.starterId,
        activeAtEnd: goalie.id === team.goalie.id,
        overall: goalie.overall,
        injury: injuryByPlayerId[goalie.id] ? this.clone(injuryByPlayerId[goalie.id]) : null,
        ...this.clone(goalie.stats)
      }));

      const teamInjuries = (state.injuries ?? []).filter((injury) => injury.teamId === teamId);
      teamStats[teamId] = {
        score: state.score[teamId],
        shots: state.shots[teamId],
        attempts: state.attempts[teamId],
        hits: state.hits[teamId],
        timeOnAttack: state.timeOnAttack[teamId],
        passAttempts: state.passAttempts[teamId],
        passCompletions: state.passCompletions[teamId],
        faceoffsWon: state.faceoffs[teamId],
        penaltyMinutes: state.pim[teamId],
        powerPlayGoals: state.powerPlayGoals[teamId],
        powerPlayOpportunities: state.powerPlayOpportunities[teamId],
        powerPlayTime: state.powerPlayTime[teamId],
        shorthandedGoals: state.shorthandedGoals[teamId],
        injuries: teamInjuries.length,
        manGamesLostProjected: teamInjuries.reduce((sum, injury) => sum + (Number(injury.gamesMissed) || 0), 0)
      };
    }

    const aggregateGoalieStats = (teamId) => {
      const rows = goalieRows[teamId];
      return rows.reduce((total, row) => {
        for (const key of ["shotsAgainst", "saves", "goalsAgainst", "toi", "shootoutShotsAgainst", "shootoutSaves", "shootoutGoalsAgainst", "emptyNetGoals", "penaltyMinutes", "goals", "assists", "points"]) {
          total[key] = (total[key] || 0) + (Number(row[key]) || 0);
        }
        return total;
      }, {});
    };

    return {
      score: { ...state.score },
      shots: { ...state.shots },
      attempts: { ...state.attempts },
      hits: { ...state.hits },
      faceoffs: { ...state.faceoffs },
      pim: { ...state.pim },
      passAttempts: { ...state.passAttempts },
      passCompletions: { ...state.passCompletions },
      timeOnAttack: { ...state.timeOnAttack },
      powerPlayOpportunities: { ...state.powerPlayOpportunities },
      powerPlayGoals: { ...state.powerPlayGoals },
      powerPlayTime: { ...state.powerPlayTime },
      shorthandedGoals: { ...state.shorthandedGoals },
      injuries: this.clone(state.injuries ?? []),
      teamStats,
      skaters: skaterRows,
      goalieRows,
      leaders,
      goalies: {
        [this.homeId]: aggregateGoalieStats(this.homeId),
        [this.awayId]: aggregateGoalieStats(this.awayId)
      },
      ratingModel: {
        version: AVHL_ENGINE_VERSION,
        goaliePullStrategy: {
          [this.homeId]: this.clone(this.teams[this.homeId].goaliePullStrategy),
          [this.awayId]: this.clone(this.teams[this.awayId].goaliePullStrategy)
        },
        syntheticRatings: false,
        skaterRatingsUsed: 26,
        goalieRatingsUsed: 20,
        rosterSource: {
          [this.homeId]: this.teams[this.homeId].rosterSource ?? "bundled",
          [this.awayId]: this.teams[this.awayId].rosterSource ?? "bundled"
        },
        csvRatedPlayers: Object.values(this.teams).reduce(
          (sum, team) => sum + team.players.filter((player) => player.ratingSource === "avhl-csv").length + team.goalies.filter((goalie) => goalie.ratingSource === "avhl-csv").length,
          0
        )
      }
    };
  }

  simulateScoreOnly() {
    this.headless = true;
    this.resetStats();
    this.events = [];
    this.eventId = 0;
    const state = this.createInitialState();

    this.simulatePeriod(state, 1, 1200, false);
    this.simulatePeriod(state, 2, 1200, false);
    this.simulatePeriod(state, 3, 1200, false);

    let finish = "REG";
    if (state.score[this.homeId] === state.score[this.awayId]) {
      finish = "OT";
      this.simulatePeriod(state, 4, 300, true);
    }

    if (state.score[this.homeId] === state.score[this.awayId]) {
      finish = "SO";
      this.simulateShootout(state);
    }

    return {
      seed: this.seed,
      homeId: this.homeId,
      awayId: this.awayId,
      homeScore: state.score[this.homeId],
      awayScore: state.score[this.awayId],
      finish,
    };
  }

  simulateGame() {
    this.resetStats();
    this.events = [];
    this.eventId = 0;
    const state = this.createInitialState();

    this.simulatePeriod(state, 1, 1200, false);
    this.simulatePeriod(state, 2, 1200, false);
    this.simulatePeriod(state, 3, 1200, false);

    if (state.score[this.homeId] === state.score[this.awayId]) {
      this.simulatePeriod(state, 4, 300, true);
    }

    if (state.score[this.homeId] === state.score[this.awayId]) {
      this.simulateShootout(state);
    }

    state.gameOver = true;
    state.clock = 0;
    const finalSummary = this.buildFinalSummary(state);
    this.addEvent(
      state,
      "final",
      `Final: ${this.teams[this.homeId].name} ${state.score[this.homeId]}, ${this.teams[this.awayId].name} ${state.score[this.awayId]}.`,
      { details: finalSummary }
    );

    return {
      seed: this.seed,
      homeId: this.homeId,
      awayId: this.awayId,
      teams: this.teams,
      events: this.events,
      finalSummary
    };
  }
}

window.SeededRandom = SeededRandom;
window.AVHLGameSimulator = AVHLGameSimulator;
window.AVHL_SIMULATOR_VERSION = AVHL_ENGINE_VERSION;

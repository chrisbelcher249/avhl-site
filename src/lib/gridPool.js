import { normalizePlayerId } from "./seasonSheets.js";
import { historicalPlayers } from "../../data/playerHistory.js";
import { players } from "../../data/players.js";

export const BASE_GAME = 728;
export const LAUNCH_DAY = "2026-12-20";
export const gridDay = (now = new Date()) => now.toLocaleDateString("sv-SE", {timeZone:"America/New_York"});

// Only add complete official games after the verified launch snapshot.
// A player's 2026–27 totals can span several teams but only one season.
export function extendGrid(base, finals, skaters, goalies) {
  const games = new Map();
  for (const r of finals) {
    if (r.gameId <= BASE_GAME || r.score === r.oppScore) continue;
    if (!games.has(r.gameId)) games.set(r.gameId, new Map());
    games.get(r.gameId).set(r.team, {skaters:new Map(), goalies:new Map()});
  }
  for (const [role, rows] of [["skaters",skaters],["goalies",goalies]]) {
    for (const r of rows) {
      if (r.playerId) games.get(r.gameId)?.get(r.team)?.[role].set(r.playerId,r);
    }
  }
  const history = new Map(historicalPlayers.map(p=>[p.id,p]));
  const profiles = new Map(players.map(p=>[p.id,p]));
  const changes = new Map();
  const original = new Map(base.pool.map(p=>[p[0],p]));
  let through = BASE_GAME;
  for (const [gameId, sides] of [...games].sort(([a],[b])=>a-b)) {
    if (sides.size!==2 || [...sides.values()].some(s=>s.skaters.size<18 || s.goalies.size<2)) {
      throw Error("Incomplete grid game "+gameId);
    }
    through=gameId;
    for (const side of sides.values()) {
      for (const r of [...side.skaters.values(),...side.goalies.values()]) {
        const id=r.playerId;
        if (!changes.has(id)) {
          const old=history.get(id), profile=profiles.get(id);
          const prior=old?.seasons.filter(s=>s.team).length||0;
          const p=original.get(id);
          const row=p?structuredClone(p):[id,profile?.name||r.name,profile?.position||r.position||"G",[],0,0,0,0,0];
          row[7]=prior+1;
          changes.set(id,row);
        }
        const p=changes.get(id);
        if(!p[3].includes(r.team))p[3].push(r.team);
        p[4]+=r.goals||0;
        p[5]+=r.assists||0;
        p[6]+=r.saves||0;
        p[8]=Math.max(p[8],p[4]-(history.get(id)?.career.g||0));
      }
    }
  }
  return {through,rows:[...changes.values()]};
}

export function parseGridTail([teams,skaters,goalies]){
  const fresh=rows=>rows.filter(r=>Number(r[0])>BASE_GAME);
  const common=r=>({gameId:Number(r[0]),team:String(r[2]).trim().toUpperCase()});
  const player=r=>({...common(r),playerId:normalizePlayerId(r[5]),name:String(r[6]||"")});
  return [
    fresh(teams).map(r=>({...common(r),score:Number(r[6]),oppScore:Number(r[7])})),
    fresh(skaters).map(r=>({...player(r),position:String(r[7]||"S"),goals:Number(r[9]),assists:Number(r[10])})),
    fresh(goalies).map(r=>({...player(r),position:"G",saves:Number(r[9]),goals:Number(r[15]),assists:Number(r[16])}))
  ];
}

import { unstable_cache } from "next/cache";
import { fetchSeasonSheet, SEASON_TABS } from "./seasonSheets.js";
import { parseTeamGameRows, parseSkaterGameRows, parseGoalieGameRows } from "./seasonStats.js";
import { readGridTail } from "./googleSheetsWrite.js";
import { parseGridTail, BASE_GAME, LAUNCH_DAY, extendGrid, gridDay } from "./gridPool.js";
import base from "../app/statistics/grid/players.json";

const baseline={through:BASE_GAME,rows:[]};
const readLatest=unstable_cache(async()=>{
  try {
    const tail=await readGridTail(BASE_GAME);
    if(tail.every(rows=>rows.some(r=>Number(r[0])===BASE_GAME))){
      return extendGrid(base,...parseGridTail(tail));
    }
  } catch {
    // Use the existing public season reader if the API or a tab is unavailable.
  }
  const read=async(tab,parse)=>{
    const {rows}=await fetchSeasonSheet(tab);
    const tail=rows.filter(r=>Number(r["Game ID"])>BASE_GAME);
    return parse(tail);
  };
  const finals=await read(SEASON_TABS.teamStats,parseTeamGameRows);
  if(!finals.length)return baseline;
  const [skaters,goalies]=await Promise.all([
    read(SEASON_TABS.skaterStats,parseSkaterGameRows),
    read(SEASON_TABS.goalieStats,parseGoalieGameRows)
  ]);
  return extendGrid(base,finals,skaters,goalies);
},["grid-latest-v1"],{tags:["grid-official-games"],revalidate:3600});

// SET NX makes the first board opened on a given Eastern date authoritative
// across visitors, concurrent requests, cold starts and deployments.
async function command(args){
  const url=process.env.UPSTASH_REDIS_REST_URL||process.env.KV_REST_API_URL||process.env.UPSTASH_REDIS_REST_KV_REST_API_URL;
  const token=process.env.UPSTASH_REDIS_REST_TOKEN||process.env.KV_REST_API_TOKEN||process.env.UPSTASH_REDIS_REST_KV_REST_API_TOKEN;
  if(!url||!token)throw Error("Grid storage unavailable");
  const response=await fetch(url,{method:"POST",cache:"no-store",headers:{
    Authorization:"Bearer "+token,"Content-Type":"application/json"
  },body:JSON.stringify(args)});
  if(!response.ok)throw Error("Grid storage failed");
  const body=await response.json();
  if(body.error)throw Error("Grid storage failed");
  return body.result;
}
const locked=unstable_cache(async(date)=>{
  const key="avhl:grid:2026-27:"+date;
  const existing=await command(["GET",key]);
  if(existing)return JSON.parse(existing);
  const snapshot=await readLatest();
  if(await command(["SET",key,JSON.stringify(snapshot),"NX","EX",259200]))return snapshot;
  const winner=await command(["GET",key]);
  if(!winner)throw Error("Grid snapshot unavailable");
  return JSON.parse(winner);
},["grid-daily-v1"],{revalidate:86400});

export async function gridSnapshots(){
  const date=gridDay();
  const daily=date<=LAUNCH_DAY?baseline:await locked(date).catch(()=>null);
  const live=await readLatest().catch(()=>null);
  return {date,daily,live:live||daily||baseline,offline:!live};
}

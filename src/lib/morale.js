import {teams} from '../../data/teams'
import {fetchSeasonSheet,SEASON_TABS} from './seasonSheets'
import {getTrades} from './trades'
import {redisCommand} from './lineupStorage'
import {compute,pairKey,completeGames} from './moraleModel.mjs'
import {updateLedger} from './moraleState.mjs'
import prior from './moraleHistory.json'

const key='avhl:morale:2026-27:v1:'+ (process.env.VERCEL_ENV==='production'?'live':'preview')
const cas="local v=redis.call('GET',KEYS[1]); if (v and tonumber(cjson.decode(v).revision) or 0)~=tonumber(ARGV[1]) then return 0 end; redis.call('SET',KEYS[1],ARGV[2]); return 1"
export async function loadMorale(players,meeting=null,retries=2){
 const [t,s,g,raw]=await Promise.all([SEASON_TABS.teamStats,SEASON_TABS.skaterStats,SEASON_TABS.goalieStats].map(x=>fetchSeasonSheet(x)).concat(redisCommand(['GET',key])))
 const {ready,pending}=completeGames([t.rows,s.rows,g.rows])
 const data=compute(players,teams,ready,prior)
 data.pending=pending
 const date=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York'}).format(new Date())
 const old=raw?JSON.parse(raw):null
 const moved=Object.values(data.P).some(p=>p.team&&old?.players[p.id]&&old.players[p.id].c!==p.team)
 const trades=moved?await getTrades():{trades:[]}
 if(trades.error)throw Error('Trade ledger unavailable')
 const {state,changed}=updateLedger(data,old,date,trades.trades,meeting)
 if(changed&&!await redisCommand(['EVAL',cas,1,key,old?.revision||0,JSON.stringify(state)])){
 if(retries>0&&!meeting)return loadMorale(players,null,retries-1)
 throw Error('Concurrent update')
 }
 data.meetings=state.meetings.filter(e=>state.games[e.team]-e.gp<10).map(({team,player,gp,delta,at})=>({team,player,gp,delta,at}))
 data.date=date
 return data
}
export async function attachMorale(players,rostered){
 const morale=process.env.AVHL_MORALE_OFF!=='1',chem=process.env.AVHL_CHEMISTRY_OFF!=='1'
 if(!morale&&!chem)return
 try{
 const {P,D}=await loadMorale(players)
 const entries=rostered.map(p=>{
 const a=P[p.id],pairs={}
 if(chem&&a.team)for(const q of rostered){
 if(P[q.id]?.team!==a.team)continue
 const b=D[pairKey(p.id,q.id)]
 if(b)pairs[q.id]=[b[0],b[2]]
 }
 return {m:morale?a.m:70,pairs}
 })
 rostered.forEach((p,i)=>{p.formSnapshot=entries[i]})
 }catch(e){console.error('Neutral simulator fallback',e.message)}
}

import {cap,demand,tradeBoost,meetingEffect} from './moraleModel.mjs'
const easternDay=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York'})
// Use civil dates so the Monday boundary follows Eastern daylight saving time.
function weekOf(day){
 const d=new Date(day+'T00:00:00Z')
 return d.getTime()-((d.getUTCDay()+6)%7)*86400000
}
export function updateLedger(data,old,date,trades,meeting){
 const {P,clubs}=data
 const state=structuredClone(old||{revision:0,players:{},meetings:[],games:{}})
 let changed=false
 const pct=c=>clubs[c].filter(x=>x.win).length/Math.max(1,clubs[c].length)
 for(const [c,games] of Object.entries(clubs)){
 if((state.games[c]||0)>games.length)throw Error('Outdated team results')
 state.games[c]=games.length
 }
 const week=weekOf(meeting?easternDay.format(meeting.at):date)
 const remaining=data.individualRemaining=Object.fromEntries(Object.keys(clubs).map(c=>[c,5]))
 for(const e of state.meetings){
   if(e.player && remaining[e.team]>0 && weekOf(easternDay.format(e.at))===week)remaining[e.team]--
 }
 if(meeting){
 const {team,player,id}=meeting
 if(!clubs[team]||(player&&P[player]?.team!==team))throw Error('Invalid meeting')
 const gp=state.games[team],previous=state.meetings.filter(e=>e.team===team&&e.player===player&&gp-e.gp<10)
 if(state.meetings.some(e=>e.id===id)||previous.some(e=>meeting.at-e.at<15000))throw Error('Duplicate meeting')
 
 if(player){
   if(!remaining[team])throw Error('Weekly individual meeting limit')
   remaining[team]--
 }
 state.meetings.push({...meeting,gp,delta:meetingEffect(previous.length)})
 changed=true
 }
 for(const p of Object.values(P)){
 const c=p.team,k=p.id
 if(!c)continue
 const gp=state.games[c],prev=state.players[k],moved=prev&&prev.c!==c
 const advanced=prev&&!moved?gp-prev.gp:0
 let offset=prev?.offset||0,request=prev?.request||null
 if(moved){
 const trade=trades.find(t=>+new Date(t.date)>=+new Date(prev.date)&&['A','B','C'].some(l=>t['team'+l]===c&&String(t['team'+l+'Receives']).toLowerCase().includes(p.name.toLowerCase())))
 if(trade){offset=tradeBoost(prev.m,request,pct(c)-pct(prev.c))-p.m;request=null}
 else offset=0
 }else if(advanced)offset*=.80**advanced
 if(meeting&&meeting.team===c&&(!meeting.player||meeting.player===k))offset+=state.meetings.at(-1).delta
 p.m=Math.round(cap(p.m+offset))
 offset=p.m===0||p.m===100?p.m-moraleScoreBase(p):offset
 const history=prev?.history||[]
 if(!prev||advanced||moved||prev.m!==p.m||prev.date!==date){
 if(advanced||moved||!prev)history.push([c,gp,p.m])
 else if(history.length)history[history.length-1]=[c,gp,p.m]
 // Count observed low readings only. Missing snapshots must never cause an irreversible demand.
 request=demand(request,p.m,date,advanced>0)
 state.players[k]={c,gp,offset,request,m:p.m,date,history:history.slice(-82)}
 changed=true
 }
 p.request=request;p.history=history
 }
 if(changed)state.revision++
 return {changed,state}
}
import {moraleScore as moraleScoreBase} from './moraleModel.mjs'

"use client";
import {useEffect,useState} from 'react'
import {pairKey} from '../lib/moraleModel.mjs'
const control="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-bold text-[#000b36] max-w-full"
const card="rounded-3xl border border-[#000B36]/10 bg-white p-4 text-left text-sm text-[#000b36] shadow-sm sm:p-6"
const color=m=>m>=85?'#006447':m>=70?'#007968':m>=40?'#405679':'#a90117'
const signed=n=>n>0?'+'+n:n
const mean=a=>a.length?Math.round(a.reduce((x,y)=>x+y,0)/a.length):0
const status=p=>p.request?.locked?'Trade request locked':p.request?'Trade requested · '+(10-p.request.age)+' recovery games left':p.m>=85?'Excellent':p.m>=70?'Good':p.m>=40?'Content':p.m>=20?'Unhappy':'Very unhappy'
function Lines({record,D}){
 const units=[1,2,3,4,5,6,7].map(n=>(n<5?record.forwards:record.defense).filter(x=>n<5?x.line===n:x.pair===n-4).map(x=>x.playerId).filter(Boolean))
 return <div className="my-3 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">{units.map((ids,i)=>{
 const values=ids.flatMap((k,j)=>ids.slice(j+1).map(y=>D[pairKey(k,y)]?.[0]||0))
 return <div key={i} className="rounded-xl bg-slate-50 p-3"><span className="text-xs font-bold">{i<4?'Line '+(i+1):'Pair '+(i-3)}</span><div className="text-xl font-black">{ids.length===(i<4?3:2)?signed(mean(values)):'—'}</div>{values.some(x=>x<0)&&<span className="text-xs text-[#a90117]">Negative pairing</span>}</div>})}</div>
}
function Profile({p,data}){
 const [filter,setFilter]=useState('Current'),[q,setQ]=useState('')
 const [limit,setLimit]=useState(8)
 const partners=Object.values(data.P).filter(a=>a.id!==p.id&&data.D[pairKey(a.id,p.id)]&&(filter==='All'||(filter==='Current')===(a.team===p.team))&&a.name.toLowerCase().includes(q.trim().toLowerCase())).sort((a,b)=>data.D[pairKey(b.id,p.id)][0]-data.D[pairKey(a.id,p.id)][0])
 return <div className="py-3">
 <p className="font-bold">{p.name} · {p.team} · {p.gp} GP · {status(p)}</p>
 <div className="my-4 grid grid-cols-2 gap-4 md:grid-cols-4">{[['Performance',p.form],['Team results',p.club],[p.role==='G'?'Starts':'Ice time',p.usage],['Chemistry',p.chem]].map(([l,v])=><div key={l}><span>{l} · {v}</span><div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full" style={{width:v+'%',background:color(v)}}/></div></div>)}</div>
 <p className="text-xs text-slate-600">{p.gp?'League expectation · '+(p.role==='G'?Math.round(p.target*100)+'% of starts':p.target.toFixed(1)+' minutes per game'):'Starting morale · no appearances yet'}</p>
 <details className="my-3"><summary className="cursor-pointer font-bold">Morale History Since Launch</summary><p className="py-2 text-xs">{p.history?.map(([c,g,m])=>c+' GP '+g+' · '+m).join(' → ')}</p></details>
 <div className="flex flex-wrap items-center gap-2"><strong>Chemistry</strong><select aria-label="Teammate group" className={control} value={filter} onChange={e=>{setFilter(e.target.value);setLimit(8)}}>{['Current','Former','All'].map(x=><option key={x}>{x}</option>)}</select><input className={control} placeholder="Search teammates" value={q} onChange={e=>{setQ(e.target.value);setLimit(8)}}/></div>
 <div className="mt-2 min-w-0"><table className="w-full table-fixed text-right text-xs sm:text-sm"><thead className="bg-slate-100"><tr><th className="w-[43%] p-2 text-left">Teammate</th><th>Line GP</th><th>Team GP</th><th>Chem</th></tr></thead><tbody>{partners.slice(0,limit).map(a=>{
 const [s,g,n,e]=data.D[pairKey(a.id,p.id)]
 return <tr key={a.id} className="border-b border-slate-100"><td className="break-words py-2 pr-2 text-left"><a href={'/players/'+a.id}>{a.name}</a> {a.team}</td><td>{[a.role,p.role].includes('G')?'—':(n+e)+(e?' ('+e+'*)':'')}</td><td>{g}</td><td style={{color:s<0?'#a90117':'#006447'}}>{signed(s)}</td></tr>})}</tbody></table>
 {partners.length>8&&<div className="mt-3 flex flex-wrap items-center gap-3 text-xs">
   <span className="text-slate-500">{Math.min(limit,partners.length)} of {partners.length} pairings</span>
   {limit<partners.length&&<button type="button" className="font-bold text-[#000B36] underline underline-offset-4" onClick={()=>setLimit(n=>n+8)}>Show more</button>}
   {limit>8&&<button type="button" className="font-bold text-[#000B36] underline underline-offset-4" onClick={()=>setLimit(8)}>Show fewer</button>}
 </div>}
 {!partners.length&&<p className="py-3">No matching pairings.</p>}</div>
 <p className="mt-2 text-xs text-slate-600">Team GP includes same-line games. * Estimated SNS assignments included. Historical roster cards contribute familiarity only.</p></div>
}
export default function MoralePanel({club,playerId,record,password,names={}}){
 const [data,setData]=useState(null),[error,setError]=useState(''),[filter,setFilter]=useState(''),[q,setQ]=useState(''),[chosen,setChosen]=useState(''),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[sort,setSort]=useState('Lowest')
 useEffect(()=>{let live=true;fetch('/api/morale',{cache:'no-store'}).then(r=>r.json()).then(d=>{if(live){if(d.P)setData(d);else setError('Morale unavailable. Refresh to retry.')}}).catch(()=>{if(live)setError('Morale unavailable. Refresh to retry.')});return()=>{live=false}},[])
 if(!data)return <p className="py-3 text-sm text-slate-500">{error||'Loading morale…'}</p>
 const {P,D,clubs}=data,all=Object.values(P).filter(p=>p.team),c=club||filter
 if(playerId){const p=P[playerId];return p?.team?<section className={card+" my-5"}><h2 className="text-xl font-black">Morale · {p.m}/100</h2><Profile p={p} data={data}/></section>:null}
 const roster=all.filter(p=>p.team===c),visible=roster.filter(p=>p.name.toLowerCase().includes(q.trim().toLowerCase())).sort((a,b)=>sort==='Name'?a.name.localeCompare(b.name):sort==='Highest'?b.m-a.m:a.m-b.m)
 const chemistryScores=roster.map(p=>p.chem).filter(Number.isFinite)
 const remaining=data.individualRemaining?.[c] ?? 5
 const requests=roster.filter(p=>p.request)
 async function meet(player){
 if(busy||!password)return
 const prompt=player
   ? 'Hold a meeting with '+P[player].name+'?'
   : 'Hold a team meeting with '+c+'?'
 if(!window.confirm(prompt))return
 setBusy(true);setMessage('')
 try{
 const r=await fetch('/api/morale',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({team:c,password,player,id:crypto.randomUUID()})})
 const d=await r.json()
 if(r.status===429)setData(prev=>({...prev,individualRemaining:{...prev.individualRemaining,[c]:0}}))
 if(!r.ok)throw Error(d.error)
 setData(d);setMessage('Meeting recorded · '+signed(d.meetings.at(-1).delta)+' morale')
 }catch(e){setMessage(e.message||'Refresh to confirm meeting status.')}finally{setBusy(false)}
 }
 const teamName=t=>names[t]||t
 const picker=!club&&(
   <label className="flex min-w-0 flex-col gap-2 text-xs font-black uppercase tracking-wider text-[#000B36]/60">
     Team
     <select className={control+" w-full min-w-0 normal-case tracking-normal sm:w-80"} value={filter}
       onChange={e=>{setFilter(e.target.value);setQ('')}}>
       <option value="" disabled>Select a team</option>
       {Object.keys(clubs).sort((a,b)=>teamName(a).localeCompare(teamName(b))).map(t=>
         <option key={t} value={t}>{teamName(t)} · {t}</option>)}
     </select>
   </label>
 )
 if(!c)return <section className={card}>{picker}</section>
 return <section className={record?card+" mb-6":card}>
 <div className="flex flex-wrap items-center justify-between gap-4">
   {picker}
   <div>
     {club&&<p className="text-xs font-black uppercase tracking-[0.18em] text-[#A90117]">2026–27 · {club}</p>}
     <h2 className="mt-1 text-2xl font-black md:text-3xl">{club?'Morale & Chemistry':teamName(c)}</h2>
     <p className="mt-1 text-sm font-semibold text-[#000B36]/65">{roster.length} players · <span className="inline-block">Average morale {mean(roster.map(p=>p.m))}/100</span> · <span className="inline-block">Average chemistry {chemistryScores.length?mean(chemistryScores)+"/100":"—"}</span></p>
   </div>
 </div>
 <p className="my-2 text-xs text-slate-500">{data.pending?.length ? "Awaiting complete stats for game " + data.pending.join(", ") : ""}</p>
 {record&&<><h3 className="mt-4 font-bold">Projected Line Chemistry</h3><Lines record={record} D={D}/></>}
 {record&&password&&<div className="my-4 rounded-xl bg-slate-100 p-4"><div className="flex flex-wrap gap-2"><button type="button" disabled={busy} className={control} onClick={()=>meet('')}>Team meeting</button><select className={control} value={chosen} aria-label="Individual meeting player" onChange={e=>setChosen(e.target.value)}><option value="">Select player</option>{roster.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select><button type="button" className={control} disabled={busy||!chosen||remaining===0} onClick={()=>meet(chosen)}>Individual meeting</button></div><p className="mt-2 text-sm font-semibold">Individual meetings remaining this week · {remaining}/5</p><p className="text-xs">Resets Monday at midnight ET. Team meetings don’t count toward this limit.</p><p className="mt-2 text-xs">Repeated meetings within 10 team games lose effectiveness and can lower morale. Meetings take effect immediately.</p><p role="status">{message}</p></div>}
 {!record&&<p className="my-3 text-sm">{data.date<'2027-01-10'?'Trade requests open January 10, 2027.':requests.length?'Trade requests · '+requests.map(p=>p.name+' ('+status(p)+')').join(', '):'No active trade requests.'}</p>}
 <details open={!club && !record}>
   <summary className="cursor-pointer border-t border-[#000B36]/10 pt-4 pb-2 font-black">Player Breakdowns</summary>
   <div className="my-3 flex flex-wrap gap-2">
     <input type="search" className={control+" min-w-0"} value={q} onChange={e=>setQ(e.target.value)}
       aria-label="Search players on this team" placeholder={'Search '+c+' players'}/>
     <select className={control} value={sort} onChange={e=>setSort(e.target.value)} aria-label="Sort by morale">
       <option value="Lowest">Lowest morale</option><option value="Highest">Highest morale</option><option value="Name">Player name</option>
     </select>
   </div>
   <div key={c} className="min-w-0">
     {visible.length?visible.map(p=><Player key={p.id} p={p} data={data}/>):<p className="py-4 text-slate-500">No matching players on this team.</p>}
   </div>
 </details></section>
}
function Player({p,data}){
 const [open,setOpen]=useState(false)
 return <details onToggle={e=>setOpen(e.currentTarget.open)} className="border-t border-slate-100"><summary className="cursor-pointer py-3"><strong style={{color:color(p.m)}} className="float-right">{p.m}/100</strong><b>{p.name}</b> · {p.team} <span className="text-xs text-slate-500">{status(p)}</span></summary>{open&&<Profile p={p} data={data}/>}</details>
}

"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

const format = n => n.toLocaleString("en-US");
const normalize = s => s.normalize("NFD").toLowerCase().replace(/[^a-z0-9]/g,"");
const field = "min-w-0 rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-sm font-bold";
const date = s => /^\d{4}-\d\d-\d\d$/.test(s) ? new Date(s + "T12:00:00Z").toLocaleDateString("en-US",{month:"short",day:"numeric",timeZone:"UTC"}) : s;

export default function MilestoneTracker({ upcoming, reached, clubs }) {
  const router = useRouter();
  const [done, setDone] = useState(false);
  const [teams, setTeams] = useState(false);
  const [club, setClub] = useState("");
  const [stat, setStat] = useState("");
  const [query, setQuery] = useState("");
  const [range, setRange] = useState("close");
  const [limit, setLimit] = useState(40);
  useEffect(() => {
    const timer = setInterval(() => { if (!document.hidden) router.refresh(); }, 120000);
    return () => clearInterval(timer);
  }, [router]);
  const byCode = new Map(clubs.map(t => [t.code,t]));
  const needle = normalize(query);
  const rows = (done ? reached : upcoming).filter(r => {
    if (teams !== (r.id === null) || (club && r.code !== club) || (stat && r.stat !== stat)) return false;
    if (range === "first" && r.target !== 1) return false;
    if (range === "close" && (!r.close || r.target === 1)) return false;
    return !needle || normalize([r.name,r.code,byCode.get(r.code)?.name,r.id].join(" ")).includes(needle);
  });
  function toggle(value, label, change) {
    return <button type="button" key={label} aria-pressed={value} onClick={() => {change(); setLimit(40);}}
      className={`rounded-xl px-4 py-2.5 text-sm font-black transition ${value ? "bg-[#000B36] text-white" : "text-slate-600 hover:bg-slate-200"}`}>{label}</button>;
  }
  return (
    <div className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
      <div className="flex flex-wrap justify-between gap-3 p-4 sm:p-6">
        <div className="flex rounded-2xl bg-slate-100 p-1">
          {toggle(!done,"Approaching",()=>{setDone(false);setRange("close");})}
          {toggle(done,"Reached this season",()=>{setDone(true);setRange("all");})}
        </div>
        <div className="flex rounded-2xl bg-slate-100 p-1">
          {toggle(!teams,"Players",()=>{setTeams(false);setStat("");setQuery("");})}
          {toggle(teams,"Teams",()=>{setTeams(true);setStat("");setQuery("");if(range==="first")setRange("all");})}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2 px-4 pb-5 sm:px-6 lg:grid-cols-4" onChange={()=>setLimit(40)}>
        <input type="search" aria-label="Search milestones" value={query} onChange={e=>setQuery(e.target.value)} placeholder={teams ? "Search teams" : "Player or team"} className={field} />
        <select aria-label="Team" className={field} value={club} onChange={e=>setClub(e.target.value)}>
          <option value="">All teams</option>
          {clubs.map(t => <option key={t.code} value={t.code}>{t.code} · {t.name}</option>)}
        </select>
        <select aria-label="Statistic" className={field} value={stat} onChange={e=>{setStat(e.target.value);if(e.target.value==="Saves" && range==="first")setRange("all");}}>
          <option value="">All stats</option>
          {(teams ? ["Wins","Games played","Goals for","Standings points"] : ["Goals","Assists","Points","Saves"]).map(k=><option key={k}>{k}</option>)}
        </select>
        <select aria-label="Milestone range" className={field} value={range} onChange={e=>setRange(e.target.value)}>
          {!done && <option value="close">Close to a milestone</option>}
          <option value="all">{done ? "All milestones" : "All next targets"}</option>
          {!teams && stat !== "Saves" && <option value="first">Career firsts</option>}
        </select>
      </div>
      <div className="flex items-center justify-between bg-slate-100 px-4 py-3 text-xs font-black uppercase tracking-wide text-slate-600 sm:px-6">
        <span aria-live="polite">{format(rows.length)} {rows.length === 1 ? "milestone" : "milestones"}</span>
        <span>{done ? "Latest games first" : "Closest first"}</span>
      </div>
      <ul className="divide-y divide-slate-100">
        {rows.slice(0,limit).map(r=>{
          const t = byCode.get(r.code);
          return (
            <li key={[r.id || r.code,r.stat,r.target].join("/")} className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-2 px-4 py-4 hover:bg-slate-50 sm:grid-cols-[1fr_1fr_9rem] sm:px-6">
              <Link href={r.id ? "/players/"+r.id : "/teams/"+t.slug} className="flex min-w-0 items-center gap-3 font-black hover:underline">
                {t && <Image src={t.logo} alt="" width={38} height={38} className="h-9 w-9 shrink-0 object-contain" />}
                <span>{r.name}<span className="block text-xs font-bold text-slate-500">{r.code}{done && r.opponent ? " vs "+r.opponent : ""}</span></span>
              </Link>
              <div className="col-span-2 flex items-center justify-between gap-3 sm:col-span-1 sm:block">
                <p className="text-sm font-black">{r.target===1 ? "First career "+r.stat.slice(0,-1).toLowerCase() : format(r.target)+" "+r.stat.toLowerCase()}</p>
                {done ? <span className="text-xs font-bold text-slate-500">After game · {format(r.value)}</span> :
                  <div className="flex items-center gap-2 sm:mt-1">
                    <progress aria-label={r.stat} value={r.value} max={r.target} className="h-2 w-16 overflow-hidden rounded-full accent-[#18BDFC] sm:w-28" />
                    <span className="whitespace-nowrap text-xs font-bold tabular-nums text-slate-500">{format(r.value)} / {format(r.target)}</span>
                  </div>}
              </div>
              <div className="col-start-2 row-start-1 text-right font-black tabular-nums sm:col-start-3">
                {done ? <span>Game #{r.game}<span className="block text-xs text-slate-500">{date(r.date)}</span></span> :
                  <span className="text-[#A90117]">{format(r.left)} away</span>}
              </div>
            </li>
          );
        })}
      </ul>
      {!rows.length && <p className="p-8 text-center font-bold text-slate-600">No matches. Try another team, stat or range.</p>}
      {rows.length > limit && <button type="button" className="w-full border-t border-slate-100 p-4 font-black hover:bg-cyan-50" onClick={()=>setLimit(n=>n+40)}>Show more</button>}
    </div>
  );
}

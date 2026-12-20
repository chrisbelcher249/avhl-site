"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

const categories = {
  Skaters: { points: "Points", goals: "Goals", assists: "Assists" },
  Goalies: { goalieWins: "Wins", shutouts: "Shutouts" },
  Teams: { wins: "Wins", losses: "Losses", teamPoints: "Standings points" },
};
const normalize = s => s.normalize("NFD").toLowerCase().replace(/[^a-z0-9]/g, "");

export default function StreakTracker({ boards, clubs, dates }) {
  const router = useRouter();
  const [best, setBest] = useState(false);
  const [group, setGroup] = useState("Skaters");
  const [key, setKey] = useState("points");
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(30);
  useEffect(() => {
    const timer = setInterval(() => { if (!document.hidden) router.refresh(); }, 120000);
    return () => clearInterval(timer);
  }, [router]);

  function button(label, selected, action) {
    return <button key={label} type="button" aria-pressed={selected}
      onClick={() => { action(); setLimit(30); }}
      className={`rounded-xl px-3 py-2.5 text-sm font-black transition sm:px-5 ${selected ? "bg-[#000B36] text-white" : "text-slate-600 hover:bg-slate-200"}`}>{label}</button>;
  }
  function date(id) {
    const value = dates[id];
    if (!/^\d{4}-\d\d-\d\d$/.test(value)) return "#" + id;
    return new Date(value + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  }
  const needle = normalize(query);
  const isTeam = group === "Teams";
  let rank = 0;
  const rows = boards[key].filter(r => best ? r.best : r.active).map((r,i,all) => {
    if (r.length !== all[i-1]?.length) rank = i + 1;
    return { ...r, rank };
  }).filter(r => !needle || normalize([r.name, ...r.codes, ...r.codes.map(code => clubs[code]?.name)].join(" ")).includes(needle));
  return (
    <div className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
      <div className="flex flex-wrap justify-between gap-3 p-4 sm:p-6">
        <div role="group" aria-label="Time period" className="flex rounded-2xl bg-slate-100 p-1">
          {button("Active", !best, () => setBest(false))}
          {button("Season best", best, () => setBest(true))}
        </div>
        <div role="group" aria-label="Participants" className="flex rounded-2xl bg-slate-100 p-1">
          {Object.keys(categories).map(g => button(g, group === g, () => {
            setGroup(g); setKey(Object.keys(categories[g])[0]); setQuery("");
          }))}
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 pb-5 sm:px-6">
        <div role="group" aria-label="Streak category" className="flex flex-wrap gap-2">
          {Object.entries(categories[group]).map(([id,label]) => (
            <button key={id} type="button" aria-pressed={key===id} onClick={() => {setKey(id); setLimit(30);}}
              className={`rounded-full px-3 py-2 text-xs font-black sm:px-5 ${key===id ? "bg-[#A90117] text-white" : "bg-slate-100 hover:bg-cyan-50"}`}>{label}</button>
          ))}
        </div>
        <input type="search" aria-label="Search streaks" placeholder={isTeam ? "Search teams" : "Search player or team"}
          className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm font-bold sm:w-60"
          value={query} onChange={e=>{setQuery(e.target.value); setLimit(30);}} />
      </div>
      <div className="flex justify-between gap-2 bg-slate-100 px-4 py-3 text-xs font-black uppercase tracking-wide text-slate-600 sm:px-6">
        <span aria-live="polite">{categories[group][key]} · {rows.length} {rows.length===1 ? "streak" : "streaks"}</span>
        <span>{key==="goalieWins" ? "Decisions" : "Games"}</span>
      </div>
      <ol className="divide-y divide-slate-100">
        {rows.slice(0,limit).map(r=>{
          const club = clubs[r.codes.at(-1)];
          const name = isTeam ? club?.name || r.name : r.name;
          return (
            <li key={r.id} className={`flex items-center gap-3 px-4 py-4 sm:gap-5 sm:px-6 ${r.rank===1 ? "bg-cyan-50" : "hover:bg-slate-50"}`}>
              <span className="w-6 shrink-0 text-center text-sm font-black tabular-nums text-slate-500">{r.rank}</span>
              <Link prefetch={false} href={isTeam ? "/teams/"+club?.slug : "/players/"+r.id}
                className="flex min-w-0 flex-1 items-center gap-3 font-black hover:underline">
                {club && <Image alt="" src={club.logo} width={42} height={42} className="hidden h-10 w-10 object-contain sm:block" />}
                <div>
                  <p>{name}</p>
                  <p className="mt-1 text-xs font-bold text-slate-600">{!isTeam && r.codes.join(" → ") + " · "}{r.detail}</p>
                  <p className="mt-1 text-xs font-semibold text-slate-500 sm:hidden">{date(r.start)} – {date(r.end)}{best && r.active ? " · Active" : ""}</p>
                </div>
              </Link>
              <div className="hidden text-right text-sm font-bold sm:block">
                {date(r.start)} – {date(r.end)}
                <p className="text-xs text-slate-500">#{r.start} – #{r.end}{best && r.active ? " · Active" : ""}</p>
              </div>
              <span className="w-12 text-right text-2xl font-black tabular-nums text-[#A90117]">{r.length}</span>
            </li>
          );
        })}
      </ol>
      {!rows.length && <p className="p-8 text-center font-semibold text-slate-600">{needle ? "No matching streaks." : "No qualifying streaks of two or more yet."}</p>}
      {rows.length>limit && <button type="button" className="w-full border-t border-slate-100 py-4 font-black hover:bg-cyan-50" onClick={()=>setLimit(n=>n+30)}>Show more</button>}
    </div>
  );
}

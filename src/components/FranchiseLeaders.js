"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

const labels = { pts: "Points", g: "Goals", a: "Assists", pct: "SV%", sv: "Saves" };
const stats = { g: "G", a: "A", pts: "PTS", sa: "SA", sv: "SV", pct: "SV%" };

export default function FranchiseLeaders({ boards, minimum, live = false, partial = false }) {
  const [category, select] = useState("pts");
  const section = useRef(null);
  const router = useRouter();
  const goalies = category === "sv" || category === "pct";
  const columns = goalies ? ["sa", "sv", "pct"] : ["g", "a", "pts"];
  const rows = boards[category];

  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => {
      const rect = section.current?.getBoundingClientRect();
      if (!document.hidden && rect && rect.bottom > 0 && rect.top < window.innerHeight) router.refresh();
    }, 120000);
    return () => clearInterval(timer);
  }, [live, router]);

  return (
    <section ref={section} id="franchise-leaders" className="mx-auto max-w-7xl scroll-mt-24 px-4 py-10 text-[#000B36] md:px-8">
      <p className="text-xs font-black uppercase tracking-[0.18em] text-[#A90117]">Major League · Regular season · Top 10</p>
      <h2 className="mt-2 text-3xl font-black tracking-tight md:text-4xl">Franchise leaders</h2>
      <p className="mt-2 text-sm font-semibold text-slate-600">
        Only stats earned with this franchise count. SV% requires {minimum} shots faced.
      </p>
      {partial && <p className="mt-2 text-sm font-bold text-[#A90117]">Current-season data may be incomplete.</p>}
      <div role="group" aria-label="Rank franchise leaders by" className="mt-5 flex gap-1 rounded-2xl bg-slate-100 p-1 sm:w-fit">
        {Object.entries(labels).map(([key, label]) => (
          <button type="button" key={key} aria-pressed={category === key} onClick={() => select(key)}
            className={`flex-1 rounded-xl px-1 py-3 text-xs font-black sm:px-6 sm:text-sm ${category === key ? "bg-[#000B36] text-white shadow-sm" : "hover:bg-white"}`}>
            {label}
          </button>
        ))}
      </div>
      <div aria-live="polite" className="mt-4 overflow-x-auto rounded-2xl border border-slate-200 bg-white">
        {rows.length ? (
          <table className="w-full text-left text-sm tabular-nums">
            <caption className="sr-only">Franchise leaders in {labels[category]}</caption>
            <thead className="bg-slate-50 text-xs font-black uppercase tracking-wide text-slate-600">
              <tr>
                <th scope="col" className="w-10 px-2 py-3 text-center sm:w-16">#</th>
                <th scope="col" className="px-1">Player</th>
                <th scope="col" className="hidden sm:table-cell">Seasons</th>
                {columns.map(k => <th key={k} scope="col" className={`px-2 text-right sm:w-28 sm:px-6 ${k === category ? "text-[#A90117]" : ""}`}>{stats[k]}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map(p => (
                <tr key={p.id} className={p.rank === 1 ? "bg-cyan-50" : "hover:bg-slate-50"}>
                  <td className="py-3 text-center font-black text-slate-500">{p.rank}</td>
                  <th scope="row" className="px-1 py-3 font-bold"><Link prefetch={false} href={`/players/${p.id}`} className="hover:text-[#A90117] hover:underline">{p.name}</Link></th>
                  <td className="hidden text-xs font-semibold text-slate-500 sm:table-cell">{p.seasons.map(s => s.slice(2)).join(" · ")}</td>
                  {columns.map(k => <td key={k} className={`px-2 text-right sm:px-6 ${k === category ? "font-black text-[#A90117]" : "font-semibold"}`}>
                    {k === "pct" ? p.pct.toFixed(3).replace(/^0/, "") : p[k].toLocaleString("en-US")}
                  </td>)}
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="p-6 text-sm font-semibold text-slate-600">{category === "pct" ? `No goalie has faced ${minimum} shots for this franchise yet.` : "No stats recorded in this category yet."}</p>}
      </div>
    </section>
  );
}

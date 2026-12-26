"use client";

import { useState } from "react";

const batchSize = 10;
const buttonClass = "block w-full px-4 py-4 text-sm font-black text-[#000B36] transition hover:bg-[#18BDFC]/10 focus-visible:outline-offset-[-3px]";

export default function PlayerGameLog({ goalie, rows }) {
  const [limit, setLimit] = useState(5);
  const visible = rows.slice(0, limit);
  const next = Math.min(batchSize, rows.length - visible.length);
  const columns = goalie
    ? ["GS", "Decision", "MIN", "SA", "SV", "SV%", "GA", "GAA"]
    : ["MIN", "G", "A", "PTS", "+/-", "S", "Hits", "FOW"];

  return (
    <div className="mt-7 overflow-hidden rounded-2xl border border-[#000B36]/10">
      <div className="flex items-center justify-between gap-3 bg-[#F6F8FC] px-5 py-4">
        <h3 className="text-lg font-black">Game log</h3>
        <span aria-live="polite" className="text-xs font-bold tabular-nums text-[#000B36]/65">
          {visible.length} of {rows.length}
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className={goalie ? "w-full min-w-[1050px] text-sm" : "w-full min-w-[1120px] text-sm"}>
          <thead className="bg-[#000B36] text-[10px] font-black uppercase tracking-[0.12em] text-white/70">
            <tr>
              <th className="px-4 py-3 text-left">Game</th>
              <th className="px-3 py-3 text-left">Team</th>
              <th className="px-3 py-3 text-left">Matchup</th>
              {columns.map(label => <th key={label} className="px-3 py-3 text-center">{label}</th>)}
            </tr>
          </thead>
          <tbody className="divide-y divide-[#000B36]/8">{visible}</tbody>
        </table>
      </div>
      {next > 0 && (
        <div className="border-t border-[#000B36]/10 bg-[#F6F8FC]">
          <button type="button" className={buttonClass} onClick={() => setLimit(count => count + batchSize)}>
            Show {next} more {next === 1 ? "game" : "games"}
          </button>
          <div aria-hidden="true" className="mx-auto h-px w-28 bg-[#000B36]/15" />
          <button type="button" className={buttonClass} onClick={() => setLimit(rows.length)}>
            Show all games
          </button>
        </div>
      )}
    </div>
  );
}

import Image from "next/image";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import archive from "../../../../public/data/history-games.json";
import { teamBySlug } from "../../../../data/teams";
import { getTeamBySlug } from "@/lib/teams";
import { getSchedule } from "@/lib/schedule";
import { currentEasternDate } from "@/lib/scheduleDateGroups";
import { formatScheduleDate, formatShortScheduleDate, gameHasResult } from "@/lib/scheduleFormat";
import { previewAvailable } from "@/lib/previewWindow";
import { headToHead, matchupSides, seriesScore } from "@/lib/gamePreview";
import { getSeasonStats } from "@/lib/seasonStats";
import { getPlayers } from "@/lib/players";
import { calculateStandings } from "@/lib/standings";
import { getCurrentInjuryState } from "@/lib/injuries";
import PreviewRefresh from "@/components/PreviewRefresh";

export const dynamic = "force-dynamic";
export const metadata = { title: "Game Preview" };
const panel = "overflow-hidden rounded-3xl border border-[#000B36]/10 bg-white shadow-sm";
const record = r => [r.wins,r.losses,r.otl].join("–");
const percent = x => Number.isFinite(x) ? (100*x).toFixed(1)+"%" : "—";
const label = "text-xs font-black uppercase tracking-widest text-[#A90117]";

function Player({ id, name }) {
  return <Link prefetch={false} className="font-black hover:text-[#A90117] hover:underline" href={`/players/${id}`}>{name}</Link>;
}

function TeamHeader({ side, venue }) {
  return (
    <Link className="flex flex-col items-center gap-2 text-center hover:text-cyan-200" href={`/teams/${side.team.slug}`}>
      <span className="text-xs font-black uppercase tracking-widest text-cyan-200">{venue}</span>
      <Image src={side.team.assets.logo} alt="" width={112} height={112} className="h-20 w-20 rounded-2xl bg-white object-contain p-2 sm:h-28 sm:w-28" />
      <span className="text-lg font-black leading-tight sm:text-3xl">{side.team.name}</span>
      <span className="text-sm font-bold text-white/80">{record(side.record)} · {side.record.pts} PTS</span>
    </Link>
  );
}

function Matchup({ sides, series }) {
  const form = r => r.streak ? (r.streak > 0 ? "W" : "L")+Math.abs(r.streak) : "—";
  const rows = [
    ["Division rank", sides.map(s => "#"+s.divisionRank+" "+s.team.division)],
    ["PTS%", sides.map(s => s.record.gp ? percent(s.record.ptsPct) : "—")],
    ["Last 10", sides.map(s => record(s.record.last10))],
    ["Win / loss streak", sides.map(s => form(s.record))],
    ["Point streak", sides.map(s => s.pointRun ? s.pointRun+" games" : "—")],
    ["GF/Game", sides.map(s => s.record.gp ? s.record.gfPerGame.toFixed(2) : "—")],
    ["GA/Game", sides.map(s => s.record.gp ? s.record.gaPerGame.toFixed(2) : "—")],
    ["Power play", sides.map(s => s.special?.powerPlayOpportunities ? percent(s.special.powerPlayPct) : "—")],
    ["Penalty kill", sides.map(s => percent(s.special?.penaltyKillPct))],
    ["Season series", series.season],
    ["All-time series", series.all],
  ];
  return (
    <section className={panel}>
      <div className="grid grid-cols-[1fr_auto_1fr] items-center bg-[#000B36] px-5 py-4 font-black text-white">
        <span>{sides[0].code}</span><h2>Head-to-head</h2><span className="text-right">{sides[1].code}</span>
      </div>
      <dl className="divide-y divide-slate-100">
        {rows.map(([title, values]) => (
          <div key={title} className="grid grid-cols-3 items-center gap-1 px-3 py-3 text-xs font-black tabular-nums even:bg-slate-50 sm:px-5 sm:text-sm">
            <dt className="col-start-2 row-start-1 text-center text-xs font-bold text-slate-600">{title}</dt>
            <dd className="col-start-1 row-start-1 break-words">{values[0]}</dd>
            <dd className="col-start-3 row-start-1 break-words text-right">{values[1]}</dd>
          </div>
        ))}
      </dl>
      <p className="px-5 py-4 text-xs font-semibold leading-5 text-slate-500">Regular season · W–L–OTL · {series.total} previous {series.total===1?"meeting":"meetings"} since 2022–23, including {series.played} this season. Point streaks start at two games.</p>
    </section>
  );
}

function Series({ series, id }) {
  return (
    <section className={panel+" flex flex-col"}>
      <div className="grid grid-cols-[1fr_auto_1fr] items-center bg-[#000B36] px-5 py-4 font-black text-white">
        <span className="text-xs text-cyan-200">2026–27</span>
        <h2>Season series</h2>
        <span className="text-right text-xs">{series.played}/{series.meetings.length} played</span>
      </div>
      <ul className="flex flex-1 flex-col divide-y divide-slate-100">
        {series.meetings.map(g=>{
          const final = gameHasResult(g);
          const text = teamBySlug[g.away].abbreviation+" @ "+teamBySlug[g.home].abbreviation;
          return (
            <li key={g.id} className={`grid flex-1 grid-cols-[1fr_auto_1fr] items-center gap-1 px-3 py-4 text-xs font-bold sm:px-5 sm:text-sm ${g.id===id?"bg-cyan-50":""}`}>
              <span className="text-xs text-slate-600">{formatShortScheduleDate(g.date)}</span>
              <span className="text-center font-black">{text}</span>
              {final ? <Link prefetch={false} className="text-right font-black text-[#A90117] hover:underline" href={`/box-score/${g.id}`}>{seriesScore(g)}</Link> :
                <span className="text-right text-xs font-black">{g.id===id?"This game":"Scheduled"}</span>}
            </li>
          );
        })}
      </ul>
      <p className="border-t border-slate-100 px-5 py-4 text-xs font-semibold leading-5 text-slate-500">Away @ home · Scores show the winner first. Select a score for the box score.</p>
    </section>
  );
}

function List({ title, items, empty = "None", children }) {
  return (
    <section className="border-t border-slate-100 p-5 sm:px-6">
      <h3 className={label}>{title}</h3>
      {items.length ? <ul className="mt-3 space-y-3 text-sm">{items.map((item,i)=>
        <li className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1" key={i}>{children(item)}</li>)}</ul> :
        <p className="mt-2 text-sm font-semibold text-slate-500">{empty}</p>}
    </section>
  );
}

function Club({ side, opponent, injuryError }) {
  const firsts = side.targets.filter(m=>m.target===1);
  const firstPlayers = [...new Map(firsts.map(m=>[m.id,m])).values()];
  return (
    <article className={panel+" lg:row-span-8 lg:grid lg:grid-rows-subgrid lg:gap-y-0"}>
      <div className="flex items-center gap-3 bg-[#000B36] px-5 py-4 text-white">
        <Image alt="" src={side.team.assets.logo} width={40} height={40} className="h-10 w-10 rounded-lg bg-white object-contain p-1" />
        <h2 className="text-xl font-black">{side.team.name}</h2>
      </div>
      <List title="Leading scorers" items={side.scorers} empty="No games recorded">{p=><>
        <Player id={p.playerId} name={p.name} /><span>{p.goals} G · {p.assists} A · <b>{p.points} PTS</b></span>
      </>}</List>
      <List title="Goaltenders" items={side.goalies} empty="No appearances recorded">{p=><>
        <Player id={p.playerId} name={p.name} /><span>{record(p)} · {p.shotsAgainst?p.savePct.toFixed(3).replace(/^0/,""):"—"} SV% · {p.gaa.toFixed(2)} GAA</span>
      </>}</List>
      <List title="Active scoring streaks" items={side.hot}>{p=><>
        <Player {...p} /><span>{p.length} games · {p.stat}</span>
      </>}</List>
      <List title={`Previously with ${opponent.code}`} items={side.past}>{p=><>
        <Player {...p} /><span className="text-slate-600">{p.seasons.join(" · ")}</span>
      </>}</List>
      <List title="Milestone watch" items={side.targets.filter(m=>m.target!==1)}>{m=><>
        {m.id ? <Player {...m} /> : <b>{side.code} franchise</b>}<span>{m.left} away from {m.target.toLocaleString("en-US")} {m.stat.toLowerCase()}</span>
      </>}</List>
      <List title="Career firsts in reach" items={firstPlayers}>{p=><>
        <Player {...p} /><span>{firsts.filter(m=>m.id===p.id).map(m=>m.stat.slice(0,-1)).join(" · ")}</span>
      </>}</List>
      <List title="Current injuries" items={side.injuries} empty={injuryError?"Injury report unavailable":"No active injuries"}>{p=><>
        <Player id={p.playerId} name={p.playerName} /><span>{p.injuryType} · {p.expectedReturnDate ? "Expected "+formatShortScheduleDate(p.expectedReturnDate) : "Return TBD"}</span>
      </>}</List>
    </article>
  );
}

export default async function GamePreview({ params }) {
  const { gameId } = await params;
  const { schedule, error } = await getSchedule();
  const game = schedule.find(g => String(g.id)===gameId);
  if (!game) notFound();
  if (gameHasResult(game)) redirect(`/box-score/${game.id}`);
  if (!previewAvailable(game,currentEasternDate())) notFound();
  const [stats, roster, home] = await Promise.all([getSeasonStats(),getPlayers(),getTeamBySlug(game.home)]);
  const injuries = await getCurrentInjuryState(roster.players).catch(()=>({error:true}));
  const sides = matchupSides(game,stats,calculateStandings(schedule),roster.players,injuries);
  const series = headToHead(sides[0].team,sides[1].team,schedule,archive);
  return (
    <main className="min-h-screen bg-[#F4F7FB] pb-16 text-[#000B36]">
      <PreviewRefresh gameId={game.id} />
      <header className="bg-[#000B36] px-4 pb-9 pt-7 text-white">
        <div className="mx-auto max-w-6xl">
          <Link href="/schedule" className="text-xs font-black uppercase tracking-widest text-cyan-200 hover:underline">← Schedule</Link>
          <h1 className="mt-5 text-center text-xl font-black sm:text-3xl">Game Preview · #{game.id}</h1>
          <p className="mt-2 text-center text-sm font-bold text-white/70">{formatScheduleDate(game.date)} · {home.team?.arena || sides[1].team.arena}</p>
          <div className="mt-7 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-start gap-3">
            <TeamHeader side={sides[0]} venue="Away" /><span className="mt-12 text-2xl font-black text-cyan-200 sm:mt-16">@</span><TeamHeader side={sides[1]} venue="Home" />
          </div>
        </div>
      </header>
      <div className="mx-auto max-w-6xl space-y-6 px-4 pt-6">
        {(error || stats.error || roster.source!=="live" || injuries.error || injuries.scheduleError) && <p className="rounded-xl bg-amber-50 p-4 font-bold text-amber-900">Some live data is unavailable. The preview may be incomplete.</p>}
        <div className="grid gap-6 lg:grid-cols-2"><Matchup sides={sides} series={series}/><Series series={series} id={game.id}/></div>
        <p className="text-center text-sm font-semibold text-slate-600">Current rosters · Player totals include all clubs this season. Lines and starters are unconfirmed.</p>
        <div className="grid gap-6 lg:grid-cols-2">{sides.map((s,i)=><Club key={s.code} side={s} opponent={sides[1-i]} injuryError={injuries.error || injuries.scheduleError} />)}</div>
      </div>
    </main>
  );
}

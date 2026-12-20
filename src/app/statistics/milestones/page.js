import Link from "next/link";
import { getSeasonStats } from "@/lib/seasonStats";
import { getPlayers } from "@/lib/players";
import { buildMilestones } from "@/lib/milestones";
import { teams } from "../../../../data/teams";
import MilestoneTracker from "@/components/MilestoneTracker";

export const metadata = { title: "Milestone tracker" };
export const dynamic = "force-dynamic";

export default async function MilestonesPage() {
  const [stats, roster] = await Promise.all([getSeasonStats(), getPlayers()]);
  const clubs = teams.map(t => ({ code: t.abbreviation, name: t.name, slug: t.slug, logo: t.assets.logo }))
    .sort((a,b) => a.name.localeCompare(b.name));
  const lastGame = stats.teamGameRows.reduce((max, row) => Math.max(max,row.gameId),0);
  const available = lastGame && stats.skaters.length && stats.goalies.length;
  return (
    <main className="min-h-screen bg-[#F4F7FB] pb-14 text-[#000B36]">
      <header className="bg-[#000B36] px-5 pb-16 pt-10 text-white md:px-8">
        <div className="mx-auto max-w-7xl">
          <Link href="/statistics" className="text-xs font-black uppercase tracking-widest text-cyan-200 hover:underline">← Statistics</Link>
          <h1 className="mt-5 text-4xl font-black tracking-tight sm:text-6xl">Milestone tracker</h1>
          <p className="mt-3 font-semibold text-white/75">AVHL regular season · Career and franchise totals since 2022–23</p>
          {lastGame > 0 && <p className="mt-2 text-xs font-bold text-cyan-200">Latest game in team stats · #{lastGame}</p>}
        </div>
      </header>
      <section className="relative mx-auto -mt-7 max-w-7xl px-4 md:px-8">
        {!available ? <p className="rounded-2xl bg-white p-6 font-bold">Game stats are temporarily unavailable. Refresh to try again.</p> : (
          <>
            {(stats.error || roster.source !== "live") && <p className="mb-3 rounded-xl bg-amber-50 p-4 font-bold text-amber-900">Some live data is unavailable. Team assignments or results may be incomplete.</p>}
            <MilestoneTracker {...buildMilestones(stats, roster.players)} clubs={clubs} />
          </>
        )}
        <details className="mt-6 rounded-2xl border border-slate-200 bg-white p-5 text-sm leading-6 text-slate-600">
          <summary className="cursor-pointer font-black text-[#000B36]">How milestones are counted</summary>
          <p className="mt-3">Players with a 2026–27 game log carry their career totals across trades. Upcoming rows use their current team. Completed rows show the team at the time. Franchise totals include previous names and locations.</p>
          <p className="mt-2">Skaters reach their first goal, assist and point, then every 50. Goalies reach every 500 saves. Teams reach every 50 wins and every 100 games, goals for and standings points.</p>
          <p className="mt-2">Close means within five for skaters, wins and games, ten for team goals and standings points, or 100 saves for goalies. Firsts have their own filter. The page refreshes every two minutes while open.</p>
        </details>
      </section>
    </main>
  );
}

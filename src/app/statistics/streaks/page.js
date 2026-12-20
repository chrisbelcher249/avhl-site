import Link from "next/link";
import { teams } from "../../../../data/teams";
import { getSeasonStats } from "@/lib/seasonStats";
import { buildStreaks } from "@/lib/streaks";
import StreakTracker from "@/components/StreakTracker";

export const metadata = { title: "Streaks" };
export const dynamic = "force-dynamic";

export default async function StreaksPage() {
  const stats = await getSeasonStats();
  const clubs = Object.fromEntries(teams.map(t => [t.abbreviation, { name: t.name, slug: t.slug, logo: t.assets.logo }]));
  const dates = Object.fromEntries(stats.scheduleRows.map(g => [g.id, g.date]));
  const latest = stats.teamGameRows.reduce((n,g) => Math.max(n,g.gameId),0);
  return (
    <main className="min-h-screen bg-[#F4F7FB] pb-12 text-[#000B36]">
      <header className="bg-[#000B36] px-5 pb-16 pt-10 text-white md:px-8">
        <div className="mx-auto max-w-7xl">
          <Link href="/statistics" className="text-xs font-black uppercase tracking-widest text-cyan-200 hover:underline">← Statistics</Link>
          <h1 className="mt-5 text-4xl font-black tracking-tight sm:text-6xl">Streaks</h1>
          <p className="mt-3 font-semibold text-white/75">2026–27 regular season · Two or more consecutive games</p>
          {latest > 0 && <p className="mt-2 text-xs font-bold text-cyan-200">Latest game in team stats · #{latest}</p>}
        </div>
      </header>
      <section className="relative mx-auto -mt-7 max-w-7xl px-4 md:px-8">
        {stats.error && <p className="mb-3 rounded-xl bg-amber-50 p-4 font-bold text-amber-900">{stats.error}</p>}
        <StreakTracker boards={buildStreaks(stats)} clubs={clubs} dates={dates} />
        <details className="mt-5 rounded-2xl bg-white p-5 text-sm leading-6 text-slate-600">
          <summary className="cursor-pointer font-black text-[#000B36]">How streaks work</summary>
          <p className="mt-3">Player streaks follow appearances across trades. Missed games and unused backups do not interrupt a streak. Season best shows each player’s or team’s longest run, using the most recent run for ties.</p>
          <p className="mt-2">Goalie wins count consecutive official decisions. A verified no-decision is skipped. An unverified result breaks the run. Shutouts count consecutive appearances with individual shutout credit.</p>
          <p className="mt-2">Overtime and shootout losses count as losses and also earn a standings point. The tracker checks the game logs every two minutes while visible.</p>
        </details>
      </section>
    </main>
  );
}

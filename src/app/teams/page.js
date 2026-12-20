import Link from "next/link";
import TeamDirectory from "@/components/TeamDirectory";
import { getTeams } from "@/lib/teams";
import { getSchedule } from "@/lib/schedule";
import { calculateStandings } from "@/lib/standings";

export const metadata = {
  title: "Major League Teams",
  description: "Explore all 40 AVHL Major League clubs for the 2026–27 season.",
};

export const dynamic = "force-dynamic";

export default async function TeamsPage({ searchParams }) {
  const [{ teams }, { schedule }] = await Promise.all([getTeams(), getSchedule()]);
  const standings = calculateStandings(schedule);
  const teamsWithRecords = teams.map((team) => {
    const record = standings.records[team.slug];
    return {
      ...team,
      record: record ? { wins: record.wins, losses: record.losses, otl: record.otl, gp: record.gp, pts: record.pts } : { wins: 0, losses: 0, otl: 0, gp: 0, pts: 0 },
    };
  });
  const params = await searchParams;
  const requestedDivision = String(params?.division || "").toLowerCase();
  const divisionLookup = {
    pacific: "Pacific",
    central: "Central",
    atlantic: "Atlantic",
    metropolitan: "Metropolitan",
  };
  const initialDivision = divisionLookup[requestedDivision] || "All";
  return (
    <main className="bg-white px-6 py-12 text-[#000B36] md:px-8 md:py-16">
      <section className="mx-auto max-w-7xl">
        <div className="max-w-3xl">
          <p className="text-sm font-black uppercase tracking-[0.24em] text-[#A90117]">2026–27 Major League</p>
          <h1 className="mt-3 text-5xl font-black tracking-tight md:text-7xl">All 40 clubs.</h1>
          <p className="mt-5 text-lg leading-8 text-[#000B36]/60">
            Browse every Major League franchise by division, or search by team, city, abbreviation, or arena.
          </p>
          <div className="mt-7 flex flex-wrap gap-3">
            <Link
              href="/minor-league"
              className="inline-flex items-center gap-2 rounded-full border border-[#000B36]/12 bg-[#000B36] px-5 py-3 text-sm font-black text-white shadow-sm transition hover:bg-[#A90117]"
            >
              Minor League Teams
              <span aria-hidden="true">→</span>
            </Link>
            <Link href="/teams/captains" className="inline-flex items-center gap-2 rounded-full bg-[#A90117] px-5 py-3 text-sm font-black text-white hover:bg-[#000B36]">
              Team Captains <span aria-hidden="true">→</span>
            </Link>
            <Link
              href="/horns"
              className="inline-flex items-center gap-2 rounded-full border border-[#000B36]/12 bg-white px-5 py-3 text-sm font-black text-[#000B36] shadow-sm transition hover:border-[#18BDFC] hover:bg-cyan-50"
            >
              Goal Horns
              <span aria-hidden="true">♪</span>
            </Link>
          </div>
        </div>
        <div className="mt-10">
          <TeamDirectory teams={teamsWithRecords} initialDivision={initialDivision} />
        </div>
      </section>
    </main>
  );
}

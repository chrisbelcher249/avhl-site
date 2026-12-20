import Image from "next/image";
import Link from "next/link";
import { getPlayers } from "@/lib/players";
import { getTeams } from "@/lib/teams";
import { teamCaptains } from "@/lib/captains";
import Captains from "@/components/Captains";

export const dynamic = "force-dynamic";
export const metadata = { title: "Team Captains" };

export default async function CaptainsPage() {
  const [{ teams }, { players }] = await Promise.all([getTeams(), getPlayers()]);
  return (
    <main className="bg-white px-5 py-12 text-[#000B36] md:px-8">
      <section className="mx-auto max-w-7xl">
        <Link className="text-xs font-black uppercase tracking-widest text-[#A90117] hover:underline" href="/teams">← Major League teams</Link>
        <h1 className="mt-5 text-4xl font-black tracking-tight md:text-6xl">Team captains</h1>
        <p className="mt-3 font-semibold text-slate-600">2026–27 · Captains (C) and alternate captains (A) on current rosters</p>
        <div className="mt-8 divide-y divide-slate-200 overflow-hidden rounded-3xl border border-slate-200">
          {[...teams].sort((a,b) => a.name.localeCompare(b.name)).map(team => (
            <div key={team.slug} className="grid items-center gap-4 px-5 py-4 even:bg-slate-50 lg:grid-cols-[28%_1fr]">
              <Link href={`/teams/${team.slug}`} className="flex items-center gap-3 font-black hover:underline">
                <Image src={team.assets.logo} width={42} height={42} alt="" className="h-10 w-10 object-contain" />
                {team.name}
              </Link>
              <Captains leaders={teamCaptains(team, players)} available={Boolean(team.captainNames)} />
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}

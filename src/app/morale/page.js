import MoralePanel from '@/components/MoralePanel'
import { getTeams } from '@/lib/teams'

export const metadata = { title: 'Morale & Chemistry' }

export default async function Morale() {
  const { teams } = await getTeams()
  const names = Object.fromEntries(teams.map(team => [team.abbreviation, team.name]))
  return (
    <main className="min-h-screen bg-[#F4F7FB] text-[#000B36]">
      <div className="mx-auto max-w-7xl px-6 py-10 md:px-8 md:py-14">
        <p className="text-xs font-black uppercase tracking-[0.18em] text-[#A90117]">AVHL · 2026–27</p>
        <h1 className="mt-1 mb-6 text-3xl font-black tracking-tight md:text-4xl">Morale &amp; Chemistry</h1>
        <MoralePanel names={names} />
      </div>
    </main>
  )
}

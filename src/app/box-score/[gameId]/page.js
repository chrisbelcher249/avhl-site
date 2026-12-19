import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { boxScoreCell, boxScoreGameId, getGameBoxScore } from "@/lib/boxScore";
import { SEASON_TABS } from "@/lib/seasonSheets";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }) {
  const { gameId } = await params;
  return { title: `Game ${gameId} Box Score`, description: "Official AVHL game and player statistics." };
}

const teamFields = [
  ["Total Shots", "Shots on goal"], ["Hits", "Hits"], ["Time On Attack", "Time on attack"],
  ["Passing", "Passing %"], ["Faceoffs Won", "Faceoffs won"], ["Penalty Minutes", "Penalty minutes"],
  ["Powerplays", "Power plays (goals/opportunities)"], ["Powerplay Minutes", "Power-play time"],
  ["Shorthanded Goals", "Shorthanded goals"], ["Injuries", "Injuries"], ["Man-Games Lost", "Man-games lost"],
];
const skaterFields = [
  ["Pos", "POS", "Position"], ["G", "G", "Goals"], ["A", "A", "Assists"], ["PTS", "PTS", "Points"],
  ["+/-", "+/-", "Plus/minus"], ["S", "S", "Shots"], ["S%", "S%", "Shooting percentage"],
  ["Min", "TOI", "Time on ice"], ["PPT", "PPT", "Puck possession time"], ["PIM", "PIM", "Penalty minutes"],
  ["Hits", "HIT", "Hits"], ["PPG", "PPG", "Power-play goals"], ["SHG", "SHG", "Shorthanded goals"],
  ["FOT", "FOT", "Faceoffs taken"], ["FOW", "FOW", "Faceoffs won"], ["FO%", "FO%", "Faceoff percentage"],
];
const goalieFields = [
  ["Min", "TOI", "Time on ice"], ["SA", "SA", "Shots against"], ["SV", "SV", "Saves"],
  ["SV%", "SV%", "Save percentage"], ["GA", "GA", "Goals against"], ["GAA", "GAA", "Goals-against average"],
  ["ENG", "ENG", "Empty-net goals"], ["GS", "START", "Started game"], ["Decision", "DEC", "Goalie decision"],
  ["PIM", "PIM", "Penalty minutes"], ["G", "G", "Goals"], ["A", "A", "Assists"], ["PTS", "PTS", "Points"],
];

function Logo({ team, size = 48 }) {
  return <Image src={team.assets.logo} alt="" width={size} height={size} className="shrink-0 object-contain" />;
}

function ScoreTeam({ side, venue, won }) {
  return (
    <div className="flex flex-1 items-center gap-3 rounded-2xl bg-[#F4F7FB] p-4 sm:p-5">
      <Logo team={side.team} size={64} />
      <div className="min-w-0 flex-1">
        <p className="text-[10px] font-black uppercase tracking-[0.14em] text-[#000B36]/50">{venue}</p>
        <Link href={`/teams/${side.team.slug}`} className="block text-lg font-black leading-tight hover:text-[#A90117] sm:text-xl">{side.team.name}</Link>
      </div>
      <span className={`text-4xl font-black tabular-nums sm:text-5xl ${won ? "" : "text-[#000B36]/50"}`}>{side.score}</span>
    </div>
  );
}

function TeamStats({ away, home }) {
  return (
    <section className="rounded-3xl border border-[#000B36]/10 bg-white p-4 shadow-sm sm:p-6">
      <h2 className="mb-4 text-2xl font-black">Team statistics</h2>
      <table className="w-full table-fixed text-center text-sm tabular-nums">
        <thead className="border-b border-[#000B36]/10 text-[#000B36]/65">
          <tr><th scope="col" className="w-1/4 pb-3 font-black">{away.team.abbreviation}</th><th scope="col" className="w-1/2 pb-3 font-bold">Statistic</th><th scope="col" className="w-1/4 pb-3 font-black">{home.team.abbreviation}</th></tr>
        </thead>
        <tbody className="divide-y divide-[#000B36]/8">
          {teamFields.map(([field, label]) => (
            <tr key={field}>
              <td className="py-3 font-black">{boxScoreCell(away.row, field)}</td>
              <th scope="row" className="px-2 py-3 text-xs font-semibold text-[#000B36]/70 sm:text-sm">{label}</th>
              <td className="py-3 font-black">{boxScoreCell(home.row, field)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function PlayerStats({ rows, fields, title, unavailable }) {
  return (
    <section className="overflow-hidden rounded-3xl border border-[#000B36]/10 bg-white shadow-sm">
      <h3 className="px-4 py-4 text-xl font-black sm:px-6">{title}</h3>
      {rows.length ? (
        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={title + " table"}>
          <table className="w-full whitespace-nowrap text-left text-xs tabular-nums sm:text-sm">
            <thead className="bg-[#000B36] text-white">
              <tr>
                <th scope="col" className="sticky left-0 z-10 bg-[#000B36] px-4 py-3 sm:px-6">Player</th>
                {fields.map(([field, label, description]) => <th scope="col" key={field} title={description} className="px-3 py-3 text-center">{label}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#000B36]/8">
              {rows.map((row) => (
                <tr key={row["Player ID"]} className="group hover:bg-[#F4F7FB]">
                  <th scope="row" className="sticky left-0 bg-white px-4 py-3 font-bold group-hover:bg-[#F4F7FB] sm:px-6">
                    <Link href={`/players/${row["Player ID"]}`} className="hover:text-[#A90117]">{row.Name || `Player ${row["Player ID"]}`}</Link>
                  </th>
                  {fields.map(([field]) => <td key={field} className="px-3 py-3 text-center">{boxScoreCell(row, field)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="px-4 pb-5 text-sm text-[#000B36]/65 sm:px-6">{unavailable ? "These statistics are temporarily unavailable." : "No player statistics were recorded for this game."}</p>}
    </section>
  );
}

function ReturnLink() {
  return <Link href="/schedule" className="mb-5 inline-flex text-sm font-black text-[#A90117] hover:underline">← Full schedule</Link>;
}

export default async function BoxScorePage({ params }) {
  const { gameId } = await params;
  const id = boxScoreGameId(gameId);
  if (id == null) notFound();
  const { boxScore, unavailable } = await getGameBoxScore(id);
  if (unavailable.includes(SEASON_TABS.teamStats)) {
    return (
      <main className="mx-auto max-w-7xl px-4 py-12 text-[#000B36] sm:px-8">
        <ReturnLink />
        <h1 className="text-4xl font-black">Game {id} box score</h1>
        <p className="mt-4 rounded-2xl bg-amber-50 p-4 text-amber-900">Game statistics are temporarily unavailable. Please try again shortly.</p>
      </main>
    );
  }
  if (!boxScore) notFound();
  const { away, home, finish } = boxScore;
  return (
    <main className="bg-[#F4F7FB] px-4 py-10 text-[#000B36] sm:px-8 sm:py-16">
      <div className="mx-auto max-w-7xl space-y-6">
        <header>
          <ReturnLink />
          <p className="text-xs font-black uppercase tracking-[0.2em] text-[#A90117]">2026–27 Major League · Game {id}</p>
          <h1 className="mt-2 text-4xl font-black tracking-tight sm:text-5xl">Box Score</h1>
        </header>
        <section className="rounded-3xl border border-[#000B36]/10 bg-white p-4 shadow-sm sm:p-6">
          <p className="mb-3 text-center text-xs font-black uppercase tracking-[0.16em] text-[#000B36]/55">Final{finish === "OT" || finish === "SO" ? ` · ${finish}` : ""}</p>
          <div className="grid gap-3 md:grid-cols-2">
            <ScoreTeam side={away} venue="Away" won={away.score > home.score} />
            <ScoreTeam side={home} venue="Home" won={home.score > away.score} />
          </div>
        </section>
        {unavailable.length ? <p className="rounded-2xl bg-amber-50 p-4 text-sm font-semibold text-amber-900">Some player statistics are temporarily unavailable. Please try again shortly.</p> : null}
        <TeamStats away={away} home={home} />
        {[away, home].map((side) => (
          <section key={side.team.abbreviation} className="space-y-3" aria-label={side.team.name + " player statistics"}>
            <h2 className="flex items-center gap-3 pt-3 text-2xl font-black sm:text-3xl"><Logo team={side.team} />{side.team.name}</h2>
            <PlayerStats title={side.team.abbreviation + " skaters"} rows={side.skaters} fields={skaterFields} unavailable={unavailable.includes(SEASON_TABS.skaterStats)} />
            <PlayerStats title={side.team.abbreviation + " goaltenders"} rows={side.goalies} fields={goalieFields} unavailable={unavailable.includes(SEASON_TABS.goalieStats)} />
          </section>
        ))}
        <p className="text-xs leading-relaxed text-[#000B36]/65">— = not recorded or unavailable. PPT = puck possession time; * = historical estimate. Goaltenders include dressed backups who did not play. Scroll player tables horizontally on smaller screens.</p>
      </div>
    </main>
  );
}

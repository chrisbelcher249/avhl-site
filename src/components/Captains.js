import Link from "next/link";

export function Letter({ letter }) {
  const captain = letter === "C";
  return (
    <span aria-label={captain ? "Captain" : "Alternate captain"} className={`inline-grid h-6 w-6 shrink-0 place-items-center rounded-md text-xs font-black ${captain ? "bg-[#A90117] text-white" : "bg-[#000B36] text-white"}`}>
      {letter}
    </span>
  );
}

export default function Captains({ leaders, available }) {
  if (!available) return <span className="text-sm text-slate-500">Captain information unavailable</span>;
  const captain = leaders.find(p => p.letter === "C");
  const alternates = leaders.filter(p => p.letter === "A");
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      {[captain, ...alternates].map((player, index) => player ? (
        <Link key={player.id} href={`/players/${player.id}`} className="flex items-center gap-2 text-sm font-bold hover:text-[#A90117] hover:underline">
          <Letter letter={player.letter} /> {player.name}
        </Link>
      ) : (
        <span key={index} className="flex items-center gap-2 text-sm font-semibold text-slate-500"><Letter letter="C" /> No captain listed</span>
      ))}
    </div>
  );
}

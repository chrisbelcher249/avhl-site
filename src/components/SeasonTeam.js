import Image from "next/image";

export default function SeasonTeam({ name, logo }) {
  return (
    <span className="inline-flex items-center gap-2 text-sm font-bold">
      {logo ? <Image alt="" src={logo} width={28} height={28} className="h-7 w-7 shrink-0 object-contain" /> : null}
      {name}
    </span>
  );
}

import Link from "next/link";

export const metadata = { title: "Sportsbook temporarily suspended" };

export default function SportsbookPaused() {
  return (
    <main className="mx-auto max-w-4xl px-6 py-16">
      <h1 className="text-3xl font-black text-[#000B36]">Sportsbook temporarily suspended</h1>
      <p className="mt-4 text-slate-600">The AVHL Sportsbook is temporarily unavailable while we prioritize essential league operations.</p>
      <Link href="/" className="mt-6 inline-block font-bold text-[#000B36]">Return to AVHL home</Link>
    </main>
  );
}

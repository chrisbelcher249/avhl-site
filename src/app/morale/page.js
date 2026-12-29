import MoralePanel from '@/components/MoralePanel'
export const metadata={title:'Morale & chemistry'}
export default function Morale(){
 return <main className="min-h-screen bg-[#f4f7fb] text-[#000b36]"><div className="mx-auto max-w-6xl px-4 py-10">
 <p className="text-xs font-black tracking-widest text-[#a90117]">AVHL • 2026–27</p>
 <h1 className="mb-5 text-4xl font-black tracking-tight">League morale</h1>
 <MoralePanel/>
 </div></main>
}

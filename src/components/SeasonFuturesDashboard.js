"use client";
import Image from "next/image";
import {useEffect,useMemo,useState} from "react";
import {seasonFuturesPrice,winTotalOutcomeStatus} from "@/lib/seasonFuturesPrices";

const TABS=[
  {key:"wins",label:"Win totals",subtitle:"Over/under projected season wins"},
  {key:"playoffs",label:"Playoff odds",subtitle:"Qualification and playoff-round advancement"},
  {key:"division",label:"Division titles",subtitle:"Finish first in the division"},
  {key:"presidents",label:"Presidents' Trophy",subtitle:"Best overall regular-season record"},
  {key:"cup",label:"Cup odds",subtitle:"Win the AVHL championship"},
  {key:"relegation",label:"Relegation",subtitle:"Finish 38th–40th in the league"},
  {key:"conference",label:"Conference titles",subtitle:"Lead the conference or reach the League Final"},
  {key:"team",label:"Team explorer",subtitle:"All season markets for a selected club"}
];
const PLAYOFFS=[
  {value:"playoffs",label:"Qualify for the playoffs (top 10 per conference)"},
  {value:"round1",label:"Reach Round 1 (survive qualifiers)"},
  {value:"round2",label:"Reach Round 2"},
  {value:"conferenceFinal",label:"Reach the conference final"},
  {value:"cupFinal",label:"Reach the League Final"},
  {value:"cup",label:"Win the AVHL Cup"}
];
const CONFERENCE=[
  {value:"conference",label:"First in conference (regular season)"},
  {value:"cupFinal",label:"Win conference playoffs (League Final)"}
];
const LINE_OPTIONS=[20.5,25.5,30.5,35.5,40.5,45.5,50.5,55.5,60.5];
const fmt=(p)=>Number.isFinite(p)?(p*100).toFixed(p<0.01?2:1)+"%":"—";
const date=(iso)=>iso?new Date(iso).toLocaleString("en-US",{month:"short",day:"numeric",hour:"numeric",minute:"2-digit",timeZone:"America/New_York"}):"";
function TeamLogo({team,size=43}){
  return <span className="relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-xl border border-[#000B36]/10 bg-[#F5F7FA]"
    style={{height:size,width:size}}>
    <Image src={team.logo} alt={team.name+" logo"} fill sizes={size+"px"} className="object-contain p-1.5"/>
  </span>;
}
function Price({p,hero=false,possible=true,guaranteed=false,runs=10000}){
  const displayed=seasonFuturesPrice(p,{possible,guaranteed,runs});
  return <div className="min-w-0 text-right tabular-nums">
    <p className={hero?
      "text-[clamp(1.65rem,2.65vw,2.25rem)] font-black leading-tight tracking-tight text-[#000B36]":
      "text-[clamp(1.45rem,2.3vw,1.85rem)] font-black leading-tight tracking-tight text-[#000B36]"}>
      {displayed.price}
    </p>
    <p className="mt-1 text-xs font-bold leading-4 text-[#65748A]">{displayed.detail}</p>
  </div>;
}
function Select({label,value,onChange,options}){
  return <label className="block">
    <span className="sr-only">{label}</span>
    <select aria-label={label} value={value} onChange={e=>onChange(e.target.value)}
      className="max-w-full rounded-xl border border-[#000B36]/12 bg-white px-3 py-2.5 text-xs font-black text-[#000B36] shadow-sm">
      {options.map(x=><option key={String(x.value)} value={String(x.value)}>{x.label}</option>)}
    </select>
  </label>;
}
function MetricRow({team,value,detail,big=false,possible=true,guaranteed=false,runs=10000}){
  return <div className="flex min-w-0 flex-col justify-between gap-4 rounded-2xl border border-[#000B36]/8 bg-white p-4 shadow-sm md:p-5">
    <div className="flex min-w-0 items-center gap-3">
      <TeamLogo team={team} size={big?48:43}/>
      <div className="min-w-0 flex-1">
        <p className="line-clamp-2 text-sm font-black leading-5 text-[#000B36] md:text-base"
           title={team.name}>{team.name}</p>
        <p className="mt-1 text-xs font-semibold leading-4 text-[#68798E]">{detail||team.abbreviation}</p>
      </div>
    </div>
    <div className="w-full border-t border-[#000B36]/6 pt-2">
      <Price p={value} hero={big} possible={possible} guaranteed={guaranteed} runs={runs}/>
    </div>
  </div>;
}
function marketChance(team,market,line,side,secondary){
  if(market==="wins"){
    const h=team.winsHistogram||[];
    const above=h.slice(Math.floor(Number(line))+1).reduce((s,n)=>s+n,0);
    const p=above/h.reduce((s,n)=>s+n,0);
    return side==="under"?1-p:p;
  }
  if(market==="playoffs")return team.probabilities[secondary||"playoffs"];
  if(market==="conference")return team.probabilities[secondary||"conference"];
  return team.probabilities[market]||0;
}
const marketDescription={
  wins:"Current wins + projected remaining-season results",
  playoffs:"Conference top 10 qualify; seeds 7–10 play a best-of-five qualifier",
  division:"One champion per division · official standings tiebreakers",
  presidents:"Highest regular-season point total · official tiebreakers",
  cup:"Two conference brackets, qualifiers and best-of-seven playoff rounds",
  relegation:"Bottom three of all 40 clubs are relegated",
  conference:"Western and Eastern Conference",
  team:"Complete season outlook, win ranges and every available futures market"
};
export default function SeasonFuturesDashboard({initialMarket="wins"}){
  const [snapshot,setSnapshot]=useState(null);
  const [forecastMode,setForecastMode]=useState("hybrid");
  const [state,setState]=useState({status:"loading",error:""});
  const [market,setMarket]=useState(TABS.some(t=>t.key===initialMarket)?initialMarket:"wins");
  const [filter,setFilter]=useState("all");
  const [line,setLine]=useState("40.5");
  const [side,setSide]=useState("over");
  const [playoffMarket,setPlayoffMarket]=useState("playoffs");
  const [confMarket,setConfMarket]=useState("conference");
  const [selectedTeam,setSelectedTeam]=useState("");
  useEffect(()=>{
    let cancelled=false;
    let next=null;
    async function refresh(){
      let delay=60000;
      try{
        const response=await fetch("/api/odds/season",{cache:"no-store"});
        const data=await response.json();
        if(cancelled)return;
        if(response.ok && data.ok && data.sourceDigest &&
           (data.method==="exact-V7-game-outcome-resampling"||data.method==="hybrid-V7-empirical-injury-goalie-v1") && data.matchedPairs===780){
          setSnapshot(data);
          setSelectedTeam(current=>current||data.teams?.[0]?.abbreviation||"");
          setState({status:"ready",error:""});
          delay=1800000;
        }else if(data.fallback?.matchedPairs===780&&data.fallback?.engineSamples===78000&&
          data.fallback?.sourceDigest&&data.fallback?.teams?.length===40){
          // Previously verified odds are visible for reference, not labeled live.
          setSnapshot(data.fallback);
          setSelectedTeam(current=>current||data.fallback.teams[0]?.abbreviation||"");
          setState({status:"updating",error:data.error||"Rebuilding the current futures forecast.",
            done:data.completedPairs||0,total:data.requiredPairs||780});
          delay=60000;
        }else if(data.status==="building"||data.status==="updating"){
          setSnapshot(previous=>previous);
          setState(previous=>({
            status:previous.status==="ready"||previous.status==="updating"?"updating":"building",
            error:data.error||"Current futures updating.",
            done:data.completedPairs||0,total:data.requiredPairs||780
          }));
        }else{
          setState(previous=>({
            status:previous.status==="ready"||previous.status==="updating"?"updating":"error",
            error:data.error||"V7 futures temporarily unavailable."
          }));
        }
      }catch(error){
        if(!cancelled)setState(previous=>({
          status:previous.status==="ready"||previous.status==="updating"?"updating":"error",
          error:error.message||String(error)
        }));
      }
      if(!cancelled)next=setTimeout(refresh,delay);
    }
    refresh();
    return ()=>{cancelled=true;if(next)clearTimeout(next);};
  },[]);
  const data=snapshot;
  const showingPure=forecastMode==="pure"&&data?.pureV7?.teams;
  const teams=(showingPure?data.pureV7.teams:data?.teams)||[];
  const tabs=TABS;
  const current=tabs.find(x=>x.key===market)||tabs[0];
  const divisions=[...new Set(teams.map(t=>t.division))];
  const filters=[{value:"all",label:"All 40 teams"},{value:"Western",label:"Western Conference"},{value:"Eastern",label:"Eastern Conference"},
    ...divisions.map(x=>({value:x,label:x+" Division"}))];
  const matching=teams.filter(t=>filter==="all"||t.conference===filter||t.division===filter);
  const ranked=useMemo(()=>matching.map(team=>({
    team,value:marketChance(team,market,line,side,market==="playoffs"?playoffMarket:confMarket),
    ...((market==="wins")?winTotalOutcomeStatus(team,line,side):
       {possible:true,guaranteed:false})
  })).sort((a,b)=>b.value-a.value||Number(b.possible)-Number(a.possible)||
     a.team.name.localeCompare(b.team.name)),[teams,filter,market,line,side,playoffMarket,confMarket]);
  const featured=ranked.slice(0,4);
  const explorer=teams.find(t=>t.abbreviation===selectedTeam)||teams[0];
  const chooseMarket=(value)=>{
    setMarket(value);
    if(typeof window!=="undefined")window.history.replaceState(null,"","/odds/season?market="+encodeURIComponent(value));
  };
  const explorerRows=explorer?[
    ["Division champion","division"],
    ["Conference regular-season leader","conference"],
    ["Presidents' Trophy","presidents"],
    ["Make playoffs (conference top 10)","playoffs"],
    ["Advance past qualifier","round1"],
    ["Reach Round 2","round2"],
    ["Reach Conference Final","conferenceFinal"],
    ["Reach League Final","cupFinal"],
    ["Win the Cup","cup"],
    ["Finish league top 5","topFive"],
    ["Finish league top 10","topTen"],
    ["Relegation (bottom 3)","relegation"]
  ]:[];

  return <div className="space-y-6">
    <section className="rounded-[1.75rem] border border-[#000B36]/10 bg-white p-5 shadow-sm md:p-7">
      <p className="text-[11px] font-black uppercase tracking-[0.19em] text-[#A90117]">2026–27 AVHL · Season Markets</p>
      <h2 className="mt-2 text-2xl font-black tracking-tight text-[#000B36] md:text-3xl">Every race. Every team. One season.</h2>
      {data?.method==="exact-V7-game-outcome-resampling"?
        <p className="mt-3 max-w-4xl text-sm leading-6 text-[#54647A]">
          The <strong>unadjusted V7 baseline</strong> is currently displayed while the
          first injury-aware hybrid forecast publishes. It reuses all 78,000
          V7 games, but does not yet account for goalie rotation or scheduled returns.
        </p>:
        <p className="mt-3 max-w-4xl text-sm leading-6 text-[#54647A]">
          Projected wins, division titles, playoffs, Cup odds and relegation use
          <strong> official AVHL results and opponent strength</strong> alongside
          <strong> 78,000 genuine V7 matchup simulations</strong>.
          The 10,000 hybrid season scenarios model scheduled injury returns and
          rotating goalies under the 60-start limit. V7 scoreline winners are
          statistically recalibrated; these are estimates, not guarantees.
        </p>}
      {data?<div className="mt-5 flex flex-wrap gap-2 text-xs font-bold text-[#5A6880]">
        <span className="rounded-xl bg-[#F2F5F9] px-3 py-2">{data.runs.toLocaleString()} season draws</span>
        <span className="rounded-xl bg-[#F2F5F9] px-3 py-2">780 V7 matchups · 50/50 home split</span>
        <span className="rounded-xl bg-[#F2F5F9] px-3 py-2">{data.completedGames} completed games</span>
        <span className="rounded-xl bg-[#F2F5F9] px-3 py-2">{data.remainingGames} games remaining</span>
        <span className="rounded-xl bg-[#F2F5F9] px-3 py-2">Updated {date(data.generatedAt)} ET</span>
      </div>:null}
    </section>
    {data?.pureV7?.teams?<section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#000B36]/10 bg-white px-4 py-3 shadow-sm">
      <div><p className="text-sm font-black text-[#000B36]">Forecast methodology</p>
        <p className="mt-1 text-xs text-[#64748B]">{showingPure?
          "Unadjusted V7 only: current starters and injury-depleted lineups carried across every remaining game.":
          "Hybrid: current V7 skill, historical performance, injury returns and goalie rotation."}</p></div>
      <div role="group" aria-label="Choose futures model" className="flex shrink-0 gap-1 rounded-xl bg-[#EFF3F8] p-1">
        {[{id:"hybrid",label:"Hybrid (recommended)"},{id:"pure",label:"Pure V7"}].map(item=>
          <button type="button" key={item.id} onClick={()=>setForecastMode(item.id)}
            aria-pressed={forecastMode===item.id}
            className={"rounded-lg px-3 py-2 text-xs font-black "+(forecastMode===item.id?"bg-[#000B36] text-white":"text-[#50617A] hover:bg-white")}>
            {item.label}
          </button>
        )}
      </div>
    </section>:null}
    <nav aria-label="Season markets" className="grid grid-cols-2 gap-2 rounded-2xl border border-[#000B36]/10 bg-white p-2 shadow-sm sm:grid-cols-3 lg:grid-cols-4">
      {tabs.map(item=><button key={item.key} type="button" onClick={()=>chooseMarket(item.key)}
        className={"rounded-xl px-3 py-3 text-left text-xs font-black transition md:text-sm "+(market===item.key?
          "bg-[#000B36] text-white":"bg-[#F4F7FA] text-[#000B36] hover:bg-[#E7ECF5]")}>
        {item.label}
      </button>)}
    </nav>
    {state.status==="loading"?<section aria-live="polite" className="rounded-2xl border border-[#000B36]/10 bg-white p-7 text-sm font-semibold text-[#62718A]">
      Loading the latest official results and cached 10,000-season projection…
    </section>:null}
    {state.status==="updating"&&data?<section role="status"
      className="rounded-2xl border border-amber-300 bg-amber-50 p-5 text-sm leading-6 text-amber-950">
      <strong>Previous verified season futures · Updating</strong>
      <p className="mt-1">Displaying the last complete V7 forecast from {date(data.generatedAt)} ET
        while the current lineups and results are being recalculated.
        These are reference-only prices and may change once the new 10,000-season forecast is published.</p>
    </section>:null}
    {state.status==="building"?<section role="status" aria-live="polite" className="rounded-2xl border border-[#18BDFC]/30 bg-white p-6 shadow-sm">
      <h3 className="text-lg font-black text-[#000B36]">Building real V7 season odds</h3>
      <p className="mt-2 text-sm leading-6 text-[#5C6C82]">{state.error}</p>
      <div className="mt-4 flex items-center justify-between text-xs font-bold text-[#000B36]">
        <span>Fully sampled matchups</span><span>{state.done||0} / {state.total||780}</span>
      </div>
      <div role="progressbar" aria-label="V7 futures matchup cache progress" aria-valuenow={state.done||0} aria-valuemin={0} aria-valuemax={780}
        className="mt-2 h-3 overflow-hidden rounded-full bg-[#E7EDF5]">
        <div className="h-full bg-[#18BDFC] transition-[width] duration-300"
          style={{width:((state.done||0)/780*100)+"%"}}/>
      </div>
      <p className="mt-3 text-xs leading-5 text-[#6B7A90]">
        Each completed pairing contains 50 actual V7 games at each home rink. The scheduled job checks
        every 30 minutes and reuses unchanged pairs. No standings-model probabilities will be displayed.
        This page checks for a completed cache automatically.
      </p>
    </section>:null}
    {state.status==="error"?<section role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 p-6">
      <h3 className="text-lg font-black text-amber-950">Season projections temporarily unavailable</h3>
      <p className="mt-2 text-sm leading-6 text-amber-900">{state.error}</p>
      <p className="mt-2 text-sm text-amber-900">No bundled or outdated standings are being substituted for current results.</p>
    </section>:null}
    {data?<>
      <section className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-xl font-black text-[#000B36]">{current.label}</h3>
          <p className="mt-1 text-sm text-[#65758B]">{marketDescription[market]}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {market!=="team"?<Select label="Filter by conference or division" value={filter} onChange={setFilter} options={filters}/>:null}
          {market==="wins"?<>
            <Select label="Win total threshold" value={line} onChange={setLine} options={LINE_OPTIONS.map(x=>({value:String(x),label:x+" wins"}))}/>
            <Select label="Over or under" value={side} onChange={setSide}
              options={[{value:"over",label:"Over"},{value:"under",label:"Under"}]}/>
          </>:null}
          {market==="playoffs"?<Select label="Playoff qualification or round" value={playoffMarket} onChange={setPlayoffMarket} options={PLAYOFFS}/>:null}
          {market==="conference"?<Select label="Conference futures market" value={confMarket} onChange={setConfMarket} options={CONFERENCE}/>:null}
        </div>
      </section>
      {market!=="team"?<>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {featured.map(({team,value,possible,guaranteed})=><MetricRow key={team.abbreviation} team={team} value={value}
            possible={possible} guaranteed={guaranteed} runs={data.runs}
            detail={market==="wins"?"Projected "+team.projectedWins.toFixed(1)+" wins":
              market==="relegation"?"Projected rank #"+team.projectedRank.toFixed(1):
              team.division+" · "+team.conference} big/>)}
        </div>
        <section className="overflow-hidden rounded-3xl border border-[#000B36]/10 bg-white shadow-sm">
          <div className="border-b border-[#000B36]/8 px-5 py-4">
            <p className="text-sm font-black text-[#000B36]">All {matching.length} clubs · Fair model odds</p>
            <p className="mt-1 text-xs text-[#64748B]">
              {market==="wins"?side.toUpperCase()+" "+line+" regular-season wins":
              market==="playoffs"?PLAYOFFS.find(x=>x.value===playoffMarket)?.label:
              market==="conference"?CONFERENCE.find(x=>x.value===confMarket)?.label:
              current.subtitle}
            </p>
          </div>
          <div className="grid gap-2 p-3 sm:grid-cols-2 lg:grid-cols-3">
            {ranked.map(({team,value,possible,guaranteed})=><MetricRow key={team.abbreviation} team={team} value={value}
              possible={possible} guaranteed={guaranteed} runs={data.runs}
              detail={market==="wins"?"Current "+team.record.wins+" W · Forecast "+team.projectedWins.toFixed(1)+" W":
                market==="relegation"?"Projected rank #"+team.projectedRank.toFixed(1):
                team.division+" · "+team.conference}/>)}
          </div>
        </section>
      </>:<div className="space-y-5">
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#000B36]/10 bg-white p-4">
          <div className="flex items-center gap-3">
            {explorer?<TeamLogo team={explorer} size={56}/>:null}
            <div><h3 className="text-lg font-black text-[#000B36]">{explorer?.name}</h3>
              <p className="text-xs text-[#62718A]">{explorer?.division} · {explorer?.conference}</p></div>
          </div>
          <Select label="Explore club" value={selectedTeam} onChange={setSelectedTeam}
            options={[...teams].sort((a,b)=>a.name.localeCompare(b.name)).map(t=>({value:t.abbreviation,label:t.name}))}/>
        </section>
        {explorer?<div className="grid gap-3 sm:grid-cols-3">
          {[["Expected wins",explorer.projectedWins.toFixed(1)],["Expected points",explorer.projectedPoints.toFixed(1)],
            ["Wins · 10th–90th percentile",explorer.winsP10+" – "+explorer.winsP90]].map(([label,value])=>
            <div key={label} className="rounded-2xl border border-[#000B36]/10 bg-white p-5 shadow-sm">
              <p className="text-xs font-black uppercase tracking-wider text-[#64748B]">{label}</p>
              <p className="mt-2 text-3xl font-black tabular-nums text-[#000B36]">{value}</p>
            </div>)}
        </div>:null}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {explorerRows.map(([label,key])=><div key={key} className="flex items-center justify-between gap-3 rounded-2xl border border-[#000B36]/10 bg-white p-4">
            <p className="max-w-[55%] text-sm font-black text-[#000B36]">{label}</p>
            <Price p={explorer?.probabilities?.[key]||0} runs={data.runs}/>
          </div>)}
        </div>
        {explorer?.goalieOutlook?.length?<section className="rounded-2xl border border-[#000B36]/10 bg-white p-5 shadow-sm">
          <h3 className="text-sm font-black text-[#000B36]">Projected goalie rotation</h3>
          <p className="mt-1 text-xs text-[#64748B]">Expected remaining regular-season starts, using recorded starts and the 60-start maximum</p>
          <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {explorer.goalieOutlook.map(g=><div key={g.playerId}
              className="rounded-xl border border-[#000B36]/10 bg-[#F8FAFC] p-3">
              <p className="text-sm font-bold text-[#000B36]">{g.name}</p>
              <p className="mt-1 text-xs text-[#64748B]">{g.currentStarts} starts so far · {g.overall} OVR</p>
              <p className="mt-2 text-lg font-black text-[#000B36]">{g.projectedFutureStarts.toFixed(1)}
                <span className="text-xs font-medium text-[#64748B]"> remaining starts</span>
              </p>
            </div>)}
          </div>
        </section>:null}
        {explorer?.injuryReturns?.length?<section className="rounded-2xl border border-[#000B36]/10 bg-white p-5 shadow-sm">
          <h3 className="text-sm font-black text-[#000B36]">Injured-player returns considered</h3>
          <p className="mt-1 text-xs text-[#64748B]">Players are withheld through their recorded missed games and become eligible for projection on their expected return game</p>
          <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {explorer.injuryReturns.map(p=><div key={p.playerId} className="rounded-xl bg-[#F5F7FA] p-3">
              <p className="text-sm font-bold text-[#000B36]">{p.name}</p>
              <p className="mt-1 text-xs text-[#64748B]">{p.expectedReturnGameId?"Eligible from game #"+p.expectedReturnGameId:"Return game not yet scheduled"}</p>
            </div>)}
          </div>
        </section>:null}
        {explorer?<section className="rounded-2xl border border-[#000B36]/10 bg-white p-5 shadow-sm">
          <h3 className="text-sm font-black text-[#000B36]">Projected win-total distribution</h3>
          <p className="mt-1 text-xs text-[#64748B]">Observed model frequency in each completed-season scenario</p>
          <div className="mt-5 flex h-36 items-end gap-[2px]" aria-label="Histogram of projected season wins" role="img">
            {explorer.winsHistogram.map((n,i)=>{
              const max=Math.max(...explorer.winsHistogram);
              return <div key={i} title={i+" wins: "+n+" scenarios"} className="min-w-0 flex-1 rounded-t-sm bg-[#18BDFC]" style={{height:(max?n/max*100:0)+"%"}}/>;
            })}
          </div>
          <div className="mt-2 flex justify-between text-xs font-semibold text-[#64748B]"><span>0 wins</span><span>82 wins</span></div>
        </section>:null}
      </div>}
      <p className="text-xs leading-5 text-[#6B7A90]">
        Prices are model-implied American odds with no sportsbook margin. When a reachable event
        occurs zero times in 10,000 season draws, +1,000,000 is a display floor, NOT a measured
        probability. An event appearing in every draw has a -1,000,000 display cap.
        Mathematically impossible or guaranteed win-total outcomes show a dash.
        Pure V7 uses unmodified simulator outcomes; hybrid reweights the winner of sampled V7 scorelines using actual AVHL form,
        expected injury returns and projected goalie rotation. Neither is a guarantee, and only
        50 samples per home orientation means long-shot futures remain uncertain.
        Game/player props separately require 1,000 complete V7 simulations for each scheduled matchup.
      </p>
    </>:null}
  </div>;
}

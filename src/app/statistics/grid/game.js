// Launch data plus saved-game updates. Rows: ID, name, position, franchises, G, A, SV, seasons, best season G.
export function makeDeck({clubs,pool}) {
  const rules = [
    ["50+ career goals", p=>p[4]>=50], ["100+ career points",p=>p[4]+p[5]>=100],
    ["75+ career assists",p=>p[5]>=75], ["30+ goals in a season",p=>p[8]>=30],
    ["200+ career points",p=>p[4]+p[5]>=200], ["500+ career saves",p=>p[6]>=500],
    ["1,500+ career saves",p=>p[6]>=1500], ["All 5 AVHL seasons",p=>p[7]===5],
    ["3+ franchises",p=>p[3].length>=3], ["100+ career goals",p=>p[4]>=100]
  ];
  const codes=Object.keys(clubs);
  const rosters=new Map(codes.map(c=>[c,pool.filter(p=>p[3].includes(c))]));
  const options=new Map();
  for(const a of codes){
    const roster=rosters.get(a);
    const ids=test=>roster.filter(test).map(p=>p[0]);
    const choices=new Map();
    for(const b of codes) if(b!==a)choices.set(b,{a,b,ids:ids(p=>p[3].includes(b))});
    for(const [stat,test] of rules)choices.set(stat,{a,stat,ids:ids(test)});
    options.set(a,choices);
  }
  return seed=>{
    let n=7;
    for(const c of seed) n=Math.imul(n^c.charCodeAt(0),16777619);
    const random=()=>((n=Math.imul(n,1664525)+1013904223>>>0)/4294967296);
    const shuffle=items=>{
      const result=[...items];
      for(let i=result.length-1;i>0;i--){
        const j=Math.floor(random()*(i+1));
        [result[i],result[j]]=[result[j],result[i]];
      }
      return result;
    };
    // One shared franchise, one goalie category and one other achievement.
    // Backtrack until every cell has a player unique to that cell.
    const exclusive=cells=>cells.every(x=>x.ids.some(id=>cells.every(y=>x===y||!y.ids.includes(id))));
    const stats=rules.map(([label])=>label);
    for(const stat of shuffle(stats.filter(x=>!x.includes("saves")))){
      for(const goalie of shuffle(stats.filter(x=>x.includes("saves")))){
        for(const team of shuffle(codes)){
          const columns=shuffle([team,goalie,stat]);
          const rows=shuffle(codes).filter(a=>a!==team)
            .map(a=>columns.map(c=>options.get(a).get(c)))
            .filter(row=>row.every(x=>x.ids.length>=2)&&exclusive(row));
          function complete(start,cells){
            if(cells.length===9)return cells;
            for(let i=start;i<rows.length;i++){
              const next=cells.concat(rows[i]);
              if(!exclusive(next))continue;
              const result=complete(i+1,next);
              if(result)return result;
            }
          }
          const board=complete(0,[]);
          if(board)return board;
        }
      }
    }
    throw Error("No playable AVHL grid");
  };
}

const norm=s=>s.toLowerCase().normalize("NFD").replace(/ø/g,"o").replace(/ł/g,"l").replace(/[^a-z0-9]/g,"");
const day=()=>new Date().toLocaleDateString("sv-SE",{timeZone:"America/New_York"});
const empty=()=>({picks:Array(9).fill(null),misses:0,hints:[],ended:false});
export function withChanges(pool,snapshot){
  const result=new Map(pool.map(p=>[p[0],p]));
  for(const row of snapshot.rows)result.set(row[0],row);
  return [...result.values()];
}

export function mount(root,data){
  const {clubs,snapshots}=data;
  const {daily:fixed,live,offline,date}=snapshots;
  function mode(snapshot){
    const pool=withChanges(data.pool,snapshot);
    return {byId:new Map(pool.map(p=>[p[0],p])),index:pool.map(p=>[norm(p[1]),p]),deal:makeDeck({clubs,pool})};
  }
  const dailyMode=fixed?mode(fixed):null;
  let practiceMode, byId, index, deal;
  const escapeText=value=>String(value).replaceAll("&","&amp;").replaceAll("<","&lt;");
  const name=p=>escapeText(p[1]);
  const logo=c=>`<img alt="${c}" title="${clubs[c][0]}" src="data:image/webp;base64,${data.logos[c]}">`;
  function explain(c){
    if(clubs[c])return `The player must have represented the ${clubs[c][0]} in at least one AVHL season. Their other seasons can be with any team.`;
    if(c==="All 5 AVHL seasons")return "The player must have played in all five AVHL seasons, with any combination of teams. They only need to have represented the team on the left once.";
    if(c==="3+ franchises")return "The player must have represented at least three different AVHL franchises, including the team on the left.";
    if(c==="30+ goals in a season")return "The player must have scored at least 30 goals in one AVHL season. Goals with all teams that season count.";
    return `The player must have recorded at least ${c.replace("+ career","")} across all AVHL teams combined.`;
  }
  function header(c,side){
    const label=clubs[c]?logo(c)+`<span>${c}</span>`:c;
    return `<button class="ag-clue ${side}" data-clue="${c}" aria-label="${clubs[c]?.[0]||c}" aria-description="${explain(c)}">${label}</button>`;
  }
  const key="avhl-grid-cross-728";
  let practice=!fixed, daily=empty(), training=practice?{...empty(),seed:String(Math.random())}:null, state, board;
  try{const saved=JSON.parse(localStorage.getItem(key));if(saved?.date===date)daily=saved.daily}catch{}
  const count=()=>state.picks.filter(Boolean).length;
  const score=()=>Math.max(0,100*count()-10*state.misses-25*state.hints.length);
  const $=sel=>root.querySelector(sel);
  function draw(){
    if(practice)practiceMode??=mode(live);
    ({byId,index,deal}=practice?practiceMode:dailyMode);
    state=practice?training:daily;
    board=deal(practice?training.seed:date);
    if(!practice)try{localStorage.setItem(key,JSON.stringify({date,daily}))}catch{}
    const done=count()===9||state.ended;
    root.innerHTML=`<div class="ag-wrap">
      <header><div><a href="/statistics">← STATISTICS</a><h1>AVHL <em>GRID</em></h1></div>
      <button id="guide">How to play</button></header>
      <div class="ag-tabs"><button id="daily" ${fixed?"":"disabled"} aria-pressed="${!practice}">Daily</button><button id="practice" aria-pressed="${practice}">Practice</button>
      <span>${practice?'<button id="new">New board ↻</button>':new Date(date+"T12:00Z").toLocaleDateString("en-US",{month:"short",day:"numeric",year:"numeric",timeZone:"UTC"})}</span></div>
      <div class="ag-score" aria-live="polite"><strong>${done?(count()===9?"Lineup complete!":"Final score"):"​"+count()+" / 9 solved"}</strong><span>${state.misses} ${state.misses===1?"miss":"misses"}</span><b>${score()} PTS</b></div>
      <div class="ag-board">
        <div class="ag-corner" aria-hidden="true">AVHL</div>
        ${board.slice(0,3).map(x=>header(x.b||x.stat,"ag-top")).join("")}
        ${board.map(({a,b,stat},i)=>{
          const p=byId.get(state.picks[i]);
          const label=clubs[a][0]+" + "+(b?clubs[b][0]:stat);
          return (i%3===0?header(a,"ag-left"):"")+`<button class="ag-tile ${p?"hit":""}" data-i="${i}"
            aria-label="${label} · ${p?name(p):done?"Review answers":"Choose player"}">
            ${p?`<small>✓</small><strong>${name(p)}</strong>`:done?"Review":""}</button>`;
        }).join("")}
        <div class="ag-tip" role="tooltip" hidden></div>
      </div>
      <div class="ag-controls"><span>${done?count()+" of 9 solved":"Hover or tap a clue for details."}</span><button id="finish">${done?"Share result":"Finish & review"}</button></div>
      <footer>2022–23 through Game ${live.through} of 2026–27 · Stats count across all clubs.
      ${!fixed?"<br>Daily is temporarily unavailable. Please reload to retry.":""}
      ${offline?"<br>Latest stats unavailable. Showing saved data.":""}
      ${!practice&&fixed.through!==live.through?"<br>Daily answers locked through Game "+fixed.through+". Practice uses the latest stats.":""}<br>${done?"Select a tile to see every answer.":"Daily board resets at midnight Eastern."}</footer>
      </div><dialog aria-labelledby="ag-title"></dialog>`;
    const tip=$(".ag-tip");
    const hide=()=>{tip.hidden=true};
    root.querySelectorAll("[data-clue]").forEach(el=>{
      const show=()=>{
        tip.textContent=explain(el.dataset.clue);
        tip.hidden=false;
        const x=el.offsetLeft+el.offsetWidth/2-tip.offsetWidth/2;
        tip.style.left=Math.max(0,Math.min(x,el.parentElement.clientWidth-tip.offsetWidth))+"px";
        tip.style.top=(el.offsetTop+el.offsetHeight-4)+"px";
      };
      el.onpointerenter=e=>{if(e.pointerType==="mouse")show()};
      el.onpointerleave=e=>{if(e.pointerType==="mouse")hide()};
      el.onfocus=show;
      el.onblur=hide;
      el.onclick=show;
      el.onkeydown=e=>{if(e.key==="Escape")hide()};
    });
    root.onpointerdown=e=>{if(!e.target.closest("[data-clue]"))hide()};
    $("#daily").onclick=()=>{practice=false;if(day()>date)window.location.reload();else draw()};
    $("#practice").onclick=()=>{practice=true;training??={...empty(),seed:String(Math.random())};draw()};
    if(practice)$("#new").onclick=()=>{training=null;$("#practice").click()};
    $("#guide").onclick=()=>modal("How to play",`<p>Pick a different player for each empty square. Match the team on the left with the clue above it. Hover, focus or tap a clue for details. Two logos mean the player represented both franchises. A single logo means they represented that club and met the stat anywhere in their AVHL career.</p><p>Each correct answer earns 100 points. Misses cost 10 and an optional hint costs 25. You can keep guessing. Finish to see every eligible player.</p><p>Franchises follow their current logos through name changes. Listed backup goalies count even with zero shots. The daily board saves in this browser when storage is available. Daily answers stay fixed all day. Practice uses the latest stats available when you load the page.</p>`);
    $("#finish").onclick=()=>{
      if(done){
        const result="AVHL Grid · "+(practice?"Practice":date)+"\n"+state.picks.map((p,i)=>(p?"🟦":"⬜")+((i+1)%3?"":"\n")).join("")+count()+"/9 · "+score()+" pts\nhttps://www.avhl.org/statistics/grid";
        modal("Share result",'<textarea readonly rows="6"></textarea><button id="copy">Copy result</button>');
        $("textarea").value=result;
        $("#copy").onclick=async()=>{try{await navigator.clipboard.writeText(result);$("#copy").textContent="Copied!"}catch{$("textarea").select();$("#copy").textContent="Select and copy above"}};
      }else{
        modal("Finish this board?",'<p>This locks your picks and reveals every answer.</p><button id="lock">Finish & reveal</button>');
        $("#lock").onclick=()=>{state.ended=true;draw()};
      }
    };
    root.querySelectorAll("[data-i]").forEach(el=>el.onclick=()=>openTile(+el.dataset.i,done));
  }
  function modal(title,body){
    const d=$("dialog");
    d.innerHTML=`<button id="close" aria-label="Close">×</button><h2 id="ag-title">${title}</h2>${body}`;
    $("#close").onclick=()=>d.close();
    d.showModal();
  }
  function openTile(i,done){
    const {a,b,stat,ids}=board[i], pick=byId.get(state.picks[i]);
    const title=clubs[a][0]+" + "+(b?clubs[b][0]:stat);
    if(done||pick){
      modal(title,`<p>${pick?"Your pick · "+name(pick):"Unsolved"}</p>`+(done?ids.map(id=>byId.get(id)).map(p=>`<p>${name(p)} · ${escapeText(p[2])}</p>`).join(""):""));
      return;
    }
    modal(title,`<p>${b?"The player must have represented both franchises.":explain(stat)}</p><p>${ids.length} possible answers</p>
    <input type="search" aria-label="Player name" placeholder="Search players…" autocomplete="off">
    <div id="feedback" role="status"></div><div id="matches"></div><button id="hint"></button>`);
    const input=$("input"), list=$("#matches"), hint=$("#hint");
    const showHint=()=>{
      const p=byId.get(ids.find(id=>!state.picks.includes(id)));
      hint.textContent=state.hints.includes(i)?p[1].split(" ").map(s=>s[0]+".").join(" ")+" · "+p[2]:"Show initials (−25 pts)";
    };
    showHint();
    hint.onclick=()=>{if(!state.hints.includes(i)){state.hints.push(i);draw();openTile(i,false)}};
    input.focus();
    input.oninput=()=>{
      const q=norm(input.value);
      list.replaceChildren();
      if(!q)return;
      for(const [,p] of index.filter(([s])=>s.includes(q)).sort(([s],[t])=>Number(t.startsWith(q))-Number(s.startsWith(q))).slice(0,30)){
        const btn=document.createElement("button");
        btn.disabled=state.picks.includes(p[0]);
        btn.textContent=p[1]+" · "+p[2]+(btn.disabled?" (used)":"");
        btn.onclick=()=>{
          if(ids.includes(p[0])){state.picks[i]=p[0];draw()}
          else{state.misses++;draw();openTile(i,false);$("#feedback").textContent=p[1]+" doesn’t fit. Try again. (−10)"}
        };
        list.append(btn);
      }
      if(!list.children.length)list.textContent="No matching players";
    };
    input.onkeydown=e=>{
      if(e.key==="ArrowDown")list.querySelector("button:enabled")?.focus();
      if(e.key==="Enter"&&list.children.length===1)list.querySelector("button")?.click();
    };
  }
  function refresh(){
    if(day()>date&&!practice)window.location.reload();
  }
  draw();
  window.addEventListener("focus",refresh);
  root.addEventListener("pointerdown",refresh,true);
  return ()=>{root.onpointerdown=null;window.removeEventListener("focus",refresh);root.removeEventListener("pointerdown",refresh,true);root.replaceChildren()};
}

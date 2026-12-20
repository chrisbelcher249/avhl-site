// Frozen through Game 728. Rows: ID, name, position, franchises, G, A, SV, seasons, best season G.
export function makeDeck({clubs,pool}) {
  const rules = [
    ["50+ career goals", p=>p[4]>=50], ["100+ career points",p=>p[4]+p[5]>=100],
    ["75+ career assists",p=>p[5]>=75], ["30+ goals in a season",p=>p[8]>=30],
    ["200+ career points",p=>p[4]+p[5]>=200], ["500+ career saves",p=>p[6]>=500],
    ["1,500+ career saves",p=>p[6]>=1500], ["All five seasons",p=>p[7]===5],
    ["3+ franchises",p=>p[3].length>=3], ["100+ career goals",p=>p[4]>=100]
  ];
  const pairs=[], stats=[], goalies=[];
  const codes=Object.keys(clubs);
  for(const [i,a] of codes.entries()){
    const roster=pool.filter(p=>p[3].includes(a));
    for(const b of codes.slice(i+1)){
      const ids=roster.filter(p=>p[3].includes(b)).map(p=>p[0]);
      if(ids.length>=2) pairs.push({a,b,ids});
    }
    for(const [stat,test] of rules){
      const ids=roster.filter(test).map(p=>p[0]);
      if(ids.length>=3) (stat.includes("saves")?goalies:stats).push({a,stat,ids});
    }
  }
  return seed=>{
    let n=7;
    for(const c of seed) n=Math.imul(n^c.charCodeAt(0),16777619);
    const random=()=>((n=Math.imul(n,1664525)+1013904223>>>0)/4294967296);
    const board=[];
    for(const deck of [pairs,pairs,pairs,goalies,stats,stats,stats,stats,stats]){
      const choices=deck.filter(x=>!board.some(y=>[y.a,y.b].includes(x.a)||(x.b&&[y.a,y.b].includes(x.b))||(x.stat&&x.stat===y.stat)));
      // Keep an exclusive answer for each clue, even after any legal picks elsewhere.
      while(choices.length){
        const [x]=choices.splice(Math.floor(random()*choices.length),1);
        const next=[...board,x];
        if(next.every(y=>y.ids.some(id=>!next.some(z=>z!==y&&z.ids.includes(id))))){
          board.push(x); break;
        }
      }
    }
    if(board.length!==9)throw Error("Insufficient grid candidates");
    return [4,0,5,1,3,6,7,8,2].map(i=>board[i]);
  };
}

const norm=s=>s.toLowerCase().normalize("NFD").replace(/ø/g,"o").replace(/ł/g,"l").replace(/[^a-z0-9]/g,"");
const day=()=>new Date().toLocaleDateString("sv-SE",{timeZone:"America/New_York"});
const empty=()=>({picks:Array(9).fill(null),misses:0,hints:[],ended:false});
export function mount(root,data){
  const {clubs,pool}=data, deal=makeDeck(data);
  const byId=new Map(pool.map(p=>[p[0],p]));
  const index=pool.map(p=>[norm(p[1]),p]);
  const name=p=>p[1].replaceAll("&","&amp;").replaceAll("<","&lt;");
  const logo=c=>`<img alt="${c}" title="${clubs[c][0]}" src="data:image/webp;base64,${data.logos[c]}">`;
  const key="avhl-grid-728";
  let date=day(), practice=false, daily=empty(), training, state, board;
  try{const saved=JSON.parse(localStorage.getItem(key));if(saved?.date===date)daily=saved.daily}catch{}
  const count=()=>state.picks.filter(Boolean).length;
  const score=()=>Math.max(0,100*count()-10*state.misses-25*state.hints.length);
  const $=sel=>root.querySelector(sel);
  function draw(){
    state=practice?training:daily;
    board=deal(practice?training.seed:date);
    if(!practice)try{localStorage.setItem(key,JSON.stringify({date,daily}))}catch{}
    const done=count()===9||state.ended;
    root.innerHTML=`<div class="ag-wrap">
      <header><div><a href="/statistics">← STATISTICS</a><h1>AVHL <em>GRID</em></h1></div>
      <button id="guide">How to play</button></header>
      <div class="ag-tabs"><button id="daily" aria-pressed="${!practice}">Daily</button><button id="practice" aria-pressed="${practice}">Practice</button>
      <span>${practice?'<button id="new">New board ↻</button>':new Date(date+"T12:00Z").toLocaleDateString("en-US",{month:"short",day:"numeric",year:"numeric",timeZone:"UTC"})}</span></div>
      <div class="ag-score" aria-live="polite"><strong>${done?(count()===9?"Lineup complete!":"Final score"):"​"+count()+" / 9 solved"}</strong><span>${state.misses} ${state.misses===1?"miss":"misses"}</span><b>${score()} PTS</b></div>
      <div class="ag-board">${board.map(({a,b,ids,stat},i)=>{
        const p=byId.get(state.picks[i]);
        return `<button class="ag-tile ${p?"hit":""}" data-i="${i}">
          <small>${p?"✓ SOLVED":ids.length+" ANSWERS"}</small>
          <div>${logo(a)}${b?"<i>+</i>"+logo(b):""}</div>
          <strong>${p?name(p):b?a+" + "+b:a}</strong>
          <span>${p?(b?a+" + "+b:a+" · "+stat):b?"Both franchises":stat}</span></button>`;
      }).join("")}</div>
      <div class="ag-controls"><span>${done?count()+" of 9 solved":"One player per tile. No repeats."}</span><button id="finish">${done?"Share result":"Finish & review"}</button></div>
      <footer>2022–23 through Game 728 of 2026–27 · Stats count across all clubs.<br>${done?"Select a tile to see every answer.":"Daily board resets at midnight Eastern."}</footer>
      </div><dialog aria-labelledby="ag-title"></dialog>`;
    $("#daily").onclick=()=>{practice=false;draw()};
    $("#practice").onclick=()=>{practice=true;training??={...empty(),seed:String(Math.random())};draw()};
    if(practice)$("#new").onclick=()=>{training=null;$("#practice").click()};
    $("#guide").onclick=()=>modal("How to play",`<p>Pick a different player for each of the nine tiles. Two logos mean the player represented both franchises. A single logo means they represented that club and met the stat anywhere in their AVHL career.</p><p>Each correct answer earns 100 points. Misses cost 10 and an optional hint costs 25. You can keep guessing. Finish to see every eligible player.</p><p>Franchises follow their current logos through name changes. Listed backup goalies count even with zero shots. The daily board saves in this browser when storage is available. Practice is separate.</p>`);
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
      modal(title,`<p>${pick?"Your pick · "+name(pick):"Unsolved"}</p>`+(done?ids.map(id=>byId.get(id)).map(p=>`<p>${name(p)} · ${p[2]}</p>`).join(""):""));
      return;
    }
    modal(title,`<p>${ids.length} answers · ${b?"Played for both clubs":"Stats across all franchises"}</p>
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
  function refresh(){if(day()!==date){date=day();daily=empty();if(!practice)draw()}}
  draw();
  window.addEventListener("focus",refresh);
  root.addEventListener("pointerdown",refresh,true);
  return ()=>{window.removeEventListener("focus",refresh);root.removeEventListener("pointerdown",refresh,true);root.replaceChildren()};
}

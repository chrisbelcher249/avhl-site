export const cap=(x,lo=0,hi=100)=>Math.min(hi,Math.max(lo,x))
const clip=x=>cap(x,-1,1),sum=a=>a.reduce((x,y)=>x+y,0),avg=a=>sum(a)/(a.length||1)
const rolling=a=>sum([3,10,25,50,999].map((n,i)=>avg(a.slice(-n))*[.35,.25,.18,.12,.1][i]))
const line=n=>n<=12?Math.floor((n-1)/3):4+Math.floor((n-13)/2)
export const pairKey=(x,y)=>x<y?x+'-'+y:y+'-'+x
export const meetingEffect=n=>[5,2,0,-2,-5][Math.min(4,n)]
export function demand(prev,m,date,advance){
 if(prev?.locked)return prev
 if(date<'2027-01-10'||m>5)return null
 const age=prev?prev.age+Number(advance):0
 return {age,locked:age>10}
}
export function tradeBoost(m,request,diff){
 return Math.round(request?Math.max(50,cap(m+42+diff*15)):cap(m+.35*(50-m)+diff*20))
}
export function moraleScore(p){
 if(!p.gp)return 70
 const v=(.4*p.form+.3*p.club+.2*p.usage+.1*p.chem-50)*Math.sqrt(Math.min(1,p.gp/10))
 return Math.round(cap(70+Math.min(2.5*v,1.44*v)+Math.max(0,-v-20)*.65))
}
export function compute(players,teams,rows,prior){
 const P={},D={},clubs={},names={},groups=new Map(),lines={}
 for(const {abbreviation:c,name} of teams){names[name]=c;clubs[c]=[]}
 for(const a of players){
 const k=a.id
 P[k]={id:k,name:a.name,team:names[a.currentTeam]||'',o:+a.overall,role:a.role==='Goalie'?'G':a.position?.includes('D')?'D':'F',type:a.playerType||'',log:[]}
 }
 const [teamRows,skaters,goalies]=rows
 for(const r of [...skaters,...goalies]){
 const id=+r['Game ID'],key=id+'-'+r.Team,k=String(r['Player ID']).padStart(4,'0'),n=+r['Position ID']
 if(!groups.has(key))groups.set(key,new Map())
 const parts=String(r.Min).split(':').map(Number)
 groups.get(key).set(k,{k,n,min:parts.length===3?parts[0]*60+parts[1]+parts[2]/60:parts[0]+(parts[1]||0)/60,pts:+r.PTS,pm:+r['+/-'],sa:+r.SA,sv:+r.SV,ga:+r.GA,c:r.Team})
 }
 const seen=new Set(),pair=(x,y)=>D[pairKey(x,y)]??={gp:0,n:0,e:0,last:0,events:[]}
 for(const r of [...teamRows].sort((a,b)=>a['Game ID']-b['Game ID'])){
 const id=+r['Game ID'],c=r.Team,key=id+'-'+c,a=[...(groups.get(key)?.values()||[])].sort((x,y)=>x.n-y.n)
 if(seen.has(key))continue
 if(!Number.isInteger(id)||!r.Score?.trim()||!r["Opp Score"]?.trim()||!clubs[c]||a.length!==20||a.some((v,i)=>v.n!==i+1||!P[v.k]||!Number.isFinite(v.min)))throw Error('Incomplete game '+key)
 seen.add(key)
 const diff=+r.Score-r['Opp Score']
 clubs[c].push({id,result:['OT','SO'].includes(r.Finish)?diff>0?.90:-.35:clip((diff>0?.78:-.78)+.055*diff),win:diff>0})
 lines[c]=a.map(v=>v.k)
 const active=a.filter(v=>v.min>0)
 for(const [i,x] of active.entries()){
 x.blank=+r.Score===0
 P[x.k].log.push(x)
 for(const y of active.slice(i+1)){
 if(y.n>18&&(x.n<13||x.n>18))continue
 const b=pair(x.k,y.k);b.gp++;b.last=clubs[c].length
 if(y.n<=18&&line(x.n)===line(y.n)){if(r.Source==='SIM')b.n++;else b.e++;b.events.push([x,y])}
 }
 }
 }
 if(seen.size<1584||seen.size!==groups.size||seen.size!==2*new Set(teamRows.map(r=>r['Game ID'])).size)throw Error('Season feed incomplete')
 const list=Object.values(P)
 const bins=new Map()
 for(const p of list){
 p.gp=p.log.length
 const g=p.role==='G'
 p.totals=[sum(p.log.map(v=>g?v.sv:v.pts)),sum(p.log.map(v=>g?v.sa:v.min)),p.gp,g&&p.gp?p.log.filter(v=>v.n===19).length/clubs[p.log.at(-1).c].length:0,1]
 if(p.gp>=5){
 const k=p.role+p.o,b=bins.get(k)||[0,0,0,0,0]
 bins.set(k,b.map((v,i)=>v+p.totals[i]))
 }
 }
 for(const p of list){
 const g=p.role==='G',games=clubs[p.team]||[]
 let totals
 for(const radius of [2,5]){
 totals=p.totals.map(v=>p.gp>=5?-v:0)
 for(let i=-radius;i<=radius;i++){
 const bin=bins.get(p.role+(p.o+i))
 if(bin)totals=totals.map((v,j)=>v+bin[j])
 }
 if(totals[4]>=8)break
 }
 p.rate=totals[0]/Math.max(1,totals[1])
 const target=g?totals[3]/Math.max(1,totals[4]):totals[1]/Math.max(1,totals[2])
 delete p.totals
 p.target=+target.toFixed(2)
 p.club=Math.round(50+50*rolling(games.map(v=>v.result)))
 p.usage=Math.round(50+50*(g?(p.log.at(-1)?.c===p.team?clip(2*(p.log.filter(v=>v.c===p.team&&v.n===19).length/Math.max(1,games.length)-target)):0):rolling(p.log.map(v=>clip((v.min-target)/6)))))
 p.form=Math.round(50+50*rolling(p.log.map(v=>g?clip((v.sv-p.rate*v.sa)/2+(v.ga===0&&v.min>=55?.4:0)):clip(.68*(v.pts-p.rate*v.min)+(p.role==='D'?.30:.13)*v.pm-(v.blank&&p.role==='F'?.2:0)))))
 }
 for(const k of Object.keys(prior)){
 const [x,y]=k.split('-')
 if(P[x]?.team&&P[x].team===P[y]?.team)pair(x,y)
 }
 for(const [k,b] of Object.entries(D)){
 const [x,y]=k.split('-'),a=P[x],z=P[y],n=b.n
 let obs=10,exp=10
 for(const event of b.events.slice(-25))for(const v of event){obs+=v.pts;exp+=P[v.k].rate*v.min}
 const types=[a.type,z.type],fit=types.includes('Playmaker')&&types.includes('Sniper')||types.includes('Defensive Defenseman')&&types.includes('Offensive Defenseman')?1:a.type!==z.type?.35:0
 const fade=.5**(Math.max(0,Math.max(clubs[a.team]?.length||0,clubs[z.team]?.length||0)-b.last-25)/40)
 let v=a.role==='G'||z.role==='G'?65*(1-Math.exp(-b.gp/25)):45*(1-Math.exp(-(n+.5*b.e)/25))+15*(1-Math.exp(-(b.gp-n-b.e)/25))+25*Math.tanh(2*Math.log(obs/exp))*Math.min(n/20,1)+15*fit*Math.min(n/10,1)
 if(n>=10&&obs/exp<.85)v=-Math.min(70,150*(.85-obs/exp))
 else if(n<10)v=Math.max(0,v)
 D[k]=[Math.round(cap(v*fade+(prior[k]||0),-100,100)),b.gp,n,b.e]
 }
 for(const p of list){
 const a=lines[p.team]||[],n=a.indexOf(p.id)+1
 p.chem=Math.round(50+avg(a.flatMap((j,i)=>{const b=D[pairKey(j,p.id)];return b&&(!n||(n>18?i>=12&&i<18:line(n)===line(i+1)))?[b[0]]:[]}))/2)
 p.m=moraleScore(p)
 if(!Number.isFinite(p.m))throw Error('Invalid player stats')
 delete p.log;delete p.rate
 }
 return {P,D,clubs,lines}
}

// A sheet save may span several requests. Publish complete games atomically.
export function completeGames(rows){
 const byId=new Map()
 for(const [i,tab] of rows.entries())for(const row of tab){
 const id=+row['Game ID']
 if(!Number.isInteger(id)||id<1)continue
 if(!byId.has(id))byId.set(id,[[],[],[]])
 byId.get(id)[i].push(row)
 }
 const ready=[[],[],[]],pending=[]
 for(const [id,[teams,skaters,goalies]] of byId){
 const all=[...skaters,...goalies]
 const ok=teams.length===2&&teams[0].Team!==teams[1].Team&&skaters.length===36&&goalies.length===4&&
 teams.every(t=>{
 const players=all.filter(v=>v.Team===t.Team)
 const slots=players.map(v=>Number(v['Position ID'])).sort((a,b)=>a-b)
 return String(t.Score??'').trim()&&String(t['Opp Score']??'').trim()&&players.length===20&&
 new Set(players.map(v=>v['Player ID'])).size===20&&slots.every((n,i)=>n===i+1)
 })
 if(!ok){pending.push(id);continue}
 ready[0].push(...teams);ready[1].push(...skaters);ready[2].push(...goalies)
 }
 return {ready,pending}
}

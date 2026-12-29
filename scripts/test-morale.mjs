import assert from 'node:assert/strict'
import {updateLedger} from '../src/lib/moraleState.mjs'
import {moraleScore,tradeBoost,meetingEffect,demand} from '../src/lib/moraleModel.mjs'
const date='2027-01-10'
const sample=(n,m=5,team='A')=>({P:{'0001':{team,id:'0001',name:'Test Player',m}},clubs:{A:Array(n).fill({win:true}),B:[{win:false}]}})
let s=updateLedger(sample(1),null,'2027-01-09',[]).state
assert.equal(s.players['0001'].request,null)
s=updateLedger(sample(1),s,date,[]).state
assert.equal(s.players['0001'].request.age,0)
const meeting={team:'A',player:'0001',id:'one',at:1}
const recover=updateLedger(sample(1),s,date,[],meeting).state
assert.equal(recover.players['0001'].request,null)
assert.equal(recover.players['0001'].m,10)
assert.throws(()=>updateLedger(sample(1),recover,date,[],meeting))
assert.throws(()=>updateLedger(sample(1),recover,date,[],{...meeting,team:'B'}))
assert.throws(()=>updateLedger(sample(0),s,date,[]))
for(let n=2;n<=11;n++){
 s=updateLedger(sample(n),s,date,[]).state
 assert(!s.players['0001'].request.locked)
 assert(!updateLedger(sample(n,6),s,date,[]).state.players['0001'].request)
}
s=updateLedger(sample(12),s,date,[]).state
assert(s.players['0001'].request.locked)
s=updateLedger(sample(12,55),s,date,[]).state
assert(s.players['0001'].request.locked)
s=updateLedger(sample(12,4,'B'),s,date,[{date,teamA:'B',teamAReceives:'Test Player'}]).state
assert(s.players['0001'].m>=50&&!s.players['0001'].request)
assert.deepEqual([0,1,2,3,4,5].map(meetingEffect),[5,2,0,-2,-5,-5])
assert(tradeBoost(95,false,-.5)<95)
assert(tradeBoost(20,false,.5)>20)
assert.equal(moraleScore({gp:0}),70)
assert.equal(demand(null,6,date,true),null)
console.log('Morale state tests passed')
import {completeGames} from '../src/lib/moraleModel.mjs'
const teams=['A','B'].map(Team=>({Team,'Game ID':'797',Score:'2','Opp Score':'1'}))
const rows=teams.flatMap(t=>Array.from({length:20},(_,i)=>({...t,'Player ID':String(i),'Position ID':i+1})))
const sampleRows=[teams,rows.filter(r=>r['Position ID']<=18),rows.filter(r=>r['Position ID']>18)]
assert.equal(completeGames(sampleRows).ready[0].length,2)
sampleRows[1][1]['Position ID']=''
assert.deepEqual(completeGames(sampleRows).pending,[797])
assert.equal(completeGames(sampleRows).ready[1].length,0)

import {getPlayers} from '@/lib/players'
import {loadMorale} from '@/lib/morale'
import {hasOwnerCredential,verifyOwnerPassword} from '@/lib/credentials'
import {fallbackTeamByAbbreviation} from '@/lib/lineupService'
export const dynamic='force-dynamic'
export const runtime='nodejs'
export const maxDuration=60
async function respond(meeting){
 try{
 const {players,source}=await getPlayers()
 if(source!=='live')throw Error('Roster unavailable')
 const data=await loadMorale(players,meeting)
 return Response.json(data,{headers:{'Cache-Control':'no-store'}})
 }catch(e){
 if(e.message==='Weekly individual meeting limit')return Response.json({error:'All five individual meetings used. Resets Monday at midnight ET.'},{status:429})
 console.error('Morale unavailable',e.message)
 return Response.json({error:e.message==='Duplicate meeting'?'Meeting already submitted. Wait 15 seconds.':e.message==='Meeting limit'?'Ten meetings in this window.':'Unable to verify current data. Refresh before trying again.'},{status:503})
 }
}
export async function GET(){return respond(null)}
export async function POST(req){
 const body=await req.json().catch(()=>null)
 const {team,player,id,password}=body||{}
 if(typeof team!=='string'||!fallbackTeamByAbbreviation(team)||typeof password!=='string'||!password||!hasOwnerCredential(team)||!verifyOwnerPassword(team,password))return Response.json({error:'Sign in again.'},{status:401})
 if(typeof id!=='string'||!/^[-0-9a-f]{36}$/.test(id)||typeof player!=='string'||!/^([0-9]{4})?$/.test(player))return Response.json({error:'Invalid meeting.'},{status:400})
 return respond({team,player,id,at:Date.now()})
}

import { createDecipheriv } from 'node:crypto';

import { FAMILY } from '../dist/server/index.js';

const zone = FAMILY.timeZone;
const profileNames = Object.fromEntries(FAMILY.members.map(m=>[m.id,m.name]));
// UTC offset of the family time zone on a given day, such as "-03:00".
const offset = day => new Intl.DateTimeFormat('en-US',{timeZone:zone,timeZoneName:'longOffset'}).formatToParts(new Date(day+'T12:00:00Z')).find(x=>x.type==='timeZoneName').value.slice(3) || '+00:00';
const eventsURL = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';
const reply=(value,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store'}});
const dateOK=value=>typeof value==='string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().startsWith(value);
function localTime(value){
  if(value.date)return value.date;
  // Events are requested in the family time zone, so the local time is the prefix.
  return value.dateTime.slice(0,16);
}
async function access(row,config){
  const [iv,tag,data]=row.credential.split('.').map(s=>Buffer.from(s,'base64'));
  const cipher=createDecipheriv('aes-256-gcm',config.key,iv);
  cipher.setAAD(Buffer.from(row.profile));
  cipher.setAuthTag(tag);
  const token=Buffer.concat([cipher.update(data),cipher.final()]).toString();
  const r=await fetch('https://oauth2.googleapis.com/token',{method:'POST',body:new URLSearchParams({grant_type:'refresh_token',refresh_token:token,client_id:config.client,client_secret:config.secret})});
  if(!r.ok)throw Error('Reconecte o Google Agenda de '+profileNames[row.profile]+'.');
  return (await r.json()).access_token;
}
async function list(row,from,to,config){
  const token=await access(row,config);
  const query=new URLSearchParams({timeMin:from+'T00:00:00'+offset(from),timeMax:to+'T00:00:00'+offset(to),singleEvents:'true',timeZone:zone,maxResults:'2500',fields:'nextPageToken,items(id,iCalUID,originalStartTime,organizer/self,summary,start,end,etag,status,locked,eventType,extendedProperties/private)'});
  const events=[];
  do {
    const r=await fetch(eventsURL+'?'+query,{headers:{Authorization:'Bearer '+token}});
    if(!r.ok)throw Error('Não foi possível ler a agenda de '+profileNames[row.profile]+'.');
    const page=await r.json();
    for(const e of page.items??[]){
      if(e.status==='cancelled'||!e.start||!e.end)continue;
      events.push({id:'google:'+row.profile+':'+e.id,profile:row.profile,title:e.summary||'Ocupado',startAt:localTime(e.start),endAt:localTime(e.end),etag:e.etag,person:profileNames[row.profile],uid:e.iCalUID,instance:e.originalStartTime?.dateTime||e.originalStartTime?.date||'',organizer:!!e.organizer?.self,editable:!e.locked && (!e.eventType||e.eventType==='default'),category:'Compromisso'});
    }
    if(!page.nextPageToken)break;
    query.set('pageToken',page.nextPageToken);
  }while(true);
  return events;
}
function boundary(s){
  if(dateOK(s))return {date:s};
  if(typeof s==='string' && /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d$/.test(s) && dateOK(s.slice(0,10)))return {dateTime:s+':00',timeZone:zone};
}
export async function googleEvents(request,db,config){
  const url=new URL(request.url);
  const {results:accounts}=await db.prepare('SELECT profile,credential FROM agenda.google_accounts').all();
  if(request.method==='GET'){
    const from=url.searchParams.get('from'),to=url.searchParams.get('to');
    if(!dateOK(from)||!dateOK(to)||to<=from||Date.parse(to)-Date.parse(from)>45*86400000)return reply({error:'Período inválido.'},400);
    const pages=await Promise.allSettled(accounts.map(row=>list(row,from,to,config)));
    const events=new Map(),errors=[];
    pages.forEach((page,i)=>{
      if(page.status==='rejected'){errors.push('Confira a conexão de '+profileNames[accounts[i].profile]+'.');return;}
      for(const e of page.value){const key=e.uid?JSON.stringify([e.uid,e.instance]):e.id;if(!events.has(key)||e.organizer)events.set(key,e);}
    });
    return reply({profiles:accounts.map(row=>row.profile),events:[...events.values()],errors});
  }
  if(request.method!=='POST')return reply({error:'Método inválido.'},405);
  const body=await request.json(),row=accounts.find(a=>a.profile===body.profile);
  if(!row)return reply({error:'Conecte esta agenda primeiro.'},409);
  const start=boundary(body.startAt),end=boundary(body.endAt);
  if(!start||!end||!!start.date!==!!end.date||body.endAt<=body.startAt||typeof body.title!=='string'||!body.title.trim()||body.title.length>1024)return reply({error:'Confira o título, o início e o fim.'},400);
  const creating=!body.eventId;
  if(creating && !/^[0-9a-f]{32}$/.test(body.requestId||''))return reply({error:'Identificador inválido.'},400);
  if(!creating && (!/^[a-zA-Z0-9_-]{1,1024}$/.test(body.eventId)||typeof body.etag!=='string'||!/^"[^"\r\n]{1,200}"$/.test(body.etag)))return reply({error:'Atualize a agenda e tente novamente.'},400);
  const token=await access(row,config);
  const headers={Authorization:'Bearer '+token,'Content-Type':'application/json'};
  if(!creating)headers['If-Match']=body.etag;
  const payload={summary:body.title.trim(),start,end};
  if(creating)payload.id=body.requestId;
  const r=await fetch(creating?eventsURL:eventsURL+'/'+encodeURIComponent(body.eventId),{method:creating?'POST':'PATCH',headers,body:JSON.stringify(payload)});
  if(!r.ok && !(creating && r.status===409))return reply({error:r.status===412?'Este compromisso mudou. Atualize a agenda antes de editar.':'O Google não permitiu salvar este compromisso.'},r.status===412?409:422);
  return reply({ok:true});
}

import { createHash, randomBytes, createCipheriv } from 'node:crypto';

import { googleEvents } from './google-events.mjs';
import { FAMILY } from '../dist/server/index.js';
let schemaReady;
async function ensureSchema(db){
  if(!schemaReady) schemaReady=db.batch([
    db.prepare("CREATE TABLE IF NOT EXISTS agenda.google_pending (profile text PRIMARY KEY,nonce text NOT NULL,session_digest text NOT NULL,expires bigint NOT NULL)"),
    db.prepare("CREATE TABLE IF NOT EXISTS agenda.google_accounts (profile text PRIMARY KEY,credential text NOT NULL)")
  ]).catch(error=>{schemaReady=undefined;throw error;});
  await schemaReady;
}
// Members with google:true and an email can link a Google Agenda.
const accounts = Object.fromEntries(FAMILY.members.filter(m=>m.google&&m.email).map(m=>[m.id,m.email.toLowerCase()]));
const linkedByOthers = FAMILY.members.filter(m=>!m.login&&accounts[m.id]).map(m=>m.id);
const scope = 'https://www.googleapis.com/auth/calendar.events.owned';
const digest = value => createHash('sha256').update(value).digest('hex');
const json = (error, status) => Response.json({error}, {status, headers:{'Cache-Control':'no-store'}});
const back = location => new Response(null,{status:303,headers:{Location:location,'Cache-Control':'no-store','Referrer-Policy':'no-referrer'}});

export async function googleConnect(request, env, identity) {
  const url = new URL(request.url);
  if (!accounts[identity.user]) return json('Seu perfil não está configurado para conectar o Google Agenda.',403);
  const redirect = url.origin + '/api/google/callback';
  const {GOOGLE_CLIENT_ID:client, GOOGLE_CLIENT_SECRET:secret, GOOGLE_TOKEN_KEY:key} = process.env;
  if (!client || !secret || !key || Buffer.from(key,'base64').length !== 32)
    return json('Configure a conexão com o Google na Vercel.',503);
  const db = env.DB;
  await ensureSchema(db);
  if(url.pathname==='/api/google/events')return await googleEvents(request,db,{client,secret,key:Buffer.from(key,'base64')});
  const other = url.pathname.match(/^\/api\/google\/connect\/([a-z0-9-]{1,30})$/)?.[1];
  if ((url.pathname === '/api/google/connect' || linkedByOthers.includes(other)) && request.method === 'POST') {
    const profile = other ?? identity.user;
    const state = randomBytes(32).toString('base64url');
    await db.prepare('INSERT INTO agenda.google_pending (profile,nonce,session_digest,expires) VALUES (?,?,?,?) ON CONFLICT(profile) DO UPDATE SET nonce=excluded.nonce,session_digest=excluded.session_digest,expires=excluded.expires')
      .bind(profile,digest(state),digest(identity.token),Date.now()+600000).run();
    const consent = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    consent.search = new URLSearchParams({client_id:client,redirect_uri:redirect,response_type:'code',scope:'openid email '+scope,login_hint:accounts[profile],access_type:'offline',prompt:'consent',state}).toString();
    return back(consent.href);
  }
  if (url.pathname !== '/api/google/finish' || request.method !== 'GET') return json('Rota inválida.',404);
  const pending = await db.prepare('DELETE FROM agenda.google_pending WHERE nonce=? AND session_digest=? AND expires>? RETURNING profile')
    .bind(digest(url.searchParams.get('state') || ''),digest(identity.token),Date.now()).first();
  if (!pending || !url.searchParams.get('code')) return json('Conexão cancelada ou expirada. Inicie novamente no site.',400);
  const response = await fetch('https://oauth2.googleapis.com/token',{method:'POST',body:new URLSearchParams({client_id:client,client_secret:secret,redirect_uri:redirect,code:url.searchParams.get('code'),grant_type:'authorization_code'})});
  if (!response.ok) return json('O Google recusou a autorização. Tente conectar novamente.',400);
  const tokens = await response.json();
  if (!tokens.refresh_token || !tokens.scope?.split(' ').includes(scope)) return json('Autorize o acesso aos eventos e tente novamente.',403);
  const info = await fetch('https://openidconnect.googleapis.com/v1/userinfo',{headers:{Authorization:'Bearer '+tokens.access_token}});
  if (!info.ok) return json('Não foi possível verificar a conta Google.',502);
  const account = await info.json();
  if (account.email_verified !== true || account.email?.toLowerCase() !== accounts[pending.profile]) return json('Entre com a conta Google correspondente ao seu perfil.',403);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm',Buffer.from(key,'base64'),iv);
  cipher.setAAD(Buffer.from(pending.profile));
  const encrypted = Buffer.concat([cipher.update(tokens.refresh_token,'utf8'),cipher.final()]);
  const credential = [iv,cipher.getAuthTag(),encrypted].map(b=>b.toString('base64')).join('.');
  await db.prepare('INSERT INTO agenda.google_accounts (profile,credential) VALUES (?,?) ON CONFLICT(profile) DO UPDATE SET credential=excluded.credential')
    .bind(pending.profile,credential).run();
  return back('/');
}

const PIN_IDLE_MS=15*60*1000;
const PIN_COOKIE='__Host-casa_session';
const pinCookie=(token,maxAge=900)=>`${PIN_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;
const pinToken=request=>(request.headers.get('cookie')??'').split(';').map(x=>x.trim()).find(x=>x.startsWith(PIN_COOKIE+'='))?.slice(PIN_COOKIE.length+1);
async function pinDigest(value) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))),n=>n.toString(16).padStart(2,'0')).join('');
}
async function pinVerify(pin,credential) {
  const material=await crypto.subtle.importKey('raw',new TextEncoder().encode(pin),'PBKDF2',false,['deriveBits']);
  const result=await crypto.subtle.deriveBits({name:'PBKDF2',salt:new TextEncoder().encode(credential.salt),iterations:100000,hash:'SHA-256'},material,256);
  const actual=new Uint8Array(result), expected=Uint8Array.from(credential.hash.match(/../g),h=>parseInt(h,16));
  let difference=actual.length^expected.length;
  for(let i=0;i<actual.length;i++) difference|=actual[i]^expected[i];
  return difference===0;
}
const pinEscape=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pinUsers=()=>FAMILY.members.filter(m=>m.login).map(m=>m.id);
function pinGate(expectedUser='') {
 return `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${pinEscape(FAMILY.appName)} · Entrar</title><style>body{font:16px system-ui;background:#f7f6f0;color:#26372e;max-width:390px;margin:8vh auto;padding:24px}input,button{font:inherit;padding:13px;border-radius:9px;border:1px solid #d6ded5;box-sizing:border-box;width:100%;margin-top:12px}input{letter-spacing:.4em;text-align:center;font-size:24px}button{background:#234c3d;color:white;cursor:pointer}p{line-height:1.5}</style><h1>${pinEscape(FAMILY.appName)}</h1><p>${expectedUser?'Sessão bloqueada. Digite novamente seu código pessoal.':'Digite seu código pessoal de 6 dígitos.'}</p><form id="pinForm"><label for="pin">Código pessoal</label><input id="pin" type="password" inputmode="numeric" pattern="[0-9]{6}" minlength="6" maxlength="6" autocomplete="off" required autofocus><button id="enter">Entrar</button><p id="error" role="alert"></p></form><script>
document.getElementById('pinForm').onsubmit=async event=>{
 event.preventDefault();const button=document.getElementById('enter');button.disabled=true;
 try{const r=await fetch('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({pin:document.getElementById('pin').value,expectedUser:${JSON.stringify(expectedUser)}})});const d=await r.json();if(!r.ok)throw Error(d.error);document.getElementById('pin').value='';if(window.parent!==window)window.parent.postMessage({type:'casa-unlocked'},location.origin);else location.replace('/');}
 catch(error){document.getElementById('error').textContent=error.message;document.getElementById('pin').value='';}finally{button.disabled=false;}
};</script></html>`;
}
async function pinIdentity(request,env){
 const token=pinToken(request);if(!token || !/^[a-f0-9]{64}$/.test(token))return null;
 const row=await env.DB.prepare('SELECT user,last_active FROM pin_sessions WHERE token_hash = ? AND last_active > ?').bind(await pinDigest(token),Date.now()-PIN_IDLE_MS).first();
 if(row?.user==='temporario' && !temporaryPinCredential(env))return null;
 if(row && row.user!=='temporario' && !pinUsers().includes(row.user))return null;
 const member=FAMILY.members.find(m=>m.id===row?.user);
 return row?{user:row.user,token,userId:'pin-'+row.user,email:row.user==='temporario'?'temporario':member.email||member.name,owner:row.user===FAMILY.owner}:null;
}
function temporaryPinCredential(env){
 const credential=JSON.parse(env.TEMPORARY_PIN_CREDENTIAL??'null');
 return credential && Number.isFinite(credential.expiresAt) && credential.expiresAt>Date.now()?credential:null;
}
async function handlePinLogin(request,env){
 const input=await body(request),now=Date.now();
 const ip=request.headers.get('cf-connecting-ip')??'unknown';
 const key='progressive-ip-'+await pinDigest(ip);
 const counter=await env.DB.prepare('SELECT count,until FROM pin_attempts WHERE key = ?').bind(key).first();
 if(counter && counter.until>now)return json({error:`Muitas tentativas. Aguarde ${Math.ceil((counter.until-now)/60000)} minuto(s) e tente novamente.`},429);
 const credentials=JSON.parse(env.FAMILY_PIN_HASHES??'{}');
 const temporary=temporaryPinCredential(env);
 if(temporary)credentials.temporario=temporary;
 const global=await env.DB.prepare(`INSERT INTO pin_attempts (key,count,until) VALUES ('global',1,?)
   ON CONFLICT(key) DO UPDATE SET count=CASE WHEN until<=? THEN 1 ELSE count+1 END,
   until=CASE WHEN until<=? THEN excluded.until ELSE until END RETURNING count,until`)
   .bind(now+PIN_IDLE_MS,now,now).first();
 if(global.count>30)return json({error:'Muitas tentativas. Aguarde '+Math.ceil((global.until-now)/60000)+' min.'},429);
 let user=null;
 if(typeof input.pin==='string' && /^[0-9]{6}$/.test(input.pin)){
   for(const name of [...pinUsers(),'temporario']) if(credentials[name] && await pinVerify(input.pin,credentials[name]))user=name;
 }
 if(!user || input.expectedUser && input.expectedUser!==user){
   const checked=Date.now();
   const failure=await env.DB.prepare(`INSERT INTO pin_attempts (key,count,until) VALUES (?,1,0)
     ON CONFLICT(key) DO UPDATE SET
     count=CASE WHEN until>?2 THEN count ELSE MIN(count+1,8) END,
     until=CASE WHEN until>?2 THEN until ELSE ?2 + 60000 * CASE count
       WHEN 1 THEN 0 WHEN 2 THEN 1 WHEN 3 THEN 5 WHEN 4 THEN 15
       WHEN 5 THEN 60 WHEN 6 THEN 240 ELSE 1440 END END RETURNING until`).bind(key,checked).first();
   if(failure.until>checked)return json({error:'Muitas tentativas. Aguarde '+Math.ceil((failure.until-checked)/60000)+' min.'},429);
   return json({error:'Código inválido. Confira seu código pessoal.'},401);
 }
 const token=Array.from(crypto.getRandomValues(new Uint8Array(32)),n=>n.toString(16).padStart(2,'0')).join('');
 const old=pinToken(request);
 const checked=Date.now();
 const result=await env.DB.batch([
  env.DB.prepare('INSERT INTO pin_sessions (token_hash,user,last_active) SELECT ?,?,? WHERE NOT EXISTS (SELECT 1 FROM pin_attempts WHERE key=? AND until>?)').bind(await pinDigest(token),user,checked,key,checked),
  env.DB.prepare('DELETE FROM pin_sessions WHERE last_active <= ? OR token_hash = ?').bind(now-PIN_IDLE_MS,old?await pinDigest(old):''),
  env.DB.prepare('DELETE FROM pin_attempts WHERE key=? AND until<=?').bind(key,checked)
 ]);
 if(!result[0].meta.changes)return json({error:'Aguarde o fim do bloqueio para entrar.'},429);
 return Response.json({ok:true},{headers:{...responseHeaders,'Set-Cookie':pinCookie(token)}});
}

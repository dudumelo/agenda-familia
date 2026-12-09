const responseHeaders = {"Cache-Control":"no-store", "X-Robots-Tag":"noindex", "Referrer-Policy":"no-referrer"};
const json = (data, status=200) => Response.json(data, {status, headers:responseHeaders});
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);

// Each record is compared with the version the editor actually opened.
export function mergeState(base, next, current) {
  const result = {...current};
  for (const collection of ["items","goals","financeEntries","financeActuals","financeSettings","wishes","receipts"]) {
    const before = new Map((base[collection]??[]).map(item=>[item.id,item]));
    const after = new Map((next[collection]??[]).map(item=>[item.id,item]));
    const live = new Map((current[collection]??[]).map(item=>[item.id,item]));
    for (const key of new Set([...before.keys(),...after.keys()])) {
      const old = before.get(key), value = after.get(key), present = live.get(key);
      if (same(old,value)) continue;
      if (!same(old,present) && !same(value,present)) {
        throw new Error("Este registro foi alterado em outro aparelho. Seus dados continuam no formulário. Confira a versão atual antes de tentar novamente.");
      }
      if (value) live.set(key,value); else live.delete(key);
    }
    result[collection] = [...live.values()];
  }
  return result;
}

const memberLabel=id=>FAMILY.members.find(m=>m.id===id)?.name??id;
async function body(request) {
  if (Number(request.headers.get('content-length'))>1048576) throw new Error('Arquivo muito grande.');
  const text = await request.text();
  if (text.length>1048576) throw new Error('Arquivo muito grande.');
  return JSON.parse(text);
}
async function hash(token) {
  const bytes = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token));
  return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('');
}
function publicState(row) {
  const envelope = JSON.parse(row.data);
  return {revision:row.revision,state:envelope.state??envelope};
}
async function load(db) {
  for(let attempt=0;attempt<5;attempt++){
    const row=await db.prepare('SELECT revision,data FROM family_agenda WHERE id = 1').first();
    if(!row)return null;
    const envelope=JSON.parse(row.data),current=envelope.state??envelope;
    if(current.financeVersion===30)return row;
    const upgraded=financeDefaults(current);validate(upgraded);
    const encoded=JSON.stringify({state:upgraded,operations:envelope.operations??[]});
    const changed=await db.prepare('UPDATE family_agenda SET revision = revision + 1,data = ? WHERE id = 1 AND revision = ?').bind(encoded,row.revision).run();
    if(changed.meta.changes)return {revision:row.revision+1,data:encoded};
  }
  throw new Error('Não foi possível iniciar o financeiro. Tente novamente.');
}

export default {
  async fetch(request, env) {
    try {
      const url = new URL(request.url);
      const api = url.pathname.startsWith('/api/');
      if (!['GET','HEAD','POST'].includes(request.method)) return json({error:'Método inválido.'},405);
      if (request.method==='POST' && request.headers.get('origin')!==url.origin) return json({error:'Origem inválida.'},403);
      if(url.pathname==='/api/login' && request.method==='POST') return await handlePinLogin(request,env);
      if(url.pathname==='/login') return new Response(pinGate([...pinUsers(),'temporario'].includes(url.searchParams.get('user'))?url.searchParams.get('user'):''),{headers:{...responseHeaders,'Content-Type':'text/html; charset=utf-8'}});
      // A return from Google is cross-site. Continue from our origin so the
      // existing Strict session cookie is sent when the connection is finalized.
      if(url.pathname==='/api/google/callback' && request.method==='GET'){
        const query=new URLSearchParams();
        for(const name of ['state','code'])query.set(name,url.searchParams.get(name)??'');
        const href='/api/google/finish?'+query.toString().replaceAll('&','&amp;');
        return new Response('<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>Google Agenda</title><p><a href="'+href+'">Concluir conexão com o Google Agenda</a></p></html>',{headers:{...responseHeaders,'Content-Type':'text/html; charset=utf-8'}});
      }
      const identity=await pinIdentity(request,env);
      if(!identity) return api?json({error:'Sessão expirada. Digite seu código pessoal.'},401):new Response(pinGate(),{headers:{...responseHeaders,'Content-Type':'text/html; charset=utf-8'}});
      const {userId,email,owner,user,token}=identity;
      if(url.pathname.startsWith('/api/google/'))return await env.googleConnect(request,env,identity);
      const db=env.DB;
      if(url.pathname==='/api/receipt-photo' && request.method==='POST'){
        if(!request.body || Number(request.headers.get('content-length'))>4*1024*1024)return json({error:'Escolha um JPG ou PDF de até 4 MB.'},400);
        const reader=request.body.getReader(),chunks=[];
        let size=0;
        while(true){
          const {done,value}=await reader.read();if(done)break;
          size+=value.length;
          if(size>4*1024*1024){await reader.cancel();return json({error:'Escolha um JPG ou PDF de até 4 MB.'},400);}
          chunks.push(value);
        }
        const photo=new Blob(chunks);
        const head=new Uint8Array(await photo.slice(0,5).arrayBuffer());
        const isJpg=head[0]===255&&head[1]===216&&head[2]===255;
        const isPdf=head[0]===37&&head[1]===80&&head[2]===68&&head[3]===70&&head[4]===45;
        if(!isJpg&&!isPdf)return json({error:'O arquivo precisa ser JPG ou PDF.'},400);
        const contentType=isPdf?'application/pdf':'image/jpeg';
        const photoId=crypto.randomUUID();
        await env.BUCKET.put('receipts/'+photoId,await photo.arrayBuffer(),{httpMetadata:{contentType}});
        return json({photoId});
      }
      if(request.method==='GET' && /^\/api\/receipt-photo\/[a-f0-9-]{36}$/.test(url.pathname)){
        const file=await env.BUCKET.get('receipts/'+url.pathname.split('/').pop());
        if(!file)return json({error:'Recibo não encontrado.'},404);
        // JPG receipts stored before PDF support have no content-type metadata.
        const contentType=file.httpMetadata?.contentType==='application/pdf'?'application/pdf':'image/jpeg';
        const extension=contentType==='application/pdf'?'pdf':'jpg';
        return new Response(file.body,{headers:{...responseHeaders,'Content-Type':contentType,'Content-Disposition':'inline; filename="recibo.'+extension+'"','X-Content-Type-Options':'nosniff'}});
      }
      if(url.pathname==='/api/logout' && request.method==='POST'){
        await db.prepare('DELETE FROM pin_sessions WHERE token_hash = ?').bind(await pinDigest(token)).run();
        return Response.json({ok:true},{headers:{...responseHeaders,'Set-Cookie':pinCookie('',0)}});
      }
      if(url.pathname==='/api/activity' && request.method==='POST'){
        const updated=await db.prepare('UPDATE pin_sessions SET last_active = ? WHERE token_hash = ? AND last_active > ?').bind(Date.now(),await pinDigest(token),Date.now()-PIN_IDLE_MS).run();
        return updated.meta.changes?Response.json({ok:true},{headers:{...responseHeaders,'Set-Cookie':pinCookie(token)}}):json({error:'Sessão expirada.'},401);
      }
      if(url.pathname==='/api/me') return json({email,owner:false,user});
      // Only the owner initializes the cloud from the supplied backup.
      if (owner) await db.prepare('INSERT INTO family_agenda (id,revision,data) VALUES (1,1,?) ON CONFLICT(id) DO NOTHING').bind(JSON.stringify({state:SEED,operations:[]})).run();
      if (url.pathname==='/api/state') {
        if (request.method==='POST') {
          const payload = await body(request);
          validate(payload.base); validate(payload.next);
          if (typeof payload.operation!=='string' || payload.operation.length>120 || !payload.operation) return json({error:'Operação inválida.'},400);
          for (let attempt=0;attempt<5;attempt++) {
            const row = await load(db);
            if (!row) return json({error:(memberLabel(FAMILY.owner))+' precisa abrir a agenda uma vez para concluir a configuração.'},409);
            const envelope = JSON.parse(row.data), current=envelope.state??envelope;
            const operations=envelope.operations??[];
            if (operations.includes(payload.operation)) return json(publicState(row));
            let next;
            try { next=mergeState(payload.base,payload.next,current); } catch(error) { return json({error:error.message,...publicState(row)},409); }
            validate(next);
            const write = await db.prepare('UPDATE family_agenda SET revision = revision + 1, data = ? WHERE id = 1 AND revision = ?').bind(JSON.stringify({state:next,operations:[...operations,payload.operation].slice(-1000)}),row.revision).run();
            if (write.meta.changes) return json({revision:row.revision+1,state:next});
          }
          return json({error:'Há alterações simultâneas. Tente salvar novamente.'},409);
        }
        const row=await load(db);
        return row?json(publicState(row)):json({error:(memberLabel(FAMILY.owner))+' precisa abrir a agenda uma vez para concluir a configuração.'},409);
      }
      if (url.pathname!=='/' && url.pathname!=='/agenda.html') return json({error:'Página não encontrada.'},404);
      if (request.method!=='GET' && request.method!=='HEAD') return json({error:'Método inválido.'},405);
      return new Response(request.method==='HEAD'?null:HTML,{headers:{...responseHeaders,'Content-Type':'text/html; charset=utf-8'}});
    } catch(error) {
      if (error instanceof SyntaxError || error.message==='Formato de backup inválido.' || error.message==='Arquivo muito grande.') return json({error:'Dados inválidos. Confira o arquivo e tente novamente.'},400);
      console.error('Request failed',error.message);
      return json({error:'Não foi possível acessar os dados. Tente novamente em instantes.'},503);
    }
  }
};

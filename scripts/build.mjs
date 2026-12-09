import { Script } from 'node:vm';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';

// family.config.json holds everything specific to one family.
const family=JSON.parse(await readFile('family.config.json','utf8'));
const members=family.members??[];
const fail=message=>{throw new Error('family.config.json: '+message);};
if(typeof family.appName!=='string'||!family.appName.trim())fail('informe appName.');
try{new Intl.DateTimeFormat('en-US',{timeZone:family.timeZone});}catch{fail('timeZone inválido. Use um nome como "America/Sao_Paulo".');}
try{new Intl.NumberFormat('pt-BR',{style:'currency',currency:family.currency});}catch{fail('currency inválida. Use um código como "BRL".');}
if(!Array.isArray(members)||!members.length)fail('informe ao menos um membro.');
const ids=new Set(),names=new Set(['Família']);
for(const m of members){
  if(typeof m.id!=='string'||!/^[a-z0-9-]{1,30}$/.test(m.id)||m.id==='temporario'||ids.has(m.id))fail('cada membro precisa de um id único com letras minúsculas, números ou hífen.');
  if(typeof m.name!=='string'||!m.name.trim()||m.name.length>40||names.has(m.name))fail('cada membro precisa de um nome único.');
  if(m.google&&!/^[^@\s]+@[^@\s]+$/.test(m.email??''))fail(`${m.name} usa o Google Agenda e precisa de email.`);
  ids.add(m.id);names.add(m.name);
}
if(!members.some(m=>m.login))fail('ao menos um membro precisa de login.');
if(members.filter(m=>m.owner).length>1)fail('marque apenas um membro como owner.');
const owner=members.find(m=>m.owner&&m.login)??members.find(m=>m.login);
const config={appName:family.appName.trim(),place:String(family.place??''),timeZone:family.timeZone,currency:family.currency,
  owner:owner.id,members:members.map(m=>({id:m.id,name:m.name,email:m.email??'',login:!!m.login,google:!!m.google,aliases:m.aliases??[]}))};
const symbol=new Intl.NumberFormat('pt-BR',{style:'currency',currency:config.currency}).formatToParts(0).find(x=>x.type==='currency').value;
const escapeHtml=s=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const configScript='const FAMILY = '+JSON.stringify(config).replaceAll('<','\\u003c')+';';

const financeCore=await readFile('finance/core.js','utf8');
const financeClient=(await readFile('finance/client.js','utf8'))+'\n'+(await readFile('finance/analysis.js','utf8'));
const html=(await readFile('public/agenda.html','utf8'))
  .replace('/* FINANCE_CORE */',()=>financeCore).replace('/* FINANCE_CLIENT */',()=>financeClient)
  .replace('/* FAMILY_CONFIG */',()=>configScript)
  .replaceAll('{{APP_NAME}}',()=>escapeHtml(config.appName)).replaceAll('{{PLACE}}',()=>escapeHtml(config.place))
  .replaceAll('{{CURRENCY}}',()=>escapeHtml(symbol));
// Validate the actual browser payload, including embedded finance scripts.
for(const match of html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)) new Script(match[1], {filename:'agenda-browser.js'});
const worker = await readFile('server/cloud-worker.mjs','utf8');
const pinAuth = await readFile('server/pin-auth.mjs','utf8');
// Reuse the browser's existing backup validation on the server.
const helpers = html.slice(html.indexOf('const FAMILY ='),html.indexOf('/* END_HELPERS */'));
const hours = html.match(/^const validHours = .*;$/m)[0];
const validation = html.slice(html.indexOf('const validMilestone ='),html.indexOf('/* END_VALIDATION */'));
const seed = {version:1,items:[],goals:[]};
await rm('dist',{recursive:true,force:true});
await mkdir('dist/server',{recursive:true});

await writeFile('dist/server/index.js', `const HTML=${JSON.stringify(html)};\nconst SEED=${JSON.stringify(seed)};\n${helpers}\n${hours}\n${validation}\n${financeCore}\nvalidate(SEED);\n${pinAuth}\n${worker}\nexport {validate,FAMILY};\n`);

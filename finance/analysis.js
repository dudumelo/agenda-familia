let analysisMonth=today().slice(0,7),analysisMode='actual',analysisOpenCategories=new Set(['A classificar']);
const analysisCategories=['A classificar','Mercado','Restaurantes','Compras de produtos','Educação','Moradia','Automóvel','Saúde','Assinaturas','Telefonia','Animais'];
const analysisColors=['#78818c','#26765a','#cb693c','#8064a9','#d29b32','#406d9d','#9d5364','#588e83','#706747','#4d8eaa','#a27553'];
function analysisRankGroups(groups){return groups.sort((a,b)=>b.cents-a.cents||a.name.localeCompare(b.name,'pt-BR'));}
function analysisCategory(source,key){
  if(source.analysisGroups?.[key])return source.analysisGroups[key];
  const label=key==='total'?source.title:key;
  if(/repco|autopro|combustível|rego|seguro do carro/i.test(label))return 'Automóvel';
  if(/bunnings/i.test(label))return 'Moradia';
  if(/aliexpress|kmart|best\s*&\s*less|amazon/i.test(label))return 'Compras de produtos';
  if(key!=='total')return 'A classificar';
  if(/afterpay|zip|latitude/i.test(source.title))return 'A classificar';
  if(/mercado|sacolão|feira/i.test(source.title))return 'Mercado';
  if(/escola|oshc|after school/i.test(source.title))return 'Educação';
  if(/netflix|prime|youtube|chatgpt|onepass|rewards/i.test(source.title))return 'Assinaturas';
  const aliases={'Alimentação':'Mercado','Escola':'Educação'};
  return aliases[source.group]??(analysisCategories.includes(source.group)?source.group:'A classificar');
}
function analysisParts(event){
  const source=event.source,total=Math.round((event.amount??0)*100);
  if(!/afterpay/i.test(source.title))return [{key:'total',title:source.title,cents:total}];
  if(Array.isArray(source.afterpayParts)&&source.afterpayParts.length){
    const parts=source.afterpayParts.map(x=>({...x})),sum=parts.reduce((n,x)=>n+x.cents,0);
    if(sum>total)return [{key:'total',title:source.title+' · valor pago diferente das parcelas',cents:total}];
    if(sum<total)parts.push({key:'remainder',title:'Afterpay · saldo a detalhar',cents:total-sum});
    return parts;
  }
  const parts=[];
  for(const segment of (source.notes??'').split(';')){
    const match=segment.trim().match(/^(.+?)(?::\s*AU\$\s*|\s+)(\d+(?:\.\d{2})?)(\s*\+\s*\d+\.\d{2})?$/);
    if(!match)continue;
    const values=(match[2]+(match[3]??'')).match(/\d+(?:\.\d{2})?/g);
    values.forEach((value,index)=>parts.push({key:match[1].trim()+' · '+(index+1),title:match[1].trim()+(values.length>1?' · compra '+(index+1):''),cents:Math.round(Number(value)*100)}));
  }
  const sum=parts.reduce((n,x)=>n+x.cents,0);
  if(!parts.length||sum>total)return [{key:'total',title:source.title+' · detalhamento a conferir',cents:total}];
  if(sum<total)parts.push({key:'remainder',title:'Afterpay · saldo a detalhar',cents:total-sum});
  return parts;
}
function renderFinanceAnalysis(){
  $('finAnalysis').querySelectorAll('details.fin-rules').forEach(details=>{
    const category=details.querySelector('summary')?.textContent.split(' · ')[0];
    if(category){if(details.open)analysisOpenCategories.add(category);else analysisOpenCategories.delete(category);}
  });
  const start=analysisMonth+'-01',d=parse(start);d.setUTCMonth(d.getUTCMonth()+1);d.setUTCDate(0);
  let projection;
  try{projection=financeForecast(state,start,iso(d));}catch(error){$('finAnalysis').textContent=error.message;return;}
  const monthly=projection.events.filter(e=>e.date>=start);
  const events=monthly.filter(e=>analysisMode==='forecast'||e.complete);
  const incomeEvents=monthly.filter(e=>e.source.type==='income');
  const income=incomeEvents.reduce((n,e)=>n+Math.round((e.amount??0)*100),0);
  const projectedExpenses=monthly.filter(e=>e.source.type==='expense').reduce((n,e)=>n+Math.round((e.amount??0)*100),0);
  const salaryPeople=[...new Set(incomeEvents.map(e=>e.source.person))];
  const incomeDetails=salaryPeople.map(person=>{
    const payments=incomeEvents.filter(e=>e.source.person===person);
    return `<article class="fin-goal"><strong>${esc(person)}</strong><p>${money(payments.reduce((n,e)=>n+Math.round((e.amount??0)*100),0)/100)}</p>${payments.map(e=>`<p>${fmt(e.date,{dateStyle:'short'})} · ${money(e.amount??0)} · ${e.complete?'Recebido':'Previsto'}</p>`).join('')}</article>`;
  }).join('');
  const rows=events.filter(e=>e.source.type==='expense').flatMap(e=>analysisParts(e).map(part=>({...part,source:e.source,date:e.date,category:e.source.analysisGroups?.[part.key]??analysisCategory(e.source,part.key.startsWith('snapshot-')?part.title:part.key)})));
  const total=rows.reduce((n,r)=>n+r.cents,0),unknown=rows.filter(r=>r.category==='A classificar').reduce((n,r)=>n+r.cents,0);
  const groups=analysisRankGroups(analysisCategories.map((name,i)=>({name,color:analysisColors[i],rows:rows.filter(r=>r.category===name)})).map(g=>({...g,cents:g.rows.reduce((n,r)=>n+r.cents,0)})).filter(g=>g.rows.length));
  let offset=0;
  const stops=groups.map(g=>{const begin=offset;offset+=total?g.cents/total*100:0;return `${g.color} ${begin}% ${offset}%`;});
  $('finAnalysis').innerHTML=`<div class="row fin-toolbar"><label>Mês da análise<input type="month" id="analysisMonth" value="${analysisMonth}"></label><label>Valores<select id="analysisMode"><option value="actual">Realizados</option><option value="forecast">Previsão do mês</option></select></label></div><p>Consolidado da família em {{CURRENCY}}. As parcelas entram no mês do pagamento. Classificações se aplicam a todas as ocorrências deste registro.</p><div class="fin-cards">${[['Receita mensal da família',income],[analysisMode==='actual'?'Gastos realizados':'Gastos previstos',total],['Saldo previsto do mês',income-projectedExpenses],['A classificar',unknown]].map(([label,cents])=>`<div class="fin-card"><span>${label}</span><strong>${money(cents/100)}</strong></div>`).join('')}</div><p>${analysisMode==='actual'?'Gastos confirmados como pagos. A receita mensal soma os recebimentos e os salários previstos de vocês dois.':'Inclui valores realizados e pagamentos previstos.'} ${projection.partial?'Existem estimativas ou pendências no cadastro.':''}</p><div class="row" style="gap:32px;align-items:center"><div role="img" aria-label="Distribuição dos gastos por categoria, detalhada na lista ao lado" style="width:240px;height:240px;flex-shrink:0;border-radius:50%;background:${total?'conic-gradient('+stops.join(',')+')':'var(--line)'}"></div><div>${groups.map(g=>`<p><span style="color:${g.color}">●</span> ${esc(g.name)} · ${money(g.cents/100)} · ${total?(g.cents/total*100).toFixed(1):0}%</p>`).join('')||'<p>Nenhum gasto neste mês para esta visualização.</p>'}</div></div><h3>Receita mensal da família</h3><div class="fin-goals">${incomeDetails}</div><h3>Gastos por categoria</h3>${groups.map(g=>`<details class="fin-rules" ${g.name==='A classificar'?'open':''}><summary>${esc(g.name)} · ${money(g.cents/100)}</summary><div class="fin-table-wrap"><table class="fin-table"><thead><tr><th>Data</th><th>Gasto</th><th>Valor</th><th>Classificação</th></tr></thead><tbody>${g.rows.map(r=>`<tr><td>${fmt(r.date,{dateStyle:'short'})}</td><td>${esc(r.title)}${/afterpay/i.test(r.source.title)?'<small>Afterpay</small>':''}</td><td>${money(r.cents/100)}</td><td><select aria-label="Categoria de ${esc(r.title)} em ${r.date}" data-analysis-source="${esc(r.source.id)}" data-analysis-key="${esc(r.key)}">${analysisCategories.map(c=>`<option ${c===r.category?'selected':''}>${esc(c)}</option>`).join('')}</select></td></tr>`).join('')}</tbody></table></div></details>`).join('')}`;
  $('analysisMode').value=analysisMode;
  $('finAnalysis').querySelectorAll('details.fin-rules').forEach(details=>{
    const category=details.querySelector('summary')?.textContent.split(' · ')[0];
    details.open=analysisOpenCategories.has(category);
    details.ontoggle=()=>{if(details.open)analysisOpenCategories.add(category);else analysisOpenCategories.delete(category);};
  });
  $('analysisMonth').onchange=e=>{if(e.target.value){analysisMonth=e.target.value;if(analysisMonth>today().slice(0,7))analysisMode='forecast';renderFinanceAnalysis();}};
  $('analysisMode').onchange=e=>{analysisMode=e.target.value;renderFinanceAnalysis();};
  $('finAnalysis').querySelectorAll('[data-analysis-source]').forEach(select=>select.onchange=async()=>{
    select.disabled=true;
    try{await update(next=>{const source=[...next.items,...next.financeEntries].find(x=>x.id===select.dataset.analysisSource);if(!source)throw new Error('Registro indisponível. Atualize a página.');source.analysisGroups={...source.analysisGroups,[select.dataset.analysisKey]:select.value};},'Classificação salva na nuvem.');}
    catch(error){setNotice(error.message);renderFinanceAnalysis();}
  });
}
function showFinanceAnalysis(show){
  $('finAccounts').hidden=show;$('finAnalysis').hidden=!show;
  $('finAccountsTab').setAttribute('aria-selected',String(!show));$('finAnalysisTab').setAttribute('aria-selected',String(show));
  if(show)renderFinanceAnalysis();
}
$('finAccountsTab').onclick=()=>showFinanceAnalysis(false);
$('finAnalysisTab').onclick=()=>showFinanceAnalysis(true);

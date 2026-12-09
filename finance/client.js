function afterpayLedgerRows(events){
 const result=[],groups=new Map();
 for(const e of events){
  if(!e.source.id.startsWith('fin-afterpay-')){result.push(e);continue;}
  let group=groups.get(e.day);
  if(!group){group={...e,source:{...e.source,title:'Afterpay',amount:0},parts:[],amount:0};groups.set(e.day,group);result.push(group);}
  group.parts.push(e);group.source.amount+=Math.round((e.source.amount??0)*100)/100;
 }
 for(const g of groups.values()){
  g.source.amount=Math.round(g.source.amount*100)/100;
  g.complete=g.parts.every(e=>e.complete);g.hasActual=g.parts.every(e=>e.hasActual);
  g.actual={amount:g.parts.reduce((n,e)=>n+Math.round((e.actual?.amount??0)*100),0)/100};
 }
 return result;
}
function openAfterpayGroup(day){
 if(!cloudReady||cloudBusy||pendingWrite){setNotice('Aguarde a sincronização.');return;}
 const sources=financeSources(state).filter(x=>x.id.startsWith('fin-afterpay-')&&(financeOccurs(x,day)||x.done.includes(day)));
 if(!sources.length)return;
 finEditing={type:'afterpay',day,sourceIds:sources.map(x=>x.id)};
 const actuals=sources.map(x=>state.financeActuals.find(a=>a.sourceId===x.id&&a.day===day));
 $('finDialogTitle').textContent='Afterpay · pagamento conjunto';$('finFormError').hidden=true;
 $('finFields').innerHTML=`<p>Parcelas previstas para ${fmt(day,{dateStyle:'short'})}. Salvar confirma todas como pagas, juntas.</p>${field('Data do pagamento','actualDate',actuals.find(Boolean)?.actualDate??day,'type="date" required')}<div>${sources.map((x,i)=>field(x.title,'part'+i,actuals[i]?.amount??x.amount??'','type="number" min="0" max="1000000000" step="0.01" required')).join('')}</div><p>Total: <strong id="afterpayTotal"></strong></p>`;
 const total=()=>{$('afterpayTotal').textContent=money([...$('finFields').querySelectorAll('[name^="part"]')].reduce((n,x)=>n+Math.round(Number(x.value||0)*100),0)/100);};
 $('finFields').oninput=()=>{if($('afterpayTotal'))total();};total();
 $('finExtra').innerHTML=sources.some(x=>x.done.includes(day))?'<button type="button" id="finReopenGroup">Reabrir pagamento completo</button>':'';
 $('financeEditor').showModal();
}
function saveAfterpayGroup(next,context,values){
 for(const [i,sourceId] of context.sourceIds.entries()){
  const source=next.financeEntries.find(x=>x.id===sourceId);if(!source)throw new Error('Uma parcela foi excluída. Abra novamente o pagamento.');
  const actual={id:sourceId+'@'+context.day,sourceId,day:context.day,actualDate:values.actualDate,amount:Number(values['part'+i])};
  source.done=[...new Set([...source.done,context.day])];
  next.financeActuals=next.financeActuals.filter(x=>x.id!==actual.id).concat(actual);
 }
}
function financeOverview(){
 const now=finCursor,first=sunday(now),end=addDays(first,13);
 const sources=financeSources(state).filter(x=>!x.until||x.until>=now);
 const pending=sources.filter(x=>!x.date||x.amount===null);
 const settings=state.financeSettings[0];
 const missing=pending.map(x=>`<li><button type="button" class="fin-link" data-fin-edit="${esc(x.id)}">${esc(x.title)}</button> — falta ${[x.amount===null?'valor':'',!x.date?'data de pagamento':''].filter(Boolean).join(' e ')}.</li>`);
 if(settings.openingBalance===null)missing.push('<li>Saldo inicial — informe o total nas contas.</li>');
 if(settings.reservedBalance===null)missing.push('<li>Reservas — informe quanto do saldo já está reservado.</li>');
 const weeks=[0,7].map((offset,index)=>{
  const start=addDays(first,offset),finish=addDays(start,6),p=financeForecast(state,start,finish);
  const expenses=p.events.filter(x=>x.source.type==='expense');
  const sum=events=>events.reduce((n,x)=>n+Math.round((x.amount??0)*100),0)/100;
  const unpaid=sum(expenses.filter(x=>!x.complete)),paid=sum(expenses.filter(x=>x.complete));
  const incomeNames=[...new Set(p.events.filter(x=>x.source.type==='income').map(x=>x.source.person))];
  const net=Math.round((p.income-p.expenses-p.reserves)*100)/100;
  const incomplete=pending.length>0;
  return `<article class="fin-week-review"><h4>${index?'Semana seguinte':'Semana selecionada'}${incomeNames.length?' · '+esc(incomeNames.join(' e ')):''}</h4><p>${fmt(start,{day:'numeric',month:'short'})} – ${fmt(finish,{day:'numeric',month:'short'})}</p><dl><div><dt>Entradas</dt><dd>${money(p.income)}</dd></div><div class="fin-week-total"><dt>Despesas${incomplete?' conhecidas':''}</dt><dd>${money(p.expenses)}</dd></div><div><dt>Pagas / a pagar</dt><dd>${money(paid)} / ${money(unpaid)}</dd></div><div><dt>Reservas líquidas previstas</dt><dd>${money(p.reserves)}</dd></div><div><dt>${net<0?'Déficit da semana':'Sobra da semana'}</dt><dd>${money(net)}</dd></div></dl><details><summary>Ver despesas da semana</summary><ul>${consolidateAfterpay(expenses).map(x=>`<li><span>${esc(x.source.title)}</span><strong>${finAmount(x.amount)}</strong></li>`).join('')||'<li>Nenhuma despesa prevista.</li>'}</ul></details>${p.negativeReserve?'<p>As liberações superam as reservas. Confira os registros.</p>':''}</article>`;
 });
 const forecast=financeForecast(state,first,end),estimates=[...new Map(forecast.events.filter(x=>x.source.estimated||x.source.dateAssumed).map(x=>[x.source.id,x.source])).values()];
 return `<h3>Análise rápida</h3><div class="fin-week-reviews">${weeks.join('')}</div><details class="fin-estimate-list"><summary>Pendências e valores estimados</summary><h4>Pendências</h4>${missing.length?'<ul class="fin-missing">'+missing.join('')+'</ul>':'<p>Nenhum valor ou data faltando.</p>'}${estimates.length?'<h4>Valores estimados</h4><p>'+estimates.map(x=>esc(x.title)).join(' · ')+'</p>':''}</details>`;
}
// Calendar-only grouping: source records and forecast totals remain unchanged.
function consolidateAfterpay(events){
  const isAfterpay=event=>/^fin-afterpay(?:-|$)/.test((event.source??event).id);
  const parts=events.filter(isAfterpay);
  if(!parts.length)return events;
  const first=parts[0],complete=parts.every(event=>event.complete);
  const amount=parts.some(event=>event.amount==null)?null:parts.reduce((sum,event)=>sum+Math.round(event.amount*100),0)/100;
  const summary={...first,title:'Afterpay',amount,complete,afterpaySummary:true,hasActual:parts.every(event=>event.hasActual),source:first.source?{...first.source,title:'Afterpay'}:undefined};
  return events.flatMap(event=>event===first?[summary]:isAfterpay(event)?[]:[event]);
}
let finCursor=today(), finMode='fortnight', finEditing=null;
const finLabels={income:'Receita',expense:'Despesa',reserve:'Reserva',release:'Liberação de reserva'};
function finRange(){
  if(finMode==='month'){
    const first=finCursor.slice(0,7)+'-01',last=parse(first);last.setUTCMonth(last.getUTCMonth()+1);last.setUTCDate(0);
    return {start:first,end:iso(last)};
  }
  const start=sunday(finCursor);
  return {start,end:addDays(start,13)};
}
function finAmount(value){return value===null?'A confirmar':money(value);}
function finBadge(source){return `${source.estimated?'<span class="fin-badge">Estimativa</span>':''}${source.dateAssumed?'<span class="fin-badge">Data ilustrativa</span>':''}`;}
function finButton(event){
  return `<button class="fin-event fin-${event.source.type}${event.complete?' fin-complete':''}" type="button" ${event.afterpaySummary?`data-fin-summary="${event.date??event.day}"`:`${event.parts?`data-fin-group="${event.day}"`:`data-fin-occurrence="${esc(event.source.id)}" data-fin-day="${event.day}"`}`}><span>${event.complete?'✓ ':''}${esc(event.source.title)}</span><strong>${finAmount(event.amount)}</strong>${event.hasActual?'<small>Valor realizado</small>':''}</button>`;
}
function renderFinance(){
  // The first render happens before the shared data has loaded.
  if(!$('financeiro')||!state.financeSettings)return;
  if(typeof renderFinanceAnalysis==='function' && $('finAnalysis') && !$('finAnalysis').hidden)renderFinanceAnalysis();
  const {start,end}=finRange();
  $('finStart').value=finCursor;
  $('finPeriod').textContent=finMode==='month'?cap(fmt(start,{month:'long',year:'numeric'})):fmt(start,{dateStyle:'short'})+' – '+fmt(end,{dateStyle:'short'});
  $('finMode').value=finMode;
  let projection;
  try{projection=financeForecast(state,start,end);}catch(error){$('finWarnings').textContent=error.message;return;}
  const sources=financeSources(state), settings=projection.settings;
  const nextIncome=sources.filter(x=>x.type==='income').flatMap(source=>Array.from({length:29},(_,i)=>addDays(today(),i+1)).filter(day=>financeOccurs(source,day)).map(day=>({source,date:day}))).sort((a,b)=>a.date.localeCompare(b.date))[0];
  let available=null,until='Configure os salários e o saldo inicial';
  if(nextIncome && settings.openingDate<=today()){
    const dayBefore=addDays(nextIncome.date,-1);
    const near=financeForecast(state,today(),dayBefore);
    available=near.days.at(-1)?.available??null;
    until='Até '+fmt(dayBefore,{day:'numeric',month:'short'})+' · antes do próximo salário';
  }
  const last=projection.days.at(-1);
  $('finCards').innerHTML=[
    ['Disponível previsto',available===null?'A confirmar':money(available),until],
    ['Entradas no período',money(projection.income),'Valores conhecidos · '+(projection.partial?'previsão parcial':'previsão')],
    ['Saídas no período',money(projection.expenses),'Reservas são mostradas separadamente'],
    ['Saldo previsto ao final',last?.balance===null||last?.balance===undefined?'Configurar saldo':money(last.balance),'Reservado ao final · '+finAmount(last?.reserved??null)]
  ].map(([label,value,note])=>`<div class="fin-card"><span>${label}</span><strong>${value}</strong><small>${note}</small></div>`).join('');
  const warningDetails=Array.from($('finWarnings').querySelectorAll('details'),node=>node.open);
  $('finWarnings').innerHTML=financeOverview();
  $('finWarnings').querySelectorAll('details').forEach((node,index)=>{if(warningDetails[index]!==undefined)node.open=warningDetails[index];});

  const upcoming=projection.events.filter(event=>event.source.type==='expense'&&!event.complete);
  const groups=new Map();
  for(const event of upcoming.slice(0,8)){const list=groups.get(event.date)||[];list.push(event);groups.set(event.date,list);}
  $('finUpcoming').innerHTML=groups.size?Array.from(groups,([day,events])=>`<section class="payment-day"><h4>${esc(fmt(day,{weekday:'short',day:'numeric',month:'short'}))}</h4><ul>${events.map(event=>`<li><button type="button" class="payment-row" data-fin-occurrence="${esc(event.source.id)}" data-fin-day="${event.day}"><span class="payment-name">${esc(event.source.title)}<small>${esc(event.source.person)}${event.source.estimated?' · Estimativa':''}</small></span><span class="payment-amount">${finAmount(event.amount)}<small>Previsto</small></span></button></li>`).join('')}</ul></section>`).join('')+(upcoming.length>8?`<p class="foot">Mostrando 8 de ${upcoming.length} pagamentos pendentes. <a href="#finMovements">Ver todos os movimentos</a></p>`:''):'<p class="blank">Nenhuma despesa pendente neste período.</p>';
  const incomes=projection.events.filter(event=>event.source.type==='income');
  const incomePeople=[...new Set(incomes.map(event=>event.source.person))];
  $('finIncome').innerHTML=incomePeople.length?incomePeople.map(person=>{
    const rows=incomes.filter(event=>event.source.person===person);
    const cents=rows.reduce((total,event)=>total+Math.round((event.amount??0)*100),0);
    const unknown=rows.filter(event=>event.amount===null).length;
    const amountLabel=unknown?(unknown===rows.length?'A confirmar':money(cents/100)+' + a confirmar'):money(cents/100);
    return `<div class="income-person"><span class="income-avatar" aria-hidden="true">${esc(person.slice(0,1))}</span><div><strong>${esc(person)}</strong><small>${rows.length} ${rows.length===1?'recebimento':'recebimentos'} no período${unknown?' · '+unknown+' a confirmar':''}</small></div><b>${amountLabel}</b></div>`;
  }).join(''):'<p class="blank">Nenhuma receita neste período.</p>';

  const leading=finMode==='month'?parse(start).getUTCDay():0;
  const trailing=finMode==='month'?(7-(leading+projection.days.length)%7)%7:0;
  const padding=count=>'<div class=\"fin-day fin-pad\" aria-hidden=\"true\"></div>'.repeat(count);
  const weekdays=['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'].map(day=>'<div class=\"fin-weekday\">'+day+'</div>').join('');
  $('finCalendar').innerHTML=weekdays+padding(leading)+projection.days.map(day=>`<div class="fin-day${day.date===today()?' fin-today':''}"><div class="fin-day-head"><strong>${cap(fmt(day.date,{weekday:'short',day:'numeric'}))}</strong><button type="button" data-fin-new="expense" data-fin-date="${day.date}" aria-label="Adicionar despesa em ${esc(fmt(day.date,{dateStyle:'short'}))}">+</button></div>${consolidateAfterpay(day.events).map(finButton).join('')}<p class="fin-day-balance">Saldo · ${finAmount(day.balance)}<br><span>Disponível · ${finAmount(day.available)}</span></p></div>`).join('')+padding(trailing);
  const filter=$('finFilter').value;
  $('finLedger').innerHTML=projection.days.filter(day=>day.events.some(x=>!filter||x.source.type===filter)).map(day=>`<tr class="fin-date-row"><th colspan="6">${fmt(day.date,{dateStyle:'full'})} · saldo ${finAmount(day.balance)}</th></tr>`+afterpayLedgerRows(day.events.filter(x=>!filter||x.source.type===filter)).map(event=>`<tr><td>${finLabels[event.source.type]}</td><td><button class="fin-link" type="button" ${event.parts?`data-fin-group="${event.day}"`:`data-fin-edit="${esc(event.source.id)}"`}>${esc(event.source.title)}</button>${finBadge(event.source)}${event.date!==event.day?'<small>Previsto para '+fmt(event.day,{dateStyle:'short'})+'</small>':''}</td><td>${finAmount(event.source.amount)}</td><td>${event.hasActual?money(event.actual.amount):event.complete?'Confirmado sem valor real':'—'}</td><td>${event.complete?event.source.type==='income'?'Recebido':event.source.type==='reserve'?'Separado':event.source.type==='release'?'Liberado':'Pago':'Previsto'}</td><td><button type="button" ${event.parts?`data-fin-group="${event.day}"`:`data-fin-occurrence="${esc(event.source.id)}" data-fin-day="${event.day}"`}>${event.complete?'Revisar':'Registrar'}</button></td></tr>`).join('')).join('') || '<tr><td colspan="6">Nenhum movimento com data neste período.</td></tr>';
  $('finSources').innerHTML=sources.map(source=>`<tr><td><button type="button" class="fin-link" data-fin-edit="${esc(source.id)}">${esc(source.title)}</button><small>${esc(source.group??'Outros')} · ${esc(source.person)}</small></td><td>${finLabels[source.type]}</td><td>${finAmount(source.amount)}</td><td>${esc(repeats[source.repeat])}</td><td>${source.date?fmt(source.date,{dateStyle:'short'}):'<strong>A definir</strong>'}${source.linkedIncomeId?'<small>Vinculado ao salário · '+(source.offsetDays??0)+' dia(s) depois</small>':''}${finBadge(source)}</td><td><button type="button" data-fin-edit="${esc(source.id)}">Editar</button></td></tr>`).join('');

  document.querySelectorAll('[data-fin-new],#finOpening').forEach(button=>button.disabled=!cloudReady||cloudBusy||!!pendingWrite);
}
function openFinanceEditor(type,sourceId='',date=''){
  if(!cloudReady||cloudBusy||pendingWrite){setNotice('Aguarde a conexão ou resolva a alteração pendente.');return;}
  const source=sourceId?financeSources(state).find(x=>x.id===sourceId):null;
  finEditing={type,sourceId};
  const dialog=$('financeEditor');
  $('finFormError').hidden=true;
  $('finExtra').innerHTML='';
  if(type==='settings'){
    const config=state.financeSettings[0];
    $('finDialogTitle').textContent='Saldo inicial e dinheiro reservado';
    $('finFields').innerHTML=`<p>Informe o saldo total nas contas no início da data escolhida, antes dos movimentos desse dia. Inclua nesse saldo o dinheiro já reservado.</p>${field('Data do saldo','openingDate',config.openingDate,'type="date" required')}${field('Saldo total em {{CURRENCY}}','openingBalance',config.openingBalance??'','type="number" step="0.01" min="-1000000000" max="1000000000" required')}${field('Desse total, quanto já está reservado?','reservedBalance',config.reservedBalance??'','type="number" min="0" max="1000000000" step="0.01" required')}<p>O saldo disponível desconta o valor reservado. O progresso das metas é acompanhado separadamente, para você conferir se ele já está incluído nesta reserva.</p>`;
  }else{
    const value=source??{title:'',person:'Família',type,amount:null,date:date||'',repeat:'none',until:'',notes:'',group:'Outros',estimated:true,dateAssumed:false,linkedIncomeId:'',offsetDays:0};
    const incomeOptions=[['','Sem vínculo'],...(state.financeEntries??[]).filter(x=>x.type==='income').map(x=>[x.id,x.title])];
    $('finDialogTitle').textContent=(source?'Editar ':'Nova ')+finLabels[value.type].toLowerCase();
    $('finFields').innerHTML=`${field('Descrição','title',value.title,'required maxlength="100"')}${select('Pessoa','person',people.map(x=>[x,x]))}<div class="pair">${field('Valor previsto em {{CURRENCY}} (opcional)','amount',value.amount??'','type="number" min="0" max="1000000000" step="0.01"')}${select('Frequência','repeat',Object.entries(repeats))}</div><div class="pair">${field('Primeira data (opcional)','date',value.date,'type="date"')}${field('Última data (opcional)','until',value.until,'type="date"')}</div>${value.type==='income'?'':`<div class="pair">${select('Vincular à receita','linkedIncomeId',incomeOptions)}${field('Dias após a receita','offsetDays',value.offsetDays??0,'type="number" min="-31" max="31"')}</div><p class="foot">O vínculo acompanha a data e a frequência da receita. O aluguel atual está um dia após o salário do Edu, conforme a anotação que já estava na agenda.</p>`}${field('Categoria financeira','group',value.group??'Outros','maxlength="60"')}<label class="fin-check"><input type="checkbox" name="estimated" ${value.estimated?'checked':''}> Valor estimado</label><label class="fin-check"><input type="checkbox" name="dateAssumed" ${value.dateAssumed?'checked':''}> Data ilustrativa, a confirmar</label><label>Observações<textarea name="notes" maxlength="1500">${esc(value.notes??'')}</textarea></label>${value.type==='reserve'?'<p>Uma reserva reduz o disponível e mantém o dinheiro no saldo total. Ao usar esse dinheiro, registre a despesa e uma liberação de reserva do mesmo valor. Isso evita descontá-lo duas vezes do disponível.</p>':value.type==='release'?'<p>A liberação devolve dinheiro reservado ao disponível, mantendo o saldo total. Se houve um pagamento, registre também a despesa correspondente.</p>':''}`;
    for(const key of ['person','repeat','linkedIncomeId'])if($('finForm').elements[key])$('finForm').elements[key].value=value[key]??'';
    finEditing.sourceType=value.type;
    if(source)$('finExtra').innerHTML='<button type="button" class="danger" id="finDelete">Excluir registro e suas ocorrências</button>';
  }
  dialog.showModal();
}
function openFinanceOccurrence(sourceId,day){
  if(!cloudReady||cloudBusy||pendingWrite){setNotice('Aguarde a conexão ou resolva a alteração pendente.');return;}
  const source=financeSources(state).find(x=>x.id===sourceId);if(!source)return;
  const actual=(state.financeActuals??[]).find(x=>x.id===sourceId+'@'+day);
  finEditing={type:'actual',sourceId,day};
  $('finDialogTitle').textContent=source.title;
  $('finFormError').hidden=true;
  $('finFields').innerHTML=`<p>${finLabels[source.type]} prevista para ${fmt(day,{dateStyle:'short'})} · ${finAmount(source.amount)}</p>${field('Valor realizado em {{CURRENCY}}','actualAmount',actual?.amount??source.amount??'','type="number" min="0" max="1000000000" step="0.01" required')}${field('Data realizada','actualDate',actual?.actualDate??day,'type="date" required')}<p>Este registro confirma somente esta ocorrência. O valor realizado substitui a estimativa nos totais e no calendário desta ocorrência. As próximas mantêm o valor previsto.</p>`;
  $('finExtra').innerHTML=`<button type="button" class="danger" id="finDeleteOccurrence">Excluir esta entrada</button><button type="button" id="finEditSeries">Editar série</button>${source.done.includes(day)?'<button type="button" id="finReopen">Reabrir esta ocorrência</button>':''}`;
  $('financeEditor').showModal();
}
$('finForm').onsubmit=async event=>{
  event.preventDefault();
  const values=Object.fromEntries(new FormData(event.target)),context=finEditing;
  try{
    await update(next=>{
      if(context.type==='afterpay'){saveAfterpayGroup(next,context,values);
      }else if(context.type==='settings'){
        next.financeSettings=[{id:'household-finance',openingDate:values.openingDate,openingBalance:Number(values.openingBalance),reservedBalance:Number(values.reservedBalance)}];
      }else if(context.type==='actual'){
        const source=next.items.find(x=>x.id===context.sourceId)??next.financeEntries.find(x=>x.id===context.sourceId);
        if(!source)throw new Error('O registro foi excluído em outro aparelho.');
        const actual={id:context.sourceId+'@'+context.day,sourceId:context.sourceId,day:context.day,actualDate:values.actualDate,amount:Number(values.actualAmount)};
        if(!source.done.includes(context.day))source.done.push(context.day);
        next.financeActuals=next.financeActuals.filter(x=>x.id!==actual.id).concat(actual);
      }else{
        const legacy=next.items.find(x=>x.id===context.sourceId);
        const previous=legacy??next.financeEntries.find(x=>x.id===context.sourceId);
        const entry={...previous,id:context.sourceId||id(),title:values.title.trim(),type:context.sourceType,person:values.person,amount:values.amount===''?null:Number(values.amount),date:values.date,repeat:values.repeat,until:values.until,start:previous?.start??'',end:previous?.end??'',group:values.group.trim(),notes:values.notes,estimated:values.estimated==='on',dateAssumed:values.dateAssumed==='on',linkedIncomeId:values.linkedIncomeId??'',offsetDays:Number(values.offsetDays??0),done:previous?.done??[],skipped:previous?.skipped??[]};
        if(entry.until && (!entry.date||entry.until<entry.date))throw new Error('Confira as datas da série.');
        if(legacy){
          const income=next.financeEntries.find(x=>x.id===entry.linkedIncomeId);
          if(entry.linkedIncomeId){entry.date=income?.date?addDays(income.date,entry.offsetDays):'';entry.repeat=income?.repeat??entry.repeat;}
          if(!entry.date)throw new Error('Informe uma data para este pagamento ou configure a receita vinculada.');
          next.items=next.items.map(x=>x.id===entry.id?{...entry,category:'Pagamento'}:x);
        }else next.financeEntries=next.financeEntries.filter(x=>x.id!==entry.id).concat(entry);
      }
      validate(next);
    },'Financeiro salvo na nuvem.');
    $('financeEditor').close();
  }catch(error){$('finFormError').textContent=error.message;$('finFormError').hidden=false;}
};
$('finExtra').onclick=async event=>{
  const action=event.target.id,context=finEditing;
  if(action==='finEditSeries'){$('financeEditor').close();openFinanceEditor('edit',context.sourceId);return;}
  if(!['finDelete','finDeleteOccurrence','finReopen','finReopenGroup'].includes(action))return;
  if(action==='finDelete'&&!confirm('Excluir este registro e as ocorrências realizadas vinculadas a ele?'))return;
  if(action==='finDeleteOccurrence'&&!confirm('Excluir somente esta entrada, incluindo o valor realizado? As demais datas da série serão mantidas.'))return;
  try{
    await update(next=>{
      if(action==='finDeleteOccurrence'){
        const source=next.items.find(x=>x.id===context.sourceId)??next.financeEntries.find(x=>x.id===context.sourceId);
        source.skipped=[...new Set([...source.skipped,context.day])];source.done=source.done.filter(x=>x!==context.day);
        next.financeActuals=next.financeActuals.filter(x=>x.id!==context.sourceId+'@'+context.day);
      }else if(action==='finReopenGroup'){for(const sourceId of context.sourceIds){const x=next.financeEntries.find(x=>x.id===sourceId);if(x)x.done=x.done.filter(day=>day!==context.day);next.financeActuals=next.financeActuals.filter(x=>x.id!==sourceId+'@'+context.day);}
      }else if(action==='finDelete'){
        if(next.financeEntries.some(x=>x.linkedIncomeId===context.sourceId)||next.items.some(x=>x.linkedIncomeId===context.sourceId))throw new Error('Desvincule primeiro os pagamentos e reservas que acompanham esta receita.');
        next.items=next.items.filter(x=>x.id!==context.sourceId);next.financeEntries=next.financeEntries.filter(x=>x.id!==context.sourceId);next.financeActuals=next.financeActuals.filter(x=>x.sourceId!==context.sourceId);
      }else{
        const source=next.items.find(x=>x.id===context.sourceId)??next.financeEntries.find(x=>x.id===context.sourceId);
        source.done=source.done.filter(x=>x!==context.day);next.financeActuals=next.financeActuals.filter(x=>x.id!==context.sourceId+'@'+context.day);
      }
    },action.startsWith('finDelete')?'Registro financeiro excluído.':'Ocorrência reaberta.');
    $('financeEditor').close();
  }catch(error){$('finFormError').textContent=error.message;$('finFormError').hidden=false;}
};
$('finClose').onclick=()=>$('financeEditor').close();
$('finOpening').onclick=()=>openFinanceEditor('settings');
$('finMode').onchange=event=>{finMode=event.target.value;renderFinance();};
$('finStart').onchange=event=>{if(validDate(event.target.value)){finCursor=event.target.value;renderFinance();}};
$('finToday').onclick=()=>{finCursor=today();renderFinance();};
function moveFinance(direction){
  if(finMode==='fortnight')finCursor=addDays(finCursor,direction*14);
  else{const d=parse(finCursor.slice(0,7)+'-01');d.setUTCMonth(d.getUTCMonth()+direction);finCursor=iso(d);}
  renderFinance();
}
$('finPrev').onclick=()=>moveFinance(-1);$('finNext').onclick=()=>moveFinance(1);
$('finFilter').onchange=renderFinance;
document.addEventListener('click',event=>{
  if(event.target.closest('a[href="#finMovements"]'))$('finMovements').open=true;
  const button=event.target.closest('button');if(!button)return;
  const data=button.dataset;
  if(data.finSummary){finCursor=data.finSummary;showTab('financeiro');$('finLedger').closest('.fin-table-wrap').scrollIntoView({behavior:'smooth',block:'start'});}
  if(data.finGroup)openAfterpayGroup(data.finGroup);
  if(data.finNew)openFinanceEditor(data.finNew,'',data.finDate??'');
  if(data.finEdit)openFinanceEditor('edit',data.finEdit);
  if(data.finOccurrence)openFinanceOccurrence(data.finOccurrence,data.finDay);
});

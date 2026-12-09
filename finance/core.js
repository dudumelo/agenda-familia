// Finance data lives in the shared state. Version 30 is the current format.
function financeDefaults(data) {
  if(data.financeVersion===30) return data;
  return {...data,financeVersion:30,
    financeEntries:data.financeEntries??[],
    financeActuals:data.financeActuals??[],
    financeSettings:data.financeSettings?.length?data.financeSettings:[{id:'household-finance',openingDate:today(),openingBalance:null,reservedBalance:null}]};
}
function validateFinance(data) {
  const fail=()=>{throw new Error('Formato de backup inválido.');};
  const unique=list=>{if(!Array.isArray(list)||list.length>5000||new Set(list.map(x=>x?.id)).size!==list.length)fail();};
  if(data.financeVersion>=1 && (!data.financeEntries||!data.financeActuals||!data.financeSettings))fail();
  if(data.financeEntries!==undefined){
    unique(data.financeEntries);
    const sourceIds=[...data.items,...data.financeEntries].map(x=>x.id);
    if(new Set(sourceIds).size!==sourceIds.length)fail();
    for(const x of data.financeEntries){
      if(!x || !clean(x.id,120)||!x.id || !clean(x.title,100)||!x.title.trim() || !['income','expense','reserve','release'].includes(x.type)||!people.includes(x.person)||!Object.hasOwn(repeats,x.repeat)||!(x.amount===null||amountOK(x.amount))||!(x.date===''||validDate(x.date))||!(x.until===''||validDate(x.until)&&x.until>=x.date)||!clean(x.notes,1500)||!clean(x.group,60)||!Array.isArray(x.done)||!x.done.every(validDate)||!Array.isArray(x.skipped)||!x.skipped.every(validDate)||typeof x.estimated!=='boolean'||typeof x.dateAssumed!=='boolean'||!clean(x.linkedIncomeId,120)||!Number.isInteger(x.offsetDays)||Math.abs(x.offsetDays)>31)fail();
      if(x.linkedIncomeId && (x.type==='income'||!data.financeEntries.some(y=>y.id===x.linkedIncomeId && y.type==='income')))fail();
    }
  }
  if(data.financeSettings!==undefined){
    unique(data.financeSettings);
    if(data.financeSettings.length!==1)fail();
    const x=data.financeSettings[0];
    if(x.id!=='household-finance'||!validDate(x.openingDate)||!(x.openingBalance===null||Number.isFinite(x.openingBalance)&&Math.abs(x.openingBalance)<=1e9)||!(x.reservedBalance===null||amountOK(x.reservedBalance)))fail();
  }
  if(data.financeActuals!==undefined){
    unique(data.financeActuals);
    for(const x of data.financeActuals)if(!x||!clean(x.id,160)||!clean(x.sourceId,120)||!validDate(x.day)||!validDate(x.actualDate)||!amountOK(x.amount)||x.id!==x.sourceId+'@'+x.day)fail();
  }
  return data;
}
function financeSources(data) {
  const entries=data.financeEntries??[];
  return [...data.items.filter(x=>x.category==='Pagamento').map(x=>({...x,type:'expense',group:x.group??'Outros',estimated:x.estimated??false,dateAssumed:x.dateAssumed??false})),...entries].map(x=>{
    if(!x.linkedIncomeId)return x;
    const income=entries.find(y=>y.id===x.linkedIncomeId && y.type==='income');
    return {...x,date:income?.date?addDays(income.date,x.offsetDays??0):'',repeat:income?.repeat??x.repeat,dateAssumed:income?.dateAssumed??true};
  });
}
function financeOccurs(source,date) {
  if(!source.date || date<source.date || source.until && date>source.until || source.skipped.includes(date))return false;
  const delta=Math.round((parse(date)-parse(source.date))/86400000);
  if(source.repeat==='none')return delta===0;
  if(source.repeat==='weekly')return delta%7===0;
  if(source.repeat==='fortnight')return delta%14===0;
  const [year,month,day]=date.split('-').map(Number),[,baseMonth,baseDay]=source.date.split('-').map(Number);
  const last=new Date(Date.UTC(year,month,0)).getUTCDate();
  return (source.repeat==='monthly'||['quarterly','bimonthly'].includes(source.repeat)?(source.repeat==='monthly'||(month-baseMonth+12)%(source.repeat==='bimonthly'?2:3)===0):month===baseMonth)&&day===Math.min(baseDay,last);
}
function financeForecast(data,start,end) {
  const settings=data.financeSettings?.[0]??{openingDate:start,openingBalance:null,reservedBalance:null};
  const sources=financeSources(data), actuals=new Map((data.financeActuals??[]).map(x=>[x.id,x]));
  const earliest=settings.openingDate<start?settings.openingDate:start;
  const span=Math.round((parse(end)-parse(earliest))/86400000);
  if(span<0||span>3660)throw new Error('Escolha um período de até dez anos após a data do saldo inicial.');
  const events=new Map();
  function add(source,day) {
    const key=source.id+'@'+day,actual=actuals.get(key);
    const complete=source.done.includes(day);
    const actualDate=complete?(actual?.actualDate??day):day;
    if(actualDate<earliest||actualDate>end)return;
    const amount=complete&&actual?actual.amount:source.amount;
    events.set(key,{source,day,date:complete?actualDate:day,amount,complete,hasActual:complete&&!!actual,actual:actual??null,key});
  }
  for(let i=0;i<=span;i++){
    const day=addDays(earliest,i);
    for(const source of sources)if(financeOccurs(source,day))add(source,day);
  }
  for(const source of sources)for(const day of source.done)if(day>=earliest&&day<=end)add(source,day);
  for(const actual of actuals.values()){
    const source=sources.find(x=>x.id===actual.sourceId);
    if(source && source.done.includes(actual.day))add(source,actual.day);
  }
  const ordered=[...events.values()].filter(x=>x.date>=earliest&&x.date<=end).sort((a,b)=>a.date.localeCompare(b.date)||({income:0,release:1,expense:2,reserve:3}[a.source.type]-{income:0,release:1,expense:2,reserve:3}[b.source.type])||a.source.title.localeCompare(b.source.title,'pt-BR'));
  let balance=settings.openingBalance===null?null:Math.round(settings.openingBalance*100);
  let reserved=settings.reservedBalance===null?null:Math.round(settings.reservedBalance*100);
  const days=[];
  for(let i=0;i<=span;i++){
    const date=addDays(earliest,i),list=ordered.filter(x=>x.date===date);
    if(date>=settings.openingDate){for(const event of list){
      if(event.amount===null)continue;
      const cents=Math.round(event.amount*100);
      if(['reserve','release'].includes(event.source.type)){if(reserved!==null)reserved+=(event.source.type==='reserve'?1:-1)*cents;}
      else if(balance!==null)balance+=(event.source.type==='income'?1:-1)*cents;
    }}
    if(date>=start)days.push({date,events:list,balance:date<settings.openingDate?null:balance===null?null:balance/100,reserved:reserved===null?null:reserved/100,available:date<settings.openingDate||balance===null||reserved===null||reserved<0?null:(balance-reserved)/100});
  }
  const displayed=ordered.filter(x=>x.date>=start),sum=type=>displayed.filter(x=>x.source.type===type).reduce((n,x)=>n+Math.round((x.amount??0)*100),0)/100;
  const pending=sources.filter(x=>!x.date||x.amount===null);
  const negativeReserve=days.some(day=>day.reserved!==null&&day.reserved<0);
  return {days,negativeReserve,events:displayed,income:sum('income'),expenses:sum('expense'),reserves:sum('reserve')-sum('release'),pending,partial:negativeReserve||settings.openingBalance===null||settings.reservedBalance===null||pending.length>0||sources.some(x=>x.estimated||x.dateAssumed),settings};
}


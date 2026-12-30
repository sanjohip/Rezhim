import {entryAtoms, localDate, shiftDate} from '../meals/model.mjs';

const minute = 60_000;
const validTime = t => typeof t === 'number' && Number.isFinite(t) && t >= 0;
const list = x => Array.isArray(x) ? x : [];
const localMidnight = day => new Date(`${day}T00:00:00`).getTime();
const validDay = day => typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(localMidnight(day)) && localDate(`${day}T12:00:00`) === day;

export function weekStart(date = localDate()) {
  const day = validDay(date) ? date : localDate();
  const weekday = new Date(`${day}T12:00:00`).getDay();
  return shiftDate(day, -(weekday + 6) % 7);
}

// Only bounded events are measurements. Time elapsed in a current unfinished
// interval is not a recorded duration; an archived actual morning closes night.
function intervals(run, now) {
  const out = [], ev = list(run.events), wake = list(run.nightWakes);
  const add = (kind, from, to, phase) => {
    if (validTime(from) && validTime(to) && to > from && to <= now) out.push({kind, from, to, phase});
  };
  for (let i=0; i+1<ev.length; i++) add(i%2 ? 'sleep':'awake', ev[i], ev[i+1], i%2?'nap':'day');
  if (!ev.length || ev.length%2 || !validTime(ev.at(-1)) || ev.at(-1)>now) return out;
  const start = ev.at(-1);
  const end = validTime(run.nightEnd) && run.nightEnd >= start && run.nightEnd <= now ? run.nightEnd : null;
  if (end === null && !run.nightActive && !wake.length) return out;
  let cursor=start;
  for (let i=0;i<wake.length;i+=2) {
    const a=wake[i];
    const rawB=wake[i+1];
    if (!validTime(a) || a < start || a < cursor || a > now || (end!==null && a>=end)) continue;
    if (rawB!==undefined && (!validTime(rawB)||rawB<a||rawB>now)) continue;
    add('sleep',cursor,a,'night');
    const b=rawB===undefined ? end : end===null ? rawB : Math.min(rawB,end);
    if (b===null) return out; // current open waking interval
    add('awake', a, b,'night');
    cursor=b;
  }
  if (end!==null) add('sleep', cursor, end,'night');
  return out;
}

// Union intervals of one type before calculating duration, so duplicate archives
// cannot inflate totals. Conflicts between states are omitted rather than guessed.
function measuredSegments(raw) {
  const changes = new Map();
  for (const {kind,from,to,phase} of raw) {
    for (const [t,n] of [[from,1],[to,-1]]) {
      if (!changes.has(t)) changes.set(t,{awake:0,sleep:0,nap:0,nightSleep:0});
      changes.get(t)[kind]+=n; if(kind==='sleep') changes.get(t)[phase==='nap'?'nap':'nightSleep']+=n;
    }
  }
  const points=[...changes.keys()].sort((a,b)=>a-b), state={awake:0,sleep:0,nap:0,nightSleep:0}, out=[];
  for(let i=0;i+1<points.length;i++) {
    const from=points[i], to=points[i+1], delta=changes.get(from);
    for(const key of Object.keys(state)) state[key]+=delta[key];
    if ((state.awake>0)!==(state.sleep>0)) out.push({from,to,kind:state.awake>0?'awake':'sleep',phase:state.nap>0&&state.nightSleep===0?'nap':state.nightSleep>0&&state.nap===0?'night':null});
  }
  return out;
}

function atomsFor(entry,foods) {
  try {return entryAtoms(entry, foods).filter(a=>a && typeof a.id==='string' && a.id);}
  catch {return [];} // invalid legacy records still count as records, not fictional ingredients
}

export function summarizeWeek(context={}, date=localDate(context.now ?? Date.now())) {
  const start=weekStart(date);
  return summarizePeriod(context,start,shiftDate(start,6));
}

export function summarizePeriod(context={}, start, end) {
  if(!validDay(start)||!validDay(end)||start>end) throw new RangeError('Некорректный период');
  let length=0; for(let d=start;d<=end;d=shiftDate(d,1)) { if(++length>366)throw new RangeError('Период больше года'); }
  const now=validTime(context.now)?context.now:Date.now();
  const days=Array.from({length},(_,i)=>({date:shiftDate(start,i),sleepMinutes:null,awakeMinutes:null,foodLogs:null,ingredients:null,refusedLogs:null,quickWakes:null,napMinutes:null,nightSleepMinutes:null,completedNaps:null,morningWakes:[],nightWakes:null}));
  const byDay=new Map(days.map(d=>[d.date,d]));
  const runs=list(context.archive).map(a=>({events:a?.ev,nightEnd:a?.nightEnd,nightWakes:a?.nw,quickWakes:a?.qw}));
  runs.push({events:context.events,nightWakes:context.nightWakes,quickWakes:context.quickWakes,nightActive:context.nightActive});
  const raw=runs.flatMap(r=>intervals(r,now));
  const measured=measuredSegments(raw);
  for(const d of days) {
    const a=localMidnight(d.date), b=localMidnight(shiftDate(d.date,1));
    for(const seg of measured) {
      const overlap=Math.min(seg.to,b)-Math.max(seg.from,a);
      if(overlap>0) {
        const field=seg.kind+'Minutes';
        d[field]=(d[field]??0)+overlap/minute;
        if(seg.kind==='sleep' && seg.phase) { const field=seg.phase==='nap'?'napMinutes':'nightSleepMinutes'; d[field]=(d[field]??0)+overlap/minute; }
      }
    }
  }
  const naps=new Map(raw.filter(x=>x.phase==='nap').map(x=>[x.from+':'+x.to,x]));
  for(const n of naps.values()) {const day=byDay.get(localDate(n.to));if(day)day.completedNaps=(day.completedNaps??0)+1;}
  const mornings=new Set(runs.flatMap(r=>[list(r.events)[0],r.nightEnd]).filter(t=>validTime(t)&&t<=now));
  for(const t of mornings){const d=byDay.get(localDate(t));if(d)d.morningWakes.push(t);}
  for(const d of days)d.morningWakes.sort((a,b)=>a-b);
  const wakes=new Set(runs.flatMap(r=>list(r.nightWakes).filter((t,i)=>i%2===0&&validTime(t)&&t<=now)));
  for(const t of wakes){const d=byDay.get(localDate(t));if(d)d.nightWakes=(d.nightWakes??0)+1;}
  const quick=new Set(runs.flatMap(r=>list(r.quickWakes)).filter(t=>validTime(t)&&t<=now));
  for (const t of quick) {
    const d=byDay.get(localDate(t)); if(d) d.quickWakes=(d.quickWakes??0)+1;
  }
  const seen=new Set(), weekAtoms=new Set(), dayAtoms=new Map();
  const today=localDate(now), foods=list(context.foods);
  for (const e of list(context.entries)) {
    if(e?.kind!=='actual' || typeof e.id!=='string' || seen.has(e.id) || !validDay(e.date) || e.date>today || !byDay.has(e.date)) continue;
    seen.add(e.id);
    const d=byDay.get(e.date);
    d.foodLogs=(d.foodLogs??0)+1;
    if(e.intake==='none') {d.refusedLogs=(d.refusedLogs??0)+1; continue;}
    if(!dayAtoms.has(d.date)) dayAtoms.set(d.date,new Set());
    for(const a of atomsFor(e,foods)) {weekAtoms.add(a.id);dayAtoms.get(d.date).add(a.id);}
  }
  for(const d of days) if(d.foodLogs!==null) {d.ingredients=dayAtoms.get(d.date)?.size??0; d.refusedLogs=d.refusedLogs??0;}
  const total=field=>days.some(d=>d[field]!==null)?days.reduce((s,d)=>s+(d[field]??0),0):null;
  const ev=list(context.events), nw=list(context.nightWakes),last=ev.at(-1);
  let ongoing=null;
  if(validTime(last)&&last<=now) {
    const night=ev.length%2===0&&context.nightActive, lastWake=nw.at(-1);
    const nightBoundary=night&&validTime(lastWake)&&lastWake>=last&&lastWake<=now;
    ongoing={since:nightBoundary?lastWake:last,kind:night&&nightBoundary&&nw.length%2?'awake':ev.length%2?'awake':'sleep',phase:night?'night':'day'};
  }
  return {start,end:days.at(-1).date,days,ongoing,totals:{sleepMinutes:total('sleepMinutes'),awakeMinutes:total('awakeMinutes'),foodLogs:total('foodLogs'),refusedLogs:total('refusedLogs'),ingredients:seen.size?weekAtoms.size:null,quickWakes:total('quickWakes'),nightWakes:total('nightWakes'),napMinutes:total('napMinutes'),nightSleepMinutes:total('nightSleepMinutes'),completedNaps:total('completedNaps'),sleepDays:days.filter(d=>d.sleepMinutes!==null||d.awakeMinutes!==null).length,foodDays:days.filter(d=>d.foodLogs!==null).length}};
}

const duration = n => n===null?'Нет данных':`${Math.floor(Math.round(n)/60)} ч ${Math.round(n)%60} мин`;
const count = n => n===null?'Нет данных':String(n);
const dateLabel = d => new Date(`${d}T12:00:00`).toLocaleDateString('ru-RU',{day:'numeric', month:'short'});
const dayLabel = d => new Date(`${d}T12:00:00`).toLocaleDateString('ru-RU',{weekday:'short',day:'numeric',month:'numeric'});
const mountStates=new WeakMap();

export function mountWeeklyAnalytics(host,context={}) {
  if (!host || typeof host.replaceChildren!=='function') return;
  let state=mountStates.get(host);
  if(!state) {state={week:weekStart(localDate(context.now??Date.now()))};mountStates.set(host,state);}
  state.context=context;
  function render() {
    const doc=host.ownerDocument, data=summarizeWeek(state.context,state.week), nowWeek=weekStart(localDate(state.context.now??Date.now()));
    function el(tag,css,txt) {const x=doc.createElement(tag);if(css)x.className=css;if(txt!==undefined)x.textContent=txt;return x;}
    function append(parent,...children){parent.append(...children);return parent;}
    const panel=el('section','wa-panel'); panel.setAttribute('aria-label','Итоги недели');
    const head=el('div','wa-head'); append(head,el('div','wa-kicker','Наблюдения'),el('h2','wa-title','Итоги недели'));
    const nav=el('div','wa-navigation');
    function arrow(text,label,delta) {const b=el('button','wa-arrow',text);b.type='button';b.setAttribute('aria-label',label);b.disabled=delta>0&&state.week>=nowWeek;b.addEventListener('click',()=>{state.week=shiftDate(state.week,delta);render();});return b;}
    append(nav,arrow('‹','Предыдущая неделя',-7),el('span','wa-week',`${dateLabel(data.start)} – ${dateLabel(data.end)} ${data.end.slice(0,4)}`),arrow('›','Следующая неделя',7));append(panel,head,nav);
    if(data.ongoing&&state.week===nowWeek)append(panel,el('p','wa-caption',`Сейчас: ${data.ongoing.kind==='sleep'?'сон':'бодрствование'} с ${dateLabel(localDate(data.ongoing.since))}, ${new Date(data.ongoing.since).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'})}. Незавершённый интервал не включён в итоги.`));
    const totals=data.totals, summary=el('div','wa-summary');
    function stat(label,value,cls) {return append(el('div',`wa-stat ${cls||''}`),el('span','wa-stat-label',label),el('strong','wa-value',value));}
    append(summary,stat('Записано сна',duration(totals.sleepMinutes),'wa-tone-sleep'),stat('Записано бодрствования',duration(totals.awakeMinutes),'wa-tone-awake'),stat('Приёмов пищи',count(totals.foodLogs),'wa-tone-food'),stat('Разных ингредиентов',count(totals.ingredients),'wa-tone-food'));append(panel,summary);
    append(panel,el('p','wa-caption',`Дни с записями: сон и бодрствование — ${totals.sleepDays} из 7; питание — ${totals.foodDays} из 7.`));
    function chart(title,fields,max) {
      const section=el('div','wa-chart');append(section,el('h3','wa-subtitle',title));
      const legend=el('div','wa-legend');for(const f of fields) append(legend,append(el('span','wa-key'),el('i',`wa-dot ${f.cls}`),doc.createTextNode(f.label)));append(section,legend);
      const rows=el('div','wa-rows');
      for(const d of data.days) {
        const row=el('div','wa-day');append(row,el('div','wa-date',dayLabel(d.date)));
        const series=el('div','wa-series');
        for(const f of fields) {
          const val=d[f.key], line=el('div','wa-line'), track=el('div','wa-track');track.setAttribute('aria-hidden','true');
          if(val!==null) {const bar=el('div',`wa-bar ${f.cls}`);bar.style.width=`${Math.max(0,Math.min(100,val/max*100))}%`;track.append(bar);} else track.classList.add('wa-empty');
          const txt=el('span','wa-number',f.format(val));txt.setAttribute('aria-label',`${f.label}: ${f.format(val)}`);append(line,track,txt);append(series,line);
        }
        append(row,series);append(rows,row);
      }
      append(section,rows);return section;
    }
    append(panel,chart('Сон и бодрствование',[{key:'sleepMinutes',label:'Сон',cls:'wa-sleep',format:duration},{key:'awakeMinutes',label:'Бодрствование',cls:'wa-awake',format:duration}],Math.max(1,...data.days.flatMap(d=>[d.sleepMinutes??0,d.awakeMinutes??0]))));
    append(panel,el('p','wa-caption',`Дневной сон — ${duration(totals.napMinutes)}; ночной сон — ${duration(totals.nightSleepMinutes)}. Завершённых дневных снов: ${count(totals.completedNaps)}. Ночных пробуждений с записью времени: ${count(totals.nightWakes)}.`));
    const mornings=data.days.filter(d=>d.morningWakes.length);if(mornings.length) append(panel,el('p','wa-caption','Утренние подъёмы: '+mornings.map(d=>dateLabel(d.date)+' — '+d.morningWakes.map(t=>new Date(t).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'})).join(', ')).join('; ')+'.'));
    if(totals.quickWakes!==null) append(panel,el('p','wa-caption',`Коротких ночных пробуждений без записанной длительности: ${totals.quickWakes}.`));
    append(panel,chart('Питание',[{key:'foodLogs',label:'Записи',cls:'wa-meals',format:count},{key:'ingredients',label:'Ингредиенты',cls:'wa-food',format:count}],Math.max(1,...data.days.flatMap(d=>[d.foodLogs??0,d.ingredients??0]))));
    if(totals.refusedLogs!==null) append(panel,el('p','wa-caption',`Из них отмечено «не ел»: ${totals.refusedLogs}. Такие записи не входят в разнообразие ингредиентов.`));
    append(panel,el('p','wa-note','Только фактические записи. Незавершённые интервалы и планы не включены; пустые дни означают отсутствие данных. Состав блюд учитывается по сохранённым ингредиентам. Это наблюдения, а не рекомендации или оценка здоровья.'));
    host.replaceChildren(panel);
  }
  render();
}

/* ============================================================
   v3.9 — закрытие заказа = оплачен, честный прогноз,
   кнопки «как считается» у каждого числа
   ============================================================ */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const URL_BASE = process.argv[2] || 'http://127.0.0.1:8792/';
const CDP_PORT = Number(process.argv[3] || 21001);
const CHROME = ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].find(p => fs.existsSync(p));
const profile = path.join(process.env.TEMP, 'kugoo-v39-' + Date.now());

let pass = 0, fail = 0;
const check = (n, ok, x = '') => { ok ? pass++ : fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + n + (x ? '   ' + x : '')); };

const chrome = spawn(CHROME, ['--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check',
  '--remote-debugging-port=' + CDP_PORT, '--user-data-dir=' + profile, '--window-size=390,844','about:blank'], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let wsUrl;
for (let i = 0; i < 200; i++) {
  try {
    const list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
    const p = list.find(t => t.type === 'page');
    if (p?.webSocketDebuggerUrl) { wsUrl = p.webSocketDebuggerUrl; break; }
  } catch {}
  await sleep(250);
}
if (!wsUrl) { console.error('браузер не запустился'); process.exit(2); }
const ws = new WebSocket(wsUrl);
await new Promise((res) => ws.addEventListener('open', res));
let id = 0; const pending = new Map(); const errs = [];
ws.addEventListener('message', e => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { const f = pending.get(m.id); pending.delete(m.id); m.error ? f.rej(new Error(JSON.stringify(m.error))) : f.res(m.result); }
  if (m.method === 'Runtime.exceptionThrown') errs.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
});
const send = (m, p = {}) => { const i = ++id; ws.send(JSON.stringify({ id: i, method: m, params: p })); return new Promise((res, rej) => pending.set(i, { res, rej })); };
const ev = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: `(async()=>{ ${expr} })()`, returnByValue: true, awaitPromise: true });
  if (r?.exceptionDetails) return { __error: r.exceptionDetails.exception?.description };
  return r?.result?.value;
};

await send('Page.enable'); await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await send('Page.navigate', { url: URL_BASE });
await sleep(3200);
await ev(`localStorage.clear(); return 1;`);
await send('Page.reload');
await sleep(3200);

/* ---------- 1. закрытие заказа делает его оплаченным ---------- */
console.log('=== ЗАКРЫТИЕ ЗАКАЗА = ОПЛАЧЕН ===');

const seed = await ev(`
  const s = window.__kugoo.state;
  const iso = d => d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
  const today = iso(new Date());
  s.entries = [];
  s.orders = [
    { id:'p1', number:'A1', date: today, customer:'Неоплаченный', phone:'', address:'Москва, Арбат 1',
      amount:700, total:5000, paid:'no', due:0, note:'', photos:[], status:'new', done:false, logged:false, created:Date.now() },
    { id:'p2', number:'A2', date: today, customer:'Частичный', phone:'', address:'Москва, Арбат 2',
      amount:700, total:8000, paid:'partial', due:3000, note:'', photos:[], status:'new', done:false, logged:false, created:Date.now() },
    { id:'p3', number:'A3', date: today, customer:'Уже оплачен', phone:'', address:'Москва, Арбат 3',
      amount:700, total:2000, paid:'yes', due:0, note:'', photos:[], status:'new', done:false, logged:false, created:Date.now() }
  ];
  window.__kugoo.save();
  document.querySelector('[data-view="orders"]').click();
  await new Promise(r => setTimeout(r, 800));
  return { debt: window.__kugoo.totalDebt(), count: s.orders.length };
`);
check('долг до закрытия 8 000', seed.debt === 8000, String(seed.debt));

const closeOne = await ev(`
  const s = window.__kugoo.state;
  const o = s.orders.filter(x => x.id === 'p2')[0];
  const before = { paid: o.paid, due: o.due };
  window.__kugoo.setOrderStatus('p2', 'done');
  await new Promise(r => setTimeout(r, 600));
  return { before, paid: o.paid, due: o.due, status: o.status,
    debt: window.__kugoo.totalDebt(),
    toast: (document.querySelector('#toast') || {}).textContent || '' };
`);
check('закрыли заказ «не полностью»', closeOne.status === 'done', closeOne.status);
check('он стал оплаченным', closeOne.paid === 'yes', closeOne.paid);
check('остаток доплаты обнулился', closeOne.due === 0, String(closeOne.due));
check('долг по нему ушёл', closeOne.debt === 5000, String(closeOne.debt));
check('в уведомлении сказано про оплату', /оплачен/i.test(closeOne.toast), (closeOne.toast || '').slice(0, 70));

/* отмена возвращает оплату */
const undo = await ev(`
  const btn = [...document.querySelectorAll('#toast button')].pop();
  if (btn) btn.click();
  await new Promise(r => setTimeout(r, 700));
  const o = window.__kugoo.state.orders.filter(x => x.id === 'p2')[0];
  return { paid: o.paid, due: o.due, status: o.status, debt: window.__kugoo.totalDebt() };
`);
check('отмена вернула «не полностью»', undo.paid === 'partial', undo.paid);
check('отмена вернула остаток 3 000', undo.due === 3000, String(undo.due));
check('отмена вернула в работу', undo.status === 'new', undo.status);

/* закрытие через кнопку в карточке */
const closeByButton = await ev(`
  const s = window.__kugoo.state;
  document.querySelector('[data-view="orders"]').click();
  await new Promise(r => setTimeout(r, 700));
  const btn = document.querySelector('[data-ostatus="done"][data-id="p1"]');
  const exists = !!btn;
  if (btn) btn.click();
  await new Promise(r => setTimeout(r, 700));
  const o = s.orders.filter(x => x.id === 'p1')[0];
  return { exists, paid: o.paid, status: o.status };
`);
check('кнопка «Закрыть заказ» есть', closeByButton.exists === true);
check('кнопка закрывает заказ', closeByButton.status === 'done', closeByButton.status);
check('кнопка ставит «оплачен»', closeByButton.paid === 'yes', closeByButton.paid);

/* «Выдать всё» */
const closeAll = await ev(`
  const s = window.__kugoo.state;
  const iso = d => d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
  const today = iso(new Date());
  s.orders = [
    { id:'q1', number:'B1', date: today, customer:'Первый', phone:'', address:'Москва, Арбат 1',
      amount:700, total:5000, paid:'no', due:0, note:'', photos:[], status:'new', done:false, logged:false, created:Date.now() },
    { id:'q2', number:'B2', date: today, customer:'Второй', phone:'', address:'Москва, Арбат 2',
      amount:700, total:5000, paid:'partial', due:2000, note:'', photos:[], status:'new', done:false, logged:false, created:Date.now() }
  ];
  window.__kugoo.save();
  window.__kugoo.doneAllOrders();
  await new Promise(r => setTimeout(r, 700));
  return { paid: s.orders.map(o => o.paid), due: s.orders.map(o => o.due),
    statuses: s.orders.map(o => o.status), debt: window.__kugoo.totalDebt() };
`);
check('«Выдать всё» делает заказы выданными', closeAll.statuses.every(s2 => s2 === 'done'), closeAll.statuses.join(','));
check('«Выдать всё» делает их оплаченными', closeAll.paid.every(p => p === 'yes'), closeAll.paid.join(','));
check('долги обнулились', closeAll.debt === 0, String(closeAll.debt));

/* автозакрытие тоже */
const autoPaid = await ev(`
  const s = window.__kugoo.state;
  const iso = d => d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
  const today = iso(new Date());
  s.entries = [];
  s.orders = [
    { id:'r1', number:'C1', date: today, customer:'Авто', phone:'', address:'Москва, Арбат 1',
      amount:700, total:4000, paid:'no', due:0, note:'', photos:[], status:'new', done:false, logged:false, created:Date.now() }
  ];
  window.__kugoo.save();
  window.__kugoo.autoCloseDay(today, { auto: true });
  await new Promise(r => setTimeout(r, 600));
  return { paid: s.orders[0].paid, due: s.orders[0].due, logged: s.orders[0].logged };
`);
check('автозакрытие делает заказ оплаченным', autoPaid.paid === 'yes', autoPaid.paid);
check('автозакрытие обнуляет остаток', autoPaid.due === 0, String(autoPaid.due));

/* ---------- 2. честный прогноз ---------- */
console.log('\n=== ПРОГНОЗ ===');

const fcast = await ev(`
  const s = window.__kugoo.state;
  const iso = d => d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
  const today = new Date(); today.setHours(0,0,0,0);
  const dl = new Date(today.getTime() + 100 * 864e5);

  /* ровно 10 смен по 1 000 ₽, цель 20 000, накоплено 10 000 */
  s.goal = 20000;
  s.deadline = iso(dl);
  s.shiftsPerWeek = 7;
  s.mode = 'solo';
  s.start = 0;
  s.withdrawals = [];
  s.entries = [];
  for (let i = 0; i < 10; i++) {
    const d = new Date(today.getTime() - (i + 1) * 864e5);
    s.entries.push({ id:'e'+i, date: iso(d), total: 1000, mode:'solo', cut:0, note:'' });
  }
  s.orders = [];
  window.__kugoo.save();

  const f = window.__kugoo.forecast();
  return {
    goal: f.goal, saved: f.saved, left: f.left,
    daysLeft: f.daysLeft, pw: f.pw, shiftsLeft: f.shiftsLeft,
    n: f.n, avg: f.avg, needPerShift: Math.round(f.needPerShift),
    shiftsNeeded: f.shiftsNeeded, finishDays: f.finishDays,
    verdict: f.verdict, deficitShifts: f.deficitShifts,
    deficitMoney: f.deficitMoney, extraPerShift: Math.round(f.extraPerShift),
    projected: f.projected,
    finish: f.finish ? iso(f.finish) : null,
    expectFinish: iso(new Date(today.getTime() + 100 * 864e5))
  };
`);

check('прогноз: цель 20 000', fcast.goal === 20000, String(fcast.goal));
check('прогноз: накоплено 10 000', fcast.saved === 10000, String(fcast.saved));
check('прогноз: осталось 10 000', fcast.left === 10000, String(fcast.left));
check('прогноз: дней 100', fcast.daysLeft === 100, String(fcast.daysLeft));
check('прогноз: смен до конца 100', fcast.shiftsLeft === 100, String(fcast.shiftsLeft));
check('прогноз: средний 1 000', Math.round(fcast.avg) === 1000, String(fcast.avg));
check('прогноз: норма 100 ₽', fcast.needPerShift === 100, String(fcast.needPerShift));
check('прогноз: смен нужно 10', fcast.shiftsNeeded === 10, String(fcast.shiftsNeeded));
check('прогноз: дней нужно 10', fcast.finishDays === 10, String(fcast.finishDays));
check('прогноз: успеваешь', fcast.verdict === 'ok', fcast.verdict);
check('прогноз: заработаешь до дедлайна 100 000', fcast.projected === 100000, String(fcast.projected));

/* не успеваешь: маленький средний */
const behind = await ev(`
  const s = window.__kugoo.state;
  s.goal = 100000;
  s.entries = [];
  const iso = d => d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
  const today = new Date(); today.setHours(0,0,0,0);
  /* 10 смен по 500 = 5 000 накоплено, нужно 95 000, осталось 100 дней */
  for (let i = 0; i < 10; i++) {
    const d = new Date(today.getTime() - (i + 1) * 864e5);
    s.entries.push({ id:'b'+i, date: iso(d), total: 500, mode:'solo', cut:0, note:'' });
  }
  window.__kugoo.save();
  const f = window.__kugoo.forecast();
  return {
    left: f.left, avg: f.avg, shiftsLeft: f.shiftsLeft,
    shiftsNeeded: f.shiftsNeeded, verdict: f.verdict,
    deficitShifts: f.deficitShifts, deficitMoney: f.deficitMoney,
    needPerShift: Math.round(f.needPerShift), extra: Math.round(f.extraPerShift)
  };
`);
check('не успеваешь: вердикт behind', behind.verdict === 'behind', behind.verdict);
check('не успеваешь: нужно 190 смен', behind.shiftsNeeded === 190, String(behind.shiftsNeeded));
check('не успеваешь: не хватает 90 смен', behind.deficitShifts === 90, String(behind.deficitShifts));
check('не успеваешь: не хватает 45 000 ₽', behind.deficitMoney === 45000, String(behind.deficitMoney));
check('не успеваешь: норма 950 ₽', behind.needPerShift === 950, String(behind.needPerShift));
check('не успеваешь: поднять на 450 ₽', behind.extra === 450, String(behind.extra));

/* нет данных */
const nodata = await ev(`
  const s = window.__kugoo.state;
  s.entries = []; s.orders = []; s.withdrawals = []; s.start = 0;
  s.goal = 50000;
  window.__kugoo.save();
  const f = window.__kugoo.forecast();
  const st = window.__kugoo.stats();
  return { verdict: f.verdict, finish: f.finish, onTrack: st.onTrack, shiftsNeeded: f.shiftsNeeded };
`);
check('нет смен: вердикт nodata', nodata.verdict === 'nodata', nodata.verdict);
check('нет смен: финиша нет', nodata.finish === null, String(nodata.finish));
check('нет смен: onTrack = null', nodata.onTrack === null, String(nodata.onTrack));

/* цель закрыта */
const doneF = await ev(`
  const s = window.__kugoo.state;
  const iso = d => d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
  s.goal = 1000;
  s.entries = [{ id:'d1', date: iso(new Date()), total: 5000, mode:'solo', cut:0, note:'' }];
  window.__kugoo.save();
  const f = window.__kugoo.forecast();
  const st = window.__kugoo.stats();
  return { verdict: f.verdict, left: f.left, onTrack: st.onTrack,
    finishToday: f.finish ? f.finish.toDateString() === new Date().toDateString() : false };
`);
check('цель закрыта: вердикт done', doneF.verdict === 'done', doneF.verdict);
check('цель закрыта: осталось 0', doneF.left === 0, String(doneF.left));
check('цель закрыта: onTrack = true', doneF.onTrack === true, String(doneF.onTrack));
check('цель закрыта: финиш сегодня', doneF.finishToday === true);

/* дедлайн прошёл */
const late = await ev(`
  const s = window.__kugoo.state;
  const iso = d => d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
  const past = new Date(); past.setDate(past.getDate() - 10);
  s.goal = 50000;
  s.deadline = iso(past);
  s.entries = [{ id:'l1', date: iso(new Date()), total: 1000, mode:'solo', cut:0, note:'' }];
  s.orders = [];
  window.__kugoo.save();
  const f = window.__kugoo.forecast();
  return { verdict: f.verdict, daysLeft: f.daysLeft, shiftsLeft: f.shiftsLeft };
`);
check('дедлайн прошёл: вердикт late', late.verdict === 'late', late.verdict);
check('дедлайн прошёл: дней 0', late.daysLeft === 0, String(late.daysLeft));

/* деление смен по неделям */
const pwCheck = await ev(`
  const s = window.__kugoo.state;
  const iso = d => d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
  const t = new Date(); t.setHours(0,0,0,0);
  s.deadline = iso(new Date(t.getTime() + 70 * 864e5));
  s.shiftsPerWeek = 3;
  s.goal = 100000; s.entries = []; s.orders = []; s.start = 0;
  window.__kugoo.save();
  const f = window.__kugoo.forecast();
  return { days: f.daysLeft, pw: f.pw, shiftsLeft: f.shiftsLeft };
`);
check('смены в неделю учитываются', pwCheck.shiftsLeft === 30, pwCheck.shiftsLeft + ' при ' + pwCheck.pw + '/нед и ' + pwCheck.days + ' дн');

/* ---------- 3. кнопки «как считается» ---------- */
console.log('\n=== КНОПКИ «КАК СЧИТАЕТСЯ» ===');

const setup = await ev(`
  const s = window.__kugoo.state;
  const iso = d => d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
  const t = new Date(); t.setHours(0,0,0,0);
  s.goal = 105000;
  s.deadline = '2027-03-20';
  s.shiftsPerWeek = 7;
  s.mode = 'duo';
  s.cutType = 'first';
  s.cut = 2500;
  s.start = 0;
  s.withdrawals = [{ id:'w1', date: iso(t), amount: 1040, note:'снятие' }];
  s.entries = [
    { id:'a1', date:'2026-11-28', total:250, mode:'solo', cut:0, note:'' },
    { id:'a2', date:'2026-12-01', total:500, mode:'solo', cut:0, note:'' },
    { id:'a3', date:'2026-12-03', total:800, mode:'solo', cut:0, note:'' },
    { id:'a4', date:'2026-12-04', total:200, mode:'solo', cut:0, note:'' },
    { id:'a5', date:'2026-12-04', total:900, mode:'solo', cut:0, note:'' },
    { id:'a6', date:'2026-12-06', total:2600, mode:'solo', cut:0, note:'' }
  ];
  s.orders = [
    { id:'o1', number:'01575', date: iso(t), customer:'Ксения', phone:'+79013892201',
      address:'Киевская 7', metro:'', amount:700, total:8200, paid:'partial', due:3000,
      note:'', photos:[], status:'new', done:false, logged:false, created:Date.now() }
  ];
  window.__kugoo.save();
  document.querySelector('[data-view="dash"]').click();
  await new Promise(r => setTimeout(r, 900));
  return { kpis: document.querySelectorAll('.kpi').length,
    infos: document.querySelectorAll('.kpi [data-info]').length,
    pills: document.querySelectorAll('.hero [data-info]').length };
`);
check('на главной 10 виджетов', setup.kpis === 10, String(setup.kpis));
check('у каждого виджета есть i', setup.infos === 10, String(setup.infos));
check('у плашек героя есть i', setup.pills >= 3, String(setup.pills));

/* все ключи объяснений работают */
const keys = ['saved','left','pct','avg','norm','shiftsLeft','finish','onTrack','ordersDone','friend','best','week','streak','plan','debt','goal'];
const allKeys = await ev(`
  const keys = ${JSON.stringify(keys)};
  const out = {};
  keys.forEach(k => {
    try {
      const d = window.__kugoo.explainData(k);
      out[k] = d ? { title: d.title, steps: d.steps.length, result: d.result.value, bad: !!d.result.bad } : null;
    } catch (e) { out[k] = 'ERROR: ' + e.message; }
  });
  return out;
`);
keys.forEach(k => {
  const r = allKeys[k];
  const ok = r && typeof r === 'object' && r.steps > 0 && !!r.result;
  check('объяснение «' + k + '»', ok, r ? (r.steps + ' шагов → ' + r.result) : String(r));
});

/* клик открывает окно с числами */
const modal = await ev(`
  document.querySelector('.kpi [data-info="left"]').click();
  await new Promise(r => setTimeout(r, 600));
  const m = document.querySelector('.explain-modal');
  if (!m) return { none: true };
  return {
    none: false,
    title: (m.querySelector('h3') || {}).textContent,
    rows: m.querySelectorAll('.calc-row').length,
    result: (m.querySelector('.calc-result b') || {}).textContent,
    formulas: [...m.querySelectorAll('.calc-formula')].map(e => e.textContent),
    hasNote: !!m.querySelector('.set-note')
  };
`);
check('окно «как считается» открылось', modal.none === false);
check('заголовок окна', modal.title === 'Как считается', modal.title);
check('в окне есть шаги', modal.rows >= 2, String(modal.rows));
check('в окне есть итог', /₽/.test(modal.result || ''), modal.result);
check('в окне показаны формулы', modal.formulas.length >= 1, (modal.formulas || [])[0]);

/* итог совпадает с виджетом */
const match = await ev(`
  const m = document.querySelector('.explain-modal');
  const modalVal = m.querySelector('.calc-result b').textContent;
  document.querySelector('[data-close]').click();
  await new Promise(r => setTimeout(r, 400));
  const kpi = [...document.querySelectorAll('.kpi')].filter(k => /Осталось накопить/.test(k.textContent))[0];
  const kpiVal = kpi.querySelector('.kpi-val').textContent;
  return { modalVal: modalVal.replace(/\\s/g,''), kpiVal: kpiVal.replace(/\\s/g,'') };
`);
check('итог окна = значение виджета', match.modalVal === match.kpiVal, match.modalVal + ' vs ' + match.kpiVal);

/* прогноз объясняется и совпадает */
const finMatch = await ev(`
  document.querySelector('.kpi [data-info="finish"]').click();
  await new Promise(r => setTimeout(r, 600));
  const m = document.querySelector('.explain-modal');
  const val = m.querySelector('.calc-result b').textContent;
  const steps = [...m.querySelectorAll('.calc-label')].map(e => e.textContent);
  const hasFinishStep = steps.some(s => /Финиш/.test(s));
  const hasShiftsStep = steps.some(s => /Смен нужно/.test(s));
  document.querySelector('[data-close]').click();
  await new Promise(r => setTimeout(r, 300));
  return { val, hasFinishStep, hasShiftsStep };
`);
check('объяснение финиша: есть шаг «Смен нужно»', finMatch.hasShiftsStep === true);
check('объяснение финиша: есть шаг «Финиш»', finMatch.hasFinishStep === true);
check('объяснение финиша: есть дата', /[а-я]+/i.test(finMatch.val || ''), finMatch.val);

/* вердикт объясняется */
const verdict = await ev(`
  document.querySelector('.hero [data-info="onTrack"]').click();
  await new Promise(r => setTimeout(r, 600));
  const m = document.querySelector('.explain-modal');
  const labels = [...m.querySelectorAll('.calc-label')].map(e => e.textContent);
  const result = m.querySelector('.calc-result b').textContent;
  const bad = m.querySelector('.calc-result').classList.contains('bad');
  document.querySelector('[data-close]').click();
  await new Promise(r => setTimeout(r, 300));
  return { labels, result, bad };
`);
check('вердикт: есть сравнение', verdict.labels.some(l => /Сравнение/.test(l)), verdict.labels.join(' | '));
check('вердикт: ответ «не успеваешь»', /не успеваешь/.test(verdict.result), verdict.result);
check('вердикт: красный итог', verdict.bad === true);
check('вердикт: есть «не хватает смен»', verdict.labels.some(l => /Не хватает смен/.test(l)));

/* объяснение долгов */
const debtModal = await ev(`
  document.querySelector('[data-view="dash"]').click();
  await new Promise(r => setTimeout(r, 700));
  window.__kugoo.openExplain('debt');
  await new Promise(r => setTimeout(r, 600));
  const m = document.querySelector('.explain-modal');
  const rows = m.querySelectorAll('.calc-row').length;
  const res = m.querySelector('.calc-result b').textContent;
  const labels = [...m.querySelectorAll('.calc-label')].map(e => e.textContent);
  document.querySelector('[data-close]').click();
  await new Promise(r => setTimeout(r, 300));
  return { rows, res, labels };
`);
check('объяснение долгов: строка про заказ', debtModal.labels.some(l => /01575/.test(l)), debtModal.labels.join(' | '));
check('объяснение долгов: итог 3 000', /3\s*000/.test(debtModal.res || ''), debtModal.res);

/* ---------- 4. ошибки ---------- */
const realErrs = errs.filter(e => !/favicon|Failed to load resource|net::ERR|nominatim|photon/i.test(e));
check('нет JS-исключений', realErrs.length === 0, realErrs.slice(0, 2).join(' | '));

console.log('\n' + '='.repeat(54));
console.log(fail ? 'ПРОВАЛЕНО: ' + fail + ' из ' + (pass + fail) : 'ВСЕ ' + pass + ' ПРОВЕРОК ПРОЙДЕНЫ');

ws.close(); chrome.kill(); await sleep(300);
try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);

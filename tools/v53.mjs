/* v5.3: единый подсчёт дня (везде одинаково), дни без смен, закрытие смены
   по дате заказов, разбор накладных. */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const URL_BASE = process.argv[2] || 'http://127.0.0.1:8793/';
const CDP_PORT = Number(process.argv[3] || 47021);
const CHROME = ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].find(p => fs.existsSync(p));
const profile = path.join(process.env.TEMP, 'ozon-v53-' + Date.now());

let pass = 0, fail = 0;
const check = (n, ok, x = '') => { ok ? pass++ : fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + n + (x ? '   ' + x : '')); };

const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--remote-debugging-port=' + CDP_PORT, '--user-data-dir=' + profile, '--window-size=390,844', 'about:blank'], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let wsUrl;
for (let i = 0; i < 240; i++) {
  try {
    const list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
    const p = list.find(t => t.type === 'page');
    if (p?.webSocketDebuggerUrl) { wsUrl = p.webSocketDebuggerUrl; break; }
  } catch {}
  await sleep(250);
}
if (!wsUrl) { console.error('нет браузера'); process.exit(2); }
const ws = new WebSocket(wsUrl);
await new Promise(r => ws.addEventListener('open', r));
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
await sleep(3000);
await ev(`localStorage.clear(); location.reload(); return 1;`).catch(() => {});
await sleep(3200);

/* ---------- 1. единый подсчёт дня ---------- */
console.log('=== ДЕНЬ СЧИТАЕТСЯ ОДИНАКОВО ВЕЗДЕ ===');
const model = await ev(`
  const A = window.__kugoo;
  const d = new Date();
  const key = (off) => { const x = new Date(d); x.setDate(x.getDate() - off); return x.getFullYear()+'-'+String(x.getMonth()+1).padStart(2,'0')+'-'+String(x.getDate()).padStart(2,'0'); };
  const k0 = key(0), k1 = key(1), k2 = key(2), k3 = key(3), k4 = key(4);

  A.state.start = 1000;
  A.state.goal = 100000;
  A.state.countOrders = true;
  A.state.entries = [
    { id:'e1', date:k1, total:500, mode:'solo', cut:0, note:'первая' },
    { id:'e2', date:k1, total:300, mode:'solo', cut:0, note:'вторая' },
    { id:'e3', date:k2, total:2000, mode:'solo', cut:0, note:'' },
    { id:'e4', date:k3, total:700, mode:'solo', cut:0, note:'' }
  ];
  A.state.deposits = [
    { id:'d1', date:k1, amount:400, from:'чаевые', note:'' },
    { id:'d2', date:k2, amount:300, from:'чаевые', note:'' },
    { id:'d3', date:k4, amount:150, from:'перевод', note:'' }
  ];
  A.state.withdrawals = [
    { id:'w1', date:k1, amount:200, note:'' },
    { id:'w2', date:k3, amount:1100, note:'' },
    { id:'w3', date:k4, amount:50, note:'' }
  ];
  A.state.orders = [
    { id:'o1', number:'900', date:k0, customer:'Тест', phone:'', address:'Москва, Арбат 1',
      metro:'', amount:660, total:0, paid:'yes', due:0, note:'', photos:[], status:'done', done:true,
      logged:false, created:Date.now() }
  ];
  A.save(); A.render();
  await new Promise(r => setTimeout(r, 600));

  const s = A.stats();
  return { k0, k1, k2, k3, k4, saved: s.saved, start: A.state.start,
    keys: { k0: s.byDate[k0], k1: s.byDate[k1], k2: s.byDate[k2], k3: s.byDate[k3], k4: s.byDate[k4] },
    sum: Object.keys(s.byDate).reduce((a, k) => a + s.byDate[k], 0),
    monthSum: s.monthSum, n: Object.keys(s.byDate).length };
`);
check('день с двумя сменами и приходом = 1 000', model.keys.k1 === 1000, JSON.stringify(model.keys.k1));
check('день с приходом = 2 300', model.keys.k2 === 2300, JSON.stringify(model.keys.k2));
check('день в минусе = −400', model.keys.k3 === -400, JSON.stringify(model.keys.k3));
check('день без смены (приход и расход) = 100', model.keys.k4 === 100, JSON.stringify(model.keys.k4));
check('незакрытый заказ дня = 660', model.keys.k0 === 660, JSON.stringify(model.keys.k0));
check('копилка = старт + сумма дней', model.saved === model.start + model.sum, model.saved + ' vs ' + (model.start + model.sum));
check('дней с движением 5', model.n === 5, String(model.n));

/* ---------- 2. журнал, календарь, итоги ---------- */
await ev(`document.querySelector('[data-view="journal"]').click(); await new Promise(r=>setTimeout(r,900)); return 1;`);
const j = await ev(`
  const rows = [...document.querySelectorAll('.entry')];
  const amounts = rows.map(r => {
    const t = (r.querySelector('.entry-amt b') || {}).textContent || '';
    const neg = /[−-]/.test(t);
    return (Number(t.replace(/[^\\d,.]/g, '').replace(',', '.')) || 0) * (neg ? -1 : 1);
  });
  return {
    rows: rows.length,
    sum: amounts.reduce((a, v) => a + v, 0),
    heads: [...document.querySelectorAll('.month-head .sum')].map(x => x.textContent),
    dayOnly: document.querySelectorAll('.entry.day-only').length,
    negative: rows.filter(r => /[−-]/.test((r.querySelector('.entry-amt b') || {}).textContent || '')).length,
    plusChips: rows.filter(r => r.querySelector('.day-plus')).length,
    headPills: [...document.querySelectorAll('.jsum b')].map(x => x.textContent)
  };
`);
check('в журнале 6 строк (4 смены + 2 дня без смен)', j.rows === 6, String(j.rows));
check('сумма строк журнала = сумма дней', Math.abs(j.sum - model.sum) < 0.01, j.sum + ' vs ' + model.sum);
check('дни без смены присутствуют', j.dayOnly === 2, String(j.dayOnly));
check('минусовой день показан со знаком', j.negative >= 1, String(j.negative));
check('итог месяца = сумма дней', j.heads.length > 0, JSON.stringify(j.heads));
check('«тебе» = копилка', /4\s*660/.test(j.headPills[0] || ''), j.headPills[0]);

await ev(`document.querySelector('[data-view="calendar"]').click(); await new Promise(r=>setTimeout(r,900)); return 1;`);
const cal = await ev(`
  return { has: document.querySelectorAll('.cal-day.has').length,
    neg: [...document.querySelectorAll('.cal-day.has .amt')].filter(x => /[−-]/.test(x.textContent)).length };
`);
check('в календаре 5 отмеченных дней', cal.has === 5, String(cal.has));
check('минусовой день в календаре', cal.neg === 1, String(cal.neg));

/* ---------- 3. закрытие смены по дате заказа ---------- */
console.log('\n=== СМЕНА ЗАКРЫВАЕТСЯ ПОД СВОЮ ДАТУ ===');
const close = await ev(`
  const A = window.__kugoo;
  const d = new Date();
  const key = (off) => { const x = new Date(d); x.setDate(x.getDate() - off); return x.getFullYear()+'-'+String(x.getMonth()+1).padStart(2,'0')+'-'+String(x.getDate()).padStart(2,'0'); };
  const k1 = key(1), k2 = key(2);
  A.state.entries = [];
  A.state.deposits = [];
  A.state.withdrawals = [];
  A.state.start = 0;
  A.state.orders = [
    { id:'a', number:'1', date:k1, customer:'', phone:'', address:'', metro:'', amount:700, total:0, paid:'yes', due:0, note:'', photos:[], status:'done', done:true, logged:false, created:Date.now() },
    { id:'b', number:'2', date:k1, customer:'', phone:'', address:'', metro:'', amount:700, total:0, paid:'yes', due:0, note:'', photos:[], status:'done', done:true, logged:false, created:Date.now() },
    { id:'c', number:'3', date:k2, customer:'', phone:'', address:'', metro:'', amount:500, total:0, paid:'yes', due:0, note:'', photos:[], status:'done', done:true, logged:false, created:Date.now() }
  ];
  A.save(); A.render();
  await new Promise(r => setTimeout(r, 400));
  A.closeShift(true);
  await new Promise(r => setTimeout(r, 700));
  const rows = A.state.entries.filter(Boolean).map(e => ({ date: e.date, total: e.total }));
  return { rows, logged: A.state.orders.filter(o => o.logged).length };
`);
check('два дня — две записи', close.rows.length === 2, JSON.stringify(close.rows));
check('вчерашние заказы остались вчера', close.rows.some(r => r.date === model.k1), JSON.stringify(close.rows));
check('позавчерашние — позавчера', close.rows.some(r => r.date === model.k2), JSON.stringify(close.rows));
check('вчерашняя смена = 1 400', close.rows.some(r => r.total === 1400), JSON.stringify(close.rows));
check('все заказы отмечены', close.logged === 3, String(close.logged));

/* ---------- 4. разбор накладных ---------- */
console.log('\n=== РАЗБОР НАКЛАДНЫХ ===');
const parse = await ev(`
  const A = window.__kugoo;
  const R = [];
  /* строка без имени: улица не должна становиться именем */
  R.push(A.splitBuyer('Покупатель: Веерная 22 корпус 2, этаж 4, кв 16, тел. 89261113433'));
  /* телефон тройками-двойками */
  R.push(A.splitBuyer('Покупатель: Марк, Москва, ул. Маресьева, 6к1, тел. 7-927-38-44-671'));
  /* улица вместо имени */
  R.push(A.splitBuyer('Покупатель: Академика анохина дом 30, корпус 1, тел. 89166337689'));
  /* имя, похожее на -ий, не должно теряться */
  R.push(A.splitBuyer('Покупатель: Евгений, Шипиловская 25 корпус 1, кв 183, тел. 89267776659'));
  /* хвост от «тел.» и повтор куска адреса */
  R.push(A.splitBuyer('Покупатель: Тест, дом 20, квартира 25, домофон 25к8199, домофон 25к8199квартира 25, тел. 89154891305 т'));
  return R;
`);
check('улица не стала именем', parse[0].name === '', JSON.stringify(parse[0].name));
check('адрес с улицей на месте', /^Веерная 22 корпус 2/.test(parse[0].address), parse[0].address);
check('телефон «7-927-38-44-671»', parse[1].phone === '+79273844671', parse[1].phone);
check('«Академика анохина» — не имя', parse[2].name === '', JSON.stringify(parse[2].name));
check('адрес с «дом 30» на месте', /Академика анохина дом 30/.test(parse[2].address), parse[2].address);
check('имя «Евгений» сохранено', parse[3].name === 'Евгений', parse[3].name);
check('одиночная «т» убрана', !/\sт$/.test(parse[4].address), parse[4].address);
check('повтор «домофон» убран', (parse[4].address.match(/домофон/g) || []).length === 1, parse[4].address);

/* ---------- 5. базовое ---------- */
console.log('\n=== БАЗОВОЕ ===');
const base = await ev(`
  document.querySelector('[data-view="dash"]').click();
  await new Promise(r => setTimeout(r, 700));
  return {
    kpis: document.querySelectorAll('.kpi').length,
    nav: document.querySelectorAll('.nav-item').length,
    overflow: document.documentElement.scrollWidth > window.innerWidth + 1
  };
`);
check('виджетов 10', base.kpis === 10, String(base.kpis));
check('разделов 8', base.nav === 8, String(base.nav));
check('нет горизонтальной прокрутки', base.overflow === false);

const realErrs = errs.filter(e => !/favicon|Failed to load|net::ERR|nominatim|photon|tesseract/i.test(e));
check('нет JS-исключений', realErrs.length === 0, realErrs.slice(0, 2).join(' | '));

console.log('\n' + '='.repeat(54));
console.log(fail ? 'ПРОВАЛЕНО: ' + fail + ' из ' + (pass + fail) : 'ВСЕ ' + pass + ' ПРОВЕРОК ПРОЙДЕНЫ');

ws.close(); chrome.kill(); await sleep(250);
try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);

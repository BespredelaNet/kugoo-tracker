/* v5.4: день смены заказа (предзаказ) + «Куда уходят деньги» */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const URL_BASE = process.argv[2] || 'http://127.0.0.1:8793/';
const CDP_PORT = Number(process.argv[3] || 47051);
const CHROME = ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].find(p => fs.existsSync(p));
const profile = path.join(process.env.TEMP, 'ozon-v54-' + Date.now());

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

/* ---------- 1. форма: день смены ---------- */
console.log('=== ДЕНЬ СМЕНЫ В ФОРМЕ ЗАКАЗА ===');
const form = await ev(`
  document.querySelector('[data-act="add"]').click();
  await new Promise(r => setTimeout(r, 600));
  document.querySelector('[data-create="order"]').click();
  await new Promise(r => setTimeout(r, 800));
  const sd = document.querySelector('#oShiftDay');
  const d = document.querySelector('#oDate');
  const out = { has: !!sd, shift: sd ? sd.value : '', date: d ? d.value : '' };
  /* дата накладной — вчера, день смены оставляем сегодня */
  const y = new Date(); y.setDate(y.getDate() - 1);
  d.value = y.getFullYear() + '-' + String(y.getMonth()+1).padStart(2,'0') + '-' + String(y.getDate()).padStart(2,'0');
  d.dispatchEvent(new Event('input', { bubbles: true }));
  document.querySelector('#oNumber').value = '555';
  document.querySelector('#oCustomer').value = 'Предзаказ';
  document.querySelector('#oAddress').value = 'Москва, Арбат 1';
  const amt = document.querySelector('#oAmount');
  amt.value = '700';
  amt.dispatchEvent(new Event('input', { bubbles: true }));
  document.querySelector('[data-osave]').click();
  await new Promise(r => setTimeout(r, 900));
  const A = window.__kugoo;
  const o = A.state.orders.find(x => x.number === '555');
  out.order = o ? { date: o.date, shiftDay: o.shiftDay } : null;
  out.modalClosed = !document.querySelector('.modal');
  return out;
`);
check('поле «День смены» есть в форме', form.has === true);
check('по умолчанию — сегодня', !!form.shift && form.shift === form.date, form.shift);
check('заказ сохранился', !!form.order, JSON.stringify(form.order));
check('дата накладной вчера', form.order && form.order.date !== form.shift, JSON.stringify(form.order));
check('день смены — сегодня', form.order && form.order.shiftDay === form.shift, JSON.stringify(form.order));

/* ---------- 2. заказ идёт в сегодняшнюю смену ---------- */
console.log('\n=== ПРЕДЗАКАЗ — В СЕГОДНЯШНЮЮ СМЕНУ ===');
const shift = await ev(`
  const A = window.__kugoo;
  const d = new Date();
  const today = d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
  const y = new Date(); y.setDate(y.getDate() - 1);
  const yesterday = y.getFullYear() + '-' + String(y.getMonth()+1).padStart(2,'0') + '-' + String(y.getDate()).padStart(2,'0');
  A.state.orders.forEach(o => { o.status = 'done'; o.done = true; o.paid = 'yes'; });
  A.save(); A.render();
  await new Promise(r => setTimeout(r, 500));
  const s1 = A.stats();
  const before = { today: s1.byDate[today], yest: s1.byDate[yesterday] };
  A.closeShift(true);
  await new Promise(r => setTimeout(r, 800));
  const row = A.state.entries.filter(e => e.date === today)[0];
  const s2 = A.stats();
  return { today, yesterday, before, entry: row ? row.total : null, afterToday: s2.byDate[today],
           afterYest: s2.byDate[yesterday], entryDate: row ? row.date : '' };
`);
check('до закрытия день = 700', shift.before.today === 700, JSON.stringify(shift.before));
check('вчерашний день не тронут', !shift.before.yest, String(shift.before.yest));
check('смена закрылась сегодняшним днём', shift.entryDate === shift.today, shift.entryDate);
check('в смене 700', shift.entry === 700, String(shift.entry));
check('день после закрытия = 700 (без задвоения)', shift.afterToday === 700, String(shift.afterToday));
check('вчерашний день по-прежнему пуст', !shift.afterYest, String(shift.afterYest));

/* ---------- 3. «Куда уходят деньги» ---------- */
console.log('\n=== КУДА УХОДЯТ ДЕНЬГИ ===');
const seed = await ev(`
  const A = window.__kugoo;
  const d = new Date();
  const key = (off) => { const x = new Date(d); x.setDate(x.getDate() - off); return x.getFullYear()+'-'+String(x.getMonth()+1).padStart(2,'0')+'-'+String(x.getDate()).padStart(2,'0'); };
  A.state.entries = [];
  A.state.deposits = [];
  A.state.orders = [];
  A.state.withdrawals = [
    { id:'w1', date:key(0), amount:500, note:'К&Б' },
    { id:'w2', date:key(9), amount:300, note:'Обед' },
    { id:'w3', date:key(16), amount:1200, note:'Снятие наличных' },
    { id:'w4', date:key(40), amount:900, note:'Старое' }
  ];
  A.save();
  document.querySelector('[data-view="spend"]').click();
  await new Promise(r => setTimeout(r, 1000));
  return 1;
`);
if (seed.__error) console.log('seed err', seed.__error);
const chart = await ev(`
  const card = document.querySelector('#whereCard');
  if (!card) return { card: false };
  return {
    card: true,
    weeks: card.querySelectorAll('.sw-week').length,
    bars: card.querySelectorAll('.sw-week .sw-bar i').length,
    top: [...card.querySelectorAll('.sw-big-row')].map(r => r.innerText.replace(/\\s+/g,' ').trim()),
    head: card.querySelector('.card-head p').textContent,
    tap: [...card.querySelectorAll('.sw-week')].map(w => w.innerText.replace(/\\s+/g,' ').trim()),
    overflow: document.documentElement.scrollWidth > window.innerWidth + 1
  };
`);
check('карточка «Куда уходят деньги» есть', chart.card === true);
check('6 столбцов по неделям', chart.weeks === 6, String(chart.weeks));
check('у всех недель есть шкала', chart.bars === 6, String(chart.bars));
check('итог за 30 дней в подписи', /2\s*000/.test(chart.head || ''), chart.head);
check('крупные траты — 3 за 30 дней', chart.top.length === 3, JSON.stringify(chart.top));
check('самая крупная — 1 200', /1\s*200/.test(chart.top[0] || ''), chart.top[0]);
check('за 40 дней в список не попала', !chart.top.some(t => /900/.test(t)), JSON.stringify(chart.top));
check('столбцы влезают по ширине', chart.overflow === false);

/* ---------- 4. базовое ---------- */
console.log('\n=== БАЗОВОЕ ===');
await ev(`document.querySelector('[data-view="dash"]').click(); await new Promise(r=>setTimeout(r,700)); return 1;`);
const base = await ev(`
  return { kpis: document.querySelectorAll('.kpi').length, nav: document.querySelectorAll('.nav-item').length };
`);
check('виджетов 10', base.kpis === 10, String(base.kpis));
check('разделов 8', base.nav === 8, String(base.nav));

const realErrs = errs.filter(e => !/favicon|Failed to load|net::ERR|nominatim|photon|tesseract/i.test(e));
check('нет JS-исключений', realErrs.length === 0, realErrs.slice(0, 2).join(' | '));

console.log('\n' + '='.repeat(54));
console.log(fail ? 'ПРОВАЛЕНО: ' + fail + ' из ' + (pass + fail) : 'ВСЕ ' + pass + ' ПРОВЕРОК ПРОЙДЕНЫ');

ws.close(); chrome.kill(); await sleep(250);
try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);

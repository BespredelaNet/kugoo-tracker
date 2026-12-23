/* v5.2: один день — одна смена; приход не создаёт вторую строку */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const URL_BASE = process.argv[2] || 'http://127.0.0.1:8793/';
const CDP_PORT = Number(process.argv[3] || 47001);
const CHROME = ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].find(p => fs.existsSync(p));
const profile = path.join(process.env.TEMP, 'ozon-v52-' + Date.now());

let pass = 0, fail = 0;
const check = (n, ok, x = '') => { ok ? pass++ : fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + n + (x ? '   ' + x : '')); };

const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--remote-debugging-port=' + CDP_PORT, '--user-data-dir=' + profile, '--window-size=390,844', 'about:blank'], { stdio: 'ignore' });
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
await ev(`localStorage.clear(); return 1;`);
await send('Page.reload');
await sleep(3000);

const today = () => {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
};

/* ---------- 1. сценарий из жалобы: приход утром, закрытие смены вечером ---------- */
console.log('=== ПРИХОД, ПОТОМ ЗАКРЫТИЕ СМЕНЫ ===');
const scenario = await ev(`
  const A = window.__kugoo;
  const d = new Date();
  const key = d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');

  A.state.entries = [];
  A.state.deposits = [];
  A.state.withdrawals = [];
  A.state.start = 0; A.state.goal = 100000;

  A.state.orders = [
    {id:'a1',number:'01642',date:key,customer:'А',phone:'',address:'Москва, Арбат 1',metro:'',
     amount:700,total:0,paid:'yes',due:0,note:'',photos:[],status:'done',done:true,logged:false,created:Date.now()},
    {id:'a2',number:'01648',date:key,customer:'Б',phone:'',address:'Москва, Арбат 2',metro:'',
     amount:700,total:0,paid:'yes',due:0,note:'',photos:[],status:'done',done:true,logged:false,created:Date.now()},
    {id:'a3',number:'01651',date:key,customer:'В',phone:'',address:'Москва, Арбат 3',metro:'',
     amount:600,total:0,paid:'yes',due:0,note:'',photos:[],status:'done',done:true,logged:false,created:Date.now()}
  ];
  A.save(); A.render();
  await new Promise(r => setTimeout(r, 400));

  /* 1. утром записали приход через настоящую форму */
  document.querySelector('.sidebar [data-act="deposit-add"]').click();
  await new Promise(r => setTimeout(r, 600));
  const inp = document.querySelector('#dpAmount');
  inp.value = '400';
  inp.dispatchEvent(new Event('input', { bubbles: true }));
  document.querySelector('[data-dpsave]').click();
  await new Promise(r => setTimeout(r, 700));

  const afterDeposit = A.state.entries.length;
  const placeholderId = A.state.entries[0] ? A.state.entries[0].id : null;

  /* 2. вечером закрыли смену */
  A.closeShift(true);
  await new Promise(r => setTimeout(r, 700));

  const rows = A.state.entries.filter(e => e.date === key);
  const st = A.stats();
  return {
    afterDeposit,
    placeholderKept: rows.length === 1 && rows[0].id === placeholderId,
    rows: rows.length,
    total: rows.reduce((a,e) => a + Number(e.total), 0),
    note: rows[0] ? rows[0].note : '',
    daySum: st.byDate[key],
    saved: st.saved,
    logged: A.state.orders.filter(o => o.logged).length
  };
`);
check('после прихода появилась одна пустая смена', scenario.afterDeposit === 1, String(scenario.afterDeposit));
check('в день ровно одна строка смены', scenario.rows === 1, 'строк: ' + scenario.rows);
check('сумма легла в ту же строку', scenario.placeholderKept === true);
check('сумма смены 2 000', scenario.total === 2000, String(scenario.total));
check('в смене есть номера заказов', /01642/.test(scenario.note || ''), (scenario.note || '').slice(0, 60));
check('за день 2 400 (2000 + 400 приход)', scenario.daySum === 2400, String(scenario.daySum));
check('в копилке тоже 2 400', scenario.saved === 2400, String(scenario.saved));
check('все три заказа закрыты', scenario.logged === 3, String(scenario.logged));

/* ---------- 2. журнал показывает одну строку ---------- */
console.log('\n=== ЖУРНАЛ ===');
const journal = await ev(`
  document.querySelector('[data-view="journal"]').click();
  await new Promise(r => setTimeout(r, 800));
  const rows = [...document.querySelectorAll('.entry')];
  return {
    count: rows.length,
    texts: rows.map(r => r.innerText.replace(/\\s+/g,' ').trim())
  };
`);
check('в журнале одна строка за день', journal.count === 1, 'строк: ' + journal.count);
check('строка не пустая', !/Всего 0/.test(journal.texts[0] || ''), (journal.texts[0] || '').slice(0, 70));

/* ---------- 3. отмена закрытия возвращает пустую смену ---------- */
console.log('\n=== ОТМЕНА ЗАКРЫТИЯ ===');
const undo = await ev(`
  const A = window.__kugoo;
  const btn = document.querySelector('#toast button');
  const hadUndo = !!btn;
  if (btn) btn.click();
  await new Promise(r => setTimeout(r, 600));
  const d = new Date();
  const key = d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
  const rows = A.state.entries.filter(e => e.date === key);
  return {
    hadUndo,
    rows: rows.length,
    total: rows.reduce((a,e) => a + Number(e.total), 0),
    daySum: A.stats().byDate[key],
    logged: A.state.orders.filter(o => o.logged).length
  };
`);
check('была кнопка «Отменить»', undo.hadUndo === true);
check('после отмены строка одна', undo.rows === 1, String(undo.rows));
check('сумма смены обнулилась', undo.total === 0, String(undo.total));
check('после отмены день = приход + заказы', undo.daySum === 2400, String(undo.daySum));
check('заказы вернулись в работу', undo.logged === 0, String(undo.logged));

/* ---------- 4. приход + расход не задваиваются ---------- */
console.log('\n=== ПРИХОД И РАСХОД ===');
const many = await ev(`
  const A = window.__kugoo;
  const d = new Date();
  const key = d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');

  /* второй приход за тот же день через форму */
  document.querySelector('.sidebar [data-act="deposit-add"]').click();
  await new Promise(r => setTimeout(r, 500));
  const i2 = document.querySelector('#dpAmount');
  i2.value = '150';
  i2.dispatchEvent(new Event('input', { bubbles: true }));
  document.querySelector('[data-dpsave]').click();
  await new Promise(r => setTimeout(r, 600));

  /* расход в тот же день */
  A.state.withdrawals.push({ id:'w1', date:key, amount:1200, note:'обед' });
  A.save(); A.render();
  await new Promise(r => setTimeout(r, 500));

  const st = A.stats();
  const rows = A.state.entries.filter(e => e.date === key);
  const shifts = rows.reduce((a,e)=>a+Number(e.total),0);
  const pending = A.state.orders.filter(o => o.date === key && o.status === 'done' && !o.logged).reduce((a,o)=>a+Number(o.amount),0);
  return { rows: rows.length, daySum: st.byDate[key],
           expected: shifts + pending + 400 + 150 - 1200 };
`);
check('строк по-прежнему одна', many.rows === 1, String(many.rows));
check('день считается верно', many.daySum === many.expected, many.daySum + ' vs ' + many.expected);

/* ---------- 5. старые дубли чистятся при загрузке ---------- */
console.log('\n=== ЧИСТКА СТАРЫХ ДУБЛЕЙ ===');
const cleanup = await ev(`
  const A = window.__kugoo;
  const d = new Date();
  const key = d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');

  /* как было у пользователя: настоящая смена и рядом пустая */
  A.state.entries = [
    { id:'real', date:key, total:2000, mode:'solo', cut:0, note:'Смена (закрыта автоматически) · 3 заказа' },
    { id:'empty', date:key, total:0, mode:'solo', cut:0, note:'' }
  ];
  A.state.deposits = []; A.state.withdrawals = [];
  A.save();

  /* перечитываем состояние как при запуске приложения */
  const reloaded = JSON.parse(localStorage.getItem('kugoo.v2'));
  return { before: A.state.entries.length, stored: (reloaded.entries || []).length };
`);
check('перед перезагрузкой две строки', cleanup.before === 2, String(cleanup.before));

await send('Page.reload');
await sleep(2800);
const afterReload = await ev(`
  const A = window.__kugoo;
  const d = new Date();
  const key = d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
  const rows = A.state.entries.filter(e => e.date === key);
  return { rows: rows.length, total: rows.reduce((a,e)=>a+Number(e.total),0), saved: A.stats().saved };
`);
check('после перезапуска пустая строка убрана', afterReload.rows === 1, 'строк: ' + afterReload.rows);
check('сумма сохранилась', afterReload.total === 2000, String(afterReload.total));

/* ---------- 6. базовая проверка ---------- */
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

ws.close(); chrome.kill(); await sleep(300);
try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);

/* v4.1: закрытие окна подсказки, приход, расход в смене, чаевые, фото отчёта */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const URL_BASE = process.argv[2] || 'http://127.0.0.1:8793/';
const CDP_PORT = Number(process.argv[3] || 30001);
const CHROME = ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].find(p => fs.existsSync(p));
const profile = path.join(process.env.TEMP, 'kugoo-v41-' + Date.now());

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

/* ---------- 1. окно «как считается» закрывается ---------- */
console.log('=== ОКНО ПОДСКАЗКИ ===');
const openExp = await ev(`
  document.querySelector('[data-view="dash"]').click();
  await new Promise(r => setTimeout(r, 600));
  const btn = document.querySelector('[data-info]');
  if (!btn) return { err: 'нет кнопки i' };
  btn.click();
  await new Promise(r => setTimeout(r, 500));
  return { open: !!document.querySelector('.modal.explain-modal') };
`);
check('окно подсказки открывается', openExp.open === true, JSON.stringify(openExp));

const closeX = await ev(`
  const x = document.querySelector('.modal.explain-modal [data-close]');
  if (!x) return { err: 'нет крестика' };
  x.click();
  await new Promise(r => setTimeout(r, 400));
  return { closed: !document.querySelector('.modal.explain-modal'), overflow: document.body.style.overflow };
`);
check('крестик закрывает окно', closeX.closed === true);
check('прокрутка страницы возвращается', closeX.overflow === '', '"' + closeX.overflow + '"');

const closeBtn = await ev(`
  document.querySelector('[data-info]').click();
  await new Promise(r => setTimeout(r, 400));
  const btn = [...document.querySelectorAll('.modal.explain-modal .btn')].find(b => /Понятно/.test(b.textContent));
  if (!btn) return { err: 'нет кнопки Понятно' };
  btn.click();
  await new Promise(r => setTimeout(r, 400));
  return { closed: !document.querySelector('.modal.explain-modal') };
`);
check('кнопка «Понятно» закрывает окно', closeBtn.closed === true);

const closeEsc = await ev(`
  document.querySelector('[data-info]').click();
  await new Promise(r => setTimeout(r, 400));
  const open = !!document.querySelector('.modal.explain-modal');
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await new Promise(r => setTimeout(r, 400));
  return { open, closed: !document.querySelector('.modal.explain-modal') };
`);
check('Esc закрывает окно', closeEsc.open && closeEsc.closed === true);

const closeBack = await ev(`
  document.querySelector('[data-info]').click();
  await new Promise(r => setTimeout(r, 400));
  const root = document.querySelector('#modalRoot');
  root.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await new Promise(r => setTimeout(r, 400));
  return { closed: !document.querySelector('.modal.explain-modal') };
`);
check('клик по фону закрывает окно', closeBack.closed === true);

/* ---------- 2. приход ---------- */
console.log('\n=== ПРИХОД ===');
const dep = await ev(`
  const A = window.__kugoo;
  A.state.entries = [];
  A.state.deposits = [];
  A.state.withdrawals = [];
  A.state.orders = [];
  A.state.start = 0;
  A.state.goal = 100000;
  A.save(); A.render();
  await new Promise(r => setTimeout(r, 400));

  const before = A.stats().saved;

  /* кнопка в сайдбаре */
  const navBtn = document.querySelector('.sidebar [data-act="deposit-add"]');
  if (!navBtn) return { err: 'нет кнопки Приход в сайдбаре' };
  const label = navBtn.textContent.trim();
  navBtn.click();
  await new Promise(r => setTimeout(r, 600));

  const modal = document.querySelector('.modal');
  if (!modal) return { err: 'окно не открылось' };

  const amount = document.querySelector('#dpAmount');
  amount.value = '1500';
  amount.dispatchEvent(new Event('input', { bubbles: true }));
  document.querySelector('#dpFrom').value = 'чаевые';
  document.querySelector('[data-dpsave]').click();
  await new Promise(r => setTimeout(r, 700));

  const st = A.stats();
  const today = new Date();
  const key = today.getFullYear() + '-' + String(today.getMonth()+1).padStart(2,'0') + '-' + String(today.getDate()).padStart(2,'0');
  const shift = A.state.entries.filter(e => e.date === key)[0];

  return {
    label, before, saved: st.saved, deposited: st.deposited,
    deposits: A.state.deposits.length,
    shiftExists: !!shift,
    shiftTotal: shift ? shift.total : null,
    shiftMine: shift ? window.__kugoo.stats().byDate[key] : null,
    modalClosed: !document.querySelector('.modal')
  };
`);
check('кнопка «Приход» есть в сайдбаре', dep.label === 'Приход', JSON.stringify(dep.label));
check('окно прихода открылось', !dep.err, dep.err || '');
check('приход сохранён', dep.deposits === 1, String(dep.deposits));
check('копилка выросла на 1500', dep.saved - dep.before === 1500, (dep.saved - dep.before) + '');
check('смена за сегодня создана', dep.shiftExists === true);
check('приход вошёл в смену', dep.shiftMine === 1500, String(dep.shiftMine));
check('окно закрылось после сохранения', dep.modalClosed === true);

/* ---------- 3. расход уменьшает смену ---------- */
console.log('\n=== РАСХОД В СМЕНЕ ===');
const spend = await ev(`
  const A = window.__kugoo;
  const today = new Date();
  const key = today.getFullYear() + '-' + String(today.getMonth()+1).padStart(2,'0') + '-' + String(today.getDate()).padStart(2,'0');

  /* смена на 5000 соло */
  A.state.entries = [{ id:'s1', date:key, total:5000, mode:'solo', cut:0, note:'смена' }];
  A.state.deposits = [];
  A.state.withdrawals = [];
  A.state.start = 0;
  A.save();

  const beforeSaved = A.stats().saved;
  const beforeDay = A.stats().byDate[key];

  A.state.withdrawals.push({ id:'w1', date:key, amount:1200, note:'обед' });
  A.save(); A.render();
  await new Promise(r => setTimeout(r, 500));

  const st = A.stats();
  return {
    beforeSaved, beforeDay,
    saved: st.saved, day: st.byDate[key],
    savedDelta: beforeSaved - st.saved,
    dayDelta: beforeDay - st.byDate[key]
  };
`);
check('расход уменьшил копилку на 1200', spend.savedDelta === 1200, String(spend.savedDelta));
check('расход уменьшил смену на 1200', spend.dayDelta === 1200, String(spend.dayDelta));
check('смена стала 3800', spend.day === 3800, String(spend.day));

const spendRow = await ev(`
  document.querySelector('[data-view="journal"]').click();
  await new Promise(r => setTimeout(r, 700));
  const row = document.querySelector('.entry');
  return { text: row ? row.textContent.replace(/\\s+/g, ' ') : '', minus: !!document.querySelector('.day-minus') };
`);
check('в журнале видно расход', spendRow.minus === true, spendRow.text.slice(0, 90));

/* ---------- 4. чаевые после закрытия заказа ---------- */
console.log('\n=== ЧАЕВЫЕ ===');
const tips = await ev(`
  const A = window.__kugoo;
  const today = new Date();
  const key = today.getFullYear() + '-' + String(today.getMonth()+1).padStart(2,'0') + '-' + String(today.getDate()).padStart(2,'0');

  A.state.entries = [];
  A.state.deposits = [];
  A.state.withdrawals = [];
  A.state.start = 0;
  A.state.orders = [{
    id:'t1', number:'777', date:key, customer:'Сергей', phone:'',
    address:'Москва, Арбат 1', metro:'', amount:700, total:0,
    paid:'no', due:0, note:'', photos:[], status:'new', done:false,
    logged:false, created:Date.now()
  }];
  A.save(); A.render();
  await new Promise(r => setTimeout(r, 400));

  A.setOrderStatus('t1', 'done');
  await new Promise(r => setTimeout(r, 700));

  const modal = document.querySelector('.tips-modal');
  const hasAmount = !!document.querySelector('#tpAmount');
  const hasNo = !!document.querySelector('[data-tip="no"]');

  if (!modal) return { err: 'окно чаевых не открылось' };

  const inp = document.querySelector('#tpAmount');
  inp.value = '250';
  inp.dispatchEvent(new Event('input', { bubbles: true }));
  document.querySelector('[data-tpsave]').click();
  await new Promise(r => setTimeout(r, 700));

  const st = A.stats();
  return {
    hasAmount, hasNo,
    deposits: A.state.deposits.length,
    tip: A.state.deposits[0] ? A.state.deposits[0].amount : null,
    from: A.state.deposits[0] ? A.state.deposits[0].from : null,
    saved: st.saved,
    day: st.byDate[key],
    paid: A.state.orders[0].paid,
    closed: !document.querySelector('.tips-modal')
  };
`);
check('окно чаевых открылось', !tips.err, tips.err || '');
check('есть выбор «нет»', tips.hasNo === true);
check('есть поле суммы', tips.hasAmount === true);
check('чаевые записаны', tips.deposits === 1, String(tips.deposits));
check('сумма чаевых 250', tips.tip === 250, String(tips.tip));
check('источник «чаевые»', tips.from === 'чаевые', String(tips.from));
check('заказ оплачен', tips.paid === 'yes', tips.paid);
check('день = заказ + чаевые', tips.day === 950, String(tips.day));
check('окно чаевых закрылось', tips.closed === true);

const tipsNo = await ev(`
  const A = window.__kugoo;
  A.state.orders[0].status = 'new';
  A.state.orders[0].done = false;
  A.state.orders[0].paid = 'no';
  A.state.deposits = [];
  A.save();
  A.setOrderStatus('t1', 'done');
  await new Promise(r => setTimeout(r, 700));
  const noBtn = document.querySelector('[data-tip="no"]');
  if (!noBtn) return { err: 'нет кнопки Нет' };
  noBtn.click();
  await new Promise(r => setTimeout(r, 300));
  document.querySelector('[data-tpsave]').click();
  await new Promise(r => setTimeout(r, 600));
  return { deposits: A.state.deposits.length, closed: !document.querySelector('.tips-modal') };
`);
check('«Нет» не создаёт приход', tipsNo.deposits === 0, String(tipsNo.deposits));

/* ---------- 4b. приход в бэкапе и в списке ---------- */
console.log('\n=== ПРИХОД: БЭКАП И СПИСОК ===');
const depBackup = await ev(`
  const A = window.__kugoo;
  A.state.deposits = [{ id:'d1', date:'2026-12-10', amount:750, from:'перевод', note:'от брата' }];
  A.state.entries = [{ id:'e1', date:'2026-12-10', total:3000, mode:'solo', cut:0, note:'' }];
  A.state.withdrawals = [];
  A.state.start = 0;
  A.save();

  const json = await A.collectBackup();

  /* страница расходов показывает приход */
  document.querySelector('[data-view="spend"]').click();
  await new Promise(r => setTimeout(r, 700));
  const text = document.querySelector('#view').innerText;
  const rows = document.querySelectorAll('.dep-row').length;

  return {
    inBackup: Array.isArray(json.deposits) ? json.deposits.length : -1,
    backupAmount: json.deposits && json.deposits[0] ? json.deposits[0].amount : null,
    withdrawalsInBackup: Array.isArray(json.withdrawals),
    rows,
    showsPlus: /\\+\\s*750/.test(text),
    showsFrom: /перевод/.test(text)
  };
`);
check('приход есть в бэкапе', depBackup.inBackup === 1, String(depBackup.inBackup));
check('сумма прихода в бэкапе', depBackup.backupAmount === 750, String(depBackup.backupAmount));
check('снятия тоже в бэкапе', depBackup.withdrawalsInBackup === true);
check('приход виден в «Расходах»', depBackup.rows === 1, 'строк: ' + depBackup.rows);
check('сумма прихода показана', depBackup.showsPlus === true);
check('источник прихода показан', depBackup.showsFrom === true);

/* ---------- 5. фото отчёта горизонтально ---------- */console.log('\n=== ФОТО В ОТЧЁТЕ ===');
const photo = await ev(`
  const A = window.__kugoo;
  if (!window.KugooPhotos) return { err: 'нет хранилища фото' };

  /* вертикальное фото 60x100 */
  const c = document.createElement('canvas');
  c.width = 60; c.height = 100;
  const g = c.getContext('2d');
  g.fillStyle = '#ff0000'; g.fillRect(0, 0, 60, 100);
  const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.9));

  const rec = await window.KugooPhotos.save(blob, {}, { prepared: true });
  const pid = rec.id || rec;

  const key = (function(){ const d = new Date(); return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'); })();
  A.state.orders = [{
    id:'p1', number:'F1', date:key, customer:'Фото', phone:'', address:'Москва, Арбат 1',
    metro:'', amount:700, total:0, paid:'yes', due:0, note:'', photos:[pid],
    status:'done', done:true, logged:true, created:Date.now()
  }];
  A.save();

  const html = await window.__kugoo.buildSummaryHTML('image').then(b => b.text());
  const m = html.match(/data:image\\/jpeg;base64,([^"]+)/);
  if (!m) return { err: 'нет картинки в отчёте' };

  const img = new Image();
  await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = 'data:image/jpeg;base64,' + m[1]; });
  return { w: img.naturalWidth, h: img.naturalHeight, landscape: img.naturalWidth > img.naturalHeight };
`);
check('фото попало в отчёт', !photo.err, photo.err || '');
check('фото горизонтальное', photo.landscape === true, photo.w + 'x' + photo.h);

/* ---------- 6. ничего не сломано ---------- */
console.log('\n=== БАЗОВОЕ ===');
const base = await ev(`
  const A = window.__kugoo;
  document.querySelector('[data-view="dash"]').click();
  await new Promise(r => setTimeout(r, 700));
  return {
    nav: document.querySelectorAll('.sidebar .nav-item').length,
    hasDeposit: !!document.querySelector('[data-act="deposit-add"]'),
    kpis: document.querySelectorAll('.kpi').length,
    overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
    title: document.title
  };
`);
check('разделов в сайдбаре 8 (с приходом)', base.nav === 8, String(base.nav));
check('кнопка прихода на месте', base.hasDeposit === true);
check('виджеты отрисованы', base.kpis === 10, String(base.kpis));
check('нет горизонтальной прокрутки', base.overflow === false);

const realErrs = errs.filter(e => !/favicon|Failed to load|net::ERR|nominatim|photon|tesseract/i.test(e));
check('нет JS-исключений', realErrs.length === 0, realErrs.slice(0, 2).join(' | '));

console.log('\n' + '='.repeat(54));
console.log(fail ? 'ПРОВАЛЕНО: ' + fail + ' из ' + (pass + fail) : 'ВСЕ ' + pass + ' ПРОВЕРОК ПРОЙДЕНЫ');

ws.close(); chrome.kill(); await sleep(300);
try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);

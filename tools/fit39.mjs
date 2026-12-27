/* Окно «как считается» и справочник на узких экранах */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const URL_BASE = process.argv[2] || 'http://127.0.0.1:8792/';
const CDP_PORT = Number(process.argv[3] || 21101);
const CHROME = ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].find(p => fs.existsSync(p));
const profile = path.join(process.env.TEMP, 'kugoo-fit39-' + Date.now());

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

const WIDTHS = [320, 360, 390, 430];

for (const w of WIDTHS) {
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: 844, deviceScaleFactor: 2, mobile: true });
  await send('Page.navigate', { url: URL_BASE });
  await sleep(2600);
  await ev(`localStorage.clear(); return 1;`);
  await send('Page.reload');
  await sleep(2800);

  console.log(`\n=== ${w} px ===`);

  /* данные, чтобы все числа были ненулевые */
  await ev(`
    const s = window.__kugoo.state;
    const iso = d => d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
    const t = new Date(); t.setHours(0,0,0,0);
    s.goal = 105000; s.deadline = '2027-03-20'; s.shiftsPerWeek = 7;
    s.mode = 'duo'; s.cutType = 'first'; s.cut = 2500; s.start = 0;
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
      { id:'o1', number:'01575', date: iso(t), customer:'Ксения Длиннофамильная', phone:'+79013892201',
        address:'Киевская 7, корпус 2', metro:'', amount:700, total:8200, paid:'partial', due:3000,
        note:'', photos:[], status:'new', done:false, logged:false, created:Date.now() }
    ];
    window.__kugoo.save();
    document.querySelector('[data-view="dash"]').click();
    await new Promise(r => setTimeout(r, 900));
    return 1;
  `);

  /* виджеты и плашки не вылезают */
  const dash = await ev(`
    const doc = document.documentElement;
    const over = [];
    document.querySelectorAll('.hero .pill, .kpi').forEach(el => {
      if (!el.getClientRects().length) return;
      const b = el.getBoundingClientRect();
      if (b.right > doc.clientWidth + 0.6 || b.left < -0.6) over.push((el.className||'') + ' ' + Math.round(b.right));
    });
    return { count: over.length, overflow: over.slice(0, 4),
      infos: document.querySelectorAll('.kpi [data-info]').length,
      pageOverflow: doc.scrollWidth > doc.clientWidth + 1 };
  `);
  check(w + ' виджеты не вылезают', dash.count === 0, (dash.overflow || []).join(' | '));
  check(w + ' нет горизонтальной прокрутки', dash.pageOverflow === false);
  check(w + ' у виджетов есть i', dash.infos === 10, String(dash.infos));

  /* окно расчёта влезает */
  const modal = await ev(`
    document.querySelector('.hero [data-info="onTrack"]').click();
    await new Promise(r => setTimeout(r, 700));
    const doc = document.documentElement;
    const m = document.querySelector('.explain-modal');
    if (!m) return { none: true };
    const over = [];
    m.querySelectorAll('*').forEach(el => {
      if (!el.getClientRects().length) return;
      const b = el.getBoundingClientRect();
      if (b.width < 1) return;
      if (b.right > doc.clientWidth + 0.6 || b.left < -0.6) over.push((el.className||el.tagName));
    });
    const r = m.getBoundingClientRect();
    return {
      none: false, count: over.length, overflow: over.slice(0, 4),
      w: Math.round(r.width), h: Math.round(r.height),
      docW: doc.clientWidth, docH: doc.clientHeight,
      rows: m.querySelectorAll('.calc-row').length,
      result: (m.querySelector('.calc-result b')||{}).textContent,
      scrollable: m.scrollHeight > m.clientHeight + 2 || r.height <= doc.clientHeight
    };
  `);
  if (modal.none) { check(w + ' окно расчёта открылось', false); }
  else {
    check(w + ' окно расчёта не вылезает', modal.count === 0, (modal.overflow || []).join(' | '));
    check(w + ' окно расчёта по ширине', modal.w <= modal.docW, modal.w + '/' + modal.docW);
    check(w + ' окно расчёта по высоте', modal.h <= modal.docH, modal.h + '/' + modal.docH);
    check(w + ' в окне есть шаги', modal.rows >= 3, String(modal.rows));
    check(w + ' в окне есть итог', /успеваешь/i.test(modal.result || ''), modal.result);
  }
  await ev(`const c=document.querySelector('[data-close]'); if(c)c.click(); return 1;`);
  await sleep(300);

  /* справочник в настройках */
  const ref = await ev(`
    document.querySelector('[data-view="settings"]').click();
    await new Promise(r => setTimeout(r, 1200));
    const doc = document.documentElement;
    const card = document.querySelector('#explainCard');
    if (!card) return { none: true };
    const over = [];
    card.querySelectorAll('*').forEach(el => {
      if (!el.getClientRects().length) return;
      const b = el.getBoundingClientRect();
      if (b.width < 1) return;
      if (b.right > doc.clientWidth + 0.6 || b.left < -0.6) over.push((el.className||el.tagName));
    });
    return { none: false, count: over.length, overflow: over.slice(0, 4),
      rows: card.querySelectorAll('.ref-row').length,
      pageOverflow: doc.scrollWidth > doc.clientWidth + 1 };
  `);
  if (ref.none) { check(w + ' справочник есть', false); }
  else {
    check(w + ' справочник не вылезает', ref.count === 0, (ref.overflow || []).join(' | '));
    check(w + ' в справочнике все строки', ref.rows === 17, String(ref.rows));
    check(w + ' настройки без прокрутки', ref.pageOverflow === false);
  }

  /* клик по строке справочника открывает окно */
  const fromRef = await ev(`
    const row = document.querySelector('.ref-row');
    row.click();
    await new Promise(r => setTimeout(r, 700));
    const m = document.querySelector('.explain-modal');
    const ok = !!m && m.querySelectorAll('.calc-row').length > 0;
    const title = m ? (m.querySelector('.modal-head p')||{}).textContent : '';
    const c = document.querySelector('[data-close]'); if (c) c.click();
    await new Promise(r => setTimeout(r, 300));
    return { ok, title };
  `);
  check(w + ' строка справочника открывает расчёт', fromRef.ok === true, fromRef.title);
}

const realErrs = errs.filter(e => !/favicon|Failed to load resource|net::ERR/i.test(e));
check('нет JS-исключений', realErrs.length === 0, realErrs.slice(0, 2).join(' | '));

console.log('\n' + '='.repeat(54));
console.log(fail ? 'ПРОВАЛЕНО: ' + fail + ' из ' + (pass + fail) : 'ВСЕ ' + pass + ' ПРОВЕРОК ПРОЙДЕНЫ');

ws.close(); chrome.kill(); await sleep(300);
try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);

/* проверка: окна «Расходы» и «Скачать сводку» влезают в экран телефона */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const URL_BASE = process.argv[2] || 'http://127.0.0.1:8765/';
const PORT = Number(process.argv[3] || 18201);
const CHROME = ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].find(p => fs.existsSync(p));
const profile = path.join(process.env.TEMP, 'kugoo-fit-' + Date.now());

let pass = 0, fail = 0;
const check = (n, ok, x = '') => { ok ? pass++ : fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + n + (x ? '   ' + x : '')); };

const chrome = spawn(CHROME, ['--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check',
  '--remote-debugging-port=' + PORT, '--user-data-dir=' + profile, '--window-size=360,740','about:blank'], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));

let wsUrl;
for (let i = 0; i < 200; i++) {
  try {
    const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
    const p = list.find(t => t.type === 'page');
    if (p?.webSocketDebuggerUrl) { wsUrl = p.webSocketDebuggerUrl; break; }
  } catch {}
  await sleep(250);
}
const ws = new WebSocket(wsUrl);
await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
let id = 0; const pending = new Map();
ws.addEventListener('message', e => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { const f = pending.get(m.id); pending.delete(m.id); m.error ? f.rej(new Error(JSON.stringify(m.error))) : f.res(m.result); }
});
const send = (m, p = {}) => { const i = ++id; ws.send(JSON.stringify({ id: i, method: m, params: p })); return new Promise((res, rej) => pending.set(i, { res, rej })); };
const ev = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: `(async()=>{ ${expr} })()`, returnByValue: true, awaitPromise: true });
  if (r?.exceptionDetails) return { __error: r.exceptionDetails.exception?.description };
  return r?.result?.value;
};

await send('Page.enable'); await send('Runtime.enable');

const widths = [[320, 640], [360, 740], [390, 844], [430, 932]];

for (const [w, h] of widths) {
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: true });
  await send('Page.navigate', { url: URL_BASE });
  await sleep(2600);
  await ev(`localStorage.clear(); return 1;`);
  await send('Page.reload'); await sleep(2600);

  /* данные, чтобы было что показывать */
  await ev(`
    const s = window.__kugoo.state;
    s.entries = [{ id:'e1', date:'2026-12-01', total:5000, mode:'solo', cut:0, note:'' }];
    s.start = 0; s.goal = 120000;
    s.withdrawals = [{ id:'w1', date:'2026-12-02', amount:1500, note:'на ремонт и ещё кое-что длинное' }];
    s.orders = [{ id:'o1', number:'01515', date:'2026-12-03', customer:'Сабина',
      phone:'+79375263726', address:'1 Красногвардейский проезд 22с1, 366 кв',
      metro:'Деловой центр', amount:700, total:6100, note:'', photos:['p1'],
      status:'new', done:false, created:Date.now(), ocrText:'' }];
    window.__kugoo.save(); window.__kugoo.render();
    await new Promise(r => setTimeout(r, 500));
    return 1;
  `);

  /* страница расходов */
  const spend = await ev(`
    document.querySelector('[data-view="spend"]').click();
    await new Promise(r => setTimeout(r, 700));
    const page = document.querySelector('.spend-page');
    const vw = document.documentElement.clientWidth;
    const over = [...page.querySelectorAll('*')].filter(el => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && (r.right > vw + 1 || r.left < -1);
    }).map(el => (el.className || el.tagName) + '');
    return { over: over.slice(0, 4), scrollX: document.documentElement.scrollWidth > vw + 1,
      hasHero: !!document.querySelector('.spend-hero') };
  `);
  check(w + ': страница «Расходы» без выхода за экран', spend.over.length === 0 && !spend.scrollX,
    spend.over.join(' | '));
  check(w + ': карточка с суммой есть', spend.hasHero === true);

  /* окно снятия */
  const spendModal = await ev(`
    document.querySelector('[data-act="spend-add"]').click();
    await new Promise(r => setTimeout(r, 600));
    const card = document.querySelector('.modal-root.open .modal');
    const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
    const r = card.getBoundingClientRect();
    const bad = [...card.querySelectorAll('*')].filter(el => {
      const b = el.getBoundingClientRect();
      return b.width > 0 && (b.right > vw + 1 || b.left < -1);
    }).map(el => (el.className || el.tagName) + '');
    return { fits: r.left >= -1 && r.right <= vw + 1, top: r.top, bottom: r.bottom, vh, bad: bad.slice(0, 3) };
  `);
  check(w + ': окно «Снять» влезает по ширине', spendModal.fits === true && spendModal.bad.length === 0,
    spendModal.bad.join(' | '));
  check(w + ': окно «Снять» влезает по высоте', spendModal.bottom <= spendModal.vh + 1, 
    Math.round(spendModal.bottom) + '/' + spendModal.vh);
  await ev(`document.querySelector('.modal-root [data-close]')?.click(); return 1;`);
  await sleep(300);

  /* окно выгрузки, оба шага */
  const exp = await ev(`
    document.querySelector('[data-view="orders"]').click();
    await new Promise(r => setTimeout(r, 500));
    document.querySelector('[data-act="csv-orders"]').click();
    await new Promise(r => setTimeout(r, 600));
    document.querySelector('[data-exp-inv="yes"]')?.click();
    await new Promise(r => setTimeout(r, 400));

    const card = document.querySelector('.export-card');
    const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
    const r = card.getBoundingClientRect();
    const bad = [...card.querySelectorAll('*')].filter(el => {
      const b = el.getBoundingClientRect();
      return b.width > 0 && (b.right > vw + 1 || b.left < -1);
    }).map(el => (el.className || el.tagName) + '');
    return {
      fits: r.left >= -1 && r.right <= vw + 1,
      bottom: r.bottom, vh,
      bad: bad.slice(0, 4),
      modeVisible: card.querySelector('.exp-mode-step').hidden === false,
      scrollY: document.documentElement.scrollWidth > vw + 1
    };
  `);
  check(w + ': окно выгрузки влезает по ширине', exp.fits === true && exp.bad.length === 0, exp.bad.join(' | '));
  check(w + ': окно выгрузки влезает по высоте', exp.bottom <= exp.vh + 1,
    Math.round(exp.bottom) + '/' + exp.vh);
  check(w + ': второй шаг виден', exp.modeVisible === true);
  check(w + ': страница не поехала вбок', exp.scrollY === false);

  await ev(`document.querySelector('.export-card [data-exp-cancel]')?.click(); return 1;`);
  await sleep(250);

  /* окно печати: три кнопки в ряд должны влезать */
  const prn = await ev(`
    document.querySelector('[data-view="settings"]').click();
    await new Promise(r => setTimeout(r, 600));
    document.querySelector('[data-act="print"]').click();
    await new Promise(r => setTimeout(r, 700));

    const card = document.querySelector('.export-card');
    const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
    const r = card.getBoundingClientRect();
    const bad = [...card.querySelectorAll('*')].filter(el => {
      const b = el.getBoundingClientRect();
      return b.width > 0 && (b.right > vw + 1 || b.left < -1);
    }).map(el => (el.className || el.tagName) + '');
    const acts = card.querySelector('.modal-actions');
    return {
      fits: r.left >= -1 && r.right <= vw + 1,
      bottom: r.bottom, vh,
      bad: bad.slice(0, 4),
      actH: acts ? Math.round(acts.getBoundingClientRect().height) : 0,
      actBottom: acts ? Math.round(acts.getBoundingClientRect().bottom) : 0
    };
  `);
  check(w + ': окно печати влезает по ширине', prn.fits === true && prn.bad.length === 0, prn.bad.join(' | '));
  check(w + ': окно печати влезает по высоте', prn.bottom <= prn.vh + 1,
    Math.round(prn.bottom) + '/' + prn.vh);
  check(w + ': кнопки печати не обрезаны', prn.actBottom <= prn.vh + 1, prn.actBottom + '/' + prn.vh);

  await ev(`document.querySelector('.export-card [data-exp-cancel]')?.click(); return 1;`);
  await sleep(250);
}

console.log('\n' + '='.repeat(54));
console.log(fail ? 'ПРОВАЛЕНО: ' + fail + ' из ' + (pass + fail) : 'ВСЕ ' + pass + ' ПРОВЕРОК ПРОЙДЕНЫ');

ws.close(); chrome.kill(); await sleep(300);
try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);
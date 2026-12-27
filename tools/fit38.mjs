/* Проверка новых окон v3.8 на узких экранах */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const URL_BASE = process.argv[2] || 'http://127.0.0.1:8791/';
const CDP_PORT = Number(process.argv[3] || 20601);
const CHROME = ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].find(p => fs.existsSync(p));
const profile = path.join(process.env.TEMP, 'kugoo-fit38-' + Date.now());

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
  /* IndexedDB живёт отдельно от localStorage — чистим и её */
  await ev(`await window.KugooPhotos.clear(); return 1;`);
  await sleep(300);

  console.log(`\n=== ${w} px ===`);

  /* готовим заказы + потерянные фото */
  const seed = await ev(`
    function makeBlob(txt) {
      const c = document.createElement('canvas');
      c.width = 240; c.height = 160;
      const x = c.getContext('2d');
      x.fillStyle = '#fff'; x.fillRect(0,0,240,160);
      x.fillStyle = '#000'; x.font = '16px sans-serif';
      x.fillText(txt, 14, 50);
      return new Promise(r => c.toBlob(r, 'image/jpeg', 0.9));
    }
    const s = window.__kugoo.state;
    s.orders = [
      { id:'k1', number:'01570', date:'2026-12-06', customer:'Андрей Оченьдлиннаяфамилия',
        phone:'+79299904408', address:'ул. красного маяка 16Б, 2 подъезд, 17 этаж, квартира 126',
        metro:'', amount:700, total:9700, paid:'yes', due:0, note:'', photos:[],
        status:'done', done:true, logged:true, created:Date.now() },
      { id:'k2', number:'01571', date:'2026-12-06', customer:'Алексей', phone:'+79164749216',
        address:'Большая Филёвская 3к4 п. 1 эт. 12 кв. 121', metro:'', amount:700, total:0,
        paid:'no', due:0, note:'', photos:[], status:'new', done:false, logged:false, created:Date.now() }
    ];
    s.entries = [];
    window.__kugoo.save();

    for (let i = 0; i < 3; i++) {
      const b = await makeBlob('Фото ' + i);
      await window.KugooPhotos.save(b, null, { prepared: true });
    }
    window.__kugoo.render();
    await new Promise(r => setTimeout(r, 600));
    return { orders: s.orders.length, photos: await window.KugooPhotos.count() };
  `);
  check(w + ' заказы и фото готовы', seed.orders === 2 && seed.photos === 3,
    seed.orders + '/' + seed.photos);

  /* настройки: панель данных */
  const settings = await ev(`
    window.__kugoo.ui.photoStats = null;
    document.querySelector('[data-view="settings"]').click();
    await new Promise(r => setTimeout(r, 1400));
    const doc = document.documentElement;
    const card = document.querySelector('#dataCard');
    if (!card) return { none: true };
    const over = [];
    card.querySelectorAll('*').forEach(el => {
      if (!el.getClientRects().length) return;
      const b = el.getBoundingClientRect();
      if (b.width < 1) return;
      if (b.right > doc.clientWidth + 0.6 || b.left < -0.6) over.push((el.className || el.tagName) + ' ' + Math.round(b.right));
    });
    const r = card.getBoundingClientRect();
    return {
      none: false, count: over.length, overflow: over.slice(0, 4),
      w: Math.round(r.width), docW: doc.clientWidth,
      pageOverflow: doc.scrollWidth > doc.clientWidth + 1,
      hasRescue: !!document.querySelector('[data-act="photo-rescue"]'),
      hasOrphans: !!document.querySelector('[data-act="photo-orphans"]')
    };
  `);
  if (settings.none) { check(w + ' панель данных есть', false); }
  else {
    check(w + ' панель данных не вылезает', settings.count === 0, (settings.overflow || []).join(' | '));
    check(w + ' страница настроек без прокрутки', settings.pageOverflow === false);
    check(w + ' кнопка спасения видна', settings.hasRescue === true);
    check(w + ' кнопка ручной привязки видна', settings.hasOrphans === true);
  }

  /* окно потерянных фото */
  const orphans = await ev(`
    document.querySelector('[data-act="photo-orphans"]').click();
    await new Promise(r => setTimeout(r, 900));
    const doc = document.documentElement;
    const modal = document.querySelector('.modal');
    if (!modal) return { none: true };
    const over = [];
    modal.querySelectorAll('*').forEach(el => {
      if (!el.getClientRects().length) return;
      const b = el.getBoundingClientRect();
      if (b.width < 1) return;
      if (b.right > doc.clientWidth + 0.6 || b.left < -0.6) {
        const cn = typeof el.className === 'string' ? el.className : (el.getAttribute('class') || el.tagName);
        over.push((cn || el.tagName) + ' @' + Math.round(b.left) + '..' + Math.round(b.right));
      }
    });
    const r = modal.getBoundingClientRect();
    return {
      none: false, count: over.length, overflow: over.slice(0, 4),
      w: Math.round(r.width), h: Math.round(r.height),
      docW: doc.clientWidth, docH: doc.clientHeight,
      rows: document.querySelectorAll('.orphan-row').length,
      hasGuess: !!document.querySelector('[data-orphan-guess]'),
      hasPick: !!document.querySelector('[data-orphan-pick]'),
      /* прокручивается список внутри, а не всё окно */
      listScrolls: (function () {
        const l = document.querySelector('.orphan-list');
        if (!l) return false;
        return l.scrollHeight > l.clientHeight + 2 || l.getBoundingClientRect().height <= doc.clientHeight;
      })()
    };
  `);
  if (orphans.none) { check(w + ' окно потерянных фото открылось', false); }
  else {
    check(w + ' окно фото не вылезает', orphans.count === 0, (orphans.overflow || []).join(' | '));
    check(w + ' окно фото влезает по ширине', orphans.w <= orphans.docW, orphans.w + '/' + orphans.docW);
    check(w + ' окно фото влезает по высоте', orphans.h <= orphans.docH, orphans.h + '/' + orphans.docH);
    check(w + ' показаны все 3 фото', orphans.rows === 3, String(orphans.rows));
    check(w + ' есть кнопка «Выбрать»', orphans.hasPick === true);
    check(w + ' список фото прокручивается', orphans.listScrolls === true);
  }

  /* окно выбора заказа */
  const pick = await ev(`
    const btn = document.querySelector('[data-orphan-pick]');
    if (!btn) return { none: true };
    btn.click();
    await new Promise(r => setTimeout(r, 800));
    const doc = document.documentElement;
    const card = document.querySelector('.pick-card');
    if (!card) return { none: true };
    const over = [];
    card.querySelectorAll('*').forEach(el => {
      if (!el.getClientRects().length) return;
      const b = el.getBoundingClientRect();
      if (b.width < 1) return;
      if (b.right > doc.clientWidth + 0.6 || b.left < -0.6) over.push(el.className || el.tagName);
    });
    const r = card.getBoundingClientRect();
    return {
      none: false, count: over.length, overflow: over.slice(0, 4),
      w: Math.round(r.width), h: Math.round(r.height),
      docW: doc.clientWidth, docH: doc.clientHeight,
      rows: document.querySelectorAll('.pick-row').length
    };
  `);
  if (pick.none) { check(w + ' окно выбора заказа открылось', false); }
  else {
    check(w + ' окно выбора не вылезает', pick.count === 0, (pick.overflow || []).join(' | '));
    check(w + ' окно выбора влезает по ширине', pick.w <= pick.docW, pick.w + '/' + pick.docW);
    check(w + ' окно выбора влезает по высоте', pick.h <= pick.docH, pick.h + '/' + pick.docH);
    check(w + ' в списке оба заказа', pick.rows === 2, String(pick.rows));
  }

  /* привязка работает */
  const attach = await ev(`
    const row = document.querySelector('.pick-row');
    if (!row) return { none: true };
    row.click();
    await new Promise(r => setTimeout(r, 1200));
    const s = window.__kugoo.state;
    const st = await window.__kugoo.photoStats();
    return { none: false, linked: st.linked, orphans: st.orphans };
  `);
  if (!attach.none) {
    check(w + ' привязка фото сработала', attach.linked === 1, String(attach.linked));
    check(w + 'потерянных стало меньше', attach.orphans === 2, String(attach.orphans));
  }
  await ev(`const c=document.querySelector('[data-close]'); if(c)c.click(); return 1;`);
  await sleep(300);
}

const realErrs = errs.filter(e => !/favicon|Failed to load resource|net::ERR/i.test(e));
check('нет JS-исключений', realErrs.length === 0, realErrs.slice(0, 2).join(' | '));

console.log('\n' + '='.repeat(54));
console.log(fail ? 'ПРОВАЛЕНО: ' + fail + ' из ' + (pass + fail) : 'ВСЕ ' + pass + ' ПРОВЕРОК ПРОЙДЕНЫ');

ws.close(); chrome.kill(); await sleep(300);
try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);

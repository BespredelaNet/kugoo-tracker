/* ============================================================
   v3.4 — вкладка «Расходы» в сайдбаре и окно выбора при печати
   ============================================================ */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const URL_BASE = process.argv[2] || 'http://127.0.0.1:8765/';
const CDP_PORT = Number(process.argv[3] || 19101);
const CHROME = ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].find(p => fs.existsSync(p));
const profile = path.join(process.env.TEMP, 'kugoo-v34-' + Date.now());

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
if (!wsUrl) { console.error('Браузер не запустился'); try { chrome.kill(); } catch (e) {} process.exit(2); }
const ws = new WebSocket(wsUrl);
await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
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
await send('Page.reload'); await sleep(3200);

/* данные с фото накладной */
await ev(`
  const c = document.createElement('canvas');
  c.width = 500; c.height = 700;
  const x = c.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, 500, 700);
  x.fillStyle = '#111'; x.font = 'bold 26px Arial';
  x.fillText('НАКЛАДНАЯ 01515', 50, 80);
  const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.9));
  const rec = await window.KugooPhotos.save(blob, { order:'x1' }, { prepared:true });

  const s = window.__kugoo.state;
  s.entries = [
    { id:'e1', date:'2026-12-01', total:5000, mode:'solo', cut:0, note:'' },
    { id:'e2', date:'2026-12-02', total:3000, mode:'solo', cut:0, note:'' }
  ];
  s.start = 0; s.goal = 120000;
  s.withdrawals = [{ id:'w1', date:'2026-12-02', amount:1500, note:'на ремонт' }];
  s.orders = [{ id:'x1', number:'01515', date:'2026-12-03', customer:'Сабина',
    phone:'+79375263726', address:'1 Красногвардейский проезд 22с1, 366 кв',
    metro:'Деловой центр', amount:700, total:6100, note:'', photos:[rec.id],
    status:'new', done:false, created:Date.now(),
    ocrText:'Расходная накладная № 01515 от 29.11.2026\\nИтого 6100,00' }];
  window.__kugoo.save(); window.__kugoo.render();
  await new Promise(r => setTimeout(r, 700));
  return 1;
`);

/* ---------- 1. вкладка «Расходы» в сайдбаре ---------- */
console.log('=== ВКЛАДКА «РАСХОДЫ» ===');
const nav = await ev(`
  const items = [...document.querySelectorAll('.nav-item')].map(b => ({
    view: b.getAttribute('data-view'),
    text: b.querySelector('span') ? b.querySelector('span').textContent.trim() : b.textContent.trim()
  }));
  return { items, hasSpend: items.some(i => i.view === 'spend') };
`);
check('в сайдбаре есть пункт «Расходы»', nav.hasSpend === true,
  nav.items.map(i => i.text).join(' · '));
check('порядок: Расходы после Заказов',
  nav.items.findIndex(i => i.view === 'spend') > nav.items.findIndex(i => i.view === 'orders'),
  nav.items.map(i => i.view).join(' → '));
check('«Расходы» перед калькулятором',
  nav.items.findIndex(i => i.view === 'spend') < nav.items.findIndex(i => i.view === 'calc'));

const page = await ev(`
  document.querySelector('[data-view="spend"]').click();
  await new Promise(r => setTimeout(r, 800));
  return {
    title: document.querySelector('#pageTitle').textContent,
    sub: document.querySelector('#pageSub').textContent,
    active: (document.querySelector('.nav-item.on') || {}).getAttribute ? document.querySelector('.nav-item.on').getAttribute('data-view') : null,
    hasHero: !!document.querySelector('.spend-hero'),
    sum: document.querySelector('.sh-sum') ? document.querySelector('.sh-sum').textContent : null,
    hasAdd: !!document.querySelector('[data-act="spend-add"]'),
    hasList: !!document.querySelector('.spend-list'),
    rows: document.querySelectorAll('.spend-row').length,
    hasGross: /8\\s*000/.test(document.body.innerText),
    hasWithdrawn: /1\\s*500/.test((document.querySelector('.spend-hero') || {}).innerText || '')
  };
`);
check('вкладка открывается', page.title === 'Расходы', page.title);
check('подзаголовок про копилку', /копилк/i.test(page.sub || ''), page.sub);
check('пункт сайдбара активен', page.active === 'spend', page.active);
check('карточка с суммой есть', page.hasHero === true);
check('в копилке 6 500 (8000 − 1500)', /6\s*500/.test(page.sum || ''), page.sum);
check('кнопка «Снять» есть', page.hasAdd === true);
check('история снятий есть', page.hasList === true && page.rows === 1, 'строк: ' + page.rows);
check('заработано 8 000 видно', page.hasGross === true);
check('снято 1 500 видно', page.hasWithdrawn === true);

/* снятие прямо с новой вкладки */
const addFromPage = await ev(`
  document.querySelector('[data-act="spend-add"]').click();
  await new Promise(r => setTimeout(r, 600));
  const open = !!document.querySelector('.modal-root.open');
  const a = document.querySelector('#spAmount');
  a.value = '500';
  a.dispatchEvent(new Event('input', { bubbles:true }));
  document.querySelector('[data-spsave]').click();
  await new Promise(r => setTimeout(r, 700));
  const st = window.__kugoo.stats();
  return { open, saved: st.saved, count: window.__kugoo.state.withdrawals.length,
    view: window.__kugoo.ui.view, rows: document.querySelectorAll('.spend-row').length };
`);
check('окно снятия открылось с вкладки', addFromPage.open === true);
check('снятие применилось', addFromPage.saved === 6000, String(addFromPage.saved));
check('снятий стало 2', addFromPage.count === 2, String(addFromPage.count));
check('вкладка осталась «Расходы»', addFromPage.view === 'spend', addFromPage.view);
check('список обновился', addFromPage.rows === 2, String(addFromPage.rows));

/* в настройках вместо карточки — ссылка */
const settingsLink = await ev(`
  document.querySelector('[data-view="settings"]').click();
  await new Promise(r => setTimeout(r, 700));
  const card = document.querySelector('#spendCard');
  const link = document.querySelector('[data-view="spend"]:not(.nav-item)');
  return { noCard: !card, hasLink: !!link, text: link ? link.textContent.trim() : null };
`);
check('в настройках нет дублирующей карточки', settingsLink.noCard === true);
check('в настройках есть ссылка на расходы', settingsLink.hasLink === true, settingsLink.text);

/* ---------- 2. печать открывает окно выбора ---------- */
console.log('\n=== ПЕЧАТЬ: ОКНО ВЫБОРА ===');

/* принтер в «Сменах» */
const journalPrint = await ev(`
  document.querySelector('[data-view="journal"]').click();
  await new Promise(r => setTimeout(r, 700));
  const btn = document.querySelector('[data-act="print"]');
  const has = !!btn;
  if (btn) btn.click();
  await new Promise(r => setTimeout(r, 700));
  const root = document.querySelector('#exportRoot');
  return {
    has,
    open: root ? root.classList.contains('on') : false,
    title: root ? root.querySelector('h3').textContent : null,
    noInv: !!document.querySelector('[data-exp-inv="no"]'),
    yesInv: !!document.querySelector('[data-exp-inv="yes"]'),
    yesEnabled: document.querySelector('[data-exp-inv="yes"]') ? !document.querySelector('[data-exp-inv="yes"]').disabled : null,
    modeHidden: document.querySelector('.exp-mode-step') ? document.querySelector('.exp-mode-step').hidden : null,
    hasPrintBtn: !!document.querySelector('[data-exp-print]'),
    hasSaveBtn: !!document.querySelector('[data-exp-go]')
  };
`);
check('принтер в «Сменах» есть', journalPrint.has === true);
check('принтер открывает окно', journalPrint.open === true, journalPrint.title);
check('в окне заголовок «Печать сводки»', /Печать/.test(journalPrint.title || ''), journalPrint.title);
check('есть выбор «без накладных»', journalPrint.noInv === true);
check('есть выбор «с накладными»', journalPrint.yesInv === true);
check('«с накладными» доступно (есть фото)', journalPrint.yesEnabled === true);
check('второй шаг скрыт по умолчанию', journalPrint.modeHidden === true);
check('кнопка «Печать» в окне', journalPrint.hasPrintBtn === true);
check('кнопка «Скачать» в окне', journalPrint.hasSaveBtn === true);

/* второй шаг: текстом / изображением */
const step2 = await ev(`
  document.querySelector('[data-exp-inv="yes"]').click();
  await new Promise(r => setTimeout(r, 400));
  return {
    shown: document.querySelector('.exp-mode-step').hidden === false,
    text: !!document.querySelector('[data-exp-mode="text"]'),
    image: !!document.querySelector('[data-exp-mode="image"]'),
    note: document.querySelector('#expModeNote').textContent
  };
`);
check('второй шаг появился', step2.shown === true);
check('выбор «Текстом»', step2.text === true);
check('выбор «Изображением»', step2.image === true);
check('подпись про оформленный текст', /документ/i.test(step2.note || ''), step2.note);

/* печать текстом реально вызывает print */
const printed = await ev(`
  window.__printed = 0;
  const realPrint = window.print;

  /* перехватываем print в каждом созданном iframe */
  const desc = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'contentWindow');
  let hooked = 0;
  Object.defineProperty(HTMLIFrameElement.prototype, 'contentWindow', {
    get: function () {
      const w = desc.get.call(this);
      if (w && !w.__hooked) {
        w.__hooked = true;
        w.print = function () { window.__printed++; };
        hooked++;
      }
      return w;
    },
    configurable: true
  });

  let frameSeen = false, frameHtml = '';
  const watch = setInterval(function () {
    const f = document.querySelector('#printFrame');
    if (f) {
      frameSeen = true;
      try { frameHtml = f.contentWindow.document.body.innerHTML.slice(0, 400); } catch (e) { frameHtml = ''; }
    }
  }, 40);

  document.querySelector('[data-exp-print]').click();
  await new Promise(r => setTimeout(r, 2200));
  clearInterval(watch);
  delete HTMLIFrameElement.prototype.contentWindow;
  window.print = realPrint;

  return {
    printed: window.__printed,
    hooked,
    frameSeen,
    hasAppName: /OZON/.test(frameHtml),
    rootClosed: !document.querySelector('#exportRoot') || !document.querySelector('#exportRoot').classList.contains('on')
  };
`);
check('печать запускается из окна', printed.printed >= 1, JSON.stringify(printed));
check('печатается сводка «OZON»', printed.hasAppName === true);
check('окно закрылось после печати', printed.rootClosed === true);

/* печать из «Заказов» */
const ordersPrint = await ev(`
  document.querySelector('[data-view="orders"]').click();
  await new Promise(r => setTimeout(r, 700));
  const btn = document.querySelector('[data-act="print-orders"]');
  const has = !!btn;
  if (btn) btn.click();
  await new Promise(r => setTimeout(r, 700));
  const root = document.querySelector('#exportRoot');
  return { has, open: root ? root.classList.contains('on') : false,
    title: root ? root.querySelector('h3').textContent : null };
`);
check('принтер в «Заказах» есть', ordersPrint.has === true);
check('принтер в «Заказах» открывает окно', ordersPrint.open === true, ordersPrint.title);

/* печать из настроек */
const setPrint = await ev(`
  document.querySelector('#exportRoot [data-exp-cancel]').click();
  await new Promise(r => setTimeout(r, 300));
  document.querySelector('[data-view="settings"]').click();
  await new Promise(r => setTimeout(r, 700));
  const btn = document.querySelector('[data-act="print"]');
  const has = !!btn;
  if (btn) btn.click();
  await new Promise(r => setTimeout(r, 700));
  const root = document.querySelector('#exportRoot');
  return { has, open: root ? root.classList.contains('on') : false,
    title: root ? root.querySelector('h3').textContent : null };
`);
check('принтер в «Настройках» есть', setPrint.has === true);
check('принтер в «Настройках» открывает окно', setPrint.open === true, setPrint.title);

/* без накладных: печать сразу сводки, второй шаг не нужен */
const plainPrint = await ev(`
  document.querySelector('[data-exp-inv="no"]').click();
  await new Promise(r => setTimeout(r, 300));
  return { modeHidden: document.querySelector('.exp-mode-step').hidden,
    preview: document.querySelector('#expPreview').textContent.trim() };
`);
check('без накладных второй шаг скрыт', plainPrint.modeHidden === true);
check('предпросмотр CSV', /CSV/.test(plainPrint.preview || ''), plainPrint.preview);

/* закрытие */
const closed = await ev(`
  document.querySelector('[data-exp-cancel]').click();
  await new Promise(r => setTimeout(r, 400));
  return { closed: !document.querySelector('#exportRoot') || !document.querySelector('#exportRoot').classList.contains('on') };
`);
check('окно закрывается', closed.closed === true);

/* ---------- 3. скачивание тоже работает ---------- */
console.log('\n=== СКАЧИВАНИЕ ===');
const dl = await ev(`
  document.querySelector('[data-view="orders"]').click();
  await new Promise(r => setTimeout(r, 600));
  document.querySelector('[data-act="csv-orders"]').click();
  await new Promise(r => setTimeout(r, 600));
  const root = document.querySelector('#exportRoot');
  return { open: !!root, title: root ? root.querySelector('h3').textContent : null,
    hasSave: !!document.querySelector('[data-exp-go]') };
`);
check('кнопка скачивания открывает то же окно', dl.open === true, dl.title);
check('заголовок про скачивание', /Скачать/.test(dl.title || ''), dl.title);
check('кнопка «Скачать» есть', dl.hasSave === true);

/* ---------- 4. ошибки ---------- */
const realErrs = errs.filter(e => !/favicon|Failed to load resource|net::ERR|nominatim|photon/i.test(e));
check('нет JS-исключений', realErrs.length === 0, realErrs.slice(0, 2).join(' | '));

console.log('\n' + '='.repeat(54));
console.log(fail ? 'ПРОВАЛЕНО: ' + fail + ' из ' + (pass + fail) : 'ВСЕ ' + pass + ' ПРОВЕРОК ПРОЙДЕНЫ');

ws.close(); chrome.kill(); await sleep(300);
try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);

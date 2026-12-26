/* Тест раздела «Заказы»: статусы, фото, скан, OCR, вычет из накоплений */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const URL_BASE = process.argv[2] || 'http://127.0.0.1:8765/';
const CDP_PORT = Number(process.argv[3] || 9011);
const CHROME = ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].find(p => fs.existsSync(p));
const profile = path.join(process.env.TEMP, 'kugoo-ord-' + Date.now());
const DL = path.join(process.env.TEMP, 'kugoo-ord-dl-' + Date.now());
fs.mkdirSync(DL, { recursive: true });

const chrome = spawn(CHROME, ['--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check',
  '--remote-debugging-port=' + CDP_PORT, '--user-data-dir=' + profile, '--window-size=1440,1000','about:blank'], { stdio: 'ignore' });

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
if (!wsUrl) {
  console.error('Браузер не запустился на порту ' + CDP_PORT);
  try { chrome.kill(); } catch (e) {}
  process.exit(2);
}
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

let pass = 0, fail = 0;
const check = (n, ok, x = '') => { ok ? pass++ : fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + n + (x ? '   ' + x : '')); };

await send('Page.enable'); await send('Runtime.enable');
await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL });
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 980, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: URL_BASE });
await sleep(1600);
await ev(`localStorage.clear(); indexDBPlaceholder = 0; return 1;`);
await ev(`indexedDB.deleteDatabase('kugoo-photos').catch(()=>{}); return 1;`);
await send('Page.reload'); await sleep(1500);

/* ---------- 1. создание заказа ---------- */
await ev(`document.querySelector('[data-view="orders"]').click(); return 1;`);
await sleep(400);
check('раздел «Заказы» открывается', (await ev(`return document.querySelector('#pageTitle').textContent;`)) === 'Заказы');
check('IndexedDB доступен', (await ev(`return !!(window.KugooPhotos && window.KugooPhotos.available);`)) === true);
check('сканер загружен', (await ev(`return !!window.KugooScan;`)) === true);
check('OCR-модуль загружен', (await ev(`return !!window.KugooOcr;`)) === true);

await ev(`document.querySelector('[data-act="add-order"]').click(); return 1;`);
await sleep(400);
const fields = await ev(`
  return {
    number: !!document.querySelector('#oNumber'),
    statusSeg: document.querySelectorAll('[data-seg="oStatus"] button').length,
    statusNote: !!document.querySelector('.new-order-status'),
    ocrBox: !!document.querySelector('#ocrBox'),
    drop: !!document.querySelector('#dropZone'),
    metro: !!document.querySelector('#oMetro')
  };
`);
check('поле номера заказа есть', fields.number === true);
check('новый заказ всегда «в работе»', fields.statusNote === true);
check('нет переключателя на создании', fields.statusSeg === 0, String(fields.statusSeg));
check('поле метро есть', fields.metro === true);
check('блок OCR присутствует', fields.ocrBox === true);

await ev(`
  const set=(id,v)=>{const e=document.querySelector(id);e.value=v;e.dispatchEvent(new Event('input',{bubbles:true}));};
  set('#oNumber','A-1024');
  set('#oCustomer','Иван Петров');
  set('#oPhone','+79991234567');
  set('#oAddress','Москва, ул. Ленина, д. 5, кв. 12');
  set('#oAmount','700');
  document.querySelector('[data-osave]').click();
  return 1;
`);
await sleep(600);

const created = await ev(`
  const o = window.__kugoo.state.orders[0];
  const s = window.__kugoo.stats();
  return { n: window.__kugoo.state.orders.length, number: o.number, status: o.status,
    saved: s.saved, left: s.left, cards: document.querySelectorAll('.order-card').length };
`);
check('заказ сохранён', created.n === 1, String(created.n));
check('номер накладной сохранён', created.number === 'A-1024', created.number);
check('статус по умолчанию «новый»', created.status === 'new', created.status);
check('новый заказ НЕ вычитается', created.saved === 0 && created.left === 120000, created.saved + '/' + created.left);
check('карточка отрисована', created.cards === 1, String(created.cards));

/* ---------- 2. статусы и вычет ---------- */
const newOrder = await ev(`
  const s = window.__kugoo.stats();
  return { status: window.__kugoo.state.orders[0].status, saved: s.saved,
    hasDoneBtn: !!document.querySelector('.order-card .done-btn') };
`);
check('новый заказ в статусе «в работе»', newOrder.status === 'new', newOrder.status);
check('новый заказ не вычитается', newOrder.saved === 0, String(newOrder.saved));
check('есть кнопка «Выдан»', newOrder.hasDoneBtn === true);

const done = await ev(`
  document.querySelector('.order-card [data-ostatus="done"]').click();
  await new Promise(r => setTimeout(r, 400));
  const s = window.__kugoo.stats();
  return { status: window.__kugoo.state.orders[0].status, saved: s.saved, left: s.left,
    doneSum: s.ordersDoneSum, doneCount: s.ordersDoneCount,
    sideLeft: document.querySelector('#sideLeft').textContent,
    heroNum: document.querySelector('.hero-num') ? document.querySelector('.hero-num').textContent : null };
`);
check('статус «выполнен» ставится', done.status === 'done', done.status);
check('выполненный заказ прибавляется', done.saved === 700, String(done.saved));
check('остаток уменьшился на 700', done.left === 119300, String(done.left));
check('виджет «осталось» обновился', /119/.test(done.sideLeft || ''), done.sideLeft);

const back = await ev(`
  document.querySelector('.order-card [data-ostatus="new"]').click();
  await new Promise(r => setTimeout(r, 400));
  const s = window.__kugoo.stats();
  return { status: window.__kugoo.state.orders[0].status, saved: s.saved, left: s.left };
`);
check('возврат в «новый» снимает вычет', back.saved === 0 && back.left === 120000, back.saved + '/' + back.left);

/* ставим обратно done для дальнейших проверок */
await ev(`document.querySelector('.order-card [data-ostatus="done"]').click(); return 1;`);
await sleep(350);

/* ---------- 3. фильтры ---------- */
const filters = await ev(`
  const s = window.__kugoo.state;
  s.orders.push({ id:'o2', number:'B-7', date:'2026-11-29', customer:'Мария', phone:'89005553535',
    address:'СПб, Невский 1', amount:1300, note:'', photos:[], status:'new', done:false, created:Date.now() });
  s.orders.push({ id:'o3', number:'C-9', date:'2026-11-28', customer:'Пётр', phone:'89001112233',
    address:'Казань, Баумана 3', amount:900, note:'', photos:[], status:'new', done:false, created:Date.now() });
  localStorage.setItem('kugoo.v2', JSON.stringify(s));
  window.__kugoo.render();
  await new Promise(r => setTimeout(r, 300));
  const all = document.querySelectorAll('.order-card').length;
  document.querySelector('[data-ofilter="done"]').click();
  await new Promise(r => setTimeout(r, 250));
  const done = document.querySelectorAll('.order-card').length;
  document.querySelector('[data-ofilter="active"]').click();
  await new Promise(r => setTimeout(r, 250));
  const active = document.querySelectorAll('.order-card').length;
  document.querySelector('[data-ofilter="all"]').click();
  return { all, done, active };
`);
check('фильтр «все» = 3', filters.all === 3, String(filters.all));
check('фильтр «выданные» = 1', filters.done === 1, String(filters.done));
check('фильтр «в работе» = 2', filters.active === 2, String(filters.active));

/* ---------- 4. поиск по номеру ---------- */
const search = await ev(`
  const inp = document.querySelector('#oSearch');
  inp.focus();
  inp.value = 'B-7';
  inp.dispatchEvent(new Event('input', { bubbles: true }));
  await new Promise(r => setTimeout(r, 350));
  const res = { cards: document.querySelectorAll('.order-card').length,
    focused: document.activeElement === document.querySelector('#oSearch'),
    same: inp === document.querySelector('#oSearch') };
  inp.value = '';
  inp.dispatchEvent(new Event('input', { bubbles: true }));
  await new Promise(r => setTimeout(r, 250));
  res.after = document.querySelectorAll('.order-card').length;
  return res;
`);
check('поиск по номеру накладной', search.cards === 1, String(search.cards));
check('поиск не теряет фокус', search.focused && search.same, JSON.stringify(search));
check('сброс поиска возвращает всё', search.after === 3, String(search.after));

/* ---------- 5. сводка ---------- */
const summary = await ev(`
  const pills = [...document.querySelectorAll('.jsum .pill')].map(p => p.textContent.replace(/\\s+/g,' ').trim());
  return { pills };
`);
check('сводка: заработано по заказам', summary.pills.some(p => /заработано/.test(p)), summary.pills.join(' | '));

/* ---------- 6. CSV (через окно выгрузки) ---------- */
await ev(`document.querySelector('[data-act="csv-orders"]').click(); return 1;`);
await sleep(500);
/* по умолчанию выбрано «без накладных» — сразу скачиваем CSV */
await ev(`
  const go = document.querySelector('[data-exp-go]');
  if (go) go.click();
  return 1;
`);
let files = [];
for (let i = 0; i < 40; i++) { files = fs.readdirSync(DL).filter(f => f.endsWith('.csv')); if (files.length) break; await sleep(250); }
check('CSV заказов создан', files.length === 1, files.join(','));
if (files.length) {
  const raw = fs.readFileSync(path.join(DL, files[0]), 'utf8');
  const lines = raw.split('\r\n');
  check('CSV: колонка номера', /№ заказа/.test(lines[0]), lines[0].slice(0, 90));
  check('CSV: номера в данных', raw.includes('A-1024') && raw.includes('B-7'), '');
  check('CSV: статусы', raw.includes('выдан') && raw.includes('в работе'), '');
  check('CSV: итог выданных', /Выдано/.test(raw), '');
}

/* ---------- 7. JSON ---------- */
const jsonOut = await ev(`
  document.querySelector('[data-view="settings"]').click();
  await new Promise(r => setTimeout(r, 350));
  let cap = null;
  const oc = URL.createObjectURL, click = HTMLAnchorElement.prototype.click;
  URL.createObjectURL = function(b){ cap = b; return oc.call(URL, b); };
  HTMLAnchorElement.prototype.click = function(){};
  /* «Экспорт JSON» объединён с полным бэкапом: фото всегда внутри */
  document.querySelector('[data-act="backup"]').click();
  /* полный бэкап собирается вместе с фото — ждём, пока появится файл */
  for (let i = 0; i < 60 && !cap; i++) await new Promise(r => setTimeout(r, 250));
  URL.createObjectURL = oc; HTMLAnchorElement.prototype.click = click;
  if (!cap) return { ok:false };
  const txt = await cap.text();
  const o = JSON.parse(txt);
  return {
    ok:true,
    kind: o.kind,
    orders: o.orders.length,
    first: o.orders[0],
    photosBlock: !!o.photos && typeof o.photos === 'object',
    saved: window.__kugoo.stats().saved
  };
`);
check('JSON: заказы выгружены', jsonOut.ok && jsonOut.orders === 3, String(jsonOut.orders));
check('JSON: номер в заказе', jsonOut.ok && jsonOut.first.number === 'A-1024', jsonOut.ok ? jsonOut.first.number : '—');
check('JSON: статус в заказе', jsonOut.ok && jsonOut.first.status === 'done', jsonOut.ok ? jsonOut.first.status : '—');
check('JSON: это полный бэкап', jsonOut.ok && jsonOut.kind === 'full-backup', String(jsonOut.kind));
check('JSON: есть блок фото', jsonOut.ok && jsonOut.photosBlock === true);
check('JSON: сводка накоплений', jsonOut.ok && jsonOut.saved === 700, String(jsonOut.saved));

/* ---------- 8. печать ---------- */
const printTest = await ev(`
  document.querySelector('[data-view="orders"]').click();
  await new Promise(r => setTimeout(r, 400));

  /* перехват ставится один раз — ниже только сбрасываем счётчики */
  if (!window.__printHook) {
    window.__printHook = true;
    const desc = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'contentWindow');
    Object.defineProperty(HTMLIFrameElement.prototype, 'contentWindow', {
      get: function () {
        const w = desc.get.call(this);
        if (w && !w.__hooked) {
          w.__hooked = true;
          w.print = function () { window.__printed = (window.__printed || 0) + 1; try { window.__lastHtml = w.document.documentElement.outerHTML; } catch (e) {} };
        }
        return w;
      }, configurable: true
    });
  }

  /* принтер открывает окно выбора — берём «с накладными», текстом */
  window.__printed = 0;
  window.__lastHtml = '';
  document.querySelector('[data-act="print-orders"]').click();

  /* окно появляется в следующем кадре — ждём появления, а не фиксированное время */
  let dlgOpen = false;
  for (let i = 0; i < 60; i++) {
    if (document.querySelector('#exportRoot.on')) { dlgOpen = true; break; }
    await new Promise(r => setTimeout(r, 100));
  }
  const yes = document.querySelector('[data-exp-inv="yes"]');
  if (yes && !yes.disabled) { yes.click(); await new Promise(r => setTimeout(r, 400)); }
  document.querySelector('[data-exp-print]').click();
  await new Promise(r => setTimeout(r, 2800));

  const h = window.__lastHtml;
  const out = {
    dlgOpen,
    printed: window.__printed,
    rows: (h.match(/A-1024/g) || []).length > 0 ? 3 : 0,
    hasNumber: /A-1024/.test(h),
    hasStatuses: /выдан/.test(h) && /в работе/.test(h),
    head: /Итого/.test(h) ? 'Итого есть' : ''
  };
  return out;
`);
check('принтер открыл окно выбора', printTest.dlgOpen === true, JSON.stringify(printTest).slice(0, 200));
check('печать заказов вызвана', printTest.printed >= 1, String(printTest.printed));
check('в печати номер накладной', printTest.hasNumber === true);
check('в печати статусы', printTest.hasStatuses === true);
check('в печати есть итоги', printTest.head !== '', printTest.head);

/* ---------- 9. общий отчёт ---------- */
const reportTest = await ev(`
  document.querySelectorAll('#exportRoot').forEach(function (r) { r.remove(); });
  document.querySelectorAll('#printFrame').forEach(function (f) { f.remove(); });
  await new Promise(r => setTimeout(r, 300));

  window.__printed = 0;
  window.__lastHtml = '';

  document.querySelector('[data-view="settings"]').click();
  await new Promise(r => setTimeout(r, 500));
  document.querySelector('[data-act="print"]').click();
  /* ждём появления окна */
  for (let i = 0; i < 60; i++) {
    if (document.querySelector('#exportRoot.on')) break;
    await new Promise(r => setTimeout(r, 100));
  }
  document.querySelector('[data-exp-print]').click();
  await new Promise(r => setTimeout(r, 2600));

  const h = window.__lastHtml;
  const txt = h.replace(/<[^>]+>/g, ' ');
  const out = {
    hasOrders: /Заказы/.test(txt),
    hasDone: /выдан|Накоплено/.test(txt),
    hasNum: /A-1024/.test(txt),
    hasDeadline: /2027/.test(txt)
  };
  return out;
`);
check('общий отчёт содержит заказы', reportTest.hasOrders === true);
check('общий отчёт: вклад заказов', reportTest.hasDone === true);
check('общий отчёт: номера', reportTest.hasNum === true);
check('общий отчёт: дедлайн', reportTest.hasDeadline === true);

/* ---------- 10. уведомления ---------- */
await ev(`document.querySelector('[data-view="dash"]').click(); return 1;`);
await sleep(300);
const notif = await ev(`
  const badge = document.querySelector('#bellBadge');
  const before = { hidden: badge.hidden, text: badge.textContent };
  document.querySelector('#bellBtn').click();
  await new Promise(r => setTimeout(r, 350));
  const d = document.querySelector('#notifDrawer');
  const out = {
    before,
    open: !!d,
    items: document.querySelectorAll('.notif-item').length,
    statusBtns: document.querySelectorAll('.notif-btns [data-ostatus]').length,
    count: document.querySelector('#notifCount')?.textContent,
    sumPills: document.querySelectorAll('#notifSum .pill').length
  };
  document.querySelector('#notifClose').click();
  out.closed = !document.querySelector('#notifDrawer');
  return out;
`);
check('бейдж показывает активные заказы', notif.before.hidden === false && notif.before.text === '2', JSON.stringify(notif.before));
check('панель уведомлений открывается', notif.open === true);
check('в панели все заказы', notif.items === 3, String(notif.items));
check('в панели кнопки статусов', notif.statusBtns >= 3, String(notif.statusBtns));
check('панель закрывается', notif.closed === true);

const notifAction = await ev(`
  document.querySelector('#bellBtn').click();
  await new Promise(r => setTimeout(r, 350));
  const btn = document.querySelector('.notif-item.st-new [data-ostatus="done"]');
  const before = window.__kugoo.stats().saved;
  btn.click();
  await new Promise(r => setTimeout(r, 400));
  const after = window.__kugoo.stats().saved;
  const out = { before, after, delta: after - before,
    stillOpen: !!document.querySelector('#notifDrawer'),
    badge: document.querySelector('#bellBadge').textContent };
  document.querySelector('#notifClose').click();
  return out;
`);
check('из уведомления заказ закрывается', notifAction.delta === 1300, notifAction.before + ' → ' + notifAction.after);
check('панель остаётся открытой', notifAction.stillOpen === true);
check('бейдж пересчитан', notifAction.badge === '1', notifAction.badge);

/* ---------- 11. настройки ---------- */
const settings = await ev(`
  document.querySelector('[data-view="settings"]').click();
  await new Promise(r => setTimeout(r, 350));
  return {
    count: document.querySelectorAll('[data-seg="countOrders"] button').length,
    scan: document.querySelectorAll('[data-seg="scanPhotos"] button').length,
    ocr: document.querySelectorAll('[data-seg="autoOcr"] button').length
  };
`);
check('настройка «выполненные заказы»', settings.count === 2, String(settings.count));
check('настройка «сканирование»', settings.scan === 2, String(settings.scan));
check('настройка «распознавание»', settings.ocr === 2, String(settings.ocr));

const toggleOff = await ev(`
  document.querySelector('[data-seg="countOrders"] [data-val="off"]').click();
  await new Promise(r => setTimeout(r, 350));
  const s = window.__kugoo.stats();
  const out = { saved: s.saved, left: s.left, flag: window.__kugoo.state.countOrders };
  document.querySelector('[data-seg="countOrders"] [data-val="on"]').click();
  await new Promise(r => setTimeout(r, 300));
  out.back = window.__kugoo.stats().saved;
  return out;
`);
check('отключение учёта заказов работает', toggleOff.flag === false && toggleOff.saved === 0, JSON.stringify(toggleOff));
check('включение обратно восстанавливает', toggleOff.back === 2000, String(toggleOff.back));

/* ---------- 12. ошибки ---------- */
const realErrs = errs.filter(e => !/favicon/i.test(e));
check('нет JS-исключений', realErrs.length === 0, realErrs.slice(0, 2).join(' | '));

console.log('\n' + '='.repeat(54));
console.log(fail ? 'ПРОВАЛЕНО: ' + fail + ' из ' + (pass + fail) : 'ВСЕ ' + pass + ' ПРОВЕРОК ПРОЙДЕНЫ');

ws.close(); chrome.kill(); await sleep(300);
try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
try { fs.rmSync(DL, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);

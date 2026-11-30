/* Тест раздела «Заказы»: адреса, телефоны, фото накладных */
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
for (let i = 0; i < 60; i++) {
  try {
    const list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
    const p = list.find(t => t.type === 'page');
    if (p?.webSocketDebuggerUrl) { wsUrl = p.webSocketDebuggerUrl; break; }
  } catch {}
  await sleep(250);
}
const ws = new WebSocket(wsUrl);
await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
let id = 0; const pending = new Map(); const errs = [];
ws.addEventListener('message', e => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result ?? m.error); pending.delete(m.id); }
  if (m.method === 'Runtime.exceptionThrown') errs.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
});
const send = (m, p = {}) => { const i = ++id; ws.send(JSON.stringify({ id: i, method: m, params: p })); return new Promise(r => pending.set(i, r)); };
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
await sleep(1500);
await ev(`localStorage.clear(); indexedDB.deleteDatabase('kugoo-photos'); return 1;`);
await send('Page.reload'); await sleep(1500);

/* 1. раздел в сайдбаре */
const nav = await ev(`
  return [...document.querySelectorAll('.nav-item')].map(b => b.getAttribute('data-view'));
`);
check('раздел «Заказы» в меню', nav.indexOf('orders') > -1, nav.join(','));

await ev(`document.querySelector('[data-view="orders"]').click(); return 1;`);
await sleep(500);
const opened = await ev(`
  return {
    title: document.querySelector('#pageTitle').textContent,
    empty: !!document.querySelector('.empty'),
    hasAdd: !!document.querySelector('[data-act="add-order"]'),
    photosAvailable: window.KugooPhotos && window.KugooPhotos.available
  };
`);
check('раздел открывается', opened.title === 'Заказы', opened.title);
check('пустое состояние с кнопкой', opened.empty && opened.hasAdd);
check('IndexedDB доступен', opened.photosAvailable === true);

/* 2. добавление заказа */
await ev(`document.querySelector('[data-act="add-order"]').click(); return 1;`);
await sleep(400);
const modal = await ev(`
  return {
    open: !!document.querySelector('.modal-root.open'),
    hasDrop: !!document.querySelector('#dropZone'),
    hasCustomer: !!document.querySelector('#oCustomer'),
    hasPhone: !!document.querySelector('#oPhone'),
    hasAddress: !!document.querySelector('#oAddress'),
    hasAmount: !!document.querySelector('#oAmount'),
    hasDone: !!document.querySelector('#oDone')
  };
`);
check('модалка заказа открылась', modal.open === true);
check('все поля на месте', modal.hasDrop && modal.hasCustomer && modal.hasPhone && modal.hasAddress && modal.hasAmount);

await ev(`
  const set = (id, v) => { const el = document.querySelector(id); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); };
  set('#oCustomer', 'Иван Петров');
  set('#oPhone', '+79991234567');
  set('#oAddress', 'Москва, ул. Ленина, д. 5, кв. 12');
  set('#oAmount', '4200');
  set('#oNote', '3 этаж, домофон 12');
  return 1;
`);
await sleep(250);
await ev(`document.querySelector('[data-osave]').click(); return 1;`);
await sleep(500);

const saved = await ev(`
  const o = window.__kugoo.state.orders[0];
  return {
    n: window.__kugoo.state.orders.length,
    customer: o.customer, phone: o.phone, address: o.address,
    amount: o.amount, note: o.note,
    cards: document.querySelectorAll('.order-card').length,
    badge: document.querySelector('#navOrders').textContent
  };
`);
check('заказ сохранён', saved.n === 1, 'заказов: ' + saved.n);
check('заказчик сохранён', saved.customer === 'Иван Петров', saved.customer);
check('телефон сохранён', saved.phone === '+79991234567', saved.phone);
check('адрес сохранён', saved.address.indexOf('Ленина') > -1, saved.address);
check('сумма сохранена', saved.amount === 4200, String(saved.amount));
check('карточка отрисована', saved.cards === 1, String(saved.cards));
check('счётчик в сайдбаре', saved.badge === '1', saved.badge);

/* 3. телефон форматируется */
const phoneFmt = await ev(`
  return document.querySelector('.order-line').parentElement.innerText.replace(/\\s+/g,' ');
`);
check('телефон отформатирован', /\+7 \(999\) 123-45-67/.test(phoneFmt), phoneFmt.slice(0, 100));

/* 4. загрузка фото */
const photoTest = await ev(`
  // создаём тестовую картинку и грузим через input
  const canvas = document.createElement('canvas');
  canvas.width = 400; canvas.height = 300;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ff7a1a'; ctx.fillRect(0, 0, 400, 300);
  ctx.fillStyle = '#fff'; ctx.font = '30px sans-serif'; ctx.fillText('НАКЛАДНАЯ', 80, 160);

  const blob = await new Promise(r => canvas.toBlob(r, 'image/png'));
  const file = new File([blob], 'nakladnaya.png', { type: 'image/png' });

  // открываем редактирование заказа
  document.querySelector('[data-oedit]').click();
  await new Promise(r => setTimeout(r, 400));

  const dt = new DataTransfer();
  dt.items.add(file);
  const input = document.querySelector('#photoInput');
  input.files = dt.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));

  await new Promise(r => setTimeout(r, 1200));
  return {
    inForm: document.querySelectorAll('.photo-item').length,
    loaded: document.querySelectorAll('.photo-item img').length
  };
`);
check('фото добавлено в форму', photoTest.inForm === 1, JSON.stringify(photoTest));
check('превью фото загрузилось', photoTest.loaded === 1, String(photoTest.loaded));

await ev(`document.querySelector('[data-osave]').click(); return 1;`);
await sleep(700);
const photoSaved = await ev(`
  const o = window.__kugoo.state.orders[0];
  const dbCount = await window.KugooPhotos.count();
  return {
    photos: o.photos.length,
    inDb: dbCount,
    thumbImg: document.querySelectorAll('.order-thumb img').length,
    countBadge: !!document.querySelector('.photo-count')
  };
`);
check('фото привязано к заказу', photoSaved.photos === 1, String(photoSaved.photos));
check('фото лежит в IndexedDB', photoSaved.inDb >= 1, String(photoSaved.inDb));
check('миниатюра в карточке', photoSaved.thumbImg === 1, String(photoSaved.thumbImg));

/* 5. сжатие фото */
const shrinkTest = await ev(`
  const canvas = document.createElement('canvas');
  canvas.width = 4000; canvas.height = 3000;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#123'; ctx.fillRect(0, 0, 4000, 3000);
  const blob = await new Promise(r => canvas.toBlob(r, 'image/jpeg', 0.95));
  const file = new File([blob], 'big.jpg', { type: 'image/jpeg' });
  const res = await window.KugooPhotos.shrink(file, 1600, 0.82);
  return { w: res.width, h: res.height, origKb: Math.round(blob.size/1024), newKb: Math.round(res.blob.size/1024) };
`);
check('большое фото сжимается до 1600px', shrinkTest.w === 1600, shrinkTest.w + '×' + shrinkTest.h);
check('вес уменьшается', shrinkTest.newKb < shrinkTest.origKb, shrinkTest.origKb + ' KB → ' + shrinkTest.newKb + ' KB');

/* 6. фильтры */
const filterTest = await ev(`
  // добавим второй заказ, выполненный
  const s = window.__kugoo.state;
  s.orders.push({ id: 'o2', date: '2026-11-29', customer: 'Мария', phone: '89005553535',
    address: 'СПб, Невский 1', amount: 3000, note: '', photos: [], done: true, created: Date.now() });
  localStorage.setItem('kugoo.v2', JSON.stringify(s));
  window.__kugoo.render();
  await new Promise(r => setTimeout(r, 300));
  const all = document.querySelectorAll('.order-card').length;
  document.querySelector('[data-ofilter="done"]').click();
  await new Promise(r => setTimeout(r, 300));
  const done = document.querySelectorAll('.order-card').length;
  document.querySelector('[data-ofilter="active"]').click();
  await new Promise(r => setTimeout(r, 300));
  const active = document.querySelectorAll('.order-card').length;
  document.querySelector('[data-ofilter="all"]').click();
  await new Promise(r => setTimeout(r, 300));
  return { all, done, active };
`);
check('фильтр «выполненные»', filterTest.done === 1, JSON.stringify(filterTest));
check('фильтр «в работе»', filterTest.active === 1, JSON.stringify(filterTest));
check('фильтр «все»', filterTest.all === 2, String(filterTest.all));

/* 7. поиск */
const searchTest = await ev(`
  const inp = document.querySelector('#oSearch');
  inp.focus();
  await new Promise(r => setTimeout(r, 100));
  const before = document.activeElement === inp;
  inp.value = 'Мария';
  inp.dispatchEvent(new Event('input', { bubbles: true }));
  await new Promise(r => setTimeout(r, 400));
  const after = document.querySelector('#oSearch');
  return {
    cards: document.querySelectorAll('.order-card').length,
    focusedBefore: before,
    focusedAfter: document.activeElement === after,
    sameNode: inp === after
  };
`);
check('поиск по имени', searchTest.cards === 1, String(searchTest.cards));
check('поле поиска не пересоздаётся', searchTest.sameNode === true);
check('поиск не сбивает фокус', searchTest.focusedAfter === true, JSON.stringify(searchTest));

await ev(`
  const inp = document.querySelector('#oSearch');
  inp.value = ''; inp.dispatchEvent(new Event('input', { bubbles: true }));
  return 1;
`);
await sleep(300);

/* 8. CSV заказов */
await ev(`document.querySelector('[data-act="csv-orders"]').click(); return 1;`);
let csvFiles = [];
for (let i = 0; i < 40; i++) {
  csvFiles = fs.readdirSync(DL).filter(f => f.endsWith('.csv'));
  if (csvFiles.length) break;
  await sleep(250);
}
check('CSV заказов создан', csvFiles.length === 1, csvFiles.join(',') || 'нет файла');
if (csvFiles.length) {
  const raw = fs.readFileSync(path.join(DL, csvFiles[0]), 'utf8');
  check('CSV: BOM', raw.charCodeAt(0) === 0xFEFF);
  check('CSV: заголовки', /Заказчик.*Телефон.*Адрес/.test(raw), raw.split('\n')[0].slice(0, 80));
  check('CSV: данные есть', raw.includes('Иван Петров') && raw.includes('Мария'));
  check('CSV: итог', raw.includes('Всего'));
}

/* 9. печать */
const printTest = await ev(`
  let printed = 0;
  const orig = window.print;
  window.print = () => { printed++; };
  document.querySelector('[data-act="print-orders"]').click();
  await new Promise(r => setTimeout(r, 400));
  const box = document.querySelector('#printReport');
  const out = {
    printed,
    hasTable: box ? box.querySelectorAll('.pr-orders tbody tr').length : 0,
    hasPhone: box ? box.innerText.includes('+7 (999)') : false
  };
  window.print = orig;
  document.body.classList.remove('printing');
  return out;
`);
check('печать заказов вызывается', printTest.printed === 1, String(printTest.printed));
check('в отчёте строки заказов', printTest.hasTable === 2, String(printTest.hasTable));
check('в отчёте телефоны', printTest.hasPhone === true);

/* 10. удаление фото при отмене */
const cancelTest = await ev(`
  const before = await window.KugooPhotos.count();
  document.querySelector('[data-act="add-order"]').click();
  await new Promise(r => setTimeout(r, 400));
  const canvas = document.createElement('canvas');
  canvas.width = 200; canvas.height = 200;
  const ctx = canvas.getContext('2d'); ctx.fillStyle = '#0f0'; ctx.fillRect(0,0,200,200);
  const blob = await new Promise(r => canvas.toBlob(r, 'image/jpeg'));
  const file = new File([blob], 'temp.jpg', { type: 'image/jpeg' });
  const dt = new DataTransfer(); dt.items.add(file);
  const input = document.querySelector('#photoInput');
  input.files = dt.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  await new Promise(r => setTimeout(r, 900));
  const during = await window.KugooPhotos.count();
  document.querySelector('.modal [data-close]').click();
  await new Promise(r => setTimeout(r, 900));
  const after = await window.KugooPhotos.count();
  return { before, during, after };
`);
check('фото загружено в форму', cancelTest.during === cancelTest.before + 1, JSON.stringify(cancelTest));
check('отмена удаляет непривязанное фото', cancelTest.after === cancelTest.before, JSON.stringify(cancelTest));

/* 11. сохранение после перезагрузки */
await send('Page.reload'); await sleep(1600);
const persisted = await ev(`
  document.querySelector('[data-view="orders"]').click();
  await new Promise(r => setTimeout(r, 600));
  return {
    orders: window.__kugoo.state.orders.length,
    cards: document.querySelectorAll('.order-card').length,
    thumbs: document.querySelectorAll('.order-thumb img').length
  };
`);
check('заказы сохраняются', persisted.orders === 2, String(persisted.orders));
check('фото подгружается после перезагрузки', persisted.thumbs >= 1, String(persisted.thumbs));

/* 12. ошибки */
check('нет JS-исключений', errs.filter(e => !/favicon/i.test(e)).length === 0, errs.slice(0, 2).join(' | '));

console.log('\n' + '='.repeat(52));
console.log(fail ? 'ПРОВАЛЕНО: ' + fail + ' из ' + (pass + fail) : 'ВСЕ ' + pass + ' ПРОВЕРОК ПРОЙДЕНЫ');

ws.close(); chrome.kill(); await sleep(300);
try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
try { fs.rmSync(DL, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);

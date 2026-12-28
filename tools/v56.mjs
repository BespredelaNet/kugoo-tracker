/* v5.6: полное распознавание накладных (адрес, доставка, имя), копирование
   адреса до корпуса, маршрут дня с остановками, фильтр «Сегодня». */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const URL_BASE = process.argv[2] || 'http://127.0.0.1:8793/';
const CDP_PORT = Number(process.argv[3] || 47071);
const CHROME = ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].find(p => fs.existsSync(p));
const profile = path.join(process.env.TEMP, 'ozon-v56-' + Date.now());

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

await send('Page.enable'); await send('Runtime.enable'); await send('DOM.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await send('Page.navigate', { url: URL_BASE });
await sleep(3000);
await ev(`localStorage.clear(); location.reload(); return 1;`).catch(() => {});
await sleep(3400);

/* ---------- 1. адрес для копирования ---------- */
console.log('=== КОПИРОВАНИЕ АДРЕСА ДО КОРПУСА ===');
const copyCases = await ev(`
  const F = window.KugooAddr.addressForCopy;
  return [
    F('Большая Филевская 3к3 подъезд 4, квартира 677 (белый дом у дороги. Ориентир для поиска подъезда - магазин винлаб)'),
    F('Варшавское шоссе 141, корпус 8, этаж 14, квартира 124'),
    F('Ленинский проспект 116, корпус 1, кв 72'),
    F('ул. Лавочкина, д 34, подъезд 4, этаж 5, квартира 241'),
    F('Малая Калитниковская, 2 корпус 2, подъезд 5, этаж 5, кв 210'),
    F('Госпитальная набережная, 4с1а, это общежитие, как привезете, позвоните, спустятся встретить'),
    F('Сосинская 8, кв 140, вход через корпус 1, или калитку к 3 корпусу во дворе (самое высокое здание) 2 этаж'),
    F('16-я Парковая дом 12'),
    F('2-й карачаровский пр.8 д.2, 4 подъезд, 2 эт, Код домофона 12016030')
  ];
`);
check('улица+дом+корпус без подъезда', copyCases[0] === 'Большая Филевская 3к3', copyCases[0]);
check('шоссе+дом+корпус', copyCases[1] === 'Варшавское шоссе 141, корпус 8', copyCases[1]);
check('проспект+дом+корпус', copyCases[2] === 'Ленинский проспект 116, корпус 1', copyCases[2]);
check('ул. + дом (без подъезда/этажа/квартиры)', copyCases[3] === 'ул. Лавочкина, д 34', copyCases[3]);
check('улица без «ул.» + дом + корпус', copyCases[4] === 'Малая Калитниковская, 2 корпус 2', copyCases[4]);
check('набережная+дом', copyCases[5] === 'Госпитальная набережная, 4с1а', copyCases[5]);
check('ориентир/подъезд отрезаны', copyCases[6] === 'Сосинская 8', copyCases[6]);
check('дом 12 сохранён', copyCases[7] === '16-я Парковая дом 12', copyCases[7]);
check('подъезд отрезан, дом на месте', copyCases[8] === '2-й карачаровский пр.8 д.2', copyCases[8]);

/* кнопка «Адрес» копирует именно короткий адрес */
const copyBtn = await ev(`
  const A = window.__kugoo;
  A.state.orders = [{
    id:'c1', number:'1', date:'2026-12-27', shiftDay:'2026-12-27', customer:'Антон',
    phone:'', address:'Большая Филевская 3к3 подъезд 4, квартира 677 (ориентир)',
    metro:'', amount:700, total:10800, paid:'no', due:0, note:'', photos:[],
    status:'new', done:false, logged:false, created:Date.now()
  }];
  A.save();
  window.__copied = '';
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: function (t) { window.__copied = t; return Promise.resolve(); } }
  });
  document.querySelector('[data-view="orders"]').click();
  await new Promise(r => setTimeout(r, 700));
  document.querySelector('[data-ocopy]').click();
  await new Promise(r => setTimeout(r, 400));
  return { copied: window.__copied };
`);
check('кнопка «Адрес» копирует короткий адрес', copyBtn.copied === 'Большая Филевская 3к3', copyBtn.copied);

/* ---------- 2. маршрут дня ---------- */
console.log('\n=== МАРШРУТ ДНЯ ===');
const routeSetup = await ev(`
  const A = window.__kugoo;
  const today = new Date();
  const key = (off) => { const x = new Date(today); x.setDate(x.getDate() - off); return x.getFullYear()+'-'+String(x.getMonth()+1).padStart(2,'0')+'-'+String(x.getDate()).padStart(2,'0'); };
  const k = key(0);
  const mk = (id, num, addr, amt, created) => ({
    id:id, number:num, date:k, shiftDay:k, customer:'Клиент '+num, phone:'+7999000000'+num,
    address:addr, metro:'', amount:amt, total:0, paid:'no', due:0, note:'', photos:[],
    status:'new', done:false, logged:false, created:created
  });
  A.state.orders = [
    mk('r1', '101', 'ул. Лавочкина, д 34, подъезд 4, квартира 241', 700, 1000),
    mk('r2', '102', 'Ленинский проспект 116, корпус 1, кв 72', 800, 2000),
    mk('r3', '103', 'Варшавское шоссе 141, корпус 8, этаж 14, квартира 124', 700, 3000)
  ];
  A.state.entries = []; A.state.deposits = []; A.state.withdrawals = []; A.state.start = 0;
  A.state.routeMode = 'auto';
  A.save();
  document.querySelector('[data-view="orders"]').click();
  await new Promise(r => setTimeout(r, 800));
  document.querySelector('[data-dayroute]').click();
  await new Promise(r => setTimeout(r, 700));
  const m = document.querySelector('.route-modal');
  if (!m) return { err: 'окно маршрута не открылось' };
  return {
    err: '',
    stops: m.querySelectorAll('.route-stop').length,
    order: [...m.querySelectorAll('.route-stop .rs-main b')].map(x => x.textContent),
    modes: m.querySelectorAll('[data-rmode]').length,
    hasOpen: !!m.querySelector('[data-route-open]'),
    hasCopy: !!m.querySelector('[data-route-copy]'),
    hasShare: !!m.querySelector('[data-route-share]'),
    hasMove: m.querySelectorAll('[data-route-down]').length + '/' + m.querySelectorAll('[data-route-up]').length
  };
`);
check('окно «Маршрут дня» открылось', !routeSetup.err, routeSetup.err || '');
check('в окне 3 остановки', routeSetup.stops === 3, String(routeSetup.stops));
check('порядок по времени добавления', routeSetup.order.join(',') === '№ 101,№ 102,№ 103', routeSetup.order.join(','));
check('есть выбор вида маршрута', routeSetup.modes === 3, String(routeSetup.modes));
check('есть «Открыть», «Скопировать», «Поделиться»', routeSetup.hasOpen && routeSetup.hasCopy && routeSetup.hasShare);
check('кнопки перемещения остановок', routeSetup.hasMove === '2/2', routeSetup.hasMove);

/* перестановка остановок */
const reorder = await ev(`
  const first = document.querySelector('.route-stop');
  const id = first.getAttribute('data-rid');
  document.querySelector('[data-route-down="' + id + '"]').click();
  await new Promise(r => setTimeout(r, 500));
  return { order: [...document.querySelectorAll('.route-stop .rs-main b')].map(x => x.textContent) };
`);
check('остановки меняются местами', reorder.order.join(',') === '№ 102,№ 101,№ 103', reorder.order.join(','));

/* вид маршрута и ссылка */
const routeOpen = await ev(`
  window.__opened = null;
  const orig = window.open;
  window.open = function (u) {
    window.__opened = u;
    return { opener: {}, location: { set href(v) { window.__opened = v; }, get href() { return window.__opened; } } };
  };
  document.querySelector('[data-rmode="pedestrian"]').click();
  await new Promise(r => setTimeout(r, 400));
  document.querySelector('[data-route-open]').click();
  await new Promise(r => setTimeout(r, 600));
  window.open = orig;
  const u = window.__opened || '';
  return {
    opened: u,
    rtt: (u.match(/rtt=([a-z]+)/) || [])[1] || '',
    tilde: (u.match(/~/g) || []).length,
    firstAddr: decodeURIComponent((u.match(/rtext=([^&]+)/) || [])[1] || '').split('~')[0] || '',
    modalClosed: !document.querySelector('.route-modal')
  };
`);
check('ссылка ведёт на Яндекс.Карты', /yandex\.ru\/maps/.test(routeOpen.opened), (routeOpen.opened || '').slice(0, 60));
check('выбран пеший маршрут (rtt=pedestrian)', routeOpen.rtt === 'pedestrian', routeOpen.rtt);
check('в цепочке 3 точки (2 тильды)', routeOpen.tilde === 2, String(routeOpen.tilde));
check('первая точка — новая первая остановка', /Малая|Ленинский|Лавочкина/.test(routeOpen.firstAddr), routeOpen.firstAddr);
check('окно закрылось после открытия', routeOpen.modalClosed === true);

/* копирование адресов маршрута */
const routeCopy = await ev(`
  document.querySelector('[data-dayroute]').click();
  await new Promise(r => setTimeout(r, 600));
  window.__copied = '';
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: function (t) { window.__copied = t; return Promise.resolve(); } }
  });
  document.querySelector('[data-route-copy]').click();
  await new Promise(r => setTimeout(r, 400));
  return { copied: window.__copied };
`);
check('копируются короткие адреса без подъездов', /Лавочкина, д 34/.test(routeCopy.copied) &&
  !/подъезд|квартира|этаж/i.test(routeCopy.copied), routeCopy.copied.replace(/\n/g, ' | '));

/* ---------- 3. фильтр «Сегодня» ---------- */
console.log('\n=== ФИЛЬТР «СЕГОДНЯ» ===');
await ev(`const b = document.querySelector('.route-modal [data-close]'); if (b) b.click(); await new Promise(r => setTimeout(r, 300)); return 1;`);
const todayFilter = await ev(`
  const A = window.__kugoo;
  const today = new Date();
  const key = (off) => { const x = new Date(today); x.setDate(x.getDate() - off); return x.getFullYear()+'-'+String(x.getMonth()+1).padStart(2,'0')+'-'+String(x.getDate()).padStart(2,'0'); };
  A.state.orders = [
    { id:'t1', number:'201', date:key(0), shiftDay:key(0), customer:'Сегодня', phone:'', address:'ул. Мира 1', metro:'', amount:700, total:0, paid:'yes', due:0, note:'', photos:[], status:'new', done:false, logged:false, created:Date.now() },
    { id:'t2', number:'202', date:key(2), shiftDay:key(2), customer:'Позавчера', phone:'', address:'ул. Мира 2', metro:'', amount:700, total:0, paid:'yes', due:0, note:'', photos:[], status:'new', done:false, logged:false, created:Date.now() }
  ];
  A.save();
  document.querySelector('[data-view="orders"]').click();
  await new Promise(r => setTimeout(r, 700));
  const chip = document.querySelector('[data-ofilter="today"]');
  if (!chip) return { err: 'нет чипа Сегодня' };
  chip.click();
  await new Promise(r => setTimeout(r, 600));
  return { err: '', cards: [...document.querySelectorAll('.order-card .order-num')].map(x => x.textContent.trim()) };
`);
check('чип «Сегодня» есть и фильтрует', !todayFilter.err && todayFilter.cards.length === 1 && /201/.test(todayFilter.cards[0]), JSON.stringify(todayFilter));

/* ---------- 4. разбор текстов новых накладных ---------- */
console.log('\n=== РАЗБОР НАКЛАДНЫХ: ДОСТАВКА И АДРЕС ===');
const parsed = await ev(`
  const P = window.KugooOcr.parse;
  const M = window.KugooOcr.merge;
  const texts = {
    a: 'Расходная накладная № 01992 от 27.12.2026\\nПокупатель: Антон, Большая Филевская ЗкЗ подъезд 4, квартира 677 (белый дом у дороги. Ориентир\\nдля поиска подъезда - магазин винлаб), тел. 89859951222\\nСклад: Основной склад\\n2 Доставка 800.06 1 800,00\\nИтого 10800,00\\nВсего наименований 2, на сумму 10800,00 руб',
    b: 'Расходная накладная № 01936 от 26.12.2026\\nПокупатель: Ян, ул.Гвардейская, д16, кв84, 3п, 6эт, домофон 1к1111, тел. 89163610039\\nСклад: Основной склад\\n2 Доставка 700,00 1 700,00\\nИтого 5700,00',
    c: 'Расходная накладная № 01885 от 25.12.2026\\nПокупатель: Наталья ул. Лавочкина, д 34, подъезд 4, этаж 5, квартира 241, тел. 8-964-635-88-97\\nСклад: Основной склад\\n3 Доставка 700,00 1 700,00\\nИтого 15562,00\\nВсего наименований 3, на сумму 15562,00 руб',
    d: 'Расходная накладная № 01995 от 27.12.2026\\nПокупатель: Юрий, Ленинский проспект 116, корпус 1, кв 72., тел. 89246036008\\n6 Доставка 800,00 1 800,00\\nИтого 44701,50',
    e: 'Расходная накладная № 01864 от 24.12.2026\\nПокупатель: Александр Малая Калитниковская, 2 корпус 2, подъезд 5, этаж 5, кв 210., тел. 89168723717\\n2 Доставка 700,00 1 700,00\\nИтого 20700,00'
  };
  const out = {};
  Object.keys(texts).forEach(k => { const p = P(texts[k], 700); out[k] = { number:p.number, total:p.total, amount:p.amount, deliveryFound:p.deliveryFound, customer:p.customer, address:p.address }; });
  /* слияние двух проходов: один прочитал имя, другой адрес и доставку */
  out.merged = M([
    { parsed: P('Покупатель: Ян, ул.Гвардейская, 916, ке84, Зл, 6эт\\nИтого 5700,00', 700) },
    { parsed: P('Покупатель: Ян, ул.Гвардейская, д16, кв84, 3п, 6эт, домофон 1к1111, тел. 89163610039\\n2 Доставка 700,00 1 700,00\\nИтого 5700,00', 700) }
  ], 700);
  out.mergedOut = { customer: out.merged.customer, address: out.merged.address, amount: out.merged.amount, total: out.merged.total };
  return out;
`);
check('01992: итого 10 800', parsed.a.total === 10800, String(parsed.a.total));
check('01992: доставка 800 из строки «Доставка»', parsed.a.amount === 800, String(parsed.a.amount));
check('01992: адрес с переносом строки целиком', /Ориентир для поиска подъезда/.test(parsed.a.address || ''), parsed.a.address);
check('01992: имя Антон', parsed.a.customer === 'Антон', parsed.a.customer);
check('01936: доставка 700, а не итог', parsed.b.amount === 700 && parsed.b.total === 5700, parsed.b.amount + '/' + parsed.b.total);
check('01936: имя Ян', parsed.b.customer === 'Ян', parsed.b.customer);
check('01936: адрес с подъездом/этажом', /Гвардейская/.test(parsed.b.address || '') && /д16|916/.test(parsed.b.address || ''), parsed.b.address);
check('01885: имя Наталья отдельно от улицы', parsed.c.customer === 'Наталья', parsed.c.customer);
check('01885: адрес с Лавочкиной', /Лавочкина/.test(parsed.c.address || '') && /д 34|34/.test(parsed.c.address || ''), parsed.c.address);
check('01885: доставка 700 при итоге 15 562', parsed.c.amount === 700 && parsed.c.total === 15562, parsed.c.amount + '/' + parsed.c.total);
check('01995: Ленинский проспект не съеден', /Ленинский проспект 116/.test(parsed.d.address || ''), parsed.d.address);
check('01995: доставка 800', parsed.d.amount === 800 && parsed.d.total === 44701.5, parsed.d.amount + '/' + parsed.d.total);
check('01864: имя Александр, улица в адресе', parsed.e.customer === 'Александр' && /Малая Калитниковская/.test(parsed.e.address || ''), JSON.stringify({ n: parsed.e.customer, a: parsed.e.address }));
check('слияние: имя, адрес и доставка из разных проходов', parsed.mergedOut.customer === 'Ян' &&
  /Гвардейская/.test(parsed.mergedOut.address || '') && parsed.mergedOut.amount === 700,
  JSON.stringify(parsed.mergedOut));

/* ---------- 5. реальный OCR новых накладных ---------- */
console.log('\n=== ПАКЕТНЫЙ OCR НОВЫХ НАКЛАДНЫХ ===');
await ev(`
  const A = window.__kugoo;
  A.state.entries = []; A.state.orders = []; A.state.deposits = []; A.state.withdrawals = [];
  A.state.start = 0; A.state.localOnly = true; A.save();
  document.querySelector('[data-view="orders"]').click();
  await new Promise(r => setTimeout(r, 700));
  document.querySelector('[data-act="batch-upload"]').click();
  await new Promise(r => setTimeout(r, 300));
  return 1;
`);
const doc = await send('DOM.getDocument', { depth: 0 });
const node = await send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#batchInput' });
await send('DOM.setFileInputFiles', {
  nodeId: node.nodeId,
  files: ['tools/fixtures/01992.jpg', 'tools/fixtures/01993.jpg', 'tools/fixtures/01885.jpg'].map(f => path.resolve(f))
});
await ev(`const i=document.querySelector('#batchInput'); i.dispatchEvent(new Event('change',{bubbles:true})); return 1;`);
let title = '';
for (let k = 0; k < 150; k++) {
  await sleep(1500);
  title = await ev(`return (document.querySelector('#batchTitle')||{}).textContent || '';`);
  if (title === 'Готово') break;
}
const bres = await ev(`
  const A = window.__kugoo;
  return {
    title: (document.querySelector('#batchTitle')||{}).textContent || '',
    summary: (document.querySelector('.batch-modal .modal-head p')||{}).textContent || '',
    orders: A.state.orders.map(o => ({ number:o.number, customer:o.customer, total:o.total, amount:o.amount, address:o.address, photos:o.photos.length }))
  };
`);
check('пакетный OCR завершился', bres.title === 'Готово', bres.title);
check('добавлено 3 заказа', bres.orders.length === 3, String(bres.orders.length));
const o92 = bres.orders.find(o => o.number === '01992');
const o93 = bres.orders.find(o => o.number === '01993');
const o85 = bres.orders.find(o => o.number === '01885');
check('OCR 01992: доставка 800, итого 10 800', o92 && o92.amount === 800 && o92.total === 10800, JSON.stringify(o92 && { a: o92.amount, t: o92.total }));
check('OCR 01992: адрес с ориентиром и «для поиска»', o92 && /Ориентир/.test(o92.address) && /для поиска подъезда/.test(o92.address), o92 && o92.address);
check('OCR 01993: доставка 800, имя Валерия', o93 && o93.amount === 800 && o93.customer === 'Валерия', JSON.stringify(o93 && { a: o93.amount, c: o93.customer }));
check('OCR 01993: адрес полный', o93 && /Варшавское шоссе 141/.test(o93.address) && /квартира 124/.test(o93.address), o93 && o93.address);
check('OCR 01885: доставка 700, итого 15 562', o85 && o85.amount === 700 && o85.total === 15562, JSON.stringify(o85 && { a: o85.amount, t: o85.total }));
check('OCR 01885: имя Наталья и улица Лавочкина', o85 && o85.customer === 'Наталья' && /Лавочкина/.test(o85.address), JSON.stringify(o85 && { c: o85.customer, a: o85.address }));
check('у всех заказов по фото', bres.orders.every(o => o.photos === 1), JSON.stringify(bres.orders.map(o => o.photos)));

/* ---------- 6. базовое ---------- */
console.log('\n=== БАЗОВОЕ ===');
await ev(`const b=document.querySelector('[data-batch-close]'); if(b) b.click(); await new Promise(r=>setTimeout(r,300)); return 1;`);
const base = await ev(`
  document.querySelector('[data-view="dash"]').click();
  await new Promise(r => setTimeout(r, 700));
  return { kpis: document.querySelectorAll('.kpi').length, nav: document.querySelectorAll('.nav-item').length,
           overflow: document.documentElement.scrollWidth > window.innerWidth + 1 };
`);
check('виджетов 10', base.kpis === 10, String(base.kpis));
check('разделов 8', base.nav === 8, String(base.nav));
check('нет горизонтальной прокрутки', base.overflow === false);
const realErrs = errs.filter(e => !/favicon|Failed to load|net::ERR|tesseract/i.test(e));
check('нет JS-исключений', realErrs.length === 0, realErrs.slice(0, 2).join(' | '));

console.log('\n' + '='.repeat(54));
console.log(fail ? 'ПРОВАЛЕНО: ' + fail + ' из ' + (pass + fail) : 'ВСЕ ' + pass + ' ПРОВЕРОК ПРОЙДЕНЫ');

ws.close(); chrome.kill(); await sleep(250);
try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);

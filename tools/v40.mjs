/* ============================================================
   v4.0 — проверка исправлений и нового дизайна
   ============================================================ */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const URL_BASE = process.argv[2] || 'http://127.0.0.1:8793/';
const CDP_PORT = Number(process.argv[3] || 22001);
const CHROME = ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].find(p => fs.existsSync(p));
const profile = path.join(process.env.TEMP, 'kugoo-v40-' + Date.now());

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
if (!wsUrl) { console.error('браузер не запустился'); process.exit(2); }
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
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await send('Page.navigate', { url: URL_BASE });
await sleep(3400);
await ev(`localStorage.clear(); return 1;`);
await send('Page.reload');
await sleep(3400);

/* ---------- 1. addr.js загружен и работает ---------- */
console.log('=== РАЗБОР АДРЕСА ===');
const addrApi = await ev(`return {
  loaded: typeof window.KugooAddr,
  split: typeof (window.KugooAddr || {}).splitBuyer,
  appSplit: typeof window.__kugoo.splitBuyer,
  appClean: typeof window.__kugoo.cleanAddress
};`);
check('addr.js загружен', addrApi.loaded === 'object', addrApi.loaded);
check('splitBuyer доступен', addrApi.split === 'function');
check('app использует общий разбор', addrApi.appSplit === 'function');

const addrCases = await ev(`
  const A = window.__kugoo;
  const cases = [
    ['Покупатель: Сабина, 1 Красногвардейский проезд 22с1, 366 кв, тел. 89375263726',
     'Сабина', '1 Красногвардейский проезд 22с1, 366 кв', '+79375263726'],
    ['Покупатель: Сергей, г.Москва, ул. Ленина, д. 5, корп. 2, стр. 1, подъезд 3, этаж 4, домофон 123, кв. 5, тел. 8 (999) 123-45-67',
     'Сергей', 'г.Москва, ул. Ленина, д. 5, корп. 2, стр. 1, подъезд 3, этаж 4, домофон 123, кв. 5', '+79991234567'],
    ['Покупатель: Анна-Мария, Город Москва, Тверская улица, 8, 8-900-555-35-35',
     'Анна-Мария', 'Город Москва, Тверская улица, 8', '+79005553535'],
    ['Покупатель: Мамед-оглы, г москва, аллея Строителей, д. 7Б, офис 12',
     'Мамед-оглы', 'г москва, аллея Строителей, д. 7Б, офис 12', ''],
    ['Покупатель: Сира-Нул, Московская область, г. Химки, ул. Мира, д. 3',
     'Сира-Нул', 'Московская область, г. Химки, ул. Мира, д. 3', ''],
    ['Покупатель: Валерия, Санкт-Петербург, Невский проспект, 28, кв. 14',
     'Валерия', 'Санкт-Петербург, Невский проспект, 28, кв. 14', ''],
    ['Покупатель: Владимир, Березовая аллея 19/2, , квартира 246, тел. 89050118024',
     'Владимир', 'Березовая аллея 19/2, квартира 246', '+79050118024'],
    ['Покупатель: Андрей, ул. красного маяка 16Б, 2 подъезд, 17 этаж, квартира 126, домофон 73к1364, тел. +79299904408',
     'Андрей', 'ул. красного маяка 16Б, 2 подъезд, 17 этаж, квартира 126, домофон 73к1364', '+79299904408']
  ];
  return cases.map(c => {
    const r = A.splitBuyer(c[0]);
    return { input: c[0].slice(0, 40), name: r.name, address: r.address, phone: r.phone,
      okName: r.name === c[1], okAddr: r.address === c[2], okPhone: r.phone === c[3] };
  });
`);
addrCases.forEach((c, i) => {
  check('адрес #' + (i + 1) + ': имя', c.okName, '"' + c.name + '" ожидалось "' + (i === 0 ? 'Сабина' : '') + '"');
  check('адрес #' + (i + 1) + ': адрес целиком', c.okAddr, '"' + c.address + '"');
  check('адрес #' + (i + 1) + ': телефон', c.okPhone, '"' + c.phone + '"');
});

/* OCR-путь тоже отдаёт полный адрес */
const ocrAddr = await ev(`
  const text = [
    'Расходная накладная № 01539 от 03.12.2026',
    'Поставщик: ИП Винокурова Е. С.',
    'Покупатель: Роман, г.Москва, проспект Вернадского 56, 2й подъезд, 6й этаж, квартира 56, тел. 89263312259',
    'Склад: Основной склад',
    'Итого 19070,00'
  ].join('\\n');
  const p = window.KugooOcr.parse(text, 700);
  return { customer: p.customer, address: p.address, phone: p.phone };
`);
check('OCR: имя', /Роман/.test(ocrAddr.customer || ''), ocrAddr.customer);
check('OCR: город в адресе', /г\.Москва/.test(ocrAddr.address || ''), ocrAddr.address);
check('OCR: проспект в адресе', /Вернадского/.test(ocrAddr.address || ''));
check('OCR: подъезд в адресе', /подъезд/i.test(ocrAddr.address || ''));
check('OCR: этаж в адресе', /этаж/i.test(ocrAddr.address || ''));
check('OCR: квартира в адресе', /квартира/i.test(ocrAddr.address || ''));
check('OCR: телефон', ocrAddr.phone === '+79263312259', ocrAddr.phone);

/* ---------- 2. копейки ---------- */
console.log('\n=== КОПЕЙКИ ===');
const cents = await ev(`
  const A = window.__kugoo;
  const s = A.state;
  s.orders = [{
    id:'c1', number:'C1', date:'2026-12-07', customer:'Копейкин', phone:'',
    address:'Москва, Арбат 1', metro:'', amount:1834.09, total:1834.09,
    paid:'partial', due:1834.09, note:'', photos:[], status:'new', done:false, logged:false, created:Date.now()
  }];
  s.entries = []; s.withdrawals = []; s.goal = 100000; s.start = 0;
  A.save(); A.render();
  await new Promise(r => setTimeout(r, 500));
  const st = A.stats();
  return {
    debt: A.totalDebt(),
    orderDebt: A.orderDebt(s.orders[0]),
    sum: A.orderSum(s.orders[0]),
    saved: st.saved,
    chip: (document.querySelector('.pay-chip') || {}).textContent || '',
    debtPill: (document.querySelector('.pill.red') || {}).textContent || ''
  };
`);
check('долг с копейками сохраняется', Math.abs(cents.debt - 1834.09) < 0.01, String(cents.debt));
check('orderDebt с копейками', Math.abs(cents.orderDebt - 1834.09) < 0.01, String(cents.orderDebt));
check('orderSum с копейками', Math.abs(cents.sum - 1834.09) < 0.01, String(cents.sum));

const moneyFmt = await ev(`
  const A = window.__kugoo;
  return {
    c1: (function(){ return A.money ? A.money(1834.09) : null; })()
  };
`);
/* money не экспортирован — проверим через интерфейс */
const uiCents = await ev(`
  const A = window.__kugoo;
  A.render();
  await new Promise(r => setTimeout(r, 400));
  document.querySelector('[data-view="dash"]').click();
  await new Promise(r => setTimeout(r, 600));
  const text = document.body.innerText;
  return {
    hasCents: /1\\s?834,09/.test(text),
    sample: (text.match(/1\\s?834[^\\n]{0,12}/) || [])[0] || ''
  };
`);
check('в интерфейсе видны копейки', uiCents.hasCents === true, uiCents.sample);

/* сохранение суммы с копейками через форму */
const centsSave = await ev(`
  const A = window.__kugoo;
  A.state.orders = [];
  A.save(); A.render();
  document.querySelector('[data-view="orders"]').click();
  await new Promise(r => setTimeout(r, 600));
  document.querySelector('[data-act="add"]').click();
  await new Promise(r => setTimeout(r, 700));
  const set = (id, v) => { const e = document.querySelector(id); if (e) { e.value = v; e.dispatchEvent(new Event('input', {bubbles:true})); } };
  set('#oCustomer', 'Тест');
  set('#oAddress', 'Москва, Арбат 1');
  set('#oTotal', '1834,09');
  set('#oAmount', '700');
  document.querySelector('[data-osave]').click();
  await new Promise(r => setTimeout(r, 800));
  const o = A.state.orders[0];
  return { total: o ? o.total : null, amount: o ? o.amount : null };
`);
check('форма принимает «1834,09»', centsSave.total && Math.abs(centsSave.total - 1834.09) < 0.01, String(centsSave.total));

/* ---------- 3. закрыть заказ = оплачен ---------- */
console.log('\n=== ЗАКРЫТИЕ ЗАКАЗА ===');
const closePay = await ev(`
  const A = window.__kugoo;
  const s = A.state;
  s.entries = [];
  s.orders = [
    { id:'z1', number:'Z1', date:'2026-12-07', customer:'Неоплачен', phone:'', address:'Москва, Арбат 1',
      metro:'', amount:700, total:5000, paid:'no', due:0, note:'', photos:[],
      status:'new', done:false, logged:false, created:Date.now() },
    { id:'z2', number:'Z2', date:'2026-12-07', customer:'Частично', phone:'', address:'Москва, Арбат 2',
      metro:'', amount:700, total:8000, paid:'partial', due:3000, note:'', photos:[],
      status:'new', done:false, logged:false, created:Date.now() }
  ];
  A.save();
  const before = A.totalDebt();
  A.setOrderStatus('z1', 'done');
  await new Promise(r => setTimeout(r, 400));
  const afterFirst = A.totalDebt();
  A.setOrderStatus('z2', 'done');
  await new Promise(r => setTimeout(r, 400));
  const afterAll = A.totalDebt();
  return {
    before, afterFirst, afterAll,
    paid: s.orders.map(o => o.paid),
    due: s.orders.map(o => o.due),
    statuses: s.orders.map(o => o.status)
  };
`);
check('до закрытия долг 8 000', closePay.before === 8000, String(closePay.before));
check('закрыли неоплаченный → долг 3 000', closePay.afterFirst === 3000, String(closePay.afterFirst));
check('закрыли частичный → долг 0', closePay.afterAll === 0, String(closePay.afterAll));
check('оба стали оплачены', closePay.paid.every(p => p === 'yes'), closePay.paid.join(','));
check('остатки обнулились', closePay.due.every(d => d === 0), closePay.due.join(','));

/* кнопка в карточке */
const closeBtn = await ev(`
  const A = window.__kugoo;
  A.state.orders = [
    { id:'z3', number:'Z3', date:'2026-12-07', customer:'Кнопка', phone:'', address:'Москва, Арбат 3',
      metro:'', amount:700, total:4000, paid:'partial', due:2500, note:'', photos:[],
      status:'new', done:false, logged:false, created:Date.now() }
  ];
  A.save(); A.render();
  document.querySelector('[data-view="orders"]').click();
  await new Promise(r => setTimeout(r, 800));
  const btn = document.querySelector('[data-ostatus="done"][data-id="z3"]');
  const exists = !!btn;
  if (btn) btn.click();
  await new Promise(r => setTimeout(r, 700));
  const o = A.state.orders[0];
  return { exists, paid: o.paid, due: o.due, status: o.status, debt: A.totalDebt() };
`);
check('кнопка «Закрыть заказ» есть', closeBtn.exists === true);
check('кнопка ставит «оплачен»', closeBtn.paid === 'yes', closeBtn.paid);
check('кнопка обнуляет остаток', closeBtn.due === 0, String(closeBtn.due));
check('долг обнулился', closeBtn.debt === 0, String(closeBtn.debt));

/* ---------- 4. маршрут дня ---------- */
console.log('\n=== МАРШРУТ ДНЯ ===');
const route = await ev(`
  const A = window.__kugoo;
  A.state.orders = [
    { id:'r1', number:'R1', date:'2026-12-07', customer:'Первый', phone:'', address:'Москва, ул. Арбат, д. 1',
      metro:'', amount:700, total:0, paid:'yes', due:0, note:'', photos:[],
      status:'new', done:false, logged:false, created:Date.now() },
    { id:'r2', number:'R2', date:'2026-12-07', customer:'Второй', phone:'', address:'Москва, ул. Тверская, д. 2',
      metro:'', amount:700, total:0, paid:'yes', due:0, note:'', photos:[],
      status:'new', done:false, logged:false, created:Date.now() },
    { id:'r3', number:'R3', date:'2026-12-07', customer:'Третий', phone:'', address:'Москва, ул. Мира, д. 3',
      metro:'', amount:700, total:0, paid:'yes', due:0, note:'', photos:[],
      status:'new', done:false, logged:false, created:Date.now() }
  ];
  A.save(); A.render();
  document.querySelector('[data-view="orders"]').click();
  await new Promise(r => setTimeout(r, 800));

  const bar = document.querySelector('.route-bar');
  const btn = document.querySelector('[data-dayroute]');
  const pts = A.dayRoutePoints();

  /* без геолокации маршрут всё равно должен строиться */
  const urlNoPos = A.dayRouteUrl(pts, null);
  const urlWithPos = A.dayRouteUrl(pts, { lat: 55.75, lon: 37.61 });

  return {
    hasBar: !!bar,
    hasBtn: !!btn,
    btnText: btn ? btn.textContent.trim() : '',
    points: pts.length,
    urlNoPos,
    urlWithPos,
    urlNoPosHasChain: (urlNoPos.match(/~/g) || []).length,
    urlWithPosHasChain: (urlWithPos.match(/~/g) || []).length
  };
`);
check('плашка «Маршрут дня» есть', route.hasBar === true);
check('кнопка «Построить» есть', route.hasBtn === true, route.btnText);
check('в маршруте 3 адреса', route.points === 3, String(route.points));
check('без геолокации маршрут строится (цепочка)', route.urlNoPosHasChain >= 2, 'тильд: ' + route.urlNoPosHasChain);
check('с геолокацией цепочка длиннее', route.urlWithPosHasChain === 3, 'тильд: ' + route.urlWithPosHasChain);
check('в ссылке есть rtext', /rtext=/.test(route.urlNoPos || ''), (route.urlNoPos || '').slice(0, 60));
check('в ссылке есть адреса', /%D0%9C%D0%BE%D1%81%D0%BA%D0%B2%D0%B0|Москва/.test(decodeURIComponent(route.urlNoPos || '')));

/* клик по кнопке открывает окно маршрута, оттуда — Яндекс.Карты */
const routeModal = await ev(`
  document.querySelector('[data-dayroute]').click();
  await new Promise(r => setTimeout(r, 700));
  const m = document.querySelector('.route-modal');
  return {
    open: !!m,
    stops: m ? m.querySelectorAll('.route-stop').length : 0,
    modes: m ? m.querySelectorAll('[data-rmode]').length : 0,
    hasOpen: !!(m && m.querySelector('[data-route-open]')),
    hasCopy: !!(m && m.querySelector('[data-route-copy]')),
    first: m && m.querySelector('.route-stop .rs-main b') ? m.querySelector('.route-stop .rs-main b').textContent : ''
  };
`);
check('кнопка открывает окно маршрута', routeModal.open === true);
check('в окне все остановки', routeModal.stops === 3, String(routeModal.stops));
check('есть выбор вида маршрута', routeModal.modes === 3, String(routeModal.modes));
check('есть кнопка «Открыть в Яндекс.Картах»', routeModal.hasOpen === true);
check('есть кнопка копирования адресов', routeModal.hasCopy === true);

const routeClick = await ev(`
  window.__opened = null;
  const orig = window.open;
  window.open = function (u) {
    window.__opened = u;
    return { opener: {}, location: { set href(v) { window.__opened = v; }, get href() { return window.__opened; } } };
  };
  window.__kugoo.setPos(55.75, 37.61);
  document.querySelector('[data-route-open]').click();
  await new Promise(r => setTimeout(r, 900));
  window.open = orig;
  return { opened: window.__opened };
`);
check('кнопка открывает маршрут', /yandex\.ru\/maps/.test(routeClick.opened || ''), (routeClick.opened || '').slice(0, 70));
check('открывается именно маршрут', /rtext=/.test(routeClick.opened || ''));
check('маршрут на машине (rtt=auto)', /rtt=auto/.test(routeClick.opened || ''), (routeClick.opened || '').slice(0, 80));

/* маршрут на заказе */
const orderRoute = await ev(`
  const A = window.__kugoo;
  document.querySelector('[data-view="orders"]').click();
  await new Promise(r => setTimeout(r, 700));
  const link = document.querySelector('[data-route]');
  return {
    hasLink: !!link,
    href: link ? link.getAttribute('href') : '',
    hasTwoPoints: link ? (link.getAttribute('href').match(/~/g) || []).length >= 1 : false
  };
`);
check('у заказа есть «Маршрут»', orderRoute.hasLink === true);
check('ссылка маршрута с двумя точками', orderRoute.hasTwoPoints === true, (orderRoute.href || '').slice(0, 60));

/* ---------- 5. новый дизайн и бренд ---------- */
console.log('\n=== ДИЗАЙН И БРЕНД ===');
const brand = await ev(`
  const cs = (s, p) => { const el = document.querySelector(s); return el ? getComputedStyle(el)[p] : null; };
  /* обе темы: тёмная и светлая */
  const read = () => ({
    accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(),
    accent2: getComputedStyle(document.documentElement).getPropertyValue('--accent-2').trim()
  });
  document.documentElement.dataset.theme = 'dark';
  const dark = read();
  document.documentElement.dataset.theme = 'light';
  const light = read();
  document.documentElement.dataset.theme = 'dark';

  return {
    title: document.title,
    brandName: (document.querySelector('.brand-text b') || {}).textContent,
    brandSub: (document.querySelector('.brand-text i') || {}).textContent,
    foot: (document.querySelector('.foot') || {}).textContent,
    ver: (document.querySelector('.ver') || {}).textContent,
    bodyBg: cs('body', 'backgroundColor'),
    dark, light,
    cardRadius: cs('.card', 'borderRadius'),
    heroRadius: cs('.hero', 'borderRadius'),
    navItems: document.querySelectorAll('.nav-item').length,
    logoPath: !!document.querySelector('#i-logo path')
  };
`);
check('название приложения «OZON»', /OZON/.test(brand.title), brand.title);
check('в сайдбаре «OZON»', brand.brandName === 'OZON', brand.brandName);
check('подпись сайдбара', /смены и заказы/.test(brand.brandSub || ''), brand.brandSub);
check('в футере «OZON»', /OZON/.test(brand.foot || ''), (brand.foot || '').trim());
check('версия на месте', /^v\d+\.\d/.test(brand.ver || ''), brand.ver);
check('тёмный акцент — зелёный', /^#34d399$/i.test(brand.dark.accent), brand.dark.accent);
check('тёмный второй акцент светлее', /^#6ee7b7$/i.test(brand.dark.accent2), brand.dark.accent2);
check('светлый акцент — зелёный', /^#0b8a56$/i.test(brand.light.accent), brand.light.accent);
check('сайдбар на 8 разделов', brand.navItems === 8, String(brand.navItems));
check('логотип OZON на месте', brand.logoPath === true);
check('у карточек скругление', parseFloat(brand.cardRadius) >= 14, brand.cardRadius);

/* обе темы работают */
const themes = await ev(`
  const set = (t) => { document.documentElement.dataset.theme = t; };
  const cs = (s, p) => getComputedStyle(document.querySelector(s))[p];
  set('light');
  await new Promise(r => setTimeout(r, 200));
  const light = { bg: cs('body', 'backgroundColor'), tx: cs('body', 'color'), card: cs('.card', 'backgroundColor') };
  set('dark');
  await new Promise(r => setTimeout(r, 200));
  const dark = { bg: cs('body', 'backgroundColor'), tx: cs('body', 'color'), card: cs('.card', 'backgroundColor') };
  return { light, dark };
`);
check('светлая тема отличается', themes.light.bg !== themes.dark.bg, themes.light.bg + ' / ' + themes.dark.bg);
check('текст в светлой теме тёмный', /rgb\((1?\d|2\d),/.test(themes.light.tx || ''), themes.light.tx);

/* ---------- 6. ошибки ---------- */
const realErrs = errs.filter(e => !/favicon|Failed to load resource|net::ERR|nominatim|photon/i.test(e));
check('нет JS-исключений', realErrs.length === 0, realErrs.slice(0, 2).join(' | '));

console.log('\n' + '='.repeat(54));
console.log(fail ? 'ПРОВАЛЕНО: ' + fail + ' из ' + (pass + fail) : 'ВСЕ ' + pass + ' ПРОВЕРОК ПРОЙДЕНЫ');

ws.close(); chrome.kill(); await sleep(300);
try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);

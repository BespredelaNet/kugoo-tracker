/* ============================================================
   v3.5 — маршрут от моего местоположения и чистый адрес для карт
   ============================================================ */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const URL_BASE = process.argv[2] || 'http://127.0.0.1:8765/';
const CDP_PORT = Number(process.argv[3] || 19601);
const CHROME = ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].find(p => fs.existsSync(p));
const profile = path.join(process.env.TEMP, 'kugoo-v35-' + Date.now());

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

/* ---------- 1. адрес для карты ---------- */
console.log('=== АДРЕС ДЛЯ КАРТЫ ===');
const mapCases = await ev(`
  const M = window.__kugoo.mapAddress;
  return {
    real: M('1 Красногвардейский проезд 22с1, 366 кв Этаж 46.'),
    real2: M('1 Красногвардейский проезд 22с1, 366 кв'),
    corp: M('Москва, ул. Ленина, д. 5, корпус 2, строение 1, кв. 12, этаж 3, подъезд 2'),
    corpusNo: M('Москва, Профсоюзная 12, корп. 3'),
    build: M('Москва, Ленинградский проспект 74, стр. 2'),
    office: M('Москва, Арбат 12, офис 5, помещение 3'),
    paren: M('Москва, ул. Мира 12 (м. Сухаревская), кв 5'),
    plain: M('Москва, Арбат 12'),
    empty: M('')
  };
`);
check('убирает «366 кв»', !/366/.test(mapCases.real2), mapCases.real2);
check('убирает этаж', !/этаж/i.test(mapCases.real), mapCases.real);
check('сохраняет улицу и дом', /Красногвардейский проезд 22с1/.test(mapCases.real), mapCases.real);
check('сохраняет корпус и строение', /корпус 2/.test(mapCases.corp) && /строение 1/.test(mapCases.corp), mapCases.corp);
check('убирает кв/этаж/подъезд',
  !/(?:^|[\s,])кв\.?\s*\d/i.test(mapCases.corp) &&
  !/этаж/i.test(mapCases.corp) &&
  !/подъезд/i.test(mapCases.corp), mapCases.corp);
check('сохраняет «корп. 3»', /корп\.?\s*3/.test(mapCases.corpusNo), mapCases.corpusNo);
check('сохраняет «стр. 2»', /стр\.?\s*2/.test(mapCases.build), mapCases.build);
check('убирает офис и помещение', !/офис|помещение/i.test(mapCases.office), mapCases.office);
check('убирает скобки с метро', !/Сухаревская|\(/.test(mapCases.paren), mapCases.paren);
check('простой адрес не тронут', /Арбат 12/.test(mapCases.plain), mapCases.plain);
check('пустой адрес — пусто', mapCases.empty === '', '"' + mapCases.empty + '"');

/* ---------- 1б. реальный адрес с подъездом и этажом перед словом ---------- */
console.log('\n=== АДРЕС С ПОДЪЕЗДОМ И ЭТАЖОМ ===');
const realAddr = await ev(`
  const M = window.__kugoo.mapAddress;
  return {
    user: M('ул дубнинская д 44к2 1 подъезд 13 этаж кв 85'),
    userRu: M('ул. Дубнинская, д. 44, корп. 2, подъезд 1, этаж 13, кв. 85'),
    userPlain: M('Дубнинская улица 44 корпус 2'),
    noHouseEaten: M('Дубнинская 44 подъезд 1'),
    noHouseEaten2: M('Дубнинская 44, кв 85'),
    order1: M('Москва, ул. Мира 12, 46 этаж, 3 подъезд'),
    order2: M('Москва, ул. Мира 12, 13-й этаж, 1-й подъезд'),
    corpus: M('Москва, Ленина 5, корпус 2, строение 1, кв. 12'),
    cityOnce: M('г. Москва, ул. Мира 12, кв 5'),
    spb: M('СПб, Невский пр., 1, кв 5'),
    kazan: M('Казань, Баумана 3, кв 7'),
    wordKv: M('Москва, Квартальная 5'),
    wordEt: M('Москва, Этажная 3')
  };
`);
check('ваш адрес: осталась только улица и дом',
  /44к2/.test(realAddr.user) && !/подъезд|этаж|85/.test(realAddr.user), realAddr.user);
check('ваш адрес с запятыми: только улица, дом, корпус',
  /Дубнинская, д\. 44, корп\. 2$/.test(realAddr.userRu), realAddr.userRu);
check('ваш адрес без сокращений не тронут', /Дубнинская улица 44 корпус 2/.test(realAddr.userPlain), realAddr.userPlain);
check('номер дома не съеден (подъезд после дома)', /44/.test(realAddr.noHouseEaten) && !/подъезд/.test(realAddr.noHouseEaten), realAddr.noHouseEaten);
check('номер дома не съеден (кв после дома)', /44/.test(realAddr.noHouseEaten2) && !/\d+\s*кв|кв\.?\s*\d/.test(realAddr.noHouseEaten2), realAddr.noHouseEaten2);
check('«46 этаж» убран', !/этаж|подъезд/.test(realAddr.order1), realAddr.order1);
check('«13-й этаж» убран', !/этаж|подъезд/.test(realAddr.order2), realAddr.order2);
check('корпус и строение на месте', /корпус 2/.test(realAddr.corpus) && /строение 1/.test(realAddr.corpus), realAddr.corpus);
check('Москва не дублируется', (realAddr.cityOnce.match(/Москв/g) || []).length === 1, realAddr.cityOnce);
check('СПб не заменён на Москву', /^СПб/.test(realAddr.spb), realAddr.spb);
check('Казань не заменена на Москву', /^Казань/.test(realAddr.kazan), realAddr.kazan);
check('слово «Квартальная» не испорчено', /Квартальная/.test(realAddr.wordKv), realAddr.wordKv);
check('слово «Этажная» не испорчено', /Этажная/.test(realAddr.wordEt), realAddr.wordEt);

/* город добавляется, чтобы карты не ушли в другой регион */
const cityAdd = await ev(`
  const M = window.__kugoo.mapAddress;
  return { noCity: M('ул дубнинская д 44к2'), withCity: M('Москва, ул дубнинская д 44к2') };
`);
check('без города подставляется Москва', /^Москва, /.test(cityAdd.noCity), cityAdd.noCity);
check('с городом второй раз не добавляется', (cityAdd.withCity.match(/Москв/g) || []).length === 1, cityAdd.withCity);

const mapLinks = await ev(`
  return {
    map: window.__kugoo.mapUrl('1 Красногвардейский проезд 22с1, 366 кв'),
    routeNoPos: window.__kugoo.routeUrl('1 Красногвардейский проезд 22с1, 366 кв')
  };
`);
check('ссылка «Карта» — поиск по адресу', /[?&]text=/.test(mapLinks.map), mapLinks.map.slice(0, 70));
check('в «Карте» нет квартиры',
  !/\d+\s*кв|кв\.?\s*\d|366/.test(decodeURIComponent(mapLinks.map)),
  decodeURIComponent(mapLinks.map).slice(0, 80));
check('в «Карте» есть дом', /22%D1%811|22с1/.test(mapLinks.map), decodeURIComponent(mapLinks.map).slice(0, 80));
check('в «Карте» есть город', /Москва/.test(decodeURIComponent(mapLinks.map)),
  decodeURIComponent(mapLinks.map).slice(0, 80));

/* ---------- 2. маршрут: нужны две точки ---------- */
console.log('\n=== МАРШРУТ ===');
const route = await ev(`
  const R = window.__kugoo.routeUrl;
  const addr = '1 Красногвардейский проезд 22с1, 366 кв';
  return {
    withPos: R(addr, { lat: 55.7558, lon: 37.6173 }),
    withPos2: R(addr, { lat: 55.7, lon: 37.6 }),
    noPos: R(addr)
  };
`);
const wp = decodeURIComponent(route.withPos);
check('маршрут содержит мою точку', /rtext=55\.755800,37\.617300~/.test(wp), wp.slice(0, 90));
check('маршрут содержит адрес назначения', /22с1/.test(wp), wp.slice(0, 110));
check('две точки разделены ~', (wp.match(/~/g) || []).length === 1, wp.slice(0, 110));
check('маршрут на транспорте', /rtt=mt/.test(route.withPos), route.withPos.slice(-20));
check('в маршруте нет квартиры', !/366/.test(wp), wp.slice(0, 110));
check('другая точка подставляется', /rtext=55\.700000,37\.600000~/.test(decodeURIComponent(route.withPos2)));
check('без координат — только адрес', /rtext=~/.test(decodeURIComponent(route.noPos)));

/* ---------- 3. в карточке заказа ---------- */
console.log('\n=== ССЫЛКИ В КАРТОЧКЕ ===');
const setup = await ev(`
  const s = window.__kugoo.state;
  s.entries = [{ id:'e1', date:'2026-12-01', total:5000, mode:'solo', cut:0, note:'' }];
  s.orders = [{
    id:'o1', number:'01515', date:'2026-12-03', customer:'Сабина',
    phone:'+79375263726', address:'1 Красногвардейский проезд 22с1, 366 кв Этаж 46.',
    metro:'Деловой центр', amount:700, total:6100, note:'',
    photos:[], status:'new', done:false, created:Date.now(), ocrText:''
  }];
  s.withdrawals = [];
  window.__kugoo.clearPos();
  window.__kugoo.save();
  document.querySelector('[data-view="orders"]').click();
  await new Promise(r => setTimeout(r, 900));

  const card = document.querySelector('.order-card');
  const mapA = card.querySelector('.oa-btn[title*="карте"]');
  const routeA = card.querySelector('[data-route]');
  return {
    hasMap: !!mapA,
    hasRoute: !!routeA,
    mapHref: mapA ? mapA.getAttribute('href') : null,
    routeHref: routeA ? routeA.getAttribute('href') : null,
    routeData: routeA ? routeA.getAttribute('data-route') : null,
    target: routeA ? routeA.getAttribute('target') : null
  };
`);
check('кнопка «Карта» есть', setup.hasMap === true);
check('кнопка «Маршрут» есть', setup.hasRoute === true);
check('«Маршрут» помечен data-route', /22с1/.test(setup.routeData || ''), setup.routeData);
check('«Маршрут» открывается в новой вкладке', setup.target === '_blank', setup.target);
check('в «Карте» нет квартиры и этажа',
  !/366|этаж/i.test(decodeURIComponent(setup.mapHref || '')), decodeURIComponent(setup.mapHref || '').slice(0, 80));
check('в «Маршруте» нет квартиры и этажа',
  !/366|этаж/i.test(decodeURIComponent(setup.routeHref || '')), decodeURIComponent(setup.routeHref || '').slice(0, 90));

/* ---------- 4. после определения координат ссылки обновляются ---------- */
console.log('\n=== КООРДИНАТЫ ===');
const afterPos = await ev(`
  window.__kugoo.setPos(55.7558, 37.6173);
  await new Promise(r => setTimeout(r, 400));
  const a = document.querySelector('.order-card [data-route]');
  const href = decodeURIComponent(a ? a.getAttribute('href') : '');
  return {
    href,
    twoPoints: /rtext=55\.755800,37\.617300~/.test(href),
    hasAddr: /22с1/.test(href),
    stored: window.__kugoo.readPos()
  };
`);
check('координаты запомнились', afterPos.stored && Math.abs(afterPos.stored.lat - 55.7558) < 1e-6, JSON.stringify(afterPos.stored));
check('ссылка обновилась без перерисовки', afterPos.twoPoints === true, afterPos.href.slice(0, 90));
check('адрес назначения на месте', afterPos.hasAddr === true);

/* с известными координатами ссылка работает обычным переходом — без запросов */
const clickWithPos = await ev(`
  let asked = 0;
  const realGeo = navigator.geolocation.getCurrentPosition;
  navigator.geolocation.getCurrentPosition = function () { asked++; };
  const a = document.querySelector('.order-card [data-route]');
  const href = decodeURIComponent(a.getAttribute('href'));
  const blocked = a.addEventListener ? false : false;
  /* клик не должен перехватываться: координаты уже есть */
  let prevented = false;
  a.addEventListener('click', function (e) { prevented = e.defaultPrevented; e.preventDefault(); }, { once: true });
  a.click();
  await new Promise(r => setTimeout(r, 300));
  navigator.geolocation.getCurrentPosition = realGeo;
  return { asked, href, prevented };
`);
check('при известных координатах геолокацию не спрашиваем', clickWithPos.asked === 0, String(clickWithPos.asked));
check('ссылка уже с моей точкой', /rtext=55\.755800,37\.617300~/.test(clickWithPos.href), clickWithPos.href.slice(0, 90));

/* ---------- 5. без координат — определяем и открываем ---------- */
const clickNoPos = await ev(`
  window.__kugoo.clearPos();
  await new Promise(r => setTimeout(r, 200));

  /* подменяем геолокацию: «пользователь в Москве» */
  const fakePos = { coords: { latitude: 55.7600, longitude: 37.6200 }, timestamp: Date.now() };
  let asked = 0;
  navigator.geolocation.getCurrentPosition = function (ok) { asked++; setTimeout(function () { ok(fakePos); }, 60); };

  let opened = null;
  const realOpen = window.open;
  window.open = function (u) { opened = u; return { focus: function(){} }; };

  const a = document.querySelector('.order-card [data-route]');
  a.click();
  await new Promise(r => setTimeout(r, 900));

  window.open = realOpen;
  const href = opened ? decodeURIComponent(opened) : '';
  return {
    asked,
    opened: href,
    twoPoints: /rtext=55\.760000,37\.620000~/.test(href),
    hasAddr: /22с1/.test(href),
    stored: window.__kugoo.readPos()
  };
`);
check('спросили геолокацию', clickNoPos.asked >= 1, String(clickNoPos.asked));
check('координаты сохранились', clickNoPos.stored && Math.abs(clickNoPos.stored.lat - 55.76) < 1e-6,
  JSON.stringify(clickNoPos.stored));
check('маршрут открылся от моего места', clickNoPos.twoPoints === true, (clickNoPos.opened || '').slice(0, 90));
check('адрес в маршруте есть', clickNoPos.hasAddr === true);

/* ---------- 6. из просмотра заказа ---------- */
const fromView = await ev(`
  document.querySelector('.order-main').click();
  await new Promise(r => setTimeout(r, 700));
  const modal = document.querySelector('.modal-root.open .modal-view');
  const a = modal ? modal.querySelector('[data-route]') : null;
  const href = decodeURIComponent(a ? a.getAttribute('href') : '');
  const map = modal ? modal.querySelector('a[href*="text="]') : null;
  return {
    open: !!modal,
    hasRoute: !!a,
    href,
    twoPoints: /rtext=55\.760000,37\.620000~/.test(href),
    mapClean: map ? !/366|этаж/i.test(decodeURIComponent(map.getAttribute('href'))) : null
  };
`);
check('просмотр заказа открылся', fromView.open === true);
check('в просмотре есть «Маршрут»', fromView.hasRoute === true);
check('в просмотре маршрут с двумя точками', fromView.twoPoints === true, fromView.href.slice(0, 90));
check('в просмотре «На карте» чистый адрес', fromView.mapClean === true);

/* ---------- 7. ошибки ---------- */
const realErrs = errs.filter(e => !/favicon|Failed to load resource|net::ERR|nominatim|photon/i.test(e));
check('нет JS-исключений', realErrs.length === 0, realErrs.slice(0, 2).join(' | '));

console.log('\n' + '='.repeat(54));
console.log(fail ? 'ПРОВАЛЕНО: ' + fail + ' из ' + (pass + fail) : 'ВСЕ ' + pass + ' ПРОВЕРОК ПРОЙДЕНЫ');

ws.close(); chrome.kill(); await sleep(300);
try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);

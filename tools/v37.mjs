/* ============================================================
   v3.7 — оплата заказа, разбор строки покупателя,
   автозакрытие смены в 23:59:59, новые иконки
   ============================================================ */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const URL_BASE = process.argv[2] || 'http://127.0.0.1:8765/';
const CDP_PORT = Number(process.argv[3] || 20001);
const CHROME = ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].find(p => fs.existsSync(p));
const profile = path.join(process.env.TEMP, 'kugoo-v37-' + Date.now());

let pass = 0, fail = 0;
const check = (n, ok, x = '') => { ok ? pass++ : fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + n + (x ? '   ' + x : '')); };

/* ---------- 1. иконки (без браузера) ---------- */
console.log('=== ИКОНКИ ===');
const iconFiles = ['icon.svg', 'icon-192.png', 'icon-512.png', 'favicon-16.png', 'favicon-32.png', 'apple-touch-icon.png'];
iconFiles.forEach(f => check('есть ' + f, fs.existsSync(f)));
check('icon-192 не пустой', fs.existsSync('icon-192.png') && fs.statSync('icon-192.png').size > 500,
  fs.existsSync('icon-192.png') ? fs.statSync('icon-192.png').size + ' байт' : 'нет');
const htmlSrc = fs.readFileSync('index.html', 'utf8');
check('favicon-32 подключён', /favicon-32\.png/.test(htmlSrc));
check('favicon-16 подключён', /favicon-16\.png/.test(htmlSrc));
check('apple-touch-icon подключён', /apple-touch-icon\.png/.test(htmlSrc));
const manifestSrc = fs.readFileSync('manifest.json', 'utf8');
check('иконки в манифесте', /icon-512\.png/.test(manifestSrc) && /favicon-32\.png/.test(manifestSrc));
const swSrc = fs.readFileSync('sw.js', 'utf8');
check('иконки в кеше SW', /favicon-32\.png/.test(swSrc) && /apple-touch-icon\.png/.test(swSrc));
const svgSrc = fs.readFileSync('icon.svg', 'utf8');
check('иконка SVG — фирменная OZON', /OZON/.test(svgSrc) && /#005aff/i.test(svgSrc) && /#f0117e/i.test(svgSrc));

/* ---------- браузер ---------- */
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

/* ---------- 2. разбор строки покупателя ---------- */
console.log('\n=== СТРОКА ПОКУПАТЕЛЯ ===');
const split = await ev(`
  const S = window.__kugoo.splitBuyer;
  return {
    a: S('Покупатель: Сабина, 1 Красногвардейский проезд 22с1, 366 кв, тел. 89375263726'),
    b: S('Иван Петров, ул. Дубнинская, д. 44, корп. 2, кв. 85, тел. 8 (999) 123-45-67'),
    c: S('Мария, Москва, Тверская улица, 8, 8-900-555-35-35'),
    d: S('Пётр Сидоров, Москва, Арбат 12'),
    e: S('Анна Смирнова 8 (916) 111-22-33'),
    f: S('ул. Ленина, д. 5, кв. 12'),
    g: S(''),
    h: S('Покупатель: ИП Винокурова Е. С., Москва, Ленина 5, тел. +7 495 123-45-67')
  };
`);
check('имя отделено от адреса', split.a.name === 'Сабина', split.a.name);
check('адрес без имени', !/Сабина/.test(split.a.address), split.a.address);
check('адрес без телефона', !/\d{7,}/.test(split.a.address), split.a.address);
check('телефон вынут', split.a.phone === '+79375263726', split.a.phone);
check('квартира осталась в адресе', /366 кв/.test(split.a.address), split.a.address);

check('ФИО распознано', split.b.name === 'Иван Петров', split.b.name);
check('телефон из скобок', split.b.phone === '+79991234567', split.b.phone);
check('адрес с корпусом', /корп\. 2/.test(split.b.address) && !/тел/i.test(split.b.address), split.b.address);

check('телефон с дефисами', split.c.phone === '+79005553535', split.c.phone);
check('имя без телефона', split.c.name === 'Мария', split.c.name);

check('имя и адрес без телефона', split.d.name === 'Пётр Сидоров' && /Арбат 12/.test(split.d.address),
  split.d.name + ' | ' + split.d.address);

check('имя без запятой + телефон', split.e.name === 'Анна Смирнова', split.e.name);
check('телефон без подписи', split.e.phone === '+79161112233', split.e.phone);

check('адрес без имени: имени нет', split.f.name === '', '"' + split.f.name + '"');
check('адрес без имени сохранён', /Ленина/.test(split.f.address), split.f.address);
check('пустая строка', split.g.name === '' && split.g.address === '' && split.g.phone === '');

check('ИП не считается именем', !/^ИП/.test(split.h.name), split.h.name);

/* поля формы */
const clean = await ev(`
  return {
    addr: window.__kugoo.cleanAddress('Покупатель: Сабина, 1 Красногвардейский проезд 22с1, 366 кв, тел. 89375263726'),
    name: window.__kugoo.cleanPersonName('Сабина, 1 Красногвардейский проезд 22с1'),
    addrPhone: window.__kugoo.cleanAddress('Иван, ул. Мира 12, 8 (999) 123-45-67')
  };
`);
check('в адресе нет имени и телефона',
  !/Сабина|тел|89375263726/.test(clean.addr), clean.addr);
check('в адресе есть улица и дом', /Красногвардейский/.test(clean.addr) && /22с1/.test(clean.addr), clean.addr);
check('в имени только имя', clean.name === 'Сабина', clean.name);
check('адрес из смешанной строки чистый', !/Иван|999/.test(clean.addrPhone), clean.addrPhone);

/* ---------- 3. оплата в форме ---------- */
console.log('\n=== ОПЛАТА ЗАКАЗА ===');

/* миграция: старые заказы без поля оплаты не должны стать долгом.
   Пишем «старый» формат прямо в localStorage и перезагружаем страницу —
   ровно так данные попадают в приложение после обновления. */
const rawKey = await ev(`
  const s = window.__kugoo.state;
  s.entries = [];
  s.orders = [
    { id:'lg1', number:'L1', date:'2026-11-20', customer:'Старый', phone:'', address:'Москва, Арбат 1',
      amount:700, total:6100, note:'', photos:[], status:'done', done:true, logged:true, created:Date.now() },
    { id:'lg2', number:'L2', date:'2026-11-21', customer:'Старый 2', phone:'', address:'Москва, Арбат 2',
      amount:700, total:0, note:'', photos:[], status:'new', done:false, logged:false, created:Date.now() }
  ];
  window.__kugoo.save();
  /* убираем поле оплаты — как в версии 3.6 */
  const raw = JSON.parse(localStorage.getItem('kugoo.v2'));
  raw.orders.forEach(o => { delete o.paid; delete o.due; });
  localStorage.setItem('kugoo.v2', JSON.stringify(raw));
  return 'kugoo.v2';
`);
await send('Page.reload');
await sleep(3000);

const legacy = await ev(`
  const s = window.__kugoo.state;
  return {
    key: ${JSON.stringify(rawKey)},
    paid: s.orders.map(o => o.paid),
    debt: window.__kugoo.totalDebt(),
    hasDebtChip: !!document.querySelector('[data-ofilter="debt"]'),
    dashDebt: !!document.querySelector('[data-act="goto-debt"]')
  };
`);
check('старый заказ считается оплаченным', legacy.paid.length > 0 && legacy.paid.every(p => p === 'yes'), legacy.paid.join(','));
check('после обновления нет фальшивого долга', legacy.debt === 0, String(legacy.debt));
check('фильтра долга нет', legacy.hasDebtChip === false);
check('на главной нет плашки долга', legacy.dashDebt === false);

/* дальше работаем с чистыми данными */
await ev(`
  const s = window.__kugoo.state;
  s.orders = [];
  s.entries = [];
  window.__kugoo.save();
  window.__kugoo.render();
  return 1;
`);
await sleep(400);

await ev(`
  document.querySelector('[data-view="orders"]').click();
  await new Promise(r => setTimeout(r, 500));
  document.querySelector('[data-act="add"]').click();
  await new Promise(r => setTimeout(r, 600));
  return 1;
`);

const payForm = await ev(`
  return {
    hasSeg: !!document.querySelector('[data-seg="oPaid"]'),
    buttons: [...document.querySelectorAll('[data-seg="oPaid"] button')].map(b => b.getAttribute('data-val')),
    onDefault: (document.querySelector('[data-seg="oPaid"] button.on') || {}).getAttribute ? document.querySelector('[data-seg="oPaid"] button.on').getAttribute('data-val') : null,
    dueHidden: document.querySelector('#payDue') ? document.querySelector('#payDue').hidden : null
  };
`);
check('в форме есть выбор оплаты', payForm.hasSeg === true);
check('три варианта оплаты', payForm.buttons.join(',') === 'no,yes,partial', payForm.buttons.join(','));
check('по умолчанию «не оплачен»', payForm.onDefault === 'no', payForm.onDefault);
check('поле доплаты скрыто', payForm.dueHidden === true);

/* выбираем «не полностью» */
const partial = await ev(`
  document.querySelector('[data-seg="oPaid"] button[data-val="partial"]').click();
  await new Promise(r => setTimeout(r, 350));
  const due = document.querySelector('#oDue');
  return {
    shown: document.querySelector('#payDue').hidden === false,
    dueValue: due ? due.value : null,
    label: document.querySelector('#payDue span') ? document.querySelector('#payDue span').textContent : null
  };
`);
check('поле доплаты появилось', partial.shown === true);
check('подпись про доплату', /доплатить/i.test(partial.label || ''), partial.label);
check('сумма подставлена', String(partial.dueValue).replace(/\D/g, '').length > 0, partial.dueValue);

/* сохраняем заказ с частичной оплатой */
const savedPartial = await ev(`
  const set = (id, v) => { const e = document.querySelector(id); e.value = v; e.dispatchEvent(new Event('input', {bubbles:true})); };
  set('#oNumber', 'A-777');
  set('#oCustomer', 'Иван Петров');
  set('#oAddress', 'Москва, ул. Ленина, д. 5');
  set('#oAmount', '700');
  set('#oTotal', '12000');
  document.querySelector('[data-seg="oPaid"] button[data-val="partial"]').click();
  await new Promise(r => setTimeout(r, 250));
  const d = document.querySelector('#oDue');
  d.value = '9200'; d.dispatchEvent(new Event('input', {bubbles:true}));
  await new Promise(r => setTimeout(r, 200));
  document.querySelector('[data-osave]').click();
  await new Promise(r => setTimeout(r, 800));
  const o = window.__kugoo.state.orders[0];
  return o ? { paid: o.paid, due: o.due, debt: window.__kugoo.orderDebt(o),
    total: o.total, sum: window.__kugoo.orderSum(o), allDebt: window.__kugoo.totalDebt() } : null;
`);
check('заказ сохранён', !!savedPartial);
if (savedPartial) {
  check('оплата «не полностью»', savedPartial.paid === 'partial', savedPartial.paid);
  check('осталось доплатить 9 200', savedPartial.due === 9200, String(savedPartial.due));
  check('долг по заказу 9 200', savedPartial.debt === 9200, String(savedPartial.debt));
  check('сумма заказа = итого 12 000', savedPartial.sum === 12000, String(savedPartial.sum));
  check('общий долг 9 200', savedPartial.allDebt === 9200, String(savedPartial.allDebt));
}

/* значок оплаты в карточке */
const chip = await ev(`
  document.querySelector('[data-view="orders"]').click();
  await new Promise(r => setTimeout(r, 700));
  const c = document.querySelector('.pay-chip');
  return {
    exists: !!c,
    cls: c ? c.className : null,
    text: c ? c.textContent.replace(/\\s+/g,' ').trim() : null,
    debtPill: !!document.querySelector('.pill.red')
  };
`);
check('значок оплаты в карточке', chip.exists === true, chip.cls);
check('написано «доплатить»', /доплатить/i.test(chip.text || ''), chip.text);
check('в сводке есть «должны»', chip.debtPill === true);

/* нажатие переключает на «оплачен» */
const toPaid = await ev(`
  document.querySelector('.pay-chip').click();
  await new Promise(r => setTimeout(r, 500));
  /* подтверждаем в окне */
  const ask = document.querySelector('#askRoot.on');
  const asked = !!ask;
  if (ask) ask.querySelector('[data-ask="yes"]').click();
  await new Promise(r => setTimeout(r, 600));
  const o = window.__kugoo.state.orders[0];
  return { asked, paid: o.paid, due: o.due, debt: window.__kugoo.totalDebt(),
    chip: (document.querySelector('.pay-chip') || {}).className };
`);
check('спросили про доплату', toPaid.asked === true);
check('стало «оплачен»', toPaid.paid === 'yes', toPaid.paid);
check('долг обнулился', toPaid.due === 0 && toPaid.debt === 0, String(toPaid.debt));
check('значок зелёный', /yes/.test(toPaid.chip || ''), toPaid.chip);

/* обратно в «не оплачен» */
const toUnpaid = await ev(`
  document.querySelector('.pay-chip').click();
  await new Promise(r => setTimeout(r, 500));
  const o = window.__kugoo.state.orders[0];
  return { paid: o.paid, debt: window.__kugoo.totalDebt() };
`);
check('переключается в «не оплачен»', toUnpaid.paid === 'no', toUnpaid.paid);
check('долг = вся сумма 12 000', toUnpaid.debt === 12000, String(toUnpaid.debt));

/* ---------- 4. автозакрытие смены ---------- */
console.log('\n=== АВТОЗАКРЫТИЕ СМЕНЫ ===');

/* старую историю автозакрытие не трогает */
const oldGuard = await ev(`
  const s = window.__kugoo.state;
  const iso = d => d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
  const old = new Date(); old.setDate(old.getDate() - 30);
  s.entries = [];
  s.orders = [
    { id:'old1', number:'OLD', date: iso(old), customer:'Старый', phone:'', address:'', amount:700,
      total:0, paid:'yes', due:0, note:'', photos:[], status:'new', done:false, logged:false, created:Date.now() }
  ];
  window.__kugoo.save();
  const closed = window.__kugoo.autoCloseCatchUp();
  await new Promise(r => setTimeout(r, 400));
  return { closed, entries: s.entries.length, stillOpen: s.orders.filter(o => !o.logged).length };
`);
check('старые заказы не закрываются сами', oldGuard.closed === 0, String(oldGuard.closed));
check('запись за старый день не создана', oldGuard.entries === 0, String(oldGuard.entries));
check('старый заказ остался в работе', oldGuard.stillOpen === 1, String(oldGuard.stillOpen));

const auto = await ev(`
  const s = window.__kugoo.state;
  const iso = d => d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
  const t = new Date(); t.setHours(0,0,0,0);
  const y1 = new Date(t.getTime() - 864e5);
  const y2 = new Date(t.getTime() - 2*864e5);

  s.entries = [];
  s.orders = [
    { id:'a1', number:'A1', date: iso(t),  customer:'Сегодня 1', phone:'', address:'Москва, Арбат 1', amount:700, total:0, paid:'yes', due:0, note:'', photos:[], status:'new', done:false, logged:false, created:Date.now() },
    { id:'a2', number:'A2', date: iso(t),  customer:'Сегодня 2', phone:'', address:'Москва, Арбат 2', amount:700, total:0, paid:'yes', due:0, note:'', photos:[], status:'new', done:false, logged:false, created:Date.now() },
    { id:'b1', number:'B1', date: iso(y1), customer:'Вчера',     phone:'', address:'Москва, Арбат 3', amount:700, total:0, paid:'yes', due:0, note:'', photos:[], status:'new', done:false, logged:false, created:Date.now() },
    { id:'b2', number:'B2', date: iso(y1), customer:'Вчера 2',   phone:'', address:'Москва, Арбат 4', amount:700, total:0, paid:'yes', due:0, note:'', photos:[], status:'new', done:false, logged:false, created:Date.now() },
    { id:'c1', number:'C1', date: iso(y2), customer:'Позавчера', phone:'', address:'Москва, Арбат 5', amount:700, total:0, paid:'yes', due:0, note:'', photos:[], status:'new', done:false, logged:false, created:Date.now() }
  ];
  s.autoClose = true;
  s.goal = 120000; s.start = 0;
  window.__kugoo.save();

  const before = window.__kugoo.stats().saved;
  const closed = window.__kugoo.autoCloseCatchUp();
  await new Promise(r => setTimeout(r, 700));
  const after = window.__kugoo.stats().saved;

  return {
    before, after, closed,
    entries: s.entries.length,
    entryDates: s.entries.map(e => e.date),
    todayDate: iso(t),
    entryTotals: s.entries.map(e => e.total),
    unloggedOld: s.orders.filter(o => o.date !== iso(t) && !o.logged).length,
    todayUnlogged: s.orders.filter(o => o.date === iso(t) && !o.logged).length,
    oldDone: s.orders.filter(o => o.date !== iso(t) && o.status === 'done').length
  };
`);
check('догнало 2 пропущенных дня', auto.closed === 2, String(auto.closed));
check('создано 2 записи журнала', auto.entries === 2, String(auto.entries));
check('записи за прошлые дни', auto.entryDates.every(d => d < auto.todayDate), auto.entryDates.join(','));
check('суммы дней: 700 и 1 400', auto.entryTotals.slice().sort((a,b)=>a-b).join(',') === '700,1400', auto.entryTotals.join(','));
check('старые заказы закрыты', auto.unloggedOld === 0, String(auto.unloggedOld));
check('старые заказы стали «выдан»', auto.oldDone === 3, String(auto.oldDone));
check('сегодняшние не тронуты', auto.todayUnlogged === 2, String(auto.todayUnlogged));
check('накопления выросли на 2 100', auto.after - auto.before === 2100, (auto.after - auto.before) + '');
check('накоплено 2 100', auto.after === 2100, String(auto.after));

/* закрытие сегодняшнего дня вручную */
const todayClose = await ev(`
  const s = window.__kugoo.state;
  const iso = d => d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
  const res = window.__kugoo.autoCloseDay(iso(new Date()));
  await new Promise(r => setTimeout(r, 600));
  const st = window.__kugoo.stats();
  return { res, entries: s.entries.length, saved: st.saved, unlogged: s.orders.filter(o => !o.logged).length };
`);
check('сегодняшний день закрылся', todayClose.res && todayClose.res.count === 2, JSON.stringify(todayClose.res));
check('добавилась запись', todayClose.entries === 3, String(todayClose.entries));
check('накоплено 3 500', todayClose.saved === 3500, String(todayClose.saved));
check('незакрытых заказов нет', todayClose.unlogged === 0, String(todayClose.unlogged));

/* отмена автозакрытия */
const undo = await ev(`
  window.__kugoo.undoLastAutoClose();
  await new Promise(r => setTimeout(r, 500));
  const s = window.__kugoo.state;
  return { saved: window.__kugoo.stats().saved, entries: s.entries.length };
`);
check('отмена работает без ошибок', undo.entries >= 0, JSON.stringify(undo));

/* таймер до конца дня */
const timer = await ev(`
  const ms = window.__kugoo.msUntilEndOfDay();
  const now = new Date();
  const end = new Date(now.getTime()); end.setHours(23,59,59,0);
  return { ms, ok: ms > 0 && ms <= 86400000, h: Math.floor(ms/3600000), m: Math.floor(ms%3600000/60000) };
`);
check('таймер в пределах суток', timer.ok === true, timer.h + 'ч ' + timer.m + 'м');
check('таймер больше нуля', timer.ms > 0, String(timer.ms));

/* настройка вкл/выкл */
const setting = await ev(`
  document.querySelector('[data-view="settings"]').click();
  await new Promise(r => setTimeout(r, 700));
  const seg = document.querySelector('[data-seg="autoClose"]');
  const exists = !!seg;
  const on = seg ? seg.querySelector('button.on').getAttribute('data-val') : null;
  seg.querySelector('button[data-val="off"]').click();
  await new Promise(r => setTimeout(r, 400));
  const off = window.__kugoo.state.autoClose;
  document.querySelector('[data-seg="autoClose"] button[data-val="on"]').click();
  await new Promise(r => setTimeout(r, 400));
  const back = window.__kugoo.state.autoClose;
  return { exists, on, off, back };
`);
check('настройка автозакрытия есть', setting.exists === true);
check('по умолчанию включено', setting.on === 'on', setting.on);
check('выключается', setting.off === false, String(setting.off));
check('включается обратно', setting.back === true, String(setting.back));

/* ---------- 5. диктовка ---------- */
console.log('\n=== ДИКТОВКА ===');
const voice = await ev(`
  document.querySelector('[data-view="orders"]').click();
  await new Promise(r => setTimeout(r, 500));
  document.querySelector('[data-act="add"]').click();
  await new Promise(r => setTimeout(r, 600));
  const btn = document.querySelector('[data-voice]');
  return {
    hasBtn: !!btn,
    text: btn ? btn.textContent.replace(/\\s+/g,' ').trim() : null,
    hasBox: !!document.querySelector('#voiceBox'),
    hasState: !!document.querySelector('#voiceState'),
    hasStop: !!document.querySelector('[data-voice-stop]')
  };
`);
check('кнопка диктовки есть', voice.hasBtn === true, voice.text);
check('блок диктовки есть', voice.hasBox === true);
check('статус диктовки есть', voice.hasState === true);
check('кнопка «стоп» есть', voice.hasStop === true);

/* имитируем распознанную речь */
const voiceFill = await ev(`
  /* подменяем SpeechRecognition, чтобы проверить всю цепочку */
  let inst = null;
  class FakeSR {
    constructor() { inst = this; }
    start() { if (this.onstart) this.onstart(); }
    stop() { if (this.onend) this.onend(); }
    fire(text) { if (this.onresult) this.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal: true })] }); }
  }
  window.SpeechRecognition = FakeSR;
  window.webkitSpeechRecognition = FakeSR;

  document.querySelector('[data-voice]').click();
  await new Promise(r => setTimeout(r, 300));
  const listening = !!document.querySelector('#voiceBox.listening');

  inst.fire('Покупатель: Иван Петров, ул. Дубнинская, д. 44, корп. 2, кв. 85, тел. 89991234567');
  await new Promise(r => setTimeout(r, 250));
  const shown = document.querySelector('#voiceText') ? document.querySelector('#voiceText').textContent : '';

  document.querySelector('[data-voice-stop]').click();
  await new Promise(r => setTimeout(r, 800));

  return {
    listening,
    shown: shown.slice(0, 60),
    customer: document.querySelector('#oCustomer') ? document.querySelector('#oCustomer').value : null,
    address: document.querySelector('#oAddress') ? document.querySelector('#oAddress').value : null,
    state: document.querySelector('#voiceState') ? document.querySelector('#voiceState').textContent : null
  };
`);
check('диктовка включается', voiceFill.listening === true);
check('текст показывается', (voiceFill.shown || '').length > 5, voiceFill.shown);
check('после диктовки статус «Готово»', /Готово/.test(voiceFill.state || ''), voiceFill.state);
check('имя заполнилось из речи', /Иван/.test(voiceFill.customer || ''), voiceFill.customer);
check('адрес заполнился из речи', /Дубнинская/.test(voiceFill.address || ''), (voiceFill.address || '').slice(0, 50));

/* ---------- 6. бонусы: фильтр долга, напоминание, сводка ---------- */
console.log('\n=== ДОЛГИ: ФИЛЬТР И НАПОМИНАНИЕ ===');
const debtUi = await ev(`
  const s = window.__kugoo.state;
  const iso = d => d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
  s.entries = [];
  s.orders = [
    { id:'d1', number:'D1', date: iso(new Date()), customer:'Должник', phone:'+79991234567',
      address:'Москва, Арбат 1', amount:700, total:5000, paid:'partial', due:3000,
      note:'', photos:[], status:'new', done:false, logged:false, created:Date.now() },
    { id:'d2', number:'D2', date: iso(new Date()), customer:'Честный', phone:'+79990000000',
      address:'Москва, Арбат 2', amount:700, total:2000, paid:'yes', due:0,
      note:'', photos:[], status:'new', done:false, logged:false, created:Date.now() }
  ];
  window.__kugoo.save();
  document.querySelector('[data-view="orders"]').click();
  await new Promise(r => setTimeout(r, 800));

  return {
    debt: window.__kugoo.totalDebt(),
    hasChip: !!document.querySelector('[data-ofilter="debt"]'),
    chipText: (document.querySelector('[data-ofilter="debt"]') || {}).textContent || '',
    hasRemind: !!document.querySelector('[data-remind]'),
    cards: document.querySelectorAll('.order-card').length
  };
`);
check('общий долг 3 000', debtUi.debt === 3000, String(debtUi.debt));
check('есть фильтр «Должны»', debtUi.hasChip === true, (debtUi.chipText || '').trim());
check('есть кнопка «Напомнить»', debtUi.hasRemind === true);

const debtFilter = await ev(`
  document.querySelector('[data-ofilter="debt"]').click();
  await new Promise(r => setTimeout(r, 500));
  return {
    cards: document.querySelectorAll('.order-card').length,
    names: [...document.querySelectorAll('.order-name')].map(n => n.textContent)
  };
`);
check('фильтр показывает только должников', debtFilter.cards === 1, String(debtFilter.cards));
check('в фильтре «Должник»', /Должник/.test((debtFilter.names || []).join(',')), (debtFilter.names || []).join(','));

const remind = await ev(`
  document.querySelector('[data-remind]').click();
  await new Promise(r => setTimeout(r, 600));
  const root = document.querySelector('#remindRoot');
  return {
    open: root ? root.classList.contains('on') : false,
    text: root ? (root.querySelector('.remind-text') || {}).textContent : null,
    hasCopy: !!document.querySelector('[data-remind-copy]'),
    hasWa: !!document.querySelector('#remindRoot a[href*="wa.me"]'),
    waHref: (document.querySelector('#remindRoot a[href*="wa.me"]') || {}).getAttribute ? document.querySelector('#remindRoot a[href*="wa.me"]').getAttribute('href') : null
  };
`);
check('окно напоминания открылось', remind.open === true);
check('текст с суммой долга', /3\s*000/.test(remind.text || ''), (remind.text || '').slice(0, 70));
check('в тексте есть имя', /Должник/.test(remind.text || ''));
check('есть «Копировать»', remind.hasCopy === true);
check('есть WhatsApp', remind.hasWa === true, (remind.waHref || '').slice(0, 50));

await ev(`document.querySelector('[data-remind-close]').click(); return 1;`);
await sleep(300);

/* сводка содержит оплату и долг */
const summary = await ev(`
  const blob = await window.__kugoo.buildSummaryHTML(null);
  const html = await blob.text();
  return {
    hasPayCol: /Оплата/.test(html),
    hasDebt: /долг/i.test(html),
    hasDebtRow: /Должны клиенты/.test(html),
    hasPartial: /не полностью/.test(html)
  };
`);
check('в сводке колонка «Оплата»', summary.hasPayCol === true);
check('в сводке долг по заказу', summary.hasDebt === true);
check('в сводке строка «Должны клиенты»', summary.hasDebtRow === true);
check('в сводке «не полностью»', summary.hasPartial === true);

/* CSV тоже содержит долг */
const csvTest = await ev(`
  let cap = null;
  const oc = URL.createObjectURL, click = HTMLAnchorElement.prototype.click;
  URL.createObjectURL = function(b){ cap = b; return oc.call(URL, b); };
  HTMLAnchorElement.prototype.click = function(){};
  document.querySelector('[data-view="orders"]').click();
  await new Promise(r => setTimeout(r, 400));
  document.querySelector('[data-act="csv-orders"]').click();
  await new Promise(r => setTimeout(r, 500));
  document.querySelector('[data-exp-go]').click();
  await new Promise(r => setTimeout(r, 400));
  URL.createObjectURL = oc; HTMLAnchorElement.prototype.click = click;
  if (!cap) return { ok:false };
  const txt = await cap.text();
  return { ok:true, hasPay: /Оплата/.test(txt), hasDebt: /Долг/.test(txt), hasSum: /3\\s?000|3000/.test(txt) };
`);
check('CSV содержит колонку «Оплата»', csvTest.ok && csvTest.hasPay === true);
check('CSV содержит колонку «Долг»', csvTest.ok && csvTest.hasDebt === true);

/* ---------- 7. ошибки ---------- */
const realErrs = errs.filter(e => !/favicon|Failed to load resource|net::ERR|nominatim|photon/i.test(e));
check('нет JS-исключений', realErrs.length === 0, realErrs.slice(0, 2).join(' | '));

console.log('\n' + '='.repeat(54));
console.log(fail ? 'ПРОВАЛЕНО: ' + fail + ' из ' + (pass + fail) : 'ВСЕ ' + pass + ' ПРОВЕРОК ПРОЙДЕНЫ');

ws.close(); chrome.kill(); await sleep(300);
try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);

/* Тест v2.6: плавающий док, статус «выдан», закрытие смены, адрес-аккордеон, звонок */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const URL_BASE = process.argv[2] || 'http://127.0.0.1:8765/';
const CDP_PORT = Number(process.argv[3] || 9601);
const CHROME = ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].find(p => fs.existsSync(p));
const profile = path.join(process.env.TEMP, 'kugoo-dock-' + Date.now());

const chrome = spawn(CHROME, ['--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check',
  '--remote-debugging-port=' + CDP_PORT, '--user-data-dir=' + profile, '--window-size=1440,980','about:blank'], { stdio: 'ignore' });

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
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 980, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: URL_BASE });
await sleep(3000);
await ev(`localStorage.clear(); indexedDB.deleteDatabase('kugoo-photos').catch(()=>{}); return 1;`);
await send('Page.reload'); await sleep(3000);

/* ---------- 1. статусы: только в работе и выдан ---------- */
await ev(`document.querySelector('[data-view="orders"]').click(); return 1;`);
await sleep(400);
await ev(`document.querySelector('[data-act="add-order"]').click(); return 1;`);
await sleep(500);

const form = await ev(`
  const btns = [...document.querySelectorAll('[data-seg="oStatus"] button')].map(b => b.textContent.trim());
  return {
    statuses: btns,
    statusNote: document.querySelector('.new-order-status') ? document.querySelector('.new-order-status').textContent.trim() : null,
    metro: !!document.querySelector('#oMetro'),
    numberLabel: [...document.querySelectorAll('.modal .field span')].map(s => s.textContent).filter(s => /Номер/.test(s))
  };
`);
check('на создании нет выбора статуса', form.statuses.length === 0, form.statuses.join(' / '));
check('написано «всегда в работе»', /в работе/.test(form.statusNote || ''), form.statusNote);
check('поле «Метро» есть', form.metro === true);
check('поле называется «Номер заказа»', form.numberLabel.some(s => /Номер заказа/.test(s)), form.numberLabel.join(','));

/* создаём три заказа */
await ev(`
  const mk = (num, name, addr, metro, amount) => {
    window.__kugoo.state.orders.push(window.__kugoo.state.orders.length ? null : null);
  };
  const s = window.__kugoo.state;
  s.orders = [
    { id:'o1', number:'111', date:'2026-11-30', customer:'Иван', phone:'+79991234567',
      address:'Москва, улица Ленина, дом 5, корпус 2, квартира 112', metro:'Лубянка',
      amount:700, note:'', photos:[], status:'new', done:false, created:Date.now() },
    { id:'o2', number:'222', date:'2026-11-30', customer:'Мария', phone:'89005553535',
      address:'Москва, Тверская 1', metro:'Тверская',
      amount:1300, note:'', photos:[], status:'new', done:false, created:Date.now() },
    { id:'o3', number:'333', date:'2026-11-30', customer:'Пётр', phone:'',
      address:'Москва, Арбат 9', metro:'Арбатская',
      amount:900, note:'', photos:[], status:'new', done:false, created:Date.now() }
  ];
  localStorage.setItem('kugoo.v2', JSON.stringify(s));
  return 1;
`);
await send('Page.reload'); await sleep(2500);
await ev(`document.querySelector('[data-view="orders"]').click(); return 1;`);
await sleep(500);

/* ---------- 2. плавающий док ---------- */
const dock = await ev(`
  const d = document.querySelector('#dock');
  if (!d) return { ok: false };
  const items = d.querySelectorAll('.dock-item');
  const r = d.getBoundingClientRect();
  const cs = getComputedStyle(d);
  return {
    ok: true, hidden: d.hidden, items: items.length,
    position: cs.position, zIndex: cs.zIndex,
    right: Math.round(window.innerWidth - r.right), bottom: Math.round(window.innerHeight - r.bottom),
    nums: [...d.querySelectorAll('.dock-num')].map(e => e.textContent.trim()),
    metros: [...d.querySelectorAll('.dock-metro')].map(e => e.textContent.trim()),
    doneBtns: d.querySelectorAll('[data-ostatus="done"]').length,
    callBtns: d.querySelectorAll('.dock-btn.call').length,
    title: d.querySelector('.dock-title b')?.textContent,
    sum: d.querySelector('.dock-title span')?.textContent
  };
`);
check('док существует', dock.ok === true);
check('док виден', dock.hidden === false);
check('док плавающий (position: fixed)', dock.position === 'fixed', dock.position);
check('док поверх контента', Number(dock.zIndex) >= 50, String(dock.zIndex));
check('док прижат к правому нижнему углу', dock.right < 30 && dock.bottom < 30, 'right=' + dock.right + ' bottom=' + dock.bottom);
check('в доке все 3 заказа', dock.items === 3, String(dock.items));
check('в доке номера заказов', dock.nums.join(',') === '№ 111,№ 222,№ 333', dock.nums.join(','));
check('в доке метро', dock.metros.join(',') === 'Лубянка,Тверская,Арбатская', dock.metros.join(','));
check('в доке кнопка «Закрыть заказ» на каждый', dock.doneBtns === 3, String(dock.doneBtns));
check('в доке кнопка «Позвонить»', dock.callBtns === 2, String(dock.callBtns));
check('в доке сумма', /2.900/.test(String(dock.sum || '').replace(/\u00a0/g, ' ')), dock.sum);

/* ---------- 3. кнопка «Выдан» из дока ---------- */
const doneOne = await ev(`
  const btn = document.querySelector('.dock-item [data-ostatus="done"]');
  btn.click();
  await new Promise(r => setTimeout(r, 600));
  const s = window.__kugoo.stats();
  return {
    status: window.__kugoo.state.orders[0].status,
    saved: s.saved, left: s.left,
    dockItems: document.querySelectorAll('.dock-item').length,
    dockTitle: document.querySelector('.dock-title b')?.textContent,
    shiftBtn: !!document.querySelector('.dock-shift'),
    sideLeft: document.querySelector('#sideLeft').textContent.trim()
  };
`);
check('«Закрыть заказ» закрывает заказ', doneOne.status === 'done', doneOne.status);
check('сумма вычтена из остатка', doneOne.left === 119300, String(doneOne.left));
check('заказ исчез из дока', doneOne.dockItems === 2, String(doneOne.dockItems));
check('док пересчитал количество', /2 заказ/.test(doneOne.dockTitle || ''), doneOne.dockTitle);
check('появилась кнопка «Закрыть смену»', doneOne.shiftBtn === true);

/* ---------- 4. закрываем остальные по одному ---------- */
const doneAll = await ev(`
  /* кнопки «все выдать» больше нет — закрываем каждый заказ своей кнопкой */
  const noBulk = !document.querySelector('[data-dockall]');

  let guard = 0;
  while (document.querySelectorAll('.dock-item .close-order').length && guard++ < 10) {
    document.querySelector('.dock-item .close-order').click();
    await new Promise(r => setTimeout(r, 450));
  }

  const s = window.__kugoo.stats();
  return {
    noBulk,
    saved: s.saved, left: s.left,
    dockItems: document.querySelectorAll('.dock-item').length,
    dockText: document.querySelector('.dock-title b')?.textContent,
    active: s.ordersActiveCount
  };
`);
check('кнопки «выдать всё» больше нет', doneAll.noBulk === true);
check('каждый заказ закрывается своей кнопкой', doneAll.active === 0, String(doneAll.active));
check('в накоплениях вся сумма', doneAll.saved === 2900, String(doneAll.saved));
check('остаток уменьшен', doneAll.left === 117100, String(doneAll.left));
check('док показывает «все выданы»', /Все заказы выданы/.test(doneAll.dockText || ''), doneAll.dockText);

/* ---------- 5. закрытие смены (через раздел «Смены») ---------- */
const shift = await ev(`
  const before = window.__kugoo.state.entries.length;
  document.querySelector('[data-view="journal"]').click();
  await new Promise(r => setTimeout(r, 500));

  const panel = document.querySelector('#shiftPanel');
  const panelInfo = {
    exists: !!panel,
    ready: panel ? panel.classList.contains('ready') : false,
    orders: panel ? panel.querySelectorAll('.sp-order').length : 0,
    btn: panel ? panel.querySelector('[data-act="shift-close"]').textContent.trim() : null
  };

  panel.querySelector('[data-act="shift-close"]').click();
  await new Promise(r => setTimeout(r, 900));
  const s = window.__kugoo.stats();
  const e = window.__kugoo.state.entries[0];
  return {
    panelInfo,
    before, after: window.__kugoo.state.entries.length,
    entryTotal: e ? e.total : 0,
    entryNote: e ? e.note : '',
    logged: window.__kugoo.state.orders.filter(o => o.logged).length,
    saved: s.saved, left: s.left,
    shiftSum: s.shiftSum,
    panelGone: !document.querySelector('#shiftPanel')
  };
`);
check('панель смены появилась', shift.panelInfo.exists === true);
check('панель готова (3 заказа)', shift.panelInfo.ready === true);
check('в панели 3 заказа', shift.panelInfo.orders === 3, String(shift.panelInfo.orders));
check('смена создалась в журнале', shift.after === shift.before + 1, shift.before + ' → ' + shift.after);
check('в смене вся сумма 2900', shift.entryTotal === 2900, String(shift.entryTotal));
check('в смене перечислены заказы', /111/.test(shift.entryNote || ''), (shift.entryNote || '').slice(0, 60));
check('заказы помечены «в смене»', shift.logged === 3, String(shift.logged));
check('накопления не удвоились', shift.saved === 2900, String(shift.saved));
check('остаток прежний', shift.left === 117100, String(shift.left));
check('незакрытых больше нет', shift.shiftSum === 0, String(shift.shiftSum));
check('панель смены исчезла', shift.panelGone === true);

/* ---------- 6. карточка: всё на виду, клик — просмотр ---------- */
const cardView = await ev(`
  document.querySelector('[data-view="orders"]').click();
  await new Promise(r => setTimeout(r, 500));

  const card = document.querySelector('.order-card');
  const fullAddr = card.querySelector('.order-addr-line') ? card.querySelector('.order-addr-line span').textContent : '';
  const actions = [...card.querySelectorAll('.order-actions .oa-btn')].map(b => b.textContent.trim());

  /* клик по карточке открывает просмотр, а не редактирование */
  card.querySelector('[data-odetail]').click();
  await new Promise(r => setTimeout(r, 500));

  const modal = document.querySelector('.modal-view');
  const out = {
    fullAddr,
    actions,
    hiddenInAccordion: !!card.querySelector('.order-addr-full, [hidden] .oa-btn'),
    viewOpened: !!modal,
    viewRows: modal ? modal.querySelectorAll('.ov-row').length : 0,
    viewHasEdit: modal ? !!modal.querySelector('[data-oedit]') : false,
    viewTitle: modal ? modal.querySelector('h3').textContent : null
  };
  if (modal) modal.querySelector('[data-close]').click();
  await new Promise(r => setTimeout(r, 300));
  out.closedByClose = !document.querySelector('.modal-view');
  return out;
`);
check('адрес виден целиком в карточке', /квартира 112/.test(cardView.fullAddr || ''), (cardView.fullAddr || '').slice(0, 60));
check('кнопки не спрятаны в аккордеоне', cardView.hiddenInAccordion === false);
check('в карточке есть звонок', cardView.actions.some(a => /Позвонить/.test(a)), cardView.actions.join(','));
check('в карточке есть маршрут', cardView.actions.some(a => /Маршрут/.test(a)), cardView.actions.join(','));
check('в карточке есть копирование', cardView.actions.some(a => /Адрес/.test(a)), cardView.actions.join(','));
check('клик по карточке открывает просмотр', cardView.viewOpened === true, cardView.viewTitle);
check('в просмотре все поля', cardView.viewRows >= 4, String(cardView.viewRows));
check('в просмотре есть карандашик', cardView.viewHasEdit === true);
check('просмотр закрывается', cardView.closedByClose === true);

/* ---------- 6. группировка по датам ---------- */
const grouped = await ev(`
  const days = document.querySelectorAll('.orders-day');
  return {
    count: days.length,
    firstDay: days[0] ? days[0].querySelector('.day-title').textContent.trim() : null,
    firstCount: days[0] ? days[0].querySelector('.day-count').textContent.trim() : null,
    hasOrders: days.length > 0 && days[0].querySelectorAll('.order-card').length > 0
  };
`);
check('заказы сгруппированы по датам', grouped.count >= 1, String(grouped.count));
check('в заголовке дата', /\d{1,2}\s+[а-я]+/.test(grouped.firstDay || ''), grouped.firstDay);
check('в заголовке количество', /\d+/.test(grouped.firstCount || ''), grouped.firstCount);

/* ---------- 7. звонок ---------- */
const call = await ev(`
  const links = [...document.querySelectorAll('a[href^="tel:"]')].map(a => a.getAttribute('href'));
  return { links };
`);
check('ссылки tel: есть', call.links.length >= 2, String(call.links.length));
check('номер в формате звонилки', call.links.every(h => /^tel:\+7\d{10}$/.test(h)), call.links.join(' '));

/* ---------- 8. номер заказа всегда виден ---------- */
const num = await ev(`
  const cards = [...document.querySelectorAll('.order-card')];
  return cards.map(c => {
    const n = c.querySelector('.order-num');
    const cs = n ? getComputedStyle(n) : null;
    return { text: n ? n.textContent.trim() : null, visible: cs ? cs.display !== 'none' && cs.visibility !== 'hidden' : false,
      w: n ? Math.round(n.getBoundingClientRect().width) : 0 };
  });
`);
check('номер есть в каждой карточке', num.every(n => n.text && /№/.test(n.text)), JSON.stringify(num.map(n => n.text)));
check('номер видим', num.every(n => n.visible && n.w > 10), JSON.stringify(num.map(n => n.w)));

/* ---------- 9. карточка: только кнопка «Выдан» ---------- */
const card = await ev(`
  const s = window.__kugoo.state;
  s.orders.push({ id:'o4', number:'444', date:'2026-11-30', customer:'Новый', phone:'',
    address:'Москва, Тверская 2', metro:'', amount:500, note:'', photos:[],
    status:'new', done:false, created:Date.now() });
  window.__kugoo.save();
  window.__kugoo.render();
  await new Promise(r => setTimeout(r, 400));
  const c = document.querySelector('.order-card.st-new');
  if (!c) return { missing: true };
  return {
    statusBtns: c.querySelectorAll('[data-ostatus]').length,
    labels: [...c.querySelectorAll('[data-ostatus]')].map(b => b.textContent.trim()),
    hasTransit: [...c.querySelectorAll('[data-ostatus]')].some(b => b.getAttribute('data-ostatus') === 'transit'),
    hasDoneBtn: !!c.querySelector('.done-btn')
  };
`);
check('в карточке одна кнопка закрытия', card.statusBtns === 1, String(card.statusBtns));
check('это кнопка «Закрыть заказ»', /Закрыть заказ/.test(card.labels[0] || ''), card.labels.join(','));
check('кнопки «в пути» нет', card.hasTransit === false);
check('кнопка «Выдан» оформлена отдельно', card.hasDoneBtn === true);

/* ---------- 10. ошибки ---------- */
const realErrs = errs.filter(e => !/favicon|Failed to load resource/i.test(e));
check('нет JS-исключений', realErrs.length === 0, realErrs.slice(0, 2).join(' | '));

console.log('\n' + '='.repeat(54));
console.log(fail ? 'ПРОВАЛЕНО: ' + fail + ' из ' + (pass + fail) : 'ВСЕ ' + pass + ' ПРОВЕРОК ПРОЙДЕНЫ');

ws.close(); chrome.kill(); await sleep(300);
try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);

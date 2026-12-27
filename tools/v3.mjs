/* Тест новых функций v3.0: выбор при плюсе, палитра, план, кастомные окна */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const URL_BASE = process.argv[2] || 'http://127.0.0.1:8765/';
const CDP_PORT = Number(process.argv[3] || 14701);
const CHROME = ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].find(p => fs.existsSync(p));
const profile = path.join(process.env.TEMP, 'kugoo-v3-' + Date.now());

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

let pass = 0, fail = 0;
const check = (n, ok, x = '') => { ok ? pass++ : fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + n + (x ? '   ' + x : '')); };

await send('Page.enable'); await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await send('Page.navigate', { url: URL_BASE });
await sleep(3200);
await ev(`localStorage.clear(); return 1;`);
await send('Page.reload'); await sleep(3200);

/* ---------- 1. метро-модуль ---------- */
const metro = await ev(`
  return {
    loaded: !!window.KugooMetro,
    stations: window.KugooMetro ? window.KugooMetro.stations : 0,
    fromText: window.KugooMetro ? window.KugooMetro.fromText('Москва, м. Лубянка, ул. Никольская 1') : null,
    fromText2: window.KugooMetro ? window.KugooMetro.fromText('метро Павелецкая, Садовническая 5') : null,
    nearest: window.KugooMetro ? window.KugooMetro.nearest(55.7597, 37.6269) : null
  };
`);
check('модуль метро загружен', metro.loaded === true);
check('в базе много станций', metro.stations >= 150, String(metro.stations));
check('находит станцию из текста', metro.fromText && metro.fromText.name === 'Лубянка', metro.fromText ? metro.fromText.name : 'нет');
check('находит станцию из текста (2)', metro.fromText2 && metro.fromText2.name === 'Павелецкая', metro.fromText2 ? metro.fromText2.name : 'нет');
check('ближайшая по координатам', metro.nearest && metro.nearest.name === 'Лубянка', metro.nearest ? metro.nearest.name : 'нет');

/* ---------- 2. плюс открывает выбор ---------- */
await ev(`document.querySelector('[data-view="dash"]').click(); return 1;`);
await sleep(400);
const chooser = await ev(`
  document.querySelector('.top-actions [data-act="add"]').click();
  await new Promise(r => setTimeout(r, 400));
  const root = document.querySelector('#createRoot');
  const card = root ? root.querySelector('.quick-inner') : null;
  return {
    open: root ? root.classList.contains('on') : false,
    hasShift: !!document.querySelector('[data-create="shift"]'),
    hasOrder: !!document.querySelector('[data-create="order"]'),
    hasDeposit: !!document.querySelector('[data-create="deposit"]'),
    hasSpend: !!document.querySelector('[data-create="spend"]'),
    tiles: document.querySelectorAll('[data-create]').length,
    bottomSheet: card ? (function(){
      const r = card.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const nearBottom = r.bottom > window.innerHeight - 60;
      const hCentered = Math.abs(cx - window.innerWidth / 2) < 12;
      return nearBottom && hCentered ? 'bottom' : 'нет';
    })() : null,
    title: root ? (root.querySelector('.quick-head b') || {}).textContent : null
  };
`);
check('плюс открывает выбор', chooser.open === true);
check('есть выбор «Смена»', chooser.hasShift === true);
check('есть выбор «Заказ»', chooser.hasOrder === true);
check('панель снизу по центру', chooser.bottomSheet === 'bottom', chooser.bottomSheet);
check('пять действий на выбор', chooser.tiles === 5, String(chooser.tiles));
check('есть выбор «Приход»', chooser.hasDeposit === true);
check('есть выбор «Расход»', chooser.hasSpend === true);
check('заголовок окна', /Что добавить/.test(chooser.title || ''), chooser.title);

/* выбор «Заказ» ведёт в форму заказа */
const toOrder = await ev(`
  document.querySelector('[data-create="order"]').click();
  await new Promise(r => setTimeout(r, 500));
  return {
    modal: !!document.querySelector('.modal-root.open'),
    title: document.querySelector('#oTitle') ? document.querySelector('#oTitle').textContent : null,
    hasTotal: !!document.querySelector('#oTotal'),
    hasMetro: !!document.querySelector('#oMetro'),
    metroHint: document.querySelector('#oMetroHint') ? document.querySelector('#oMetroHint').textContent : null
  };
`);
check('выбор «Заказ» открывает форму', toOrder.modal === true, toOrder.title);
check('есть поле «Итого по накладной»', toOrder.hasTotal === true);
check('есть поле метро', toOrder.hasMetro === true);
check('подсказка про авто-метро', /подставится/.test(toOrder.metroHint || ''), toOrder.metroHint);

/* ---------- 3. авто-метро по адресу ---------- */
const autoMetro = await ev(`
  const a = document.querySelector('#oAddress');
  const m = document.querySelector('#oMetro');
  a.value = 'Москва, Тверская улица, 1';
  a.dispatchEvent(new Event('blur', { bubbles: true }));
  await new Promise(r => setTimeout(r, 4000));
  return { value: m.value, hint: document.querySelector('#oMetroHint')?.textContent };
`);
check('метро подставилось по адресу', (autoMetro.value || '').length > 2, autoMetro.value + ' / ' + autoMetro.hint);
check('метро есть в базе станций', await ev(`
  const name = document.querySelector('#oMetro').value;
  if (!name) return false;
  const all = window.KugooMetro.list().map(s => s.name);
  return all.indexOf(name) > -1;
`) === true, autoMetro.value);

/* ---------- 4. закрытие окна ---------- */
await ev(`document.querySelector('.modal [data-close]').click(); return 1;`);
await sleep(300);

/* ---------- 5. кастомное окно подтверждения ---------- */
const ask = await ev(`
  document.querySelector('[data-view="orders"]').click();
  await new Promise(r => setTimeout(r, 500));
  return { ok: true };
`);
const delAsk = await ev(`
  /* создаём заказ, чтобы было что удалять */
  const s = window.__kugoo.state;
  s.orders = [{ id:'x1', number:'999', date:'2026-11-30', customer:'Тест', phone:'',
    address:'Москва, Тверская 1', metro:'Тверская', amount:700, total:28900,
    note:'', photos:[], status:'new', done:false, created:Date.now() }];
  window.__kugoo.save();
  window.__kugoo.render();
  await new Promise(r => setTimeout(r, 500));

  document.querySelector('[data-odel]').click();
  await new Promise(r => setTimeout(r, 400));

  const root = document.querySelector('#askRoot');
  const nativeConfirm = typeof window.confirm === 'function';
  return {
    custom: root ? root.classList.contains('on') : false,
    title: root ? root.querySelector('h3').textContent : null,
    text: root ? root.querySelector('p').textContent : null,
    hasYes: !!document.querySelector('[data-ask="yes"]'),
    hasNo: !!document.querySelector('[data-ask="no"]'),
    danger: root ? !!root.querySelector('.ask-ico.danger') : false
  };
`);
check('удаление спрашивает в своём окне', delAsk.custom === true);
check('заголовок окна удаления', /Удалить заказ/.test(delAsk.title || ''), delAsk.title);
check('есть кнопка «Удалить»', delAsk.hasYes === true);
check('есть кнопка «Отмена»', delAsk.hasNo === true);
check('опасное действие красное', delAsk.danger === true);

/* отмена не удаляет */
const cancelDel = await ev(`
  document.querySelector('[data-ask="no"]').click();
  await new Promise(r => setTimeout(r, 400));
  return { orders: window.__kugoo.state.orders.length };
`);
check('отмена не удаляет заказ', cancelDel.orders === 1, String(cancelDel.orders));

/* ---------- 6. две цены в карточке ---------- */
const twoPrices = await ev(`
  const card = document.querySelector('.order-card');
  const m = document.querySelector('[data-odetail]');
  m.click();
  await new Promise(r => setTimeout(r, 500));
  const modal = document.querySelector('.modal-view');
  const text = modal ? modal.innerText : '';
  return {
    cardHasAmount: !!card.querySelector('.order-amt'),
    viewHasTotal: /Итого|накладн/i.test(text),
    viewText: text.slice(0, 200)
  };
`);
check('в карточке есть сумма', twoPrices.cardHasAmount === true);

/* ---------- 7. палитра акцента ---------- */
await ev(`document.querySelector('.modal-view [data-close]')?.click(); return 1;`);
await sleep(300);
const accent = await ev(`
  document.querySelector('[data-view="settings"]').click();
  await new Promise(r => setTimeout(r, 600));

  const presets = document.querySelectorAll('[data-accent]');
  const swatches = document.querySelectorAll('.ap-swatch input[type="color"]');

  /* выбираем фиолетовый */
  const violet = [...presets].filter(p => p.getAttribute('data-accent') === '#6d4aff|#a78bfa')[0];
  if (violet) violet.click();
  await new Promise(r => setTimeout(r, 500));

  const rootStyle = document.documentElement.style.getPropertyValue('--accent');
  const saved = JSON.parse(localStorage.getItem('kugoo.accent') || 'null');

  return {
    presets: presets.length,
    swatches: swatches.length,
    accentVar: rootStyle,
    saved: saved,
    hasHexInputs: !!document.querySelector('#f-accHexA') && !!document.querySelector('#f-accHexB')
  };
`);
check('есть пресеты цвета', accent.presets >= 8, String(accent.presets));
check('есть 2 палитры RGB', accent.swatches === 2, String(accent.swatches));
check('цвет применился', accent.accentVar === '#6d4aff', accent.accentVar);
check('цвет сохранился', accent.saved && accent.saved.a === '#6d4aff', JSON.stringify(accent.saved));
check('есть поля HEX', accent.hasHexInputs === true);

/* сброс цвета */
const accentReset = await ev(`
  document.querySelector('[data-accent="reset"]').click();
  await new Promise(r => setTimeout(r, 400));
  return { accentVar: document.documentElement.style.getPropertyValue('--accent') };
`);
check('цвет сбрасывается', accentReset.accentVar === '', '"' + accentReset.accentVar + '"');

/* ---------- 8. план по дням в калькуляторе ---------- */
const plan = await ev(`
  document.querySelector('[data-view="calc"]').click();
  await new Promise(r => setTimeout(r, 600));

  const days = document.querySelectorAll('.plan-day');
  const inputs = document.querySelectorAll('.pd-input');
  const total = document.querySelector('.plan-total');

  /* ставим воскресенье = 3 */
  const last = document.querySelector('#f-plan6');
  if (last) { last.value = '3'; last.dispatchEvent(new Event('input', { bubbles: true })); }
  await new Promise(r => setTimeout(r, 500));

  return {
    days: days.length,
    inputs: inputs.length,
    totalText: total ? total.textContent.replace(/\\s+/g, ' ').trim() : null,
    planState: window.__kugoo.state.plan.slice(),
    hasToggle: !!document.querySelector('[data-act="plan-recalc"]')
  };
`);
check('план на 7 дней', plan.days === 7, String(plan.days));
check('7 полей ввода', plan.inputs === 7, String(plan.inputs));
check('воскресенье = 3', plan.planState[6] === 3, JSON.stringify(plan.planState));
check('итого за неделю считается', /за неделю/.test(plan.totalText || ''), plan.totalText);
check('есть кнопка «Пересчитать»', plan.hasToggle === true);

/* кнопка «Пересчитать» */
const planOn = await ev(`
  document.querySelector('[data-act="plan-recalc"]').click();
  await new Promise(r => setTimeout(r, 600));
  const total = document.querySelector('#planTotal');
  const note = document.querySelector('#planNote');
  return {
    total: total ? total.textContent.replace(/\\s+/g, ' ').trim() : null,
    note: note ? note.textContent.replace(/\\s+/g, ' ').trim() : null
  };
`);
check('пересчёт обновляет итог', /за неделю/.test(planOn.total || ''), planOn.total);
check('пересчёт показывает дату финиша', /недел/.test(planOn.note || ''), (planOn.note || '').slice(0, 80));

/* ---------- 9. маршрут на транспорте ---------- */
const route = await ev(`
  document.querySelector('[data-view="orders"]').click();
  await new Promise(r => setTimeout(r, 500));
  const links = [...document.querySelectorAll('.order-card a[href*="yandex"]')].map(a => a.getAttribute('href'));
  const route = links.filter(h => /rtt=mt/.test(h))[0] || null;
  const map = links.filter(h => /text=/.test(h))[0] || null;
  return { href: route, map: map, all: links };
`);
check('маршрут на общественном транспорте', /rtt=mt/.test(route.href || ''), (route.href || '').slice(0, 70));
check('есть ссылка «На карте»', !!route.map, (route.map || '').slice(0, 60));

/* ---------- 10. сайдбар «Смены» ---------- */
const nav = await ev(`
  const items = [...document.querySelectorAll('.nav-item span')].map(s => s.textContent);
  return { items };
`);
check('в сайдбаре «Смены»', nav.items.includes('Смены'), nav.items.join(', '));
check('нет «Журнал» в сайдбаре', !nav.items.includes('Журнал'), nav.items.join(', '));

/* ---------- 11. нет JS-исключений ---------- */
const realErrs = errs.filter(e => !/favicon|Failed to load resource|net::ERR|nominatim/i.test(e));
check('нет JS-исключений', realErrs.length === 0, realErrs.slice(0, 2).join(' | '));

console.log('\n' + '='.repeat(54));
console.log(fail ? 'ПРОВАЛЕНО: ' + fail + ' из ' + (pass + fail) : 'ВСЕ ' + pass + ' ПРОВЕРОК ПРОЙДЕНЫ');

ws.close(); chrome.kill(); await sleep(300);
try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);

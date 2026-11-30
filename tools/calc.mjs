/* Тест калькулятора заказов */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const URL_BASE = process.argv[2] || 'http://127.0.0.1:8765/';
const CDP_PORT = Number(process.argv[3] || 9911);
const CHROME = ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].find(p => fs.existsSync(p));
const profile = path.join(process.env.TEMP, 'kugoo-calc-' + Date.now());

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
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 980, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: URL_BASE });
await sleep(1500);
await ev(`localStorage.clear(); return 1;`);
await send('Page.reload'); await sleep(1400);

/* 1. пункт меню */
const nav = await ev(`
  const items = [...document.querySelectorAll('.nav-item')].map(b => ({
    view: b.getAttribute('data-view'), text: b.textContent.trim()
  }));
  return items;
`);
check('пункт «Калькулятор» в сайдбаре', nav.some(i => i.view === 'calc'), JSON.stringify(nav.map(i => i.view)));

/* 2. открытие раздела */
await ev(`document.querySelector('[data-view="calc"]').click(); return 1;`);
await sleep(400);
const opened = await ev(`
  return {
    title: document.querySelector('#pageTitle').textContent,
    hasRate: !!document.querySelector('#f-rate'),
    hasPerDay: !!document.querySelector('#f-perDay'),
    hasDate: !!document.querySelector('#f-calcDate'),
    kpis: document.querySelectorAll('.kpi').length,
    rateValue: document.querySelector('#f-rate')?.value,
    perDayValue: document.querySelector('#f-perDay')?.value
  };
`);
check('раздел открывается', opened.title === 'Калькулятор', opened.title);
check('поля ставки и заказов', opened.hasRate && opened.hasPerDay && opened.hasDate, JSON.stringify(opened));
check('ставка по умолчанию 700', opened.rateValue === '700', opened.rateValue);
check('заказов в день по умолчанию 20', opened.perDayValue === '20', opened.perDayValue);
check('виджеты калькулятора (4)', opened.kpis === 4, String(opened.kpis));

/* 3. расчёты по цели */
const calc = await ev(`
  const s = window.__kugoo.stats();
  const left = s.left;
  const kpis = [...document.querySelectorAll('.kpi')].map(k => ({
    label: k.querySelector('.kpi-label').textContent,
    val: k.querySelector('.kpi-val').textContent.trim()
  }));
  return { left, kpis };
`);
const expectedOrders = Math.ceil(calc.left / 700);
const expectedDays = Math.ceil(expectedOrders / 20);
const kpiMap = {};
calc.kpis.forEach(k => { kpiMap[k.label] = k.val.replace(/\u00A0/g, ' '); });

check('осталось до цели 120 000', calc.left === 120000, String(calc.left));
check('заказов до цели = ' + expectedOrders,
  kpiMap['Заказов до цели'] === String(expectedOrders), kpiMap['Заказов до цели']);
check('дней работы = ' + expectedDays,
  kpiMap['Дней работы'] === String(expectedDays), kpiMap['Дней работы']);
check('за день 14 000 (20 × 700)',
  (kpiMap['Заработаешь за день'] || '').includes('14 000'), kpiMap['Заработаешь за день']);

/* 4. живой пересчёт при смене ставки */
const rateChange = await ev(`
  const inp = document.querySelector('#f-rate');
  inp.value = '1000';
  inp.dispatchEvent(new Event('input', { bubbles: true }));
  await new Promise(r => setTimeout(r, 300));
  const kpis = [...document.querySelectorAll('.kpi')].map(k => ({
    label: k.querySelector('.kpi-label').textContent,
    val: k.querySelector('.kpi-val').textContent.trim()
  }));
  return { state: window.__kugoo.state.rate, kpis, out: document.querySelector('#calcOut').innerText.replace(/\\s+/g,' ') };
`);
const k2 = {};
rateChange.kpis.forEach(k => { k2[k.label] = k.val.replace(/\u00A0/g, ' '); });
check('ставка меняется на 1000', rateChange.state === 1000, String(rateChange.state));
check('заказов до цели пересчитано (120)', k2['Заказов до цели'] === '120', k2['Заказов до цели']);
check('дней пересчитано (6)', k2['Дней работы'] === '6', k2['Дней работы']);

/* 5. блок «к дате» */
const dateCalc = await ev(`
  const target = new Date(); target.setHours(0,0,0,0);
  target.setDate(target.getDate() + 10);
  const iso = target.getFullYear() + '-' + String(target.getMonth()+1).padStart(2,'0') + '-' + String(target.getDate()).padStart(2,'0');
  const inp = document.querySelector('#f-calcDate');
  inp.value = iso;
  inp.dispatchEvent(new Event('input', { bubbles: true }));
  await new Promise(r => setTimeout(r, 300));
  return { iso, out: document.querySelector('#calcOut').innerText.replace(/\\s+/g,' ') };
`);
check('к дате: 10 дней × 20 заказов = 200', /200/.test(dateCalc.out), dateCalc.out.slice(0, 120));
check('к дате: 200 × 1000 = 200 000 ₽', /200\s?000/.test(dateCalc.out), dateCalc.out.slice(0, 160));
check('к дате: сверх цели 80 000',
  (calc.left > 0 ? /80\s?000/.test(dateCalc.out) : true), dateCalc.out.slice(0, 200));

/* 6. сохранение */
await send('Page.reload'); await sleep(1500);
const persisted = await ev(`
  document.querySelector('[data-view="calc"]').click();
  await new Promise(r => setTimeout(r, 300));
  return {
    rate: window.__kugoo.state.rate,
    perDay: window.__kugoo.state.perDay,
    calcDate: window.__kugoo.state.calcDate,
    shownRate: document.querySelector('#f-rate')?.value
  };
`);
check('ставка сохраняется', persisted.rate === 1000, String(persisted.rate));
check('дата сохраняется', /^\d{4}-\d{2}-\d{2}$/.test(persisted.calcDate), persisted.calcDate);

/* 7. граничные случаи */
const edge = await ev(`
  const inp = document.querySelector('#f-perDay');
  inp.value = '0';
  inp.dispatchEvent(new Event('input', { bubbles: true }));
  await new Promise(r => setTimeout(r, 200));
  const a = window.__kugoo.state.perDay;
  inp.value = '999';
  inp.dispatchEvent(new Event('input', { bubbles: true }));
  await new Promise(r => setTimeout(r, 200));
  const b = window.__kugoo.state.perDay;
  inp.value = '20';
  inp.dispatchEvent(new Event('input', { bubbles: true }));
  await new Promise(r => setTimeout(r, 200));
  return { zero: a, huge: b };
`);
check('0 заказов не ломает (мин 1)', edge.zero === 1, String(edge.zero));
check('999 ограничивается 200', edge.huge === 200, String(edge.huge));

/* 8. ошибки */
check('нет JS-исключений', errs.filter(e => !/favicon/i.test(e)).length === 0, errs.slice(0, 2).join(' | '));

console.log('\n' + '='.repeat(52));
console.log(fail ? 'ПРОВАЛЕНО: ' + fail + ' из ' + (pass + fail) : 'ВСЕ ' + pass + ' ПРОВЕРОК ПРОЙДЕНЫ');

ws.close(); chrome.kill(); await sleep(300);
try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);

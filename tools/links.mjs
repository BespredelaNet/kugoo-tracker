/* Переходы из уведомления и быстрых ссылок Android */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const URL_BASE = process.argv[2] || 'http://127.0.0.1:8765/';
const CDP_PORT = Number(process.argv[3] || 10801);
const CHROME = ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].find(p => fs.existsSync(p));
const profile = path.join(process.env.TEMP, 'kugoo-link-' + Date.now());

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

/* готовим заказ в работе */
await ev(`
  localStorage.clear();
  localStorage.setItem('kugoo.v2', JSON.stringify({
    goal: 120000, deadline: '2027-02-25', start: 0, mode: 'duo', cutType: 'first',
    cut: 2500, cutPercent: 50, shiftsPerWeek: 2, rate: 700, perDay: 20, calcDate: '',
    countOrders: true, scanPhotos: true, autoOcr: true, notifyOrders: false, deadlineMigrated: true,
    entries: [],
    orders: [{ id:'zz1', number:'9012', date:'2026-11-30', customer:'Иван', phone:'+79991234567',
      address:'Москва, Ленина 5', metro:'Лубянка', amount:700, note:'', photos:[],
      status:'new', done:false, created: Date.now() }]
  }));
  return 1;
`);

/* ---------- 1. ?done=<id> закрывает заказ ---------- */
await send('Page.navigate', { url: URL_BASE + '?done=zz1' });
await sleep(3500);
const deep = await ev(`
  return {
    status: window.__kugoo.state.orders[0] ? window.__kugoo.state.orders[0].status : null,
    saved: window.__kugoo.stats().saved,
    left: window.__kugoo.stats().left,
    search: location.search,
    toast: document.querySelector('#toast') ? document.querySelector('#toast').textContent : ''
  };
`);
check('ссылка ?done закрывает заказ', deep.status === 'done', deep.status);
check('сумма вычтена', deep.left === 119300, String(deep.left));
check('параметр убран из адреса', deep.search === '', '"' + deep.search + '"');

/* ---------- 2. ?go=orders ---------- */
await ev(`localStorage.removeItem('kugoo.v3'); return 1;`);
await send('Page.navigate', { url: URL_BASE + '?go=orders' });
await sleep(3200);
const goOrders = await ev(`
  return { view: window.__kugoo.ui.view, title: document.querySelector('#pageTitle').textContent,
    search: location.search, cards: document.querySelectorAll('.order-card').length };
`);
check('?go=orders открывает заказы', goOrders.view === 'orders', goOrders.view);
check('заголовок раздела верный', goOrders.title === 'Заказы', goOrders.title);
check('параметр убран', goOrders.search === '');

/* ---------- 3. ?go=orders&add=order ---------- */
await send('Page.navigate', { url: URL_BASE + '?go=orders&add=order' });
await sleep(3800);
const goAdd = await ev(`
  return {
    view: window.__kugoo.ui.view,
    modal: !!document.querySelector('.modal-root.open'),
    hasNumber: !!document.querySelector('#oNumber'),
    search: location.search
  };
`);
check('?add=order сразу открывает форму', goAdd.modal === true);
check('в форме есть номер заказа', goAdd.hasNumber === true);
check('параметры убраны', goAdd.search === '');

/* ---------- 4. ?go=calc ---------- */
await send('Page.navigate', { url: URL_BASE + '?go=calc' });
await sleep(3200);
const goCalc = await ev(`return { view: window.__kugoo.ui.view };`);
check('?go=calc открывает калькулятор', goCalc.view === 'calc', goCalc.view);

/* ---------- 5. обычный запуск без параметров ---------- */
await send('Page.navigate', { url: URL_BASE });
await sleep(3000);
const plain = await ev(`
  return { view: window.__kugoo.ui.view, modal: !!document.querySelector('.modal-root.open'),
    dock: document.querySelector('#dock') ? !document.querySelector('#dock').hidden : false };
`);
check('обычный запуск — обзор', plain.view === 'dash', plain.view);
check('модалка не открыта', plain.modal === false);

/* ---------- 6. мусор в параметрах не ломает ---------- */
await send('Page.navigate', { url: URL_BASE + '?go=trap&done=%00&add=xxx' });
await sleep(3000);
const junk = await ev(`
  return { view: window.__kugoo.ui.view, hasView: !!document.querySelector('#view').innerText.trim() };
`);
check('мусорные параметры не ломают приложение', junk.hasView === true, junk.view);

const realErrs = errs.filter(e => !/favicon|Failed to load resource|net::ERR/i.test(e));
check('нет JS-исключений', realErrs.length === 0, realErrs.slice(0, 2).join(' | '));

console.log('\n' + '='.repeat(54));
console.log(fail ? 'ПРОВАЛЕНО: ' + fail + ' из ' + (pass + fail) : 'ВСЕ ' + pass + ' ПРОВЕРОК ПРОЙДЕНЫ');

ws.close(); chrome.kill(); await sleep(300);
try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);
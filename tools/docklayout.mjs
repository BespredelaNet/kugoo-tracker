/* Проверка плавающего дока на разных ширинах: не вылезает, не перекрывает важное */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const URL_BASE = process.argv[2] || 'http://127.0.0.1:8765/';
const CDP_PORT = Number(process.argv[3] || 9951);
const CHROME = ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].find(p => fs.existsSync(p));
const profile = path.join(process.env.TEMP, 'kugoo-docklay-' + Date.now());

const chrome = spawn(CHROME, ['--headless=new','--disable-gpu','--hide-scrollbars','--no-first-run',
  '--no-default-browser-check','--remote-debugging-port=' + CDP_PORT, '--user-data-dir=' + profile,
  '--window-size=1440,1000','about:blank'], { stdio: 'ignore' });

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
let id = 0; const pending = new Map();
ws.addEventListener('message', e => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result); pending.delete(m.id); }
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
await send('Page.navigate', { url: URL_BASE });
await sleep(2500);

/* три заказа в работе + длинные адреса */
await ev(`
  const s = window.__kugoo.state;
  s.entries = [];
  s.orders = [
    { id:'d1', number:'1024-АБВ', date:'2026-11-30', customer:'Иван Петров-Смирновский',
      phone:'+79991234567', address:'Москва, улица Ленина, дом 5, корпус 2, квартира 112',
      metro:'Лубянка', amount:12500, note:'', photos:[], status:'new', done:false, created:Date.now() },
    { id:'d2', number:'2048', date:'2026-11-30', customer:'Мария', phone:'+79005553535',
      address:'Санкт-Петербург, Невский проспект, 28', metro:'Гостиный двор',
      amount:700, note:'', photos:[], status:'new', done:false, created:Date.now() },
    { id:'d3', number:'77', date:'2026-11-30', customer:'Пётр', phone:'',
      address:'Казань, Баумана 9', metro:'', amount:900, note:'', photos:[],
      status:'new', done:false, created:Date.now() }
  ];
  localStorage.setItem('kugoo.v2', JSON.stringify(s));
  return 1;
`);
await send('Page.reload'); await sleep(2500);

const WIDTHS = [1440, 1280, 1024, 900, 768, 600, 430, 390, 360];
const problems = [];

for (const w of WIDTHS) {
  const h = w < 800 ? 844 : 980;
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 800 });
  await sleep(450);

  const r = await ev(`
    document.querySelector('[data-view="dash"]').click();
    await new Promise(r => setTimeout(r, 400));
    const d = document.querySelector('#dock');
    if (!d || d.hidden) return { missing: true };
    const rect = d.getBoundingClientRect();
    const inner = d.querySelector('.dock-inner').getBoundingClientRect();
    const vw = window.innerWidth, vh = window.innerHeight;

    // переполнение внутри дока
    const overflow = [];
    d.querySelectorAll('*').forEach(el => {
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || el.clientWidth === 0) return;
      if (el.namespaceURI === 'http://www.w3.org/2000/svg') return;
      if (cs.textOverflow === 'ellipsis' || cs.overflowX === 'hidden' || cs.overflowX === 'auto') return;
      if (el.scrollWidth > el.clientWidth + 2) {
        const cls = typeof el.className === 'string' ? el.className : el.tagName;
        overflow.push(cls.split(' ')[0] + ' ' + el.scrollWidth + '>' + el.clientWidth);
      }
    });

    // перекрывает ли док кнопку «Добавить» в сайдбаре
    const addBtn = document.querySelector('.side-goal .btn.primary');
    let coversAdd = false;
    if (addBtn) {
      const a = addBtn.getBoundingClientRect();
      coversAdd = !(inner.right < a.left || inner.left > a.right || inner.bottom < a.top || inner.top > a.bottom);
    }

    return {
      missing: false,
      insideX: rect.left >= -2 && rect.right <= vw + 2,
      insideY: rect.top >= -2 && rect.bottom <= vh + 2,
      width: Math.round(rect.width),
      right: Math.round(vw - rect.right),
      bottom: Math.round(vh - rect.bottom),
      overflow: overflow.slice(0, 4),
      coversAdd,
      docScroll: document.documentElement.scrollWidth > vw + 1,
      items: d.querySelectorAll('.dock-item').length
    };
  `);

  if (r.missing) { problems.push(w + 'px: дока нет'); continue; }
  if (!r.insideX || !r.insideY) problems.push(w + 'px: док выходит за экран');
  if (r.overflow.length) problems.push(w + 'px: переполнение в доке — ' + r.overflow.join(', '));
  if (r.coversAdd) problems.push(w + 'px: док перекрывает кнопку «Добавить»');
  if (r.docScroll) problems.push(w + 'px: появился горизонтальный скролл');
  if (r.items !== 3) problems.push(w + 'px: в доке ' + r.items + ' заказов вместо 3');

  console.log(w + 'px: ширина ' + r.width + ', отступы ' + r.right + '/' + r.bottom + ', заказов ' + r.items +
    (r.overflow.length ? ' ПЕРЕПОЛНЕНИЕ' : '') + (r.coversAdd ? ' ПЕРЕКРЫТИЕ' : ''));
}

check('док корректен на всех 9 ширинах', problems.length === 0, problems.slice(0, 3).join(' | '));

/* свёрнутый док */
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
await sleep(400);
const collapse = await ev(`
  const d = document.querySelector('#dock');
  const before = { collapsed: d.classList.contains('collapsed'), h: Math.round(d.getBoundingClientRect().height) };
  document.querySelector('[data-dockhead]').click();
  await new Promise(r => setTimeout(r, 400));
  const after = { collapsed: d.classList.contains('collapsed'), h: Math.round(d.getBoundingClientRect().height) };
  return { before, after };
`);
check('док сворачивается', collapse.after.collapsed === true && collapse.after.h < collapse.before.h,
  collapse.before.h + ' → ' + collapse.after.h);

/* на пустом состоянии дока нет */
const empty = await ev(`
  const s = window.__kugoo.state;
  s.orders = [];
  window.__kugoo.save();
  window.__kugoo.render();
  await new Promise(r => setTimeout(r, 400));
  return { hidden: document.querySelector('#dock').hidden };
`);
check('без заказов док скрыт', empty.hidden === true);

console.log('\n' + '='.repeat(52));
console.log(fail ? 'ПРОВАЛЕНО: ' + fail + ' из ' + (pass + fail) : 'ВСЕ ' + pass + ' ПРОВЕРОК ПРОЙДЕНЫ');

ws.close(); chrome.kill(); await sleep(300);
try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);

/* Тест командной палитры Ctrl+K */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const URL_BASE = process.argv[2] || 'http://127.0.0.1:8765/';
const CDP_PORT = Number(process.argv[3] || 9091);
const CHROME = ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].find(p => fs.existsSync(p));
const profile = path.join(process.env.TEMP, 'kugoo-pal-' + Date.now());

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

/* 1. открытие по Ctrl+K */
const opened = await ev(`
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }));
  await new Promise(r => setTimeout(r, 300));
  return {
    exists: !!document.querySelector('#palette'),
    items: document.querySelectorAll('.palette-item').length,
    focused: document.activeElement === document.querySelector('#palInput')
  };
`);
check('Ctrl+K открывает палитру', opened.exists === true);
check('список команд отрисован', opened.items >= 10, String(opened.items));
check('фокус в поле ввода', opened.focused === true);

/* 2. поиск */
const filtered = await ev(`
  const inp = document.querySelector('#palInput');
  inp.value = 'заказ';
  inp.dispatchEvent(new Event('input', { bubbles: true }));
  await new Promise(r => setTimeout(r, 200));
  return {
    items: document.querySelectorAll('.palette-item').length,
    titles: [...document.querySelectorAll('.palette-item b')].map(b => b.textContent)
  };
`);
check('поиск фильтрует команды', filtered.items > 0 && filtered.items < opened.items, JSON.stringify(filtered));
check('найдены команды про заказы', filtered.titles.some(t => /заказ/i.test(t)), filtered.titles.join(','));

/* 3. навигация стрелками */
const arrows = await ev(`
  const inp = document.querySelector('#palInput');
  inp.value = '';
  inp.dispatchEvent(new Event('input', { bubbles: true }));
  await new Promise(r => setTimeout(r, 200));
  const before = document.querySelector('.palette-item.on b').textContent;
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
  await new Promise(r => setTimeout(r, 150));
  const after = document.querySelector('.palette-item.on b').textContent;
  return { before, after };
`);
check('стрелка вниз меняет выбор', arrows.before !== arrows.after, arrows.before + ' → ' + arrows.after);

/* 4. выполнение команды → переход в раздел */
const navigate = await ev(`
  const inp = document.querySelector('#palInput');
  inp.value = 'календарь';
  inp.dispatchEvent(new Event('input', { bubbles: true }));
  await new Promise(r => setTimeout(r, 200));
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await new Promise(r => setTimeout(r, 500));
  return {
    paletteGone: !document.querySelector('#palette'),
    page: document.querySelector('#pageTitle').textContent,
    bodyOverflow: document.body.style.overflow
  };
`);
check('Enter выполняет команду', navigate.paletteGone === true);
check('переход в раздел Календарь', navigate.page === 'Календарь', navigate.page);
check('скролл разблокирован', navigate.bodyOverflow === '', JSON.stringify(navigate.bodyOverflow));

/* 5. Esc закрывает */
const esc = await ev(`
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }));
  await new Promise(r => setTimeout(r, 300));
  const wasOpen = !!document.querySelector('#palette');
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await new Promise(r => setTimeout(r, 250));
  return { wasOpen, closed: !document.querySelector('#palette') };
`);
check('Esc закрывает палитру', esc.wasOpen && esc.closed, JSON.stringify(esc));

/* 6. команда «Добавить заказ» открывает модалку */
const addOrder = await ev(`
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }));
  await new Promise(r => setTimeout(r, 300));
  const inp = document.querySelector('#palInput');
  inp.value = 'заказ';
  inp.dispatchEvent(new Event('input', { bubbles: true }));
  await new Promise(r => setTimeout(r, 200));
  const items = [...document.querySelectorAll('.palette-item')];
  const target = items.find(i => /Добавить заказ/.test(i.textContent));
  if (!target) return { found: false, titles: items.map(i => i.textContent) };
  target.click();
  await new Promise(r => setTimeout(r, 600));
  return { found: true, modal: !!document.querySelector('.modal-root.open'), hasDrop: !!document.querySelector('#dropZone') };
`);
check('команда «Добавить заказ» работает', addOrder.found && addOrder.modal && addOrder.hasDrop, JSON.stringify(addOrder).slice(0, 120));

await ev(`document.querySelector('.modal [data-close]').click(); return 1;`);
await sleep(300);

/* 7. командная палитра на мобильном */
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
await sleep(400);
const mobile = await ev(`
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }));
  await new Promise(r => setTimeout(r, 400));
  const p = document.querySelector('.palette');
  const r = p ? p.getBoundingClientRect() : null;
  const out = {
    exists: !!p,
    fitsWidth: r ? r.right <= window.innerWidth + 1 && r.left >= -1 : false,
    notes: document.querySelectorAll('.palette-item').length
  };
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  return out;
`);
check('палитра на мобильном', mobile.exists && mobile.fitsWidth, JSON.stringify(mobile));

/* 8. ошибки */
check('нет JS-исключений', errs.filter(e => !/favicon/i.test(e)).length === 0, errs.slice(0, 2).join(' | '));

console.log('\n' + '='.repeat(52));
console.log(fail ? 'ПРОВАЛЕНО: ' + fail + ' из ' + (pass + fail) : 'ВСЕ ' + pass + ' ПРОВЕРОК ПРОЙДЕНЫ');

ws.close(); chrome.kill(); await sleep(300);
try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);
/* проверка выбора станции метро из списка */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const URL_BASE = process.argv[2] || 'http://127.0.0.1:8765/';
const CDP_PORT = Number(process.argv[3] || 14901);
const CHROME = ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].find(p => fs.existsSync(p));
const profile = path.join(process.env.TEMP, 'kugoo-ml-' + Date.now());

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

/* открываем форму заказа */
await ev(`document.querySelector('[data-view="orders"]').click(); return 1;`);
await sleep(500);
await ev(`document.querySelector('[data-act="add"]').click(); return 1;`);
await sleep(600);

const picker = await ev(`
  const btn = document.querySelector('.metro-pick');
  const exists = !!btn;
  if (btn) btn.click();
  await new Promise(r => setTimeout(r, 500));
  const root = document.querySelector('#metroRoot');
  const rows = document.querySelectorAll('.metro-row');
  return {
    exists,
    open: root ? root.classList.contains('on') : false,
    rows: rows.length,
    first: rows[0] ? rows[0].querySelector('.mr-name').textContent : null,
    hasSearch: !!document.querySelector('#metroSearch'),
    inViewport: root ? (function(){
      const r = root.querySelector('.metro-card').getBoundingClientRect();
      return r.top >= -2 && r.bottom <= window.innerHeight + 2 && r.left >= -2 && r.right <= window.innerWidth + 2;
    })() : false
  };
`);
check('кнопка выбора станции есть', picker.exists === true);
check('список станций открывается', picker.open === true);
check('в списке много станций', picker.rows > 30, String(picker.rows));
check('есть поиск по станциям', picker.hasSearch === true);
check('список влезает в экран', picker.inViewport === true);

const search = await ev(`
  const inp = document.querySelector('#metroSearch');
  inp.value = 'лубян';
  inp.dispatchEvent(new Event('input', { bubbles: true }));
  await new Promise(r => setTimeout(r, 350));
  const rows = [...document.querySelectorAll('.metro-row .mr-name')].map(e => e.textContent);
  return { rows };
`);
check('поиск фильтрует станции', search.rows.length === 1 && search.rows[0] === 'Лубянка', search.rows.join(','));

const chosen = await ev(`
  document.querySelector('.metro-row').click();
  await new Promise(r => setTimeout(r, 400));
  return {
    value: document.querySelector('#oMetro') ? document.querySelector('#oMetro').value : null,
    closed: !document.querySelector('#metroRoot')
  };
`);
check('станция подставилась в поле', chosen.value === 'Лубянка', chosen.value);
check('список закрылся', chosen.closed === true);

const realErrs = errs.filter(e => !/favicon|Failed to load resource|net::ERR/i.test(e));
check('нет JS-исключений', realErrs.length === 0, realErrs.slice(0, 2).join(' | '));

console.log('\n' + '='.repeat(54));
console.log(fail ? 'ПРОВАЛЕНО: ' + fail + ' из ' + (pass + fail) : 'ВСЕ ' + pass + ' ПРОВЕРОК ПРОЙДЕНЫ');

ws.close(); chrome.kill(); await sleep(300);
try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);

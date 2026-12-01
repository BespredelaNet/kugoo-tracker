/* Проверка зоны загрузки фото на мобильном */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const URL_BASE = process.argv[2] || 'http://127.0.0.1:8765/';
const CDP_PORT = Number(process.argv[3] || 13501);
const CHROME = ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].find(p => fs.existsSync(p));
const profile = path.join(process.env.TEMP, 'kugoo-zone-' + Date.now());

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
await sleep(3000);
await ev(`localStorage.clear(); return 1;`);
await send('Page.reload'); await sleep(3000);

/* ---------- 1. форма заказа открывается ---------- */
await ev(`document.querySelector('[data-view="orders"]').click(); return 1;`);
await sleep(500);
await ev(`document.querySelector('[data-act="add-order"]').click(); return 1;`);
await sleep(500);

/* ---------- 2. зона загрузки есть ---------- */
const zone = await ev(`
  const dz = document.querySelector('#dropZone');
  return {
    exists: !!dz,
    clickable: dz ? getComputedStyle(dz).cursor === 'pointer' : false,
    input: !!document.querySelector('#photoInput'),
    inputCapture: document.querySelector('#photoInput') ? document.querySelector('#photoInput').getAttribute('capture') : null,
    inputMultiple: document.querySelector('#photoInput') ? document.querySelector('#photoInput').hasAttribute('multiple') : null
  };
`);
check('зона загрузки есть', zone.exists === true);
check('зона кликабельная', zone.clickable === true);
check('input есть', zone.input === true);
check('input поддерживает capture', zone.inputCapture !== null, zone.inputCapture);

/* ---------- 3. выбор источника открывается ---------- */
const sheet = await ev(`
  document.querySelector('#dropZone').click();
  await new Promise(r => setTimeout(r, 400));
  const s = document.querySelector('#photoSource');
  return {
    open: !!s,
    items: s ? s.querySelectorAll('[data-src]').length : 0,
    camera: s ? s.querySelector('[data-src="camera"]') !== null : false,
    gallery: s ? s.querySelector('[data-src="gallery"]') !== null : false,
    files: s ? s.querySelector('[data-src="files"]') !== null : false
  };
`);
check('шторка выбора открылась', sheet.open === true);
check('есть 4 варианта (включая Отмена)', sheet.items === 4, String(sheet.items));
check('есть камера', sheet.camera === true);
check('есть галерея', sheet.gallery === true);
check('есть файлы', sheet.files === true);

/* ---------- 4. выбор камеры ставит capture ---------- */
await ev(`
  document.querySelector('[data-src="camera"]').click();
  await new Promise(r => setTimeout(r, 300));
  const inp = document.querySelector('#photoInput');
  return {
    capture: inp ? inp.getAttribute('capture') : null,
    multiple: inp ? inp.hasAttribute('multiple') : null
  };
`);
const cam = await ev(`
  const inp = document.querySelector('#photoInput');
  return { capture: inp ? inp.getAttribute('capture') : null, multiple: inp ? inp.hasAttribute('multiple') : null };
`);
check('capture=environment для камеры', cam.capture === 'environment', cam.capture);
check('multiple отключён для камеры', cam.multiple === false);

/* ---------- 5. выбор галереи ставит multiple ---------- */
const sheet2 = await ev(`
  document.querySelector('#dropZone').click();
  await new Promise(r => setTimeout(r, 400));
  document.querySelector('[data-src="gallery"]').click();
  await new Promise(r => setTimeout(r, 300));
  const inp = document.querySelector('#photoInput');
  return { capture: inp ? inp.getAttribute('capture') : null, multiple: inp ? inp.hasAttribute('multiple') : null };
`);
check('capture убран для галереи', sheet2.capture === null, sheet2.capture);
check('multiple включён для галереи', sheet2.multiple === true);

/* ---------- 6. нет JS-исключений ---------- */
const realErrs = errs.filter(e => !/favicon|Failed to load resource|net::ERR/i.test(e));
check('нет JS-исключений', realErrs.length === 0, realErrs.slice(0, 2).join(' | '));

console.log('\n' + '='.repeat(54));
console.log(fail ? 'ПРОВАЛЕНО: ' + fail + ' из ' + (pass + fail) : 'ВСЕ ' + pass + ' ПРОВЕРОК ПРОЙДЕНЫ');

ws.close(); chrome.kill(); await sleep(300);
try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);

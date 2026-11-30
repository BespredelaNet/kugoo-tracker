import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const URL_BASE = process.argv[2] || 'http://127.0.0.1:8765/';
const CDP_PORT = Number(process.argv[3] || 9941);
const OUT = path.resolve('preview');
fs.mkdirSync(OUT, { recursive: true });
const CHROME = ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'].find(p => fs.existsSync(p));
const profile = path.join(process.env.TEMP, 'kugoo-cshot-' + Date.now());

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
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result ?? m.error); pending.delete(m.id); }
});
const send = (m, p = {}) => { const i = ++id; ws.send(JSON.stringify({ id: i, method: m, params: p })); return new Promise(r => pending.set(i, r)); };
const ev = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: `(async()=>{ ${expr} })()`, returnByValue: true, awaitPromise: true });
  if (r?.exceptionDetails) return { __error: r.exceptionDetails.exception?.description };
  return r?.result?.value;
};

async function shot(name, full = true) {
  let r = await send('Page.captureScreenshot', { format: 'jpeg', quality: 82, captureBeyondViewport: full });
  if (!r || !r.data) r = await send('Page.captureScreenshot', { format: 'jpeg', quality: 82, captureBeyondViewport: false });
  if (!r || !r.data) { console.log('  !! ' + name); return; }
  fs.writeFileSync(path.join(OUT, name + '.jpg'), Buffer.from(r.data, 'base64'));
  console.log('  -> ' + name + '.jpg');
}

await send('Page.enable'); await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 980, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: URL_BASE });
await sleep(1400);

// демо-данные: немного смен, чтобы калькулятор был наглядным
await ev(`
  const s = window.__kugoo.state;
  const isoL = d => d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
  const today = new Date(); today.setHours(0,0,0,0);
  s.entries = [];
  for (let i = 0; i < 5; i++) {
    const d = new Date(today.getTime() - i * 2 * 864e5);
    s.entries.push({ id: 'c'+i, date: isoL(d), total: 14000, mode: 'duo', cut: 2500, note: 'заказы, день ' + (i+1) });
  }
  s.goal = 120000; s.start = 0; s.rate = 700; s.perDay = 20;
  localStorage.setItem('kugoo.v2', JSON.stringify(s));
  localStorage.setItem('kugoo.theme', 'dark');
  location.reload();
  return 1;
`);
await sleep(1600);

await ev(`document.querySelector('[data-view="calc"]').click(); return 1;`);
await sleep(500);
console.log('Калькулятор:');
await shot('09-calculator-dark');
await shot('09-calculator-dark-view', false);

await ev(`localStorage.setItem('kugoo.theme','light'); return 1;`);
await send('Page.reload'); await sleep(1500);
await ev(`document.querySelector('[data-view="calc"]').click(); return 1;`);
await sleep(400);
await shot('10-calculator-light');

// мобильный
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
await ev(`localStorage.setItem('kugoo.theme','dark'); return 1;`);
await send('Page.reload'); await sleep(1500);
await ev(`document.querySelector('[data-view="calc"]').click(); return 1;`);
await sleep(400);
await shot('11-calculator-mobile');

ws.close(); chrome.kill(); await sleep(300);
try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
console.log('\nГотово');
process.exit(0);

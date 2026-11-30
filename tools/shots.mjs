/* Скриншоты для показа: демо-данные, десктоп + мобайл, тёмная + светлая */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const URL_BASE = process.argv[2] || 'http://127.0.0.1:8765/';
const CDP_PORT = Number(process.argv[3] || 9401);
const OUT = path.resolve('preview');
fs.mkdirSync(OUT, { recursive: true });

const CHROME = ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].find(p => fs.existsSync(p));
const profile = path.join(process.env.TEMP, 'kugoo-shot-' + Date.now());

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

async function shot(name, full = false) {
  let r = await send('Page.captureScreenshot', { format: 'jpeg', quality: 82, captureBeyondViewport: full });
  if (!r || !r.data) {
    // слишком высокий кадр — снимаем только видимую область
    r = await send('Page.captureScreenshot', { format: 'jpeg', quality: 82, captureBeyondViewport: false });
  }
  if (!r || !r.data) { console.log('  !! ' + name + ' не снят'); return; }
  fs.writeFileSync(path.join(OUT, name + '.jpg'), Buffer.from(r.data, 'base64'));
  console.log('  -> ' + name + '.jpg');
}

await send('Page.enable'); await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 980, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: URL_BASE });
await sleep(1400);

// демо-данные
await ev(`
  const s = window.__kugoo.state;
  const notes = ['Центр, 4 часа','Парк Горького','Набережная','ТЦ Галерея','Утро, 3 часа','Вечер, 5 часов','Спальный район','Вокзал'];
  const totals = [2400, 3200, 1800, 4200, 3600, 5000, 2800, 4400, 3000, 3800, 2600, 4800, 3400, 5200, 2200, 4000];
  const base = new Date(); base.setDate(base.getDate() - 46);
  s.entries = [];
  let n = 0;
  for (let i = 0; i < 16; i++) {
    const d = new Date(base.getTime() + i * 3 * 864e5);
    const total = totals[i];
    const solo = i % 6 === 5;
    s.entries.push({
      id: 'demo' + i,
      date: d.toISOString().slice(0, 10),
      total,
      mode: solo ? 'solo' : 'duo',
      cut: solo ? 0 : Math.min(total, 2000),
      note: notes[i % notes.length]
    });
    n++;
  }
  s.goal = 120000; s.start = 8000; s.deadline = '2027-02-25'; s.shiftsPerWeek = 3;
  s.mode = 'duo'; s.cutType = 'first'; s.cut = 2000;
  localStorage.setItem('kugoo.v2', JSON.stringify(s));
  location.reload();
  return 1;
`);
await sleep(1800);

// тёмная
await ev(`localStorage.setItem('kugoo.theme','dark'); return 1;`);
await send('Page.reload'); await sleep(1600);
console.log('Тёмная тема:');
await shot('01-dashboard-dark', true);

await ev(`document.querySelector('[data-view="journal"]').click(); return 1;`);
await sleep(500);
await shot('02-journal-dark', true);

await ev(`document.querySelector('[data-view="calendar"]').click(); return 1;`);
await sleep(500);
await shot('03-calendar-dark', true);

await ev(`document.querySelector('[data-view="settings"]').click(); return 1;`);
await sleep(500);
await shot('04-settings-dark', true);

await ev(`document.querySelector('[data-view="dash"]').click(); return 1;`);
await sleep(400);
await ev(`document.querySelector('.top-actions [data-act="add"]').click(); return 1;`);
await sleep(400);
await ev(`
  const t = document.querySelector('#mTotal');
  t.value = '4200'; t.dispatchEvent(new Event('input', { bubbles: true }));
  const n = document.querySelector('#mNote');
  n.value = 'Вечерняя смена, центр'; n.dispatchEvent(new Event('input', { bubbles: true }));
  return 1;
`);
await sleep(300);
await shot('05-add-modal-dark');
await ev(`document.querySelector('.modal [data-close]').click(); return 1;`);
await sleep(250);

// светлая
await ev(`localStorage.setItem('kugoo.theme','light'); return 1;`);
await send('Page.reload'); await sleep(1600);
console.log('Светлая тема:');
await shot('06-dashboard-light', true);

// мобильная
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
await ev(`localStorage.setItem('kugoo.theme','dark'); return 1;`);
await send('Page.reload'); await sleep(1600);
console.log('Мобильная:');
await shot('07-mobile-dark', true);

await ev(`document.querySelector('#menuBtn').click(); return 1;`);
await sleep(500);
await shot('08-mobile-menu');

ws.close(); chrome.kill(); await sleep(300);
try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
console.log('\nГотово: ' + OUT);
process.exit(0);

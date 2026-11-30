import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const CDP_PORT = 9079;
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const profile = path.join(process.env.TEMP, 'kugoo-cal-' + Date.now());
const sleep = ms => new Promise(r => setTimeout(r, ms));

const chrome = spawn(CHROME, ['--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check',
  '--remote-debugging-port=' + CDP_PORT, '--user-data-dir=' + profile, 'about:blank'], { stdio: 'ignore' });

let wsUrl;
for (let i = 0; i < 60; i++) {
  try {
    const list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
    const p = list.find(t => t.type === 'page');
    if (p?.webSocketDebuggerUrl) { wsUrl = p.webSocketDebuggerUrl; break; }
  } catch {}
  await sleep(250);
}
const ws = new WebSocket(wsUrl);
await new Promise(r => ws.addEventListener('open', r));
let id = 0; const pending = new Map();
ws.addEventListener('message', e => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result); pending.delete(m.id); }
});
const send = (m, p = {}) => { const i = ++id; ws.send(JSON.stringify({ id: i, method: m, params: p })); return new Promise(r => pending.set(i, r)); };
const ev = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: `(async()=>{ ${expr} })()`, returnByValue: true, awaitPromise: true });
  if (r?.exceptionDetails) return { err: r.exceptionDetails.exception?.description };
  return r?.result?.value;
};

await send('Page.enable'); await send('Runtime.enable');
await send('Page.navigate', { url: 'http://127.0.0.1:8765/' });
await sleep(1600);

for (const w of [430, 390, 768, 1024]) {
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: 900, deviceScaleFactor: 1, mobile: w < 760 });
  await sleep(400);
  const r = await ev(`
    document.querySelector('[data-view="calendar"]').click();
    await new Promise(r => setTimeout(r, 400));
    const grid = document.querySelector('.cal-grid');
    const cell = document.querySelector('.cal-day:not(.blank)');
    if (!grid) return { err: 'нет сетки' };
    const cs = getComputedStyle(grid);
    const ccs = cell ? getComputedStyle(cell) : null;
    const gr = grid.getBoundingClientRect();
    const cr = cell ? cell.getBoundingClientRect() : null;
    return {
      gridW: Math.round(gr.width), scrollW: grid.scrollWidth,
      cols: cs.gridTemplateColumns,
      gap: cs.gap, pad: cs.padding, boxSizing: cs.boxSizing,
      cellW: cr ? Math.round(cr.width) : null,
      cellH: cr ? Math.round(cr.height) : null,
      square: cr ? (Math.abs(cr.width - cr.height) < 1.5) : null,
      cellPad: ccs ? ccs.padding : null,
      cellSizing: ccs ? ccs.boxSizing : null
    };
  `);
  console.log(w + 'px:', JSON.stringify(r));
}

ws.close(); chrome.kill(); await sleep(300);
try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}

/* быстрая проверка scan.enhance и ocrPrep через CDP */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const URL_BASE = process.argv[2] || 'http://127.0.0.1:8765/';
const CDP_PORT = Number(process.argv[3] || 12301);
const CHROME = ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].find(p => fs.existsSync(p));
const profile = path.join(process.env.TEMP, 'kugoo-scan-' + Date.now());

const chrome = spawn(CHROME, ['--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check',
  '--remote-debugging-port=' + CDP_PORT, '--user-data-dir=' + profile, 'about:blank'], { stdio: 'ignore' });

const sleep = ms => new Promise(r => setTimeout(r, ms));
let wsUrl;
for (let i = 0; i < 120; i++) {
  try {
    const list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
    const p = list.find(t => t.type === 'page');
    if (p?.webSocketDebuggerUrl) { wsUrl = p.webSocketDebuggerUrl; break; }
  } catch {}
  await sleep(250);
}
if (!wsUrl) { console.error('нет браузера'); process.exit(2); }
const ws = new WebSocket(wsUrl);
await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
let id = 0; const pending = new Map();
ws.addEventListener('message', e => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { const f = pending.get(m.id); pending.delete(m.id); m.error ? f.rej(new Error(JSON.stringify(m.error))) : f.res(m.result); }
});
const send = (m, p = {}) => { const i = ++id; ws.send(JSON.stringify({ id: i, method: m, params: p })); return new Promise((res, rej) => pending.set(i, { res, rej })); };
const ev = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: `(async()=>{ ${expr} })()`, returnByValue: true, awaitPromise: true });
  if (r?.exceptionDetails) return { __error: r.exceptionDetails.exception?.description || r.exceptionDetails.text };
  return r?.result?.value;
};

await send('Page.enable'); await send('Runtime.enable');
await send('Page.navigate', { url: URL_BASE });
await sleep(3000);

const scan = await ev(`
  const W = 900, H = 1200;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const x = c.getContext('2d');
  x.fillStyle = '#8f8a80'; x.fillRect(0,0,W,H);
  x.fillStyle = '#cfcac0'; x.fillRect(110,130,680,940);
  x.fillStyle = '#2a2a2a'; x.font = 'bold 40px Arial';
  x.fillText('НАКЛАДНАЯ', 300, 240);
  const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.92));
  const before = { w: W, h: H, size: blob.size };
  const out = await window.KugooScan.enhance(blob);
  return {
    before,
    after: { w: out.width, h: out.height, size: out.blob.size, trimmed: out.trimmed }
  };
`);
console.log('enhance:', JSON.stringify(scan).slice(0, 300));

const prep = await ev(`
  const W = 400, H = 300;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const x = c.getContext('2d');
  x.fillStyle = '#b0aca6'; x.fillRect(0,0,W,H);
  x.fillStyle = '#333'; x.font = '20px Arial'; x.fillText('ТЕСТ 12345', 40, 150);
  const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.9));
  const out = await window.KugooScan.ocrPrep(blob, 1400);
  const img = await window.KugooScan.loadImage(out);
  return { w: img.naturalWidth, h: img.naturalHeight, size: out.size, type: out.type };
`);
console.log('ocrPrep:', JSON.stringify(prep));

ws.close(); chrome.kill(); await sleep(300);
try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}

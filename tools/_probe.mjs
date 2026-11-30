import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const CDP_PORT = 9077;
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const profile = path.join(process.env.TEMP, 'kugoo-probe-' + Date.now());
const sleep = ms => new Promise(r => setTimeout(r, ms));

const chrome = spawn(CHROME, ['--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check',
  '--remote-debugging-port=' + CDP_PORT, '--user-data-dir=' + profile, '--window-size=1440,980','about:blank'], { stdio: 'ignore' });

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
  const r = await send('Runtime.evaluate', { expression: `(()=>{ ${expr} })()`, returnByValue: true });
  return r?.result?.value;
};

await send('Page.enable'); await send('Runtime.enable');
await send('Page.navigate', { url: 'http://127.0.0.1:8765/' });
await sleep(1800);

console.log('профиль:', profile);
console.log('localStorage сразу после загрузки:', JSON.stringify(await ev(`return Object.keys(localStorage);`)));
console.log('kugoo.v2:', await ev(`return localStorage.getItem('kugoo.v2');`));
console.log('state goal/cut/entries:', JSON.stringify(await ev(`
  return { goal: window.__kugoo.state.goal, cut: window.__kugoo.state.cut, entries: window.__kugoo.state.entries.length };
`)));

ws.close(); chrome.kill(); await sleep(400);
try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}

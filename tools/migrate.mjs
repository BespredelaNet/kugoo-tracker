/* Проверка миграции дедлайна на 25.02.2027 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const URL_BASE = process.argv[2] || 'http://127.0.0.1:8765/';
const CDP_PORT = Number(process.argv[3] || 9131);
const CHROME = ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'].find(p => fs.existsSync(p));
const profile = path.join(process.env.TEMP, 'kugoo-mig-' + Date.now());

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

let pass = 0, fail = 0;
const check = (n, ok, x = '') => { ok ? pass++ : fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + n + (x ? '   ' + x : '')); };

await send('Page.enable'); await send('Runtime.enable');
await send('Page.navigate', { url: URL_BASE });
await sleep(3200);

/* 1. чистый старт */
await ev(`localStorage.clear(); return 1;`);
await send('Page.reload'); await sleep(3200);
const fresh = await ev(`return { deadline: window.__kugoo.state.deadline, text: document.querySelector('.pill.accent')?.textContent };`);
check('новый пользователь: дедлайн 25.02.2027', fresh.deadline === '2027-02-25', fresh.deadline);
check('на экране 25 февраля 2027', /25 февраля 2027/.test(fresh.text || ''), fresh.text);

/* 2. старые данные с дедлайном 20.10.2027 → миграция */
await ev(`
  localStorage.setItem('kugoo.v2', JSON.stringify({
    goal: 120000, deadline: '2027-10-20', start: 0, mode: 'duo', cutType: 'first',
    cut: 2500, cutPercent: 50, shiftsPerWeek: 2, rate: 700, perDay: 20,
    entries: [{ id:'x1', date:'2026-11-01', total: 5000, mode:'duo', cut:2500, note:'старая' }],
    orders: []
  }));
  return 1;
`);
await send('Page.reload'); await sleep(3200);
const migrated = await ev(`
  const saved = JSON.parse(localStorage.getItem('kugoo.v2'));
  return { deadline: window.__kugoo.state.deadline, savedDeadline: saved.deadline, entries: window.__kugoo.state.entries.length };
`);
check('старый дедлайн мигрирует на 25.02.2027', migrated.deadline === '2027-02-25', migrated.deadline);
check('в localStorage записан новый дедлайн', migrated.savedDeadline === '2027-02-25', migrated.savedDeadline);
check('записи при миграции не теряются', migrated.entries === 1, String(migrated.entries));

/* 3. свой дедлайн не должен затираться */
await ev(`
  const s = JSON.parse(localStorage.getItem('kugoo.v2'));
  s.deadline = '2028-05-01';
  s.deadlineMigrated = true;
  localStorage.setItem('kugoo.v2', JSON.stringify(s));
  return 1;
`);
await send('Page.reload'); await sleep(3200);
const custom = await ev(`return window.__kugoo.state.deadline;`);
check('свой дедлайн сохраняется', custom === '2028-05-01', custom);

console.log('\n' + '='.repeat(52));
console.log(fail ? 'ПРОВАЛЕНО: ' + fail + ' из ' + (pass + fail) : 'ВСЕ ' + pass + ' ПРОВЕРОК ПРОЙДЕНЫ');

ws.close(); chrome.kill(); await sleep(300);
try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);
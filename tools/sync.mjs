/* Тест синхронизации: подключение, отправка, загрузка, автосохранение */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const URL_BASE = process.argv[2] || 'http://127.0.0.1:8765/';
const SRV = process.argv[3] || 'http://127.0.0.1:8790';
const CDP_PORT = Number(process.argv[4] || 9701);
const CHROME = ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].find(p => fs.existsSync(p));
const profile = path.join(process.env.TEMP, 'kugoo-sync-' + Date.now());

const chrome = spawn(CHROME, ['--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check',
  '--remote-debugging-port=' + CDP_PORT, '--user-data-dir=' + profile, '--window-size=1440,980','about:blank'], { stdio: 'ignore' });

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

const TOKEN = 'testtoken' + Date.now().toString(36);

await send('Page.enable'); await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 980, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: URL_BASE });
await sleep(3000);
await ev(`localStorage.clear(); indexedDB.deleteDatabase('kugoo-photos').catch(()=>{}); return 1;`);
await send('Page.reload'); await sleep(3000);

/* ---------- 1. модуль синхронизации ---------- */
check('sync.js загружен', (await ev(`return typeof window.KugooSync;`)) === 'object');
check('генератор ключа работает', await ev(`
  const a = window.KugooSync.newToken(), b = window.KugooSync.newToken();
  return typeof a === 'string' && a.length >= 40 && a !== b;
`));
check('по умолчанию синхронизация выключена', (await ev(`return window.KugooSync.enabled();`)) === false);

/* ---------- 2. раздел «Сервер» в настройках ---------- */
await ev(`document.querySelector('[data-view="settings"]').click(); return 1;`);
await sleep(600);
const ui = await ev(`
  return {
    card: !!document.querySelector('#serverCard'),
    url: !!document.querySelector('#srvUrl'),
    token: !!document.querySelector('#srvToken'),
    connect: !!document.querySelector('[data-act="sync-connect"]'),
    newToken: !!document.querySelector('[data-act="new-token"]'),
    pullHidden: !document.querySelector('[data-act="sync-pull"]')
  };
`);
check('раздел «Сервер» есть', ui.card === true);
check('поле адреса сервера', ui.url === true);
check('поле ключа', ui.token === true);
check('кнопка подключения', ui.connect === true);
check('кнопка «Создать ключ»', ui.newToken === true);
check('до подключения нет кнопки загрузки', ui.pullHidden === true);

const gen = await ev(`
  document.querySelector('[data-act="new-token"]').click();
  await new Promise(r => setTimeout(r, 300));
  return document.querySelector('#srvToken').value;
`);
check('ключ генерируется в поле', typeof gen === 'string' && gen.length >= 40, (gen || '').slice(0, 12) + '…');

/* ---------- 3. подключение к серверу ---------- */
const conn = await ev(`
  document.querySelector('#srvUrl').value = '${SRV}';
  document.querySelector('#srvToken').value = '${TOKEN}';
  document.querySelector('[data-act="sync-connect"]').click();
  const t0 = Date.now();
  while (Date.now() - t0 < 15000) {
    await new Promise(r => setTimeout(r, 400));
    const st = window.__kugoo.syncState();
    if (st.status === 'ok' && !st.busy) break;
  }
  const cfg = window.KugooSync.settings();
  return { url: cfg.url, token: cfg.token, enabled: window.KugooSync.enabled(),
    state: window.__kugoo.syncState(), lastPush: cfg.lastPush };
`);
check('адрес сохранён', conn.url === SRV, conn.url);
check('ключ сохранён', conn.token === TOKEN);
check('синхронизация включилась', conn.enabled === true);
check('состояние «на связи»', conn.state.status === 'ok', JSON.stringify(conn.state));
check('первая отправка прошла', conn.lastPush > 0, String(conn.lastPush));

/* ---------- 4. данные реально на сервере ---------- */
await ev(`
  const s = window.__kugoo.state;
  s.entries = [{ id:'e1', date:'2026-11-29', total:5200, mode:'duo', cut:2500, note:'центр' }];
  s.orders = [{ id:'o1', number:'774411', date:'2026-11-30', customer:'Иван', phone:'+79991234567',
    address:'Москва, Ленина 5', metro:'Лубянка', amount:700, note:'', photos:[],
    status:'done', done:true, logged:false, created:Date.now() }];
  window.__kugoo.save();
  await window.__kugoo.syncNow(true);
  await new Promise(r => setTimeout(r, 1500));
  return 1;
`);

const onServer = await (await fetch(SRV + '/api/backup', {
  headers: { Authorization: 'Bearer ' + TOKEN }
})).json();

check('на сервере есть записи', onServer.entries && onServer.entries.length === 1, JSON.stringify(onServer.entries));
check('на сервере есть заказ', onServer.orders && onServer.orders[0].number === '774411', JSON.stringify(onServer.orders && onServer.orders[0] && onServer.orders[0].number));
check('на сервере есть метро', onServer.orders && onServer.orders[0].metro === 'Лубянка', onServer.orders && onServer.orders[0].metro);
check('на сервере есть настройки', onServer.settings && onServer.settings.goal === 120000, JSON.stringify(onServer.settings));

/* ---------- 5. автосохранение после изменения ---------- */
const auto = await ev(`
  const beforeStatus = window.__kugoo.syncState().status;
  const s = window.__kugoo.state;
  s.entries.push({ id:'e2', date:'2026-11-30', total:3100, mode:'solo', cut:0, note:'авто' });
  window.__kugoo.save();
  const dirtyStatus = window.__kugoo.syncState().status;

  /* ждём, пока уедет само (в фоне браузер тормозит таймеры — даём запас) */
  const t0 = Date.now();
  while (Date.now() - t0 < 25000) {
    await new Promise(r => setTimeout(r, 400));
    const st = window.__kugoo.syncState();
    if (!st.busy && st.status === 'ok') break;
  }
  const afterStatus = window.__kugoo.syncState().status;
  return { before: beforeStatus, dirty: dirtyStatus, after: afterStatus };
`);
check('изменение помечается как несохранённое', auto.dirty === 'dirty', auto.dirty);
check('через пару секунд уходит само', auto.after === 'ok', auto.after);

const autoServer = await (await fetch(SRV + '/api/backup', {
  headers: { Authorization: 'Bearer ' + TOKEN }
})).json();
check('изменение доехало до сервера', autoServer.entries.length === 2, String(autoServer.entries.length));

/* ---------- 6. восстановление на «другом устройстве» ---------- */
const restored = await ev(`
  // стираем всё локально
  localStorage.removeItem('kugoo.v2');
  const s = window.__kugoo.state;
  s.entries = []; s.orders = [];
  localStorage.setItem('kugoo.v2', JSON.stringify(s));
  window.__kugoo.render();
  const before = { entries: window.__kugoo.state.entries.length, orders: window.__kugoo.state.orders.length };

  await window.__kugoo.syncPull(true);
  await new Promise(r => setTimeout(r, 2500));

  const st = window.__kugoo.state;
  return {
    before,
    entries: st.entries.length,
    orders: st.orders.length,
    number: st.orders[0] ? st.orders[0].number : null,
    metro: st.orders[0] ? st.orders[0].metro : null,
    status: st.orders[0] ? st.orders[0].status : null,
    goal: st.goal
  };
`);
check('перед загрузкой было пусто', restored.before.entries === 0 && restored.before.orders === 0, JSON.stringify(restored.before));
check('записи вернулись с сервера', restored.entries === 2, String(restored.entries));
check('заказ вернулся', restored.orders === 1, String(restored.orders));
check('номер сохранён', restored.number === '774411', restored.number);
check('метро сохранено', restored.metro === 'Лубянка', restored.metro);
check('статус сохранён', restored.status === 'done', restored.status);
check('настройки вернулись', restored.goal === 120000, String(restored.goal));

/* ---------- 7. индикатор состояния ---------- */
const bar = await ev(`
  /* ждём, пока синхронизация успокоится — иначе поймаем «Сохраняю…» */
  const t0 = Date.now();
  while (Date.now() - t0 < 12000) {
    const st = window.__kugoo.syncState();
    if (!st.busy && st.status !== 'dirty') break;
    await new Promise(r => setTimeout(r, 300));
  }
  const b = document.querySelector('#syncBar');
  return { exists: !!b, hidden: b.hidden, text: b.textContent.replace(/\\s+/g,' ').trim(), cls: b.className };
`);
check('плашка синхронизации видна', bar.exists && bar.hidden === false, bar.text);
check('плашка показывает «на сервере»', /На сервере|Синхронизировано|только что/.test(bar.text), bar.text);

/* ---------- 8. отключение ---------- */
const off = await ev(`
  document.querySelector('[data-view="settings"]').click();
  await new Promise(r => setTimeout(r, 500));
  document.querySelector('[data-act="sync-off"]').click();
  await new Promise(r => setTimeout(r, 500));
  return { enabled: window.KugooSync.enabled(), barHidden: document.querySelector('#syncBar').hidden };
`);
check('отключение работает', off.enabled === false);
check('плашка скрывается', off.barHidden === true);

/* ---------- 9. ошибки ---------- */
const realErrs = errs.filter(e => !/favicon|Failed to load resource|net::ERR/i.test(e));
check('нет JS-исключений', realErrs.length === 0, realErrs.slice(0, 2).join(' | '));

console.log('\n' + '='.repeat(54));
console.log(fail ? 'ПРОВАЛЕНО: ' + fail + ' из ' + (pass + fail) : 'ВСЕ ' + pass + ' ПРОВЕРОК ПРОЙДЕНЫ');

ws.close(); chrome.kill(); await sleep(300);
try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);

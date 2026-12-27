/* Тест резервного копирования: полный бэкап с фото, восстановление, автоснимки */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const URL_BASE = process.argv[2] || 'http://127.0.0.1:8765/';
const CDP_PORT = Number(process.argv[3] || 9051);
const CHROME = ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].find(p => fs.existsSync(p));
const profile = path.join(process.env.TEMP, 'kugoo-bak-' + Date.now());
const DL = path.join(process.env.TEMP, 'kugoo-bak-dl-' + Date.now());
fs.mkdirSync(DL, { recursive: true });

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

await send('Page.enable'); await send('Runtime.enable');
await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL });
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 980, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: URL_BASE });
await sleep(1600);
await ev(`localStorage.clear(); indexedDB.deleteDatabase('kugoo-photos').catch(()=>{}); return 1;`);
await send('Page.reload'); await sleep(1500);

/* ---------- готовим данные с фото ---------- */
const seed = await ev(`
  const mkPhoto = async (txt) => {
    const c = document.createElement('canvas');
    c.width = 500; c.height = 320;
    const x = c.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, 500, 320);
    x.fillStyle = '#000'; x.font = 'bold 30px Arial';
    x.fillText(txt, 20, 60);
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.9));
    return new File([blob], 'f.jpg', { type: 'image/jpeg' });
  };

  const f1 = await mkPhoto('НАКЛАДНАЯ 1');
  const f2 = await mkPhoto('НАКЛАДНАЯ 2');
  const r1 = await window.KugooPhotos.save(f1, {}, { prepared: true });
  const r2 = await window.KugooPhotos.save(f2, {}, { prepared: true });

  const s = window.__kugoo.state;
  s.goal = 100000; s.deadline = '2027-02-25'; s.cut = 2500; s.mode = 'duo';
  s.entries = [
    { id:'e1', date:'2026-11-20', total:5200, mode:'duo', cut:2500, note:'центр' },
    { id:'e2', date:'2026-11-22', total:4100, mode:'duo', cut:2500, note:'' }
  ];
  s.orders = [
    { id:'o1', number:'A-1', date:'2026-11-21', customer:'Иван', phone:'+79991234567',
      address:'Москва, Ленина 5', amount:700, note:'', photos:[r1.id], status:'done', done:true, created:Date.now() },
    { id:'o2', number:'B-2', date:'2026-11-23', customer:'Мария', phone:'+79005553535',
      address:'СПб, Невский 1', amount:1300, note:'', photos:[r2.id], status:'new', done:false, created:Date.now() }
  ];
  localStorage.setItem('kugoo.v2', JSON.stringify(s));
  return { photos: (await window.KugooPhotos.count()), ids: [r1.id, r2.id] };
`);
check('фото сохранены в IndexedDB', seed.photos === 2, String(seed.photos));

await send('Page.reload'); await sleep(1500);

/* ---------- 1. UI бэкапа ---------- */
await ev(`document.querySelector('[data-view="settings"]').click(); return 1;`);
await sleep(500);
const ui = await ev(`
  return {
    backupBtn: !!document.querySelector('[data-act="backup"]'),
    importBtn: !!document.querySelector('[data-act="import"]'),
    rows: document.querySelectorAll('.data-row').length,
    snaps: document.querySelectorAll('.snap-row').length,
    label: document.querySelector('[data-act="backup"]')?.textContent.trim()
  };
`);
check('кнопка «Скачать бэкап с фото»', ui.backupBtn === true, ui.label);
check('кнопка восстановления', ui.importBtn === true);
check('показаны автоснимки', ui.snaps >= 1, String(ui.snaps));

/* ---------- 2. экспорт бэкапа ---------- */
const backup = await ev(`
  let cap = null;
  const oc = URL.createObjectURL, click = HTMLAnchorElement.prototype.click;
  URL.createObjectURL = function(b){ cap = b; return oc.call(URL, b); };
  HTMLAnchorElement.prototype.click = function(){};
  document.querySelector('[data-act="backup"]').click();
  const t0 = Date.now();
  while (Date.now() - t0 < 20000) {
    await new Promise(r => setTimeout(r, 300));
    if (cap) break;
  }
  await new Promise(r => setTimeout(r, 400));
  URL.createObjectURL = oc; HTMLAnchorElement.prototype.click = click;
  if (!cap) return { ok: false };
  const txt = await cap.text();
  const o = JSON.parse(txt);
  window.__backupText = txt;
  return {
    ok: true,
    kind: o.kind, version: o.version,
    entries: o.entries.length, orders: o.orders.length,
    photos: Object.keys(o.photos).length,
    hasDataUrls: Object.values(o.photos).every(v => String(v).startsWith('data:image')),
    bytes: txt.length,
    settings: o.settings
  };
`);
check('бэкап создан', backup.ok === true);
check('тип файла: full-backup', backup.kind === 'full-backup', backup.kind);
check('в бэкапе 2 смены', backup.entries === 2, String(backup.entries));
check('в бэкапе 2 заказа', backup.orders === 2, String(backup.orders));
check('в бэкапе 2 фото', backup.photos === 2, String(backup.photos));
check('фото внутри как data:URL', backup.hasDataUrls === true);
check('настройки в бэкапе', backup.settings && backup.settings.goal === 100000, JSON.stringify(backup.settings));
console.log('      (размер бэкапа ' + Math.round(backup.bytes / 1024) + ' КБ)');

/* ---------- 3. полная очистка и восстановление ---------- */
const restored = await ev(`
  const txt = window.__backupText;

  // стираем всё
  localStorage.clear();
  await window.KugooPhotos.clear();
  const s = window.__kugoo.state;
  s.entries = []; s.orders = [];
  localStorage.setItem('kugoo.v2', JSON.stringify(s));
  const before = { photos: await window.KugooPhotos.count(), orders: s.orders.length };

  // восстанавливаем
  const file = new File([txt], 'backup.json', { type: 'application/json' });
  window.__kugoo.importJSON(file);
  const t0 = Date.now();
  while (Date.now() - t0 < 20000) {
    await new Promise(r => setTimeout(r, 400));
    if (window.__kugoo.state.orders.length && await window.KugooPhotos.count() >= 2) break;
  }
  await new Promise(r => setTimeout(r, 500));

  const st = window.__kugoo.state;
  const photoIds = st.orders.flatMap(o => o.photos);
  const recs = [];
  for (const pid of photoIds) {
    const r = await window.KugooPhotos.get(pid);
    recs.push(!!(r && r.blob && r.blob.size > 100));
  }

  return {
    before,
    entries: st.entries.length,
    orders: st.orders.length,
    numbers: st.orders.map(o => o.number),
    statuses: st.orders.map(o => o.status),
    photosOnOrders: photoIds.length,
    photosReal: recs.filter(Boolean).length,
    photosInDb: await window.KugooPhotos.count(),
    goal: st.goal,
    saved: window.__kugoo.stats().saved
  };
`);
check('перед восстановлением было пусто', restored.before.orders === 0 && restored.before.photos === 0, JSON.stringify(restored.before));
check('смены восстановлены', restored.entries === 2, String(restored.entries));
check('заказы восстановлены', restored.orders === 2, String(restored.orders));
check('номера накладных сохранены', restored.numbers.join(',') === 'A-1,B-2', restored.numbers.join(','));
check('статусы сохранены', restored.statuses.join(',') === 'done,new', restored.statuses.join(','));
check('фото привязаны к заказам', restored.photosOnOrders === 2, String(restored.photosOnOrders));
check('фото реально читаются из базы', restored.photosReal === 2, String(restored.photosReal));
check('настройки восстановлены', restored.goal === 100000, String(restored.goal));
check('накопления пересчитаны (2700 + 1600 + заказ 700)', restored.saved === 5000, String(restored.saved));

/* ---------- 4. автоснимки ---------- */
const snaps = await ev(`
  const s = window.__kugoo.state;
  // несколько изменений
  for (let i = 0; i < 5; i++) {
    s.entries.push({ id:'x'+i, date:'2026-11-2' + i, total: 3000 + i * 100, mode:'duo', cut:2500, note:'шаг ' + i });
    window.__kugoo.save();
    await new Promise(r => setTimeout(r, 120));
  }
  const raw = JSON.parse(localStorage.getItem('kugoo.bak') || '[]');
  return { count: raw.length, entriesInSnap: raw[0]?.entries?.length, hasOrders: (raw[0]?.orders || []).length };
`);
check('автоснимки создаются', snaps.count >= 1, String(snaps.count));
check('автоснимков не больше 40', snaps.count <= 40, String(snaps.count));
check('в снимке есть заказы', snaps.hasOrders === 2, String(snaps.hasOrders));

const restoreSnap = await ev(`
  document.querySelector('[data-view="settings"]').click();
  await new Promise(r => setTimeout(r, 500));
  const rows = document.querySelectorAll('.snap-row');
  const before = window.__kugoo.state.entries.length;
  const btn = rows[rows.length - 1].querySelector('[data-snap]');
  const at = Number(btn.getAttribute('data-snap'));
  btn.click();
  await new Promise(r => setTimeout(r, 600));
  return { rows: rows.length, before, after: window.__kugoo.state.entries.length, at };
`);
check('снимки отрисованы в настройках', restoreSnap.rows >= 1, String(restoreSnap.rows));
check('откат к снимку меняет данные', restoreSnap.after <= restoreSnap.before, restoreSnap.before + ' → ' + restoreSnap.after);

/* ---------- 5. старый формат JSON ещё читается ---------- */
const legacy = await ev(`
  const old = { app:'kugoo-tracking', version:3, goal: 50000, deadline:'2027-02-25',
    entries: [{ id:'l1', date:'2026-11-01', total:4000, mode:'duo', cut:2000, note:'' }],
    orders: [{ id:'lo1', date:'2026-11-02', number:'OLD-1', customer:'Старый', phone:'', address:'', amount:500, photos:0, done:true }] };
  const file = new File([JSON.stringify(old)], 'old.json', { type:'application/json' });
  window.__kugoo.importJSON(file);
  await new Promise(r => setTimeout(r, 800));
  const s = window.__kugoo.state;
  return { entries: s.entries.length, orders: s.orders.length, goal: s.goal,
    orderNumber: s.orders[0]?.number, orderStatus: s.orders[0]?.status };
`);
check('старый JSON импортируется', legacy.entries === 1 && legacy.orders === 1, JSON.stringify(legacy));
check('старый JSON: цель применена', legacy.goal === 50000, String(legacy.goal));
check('старый JSON: done → статус done', legacy.orderStatus === 'done', legacy.orderStatus);
check('старый JSON: номер заказа', legacy.orderNumber === 'OLD-1', legacy.orderNumber);

/* ---------- 6. ошибки ---------- */
const realErrs = errs.filter(e => !/favicon/i.test(e));
check('нет JS-исключений', realErrs.length === 0, realErrs.slice(0, 2).join(' | '));

console.log('\n' + '='.repeat(54));
console.log(fail ? 'ПРОВАЛЕНО: ' + fail + ' из ' + (pass + fail) : 'ВСЕ ' + pass + ' ПРОВЕРОК ПРОЙДЕНЫ');

ws.close(); chrome.kill(); await sleep(300);
try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
try { fs.rmSync(DL, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);

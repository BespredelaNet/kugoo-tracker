/* ============================================================
   v3.8 — восстановление фото и данных
   Проверяем: бэкап содержит фото, импорт не рвёт связь,
   спасение привязывает потерянные фото, точки возврата.
   ============================================================ */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const URL_BASE = process.argv[2] || 'http://127.0.0.1:8791/';
const CDP_PORT = Number(process.argv[3] || 20501);
const CHROME = ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].find(p => fs.existsSync(p));
const profile = path.join(process.env.TEMP, 'kugoo-v38-' + Date.now());

let pass = 0, fail = 0;
const check = (n, ok, x = '') => { ok ? pass++ : fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + n + (x ? '   ' + x : '')); };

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
if (!wsUrl) { console.error('браузер не запустился'); process.exit(2); }
const ws = new WebSocket(wsUrl);
await new Promise((res) => ws.addEventListener('open', res));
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

await send('Page.enable'); await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await send('Page.navigate', { url: URL_BASE });
await sleep(3200);
await ev(`localStorage.clear(); return 1;`);
await send('Page.reload');
await sleep(3200);

/* ---------- 1. готовим состояние с фото ---------- */
console.log('=== ПОДГОТОВКА ===');
const seeded = await ev(`
  function makeBlob(txt) {
    const c = document.createElement('canvas');
    c.width = 320; c.height = 220;
    const x = c.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0,0,320,220);
    x.fillStyle = '#111'; x.font = 'bold 22px sans-serif';
    x.fillText(txt, 18, 70);
    x.font = '14px sans-serif';
    x.fillText('Расходная накладная', 18, 110);
    return new Promise(r => c.toBlob(r, 'image/jpeg', 0.9));
  }

  const s = window.__kugoo.state;
  s.goal = 105000; s.deadline = '2027-03-20';
  s.entries = [
    { id:'e1', date:'2026-12-05', total:1400, mode:'solo', cut:0, note:'Смена · 2 заказа' },
    { id:'e2', date:'2026-12-06', total:700, mode:'solo', cut:0, note:'Смена · 1 заказ' }
  ];
  s.orders = [];
  window.__kugoo.save();

  const ids = [];
  for (let i = 1; i <= 3; i++) {
    const b = await makeBlob('Накладная ' + i);
    const rec = await window.KugooPhotos.save(b, { order: 'ord' + i }, { prepared: true });
    ids.push(rec.id);
  }

  s.orders = [1,2,3].map(function (i) {
    return {
      id: 'ord' + i, number: '015' + (70 + i), date: '2026-12-0' + i,
      customer: 'Клиент ' + i, phone: '+7900000000' + i,
      address: 'Москва, улица ' + i + ', д. ' + i,
      metro: '', amount: 700, total: 5000 + i * 1000, paid: 'yes', due: 0,
      note: '', photos: [ids[i-1]], status: 'done', done: true, logged: true,
      ocrText: '', created: Date.now()
    };
  });
  window.__kugoo.save();
  window.__kugoo.render();
  await new Promise(r => setTimeout(r, 600));

  const st = await window.__kugoo.photoStats();
  return { orders: s.orders.length, st };
`);
check('заказы созданы', seeded.orders === 3, String(seeded.orders));
check('фото привязаны', seeded.st.linked === 3, String(seeded.st.linked));
check('потерянных нет', seeded.st.orphans === 0, String(seeded.st.orphans));

/* ---------- 2. бэкап содержит фото ---------- */
console.log('\n=== БЭКАП СОДЕРЖИТ ФОТО ===');
const backup = await ev(`
  const data = await window.__kugoo.collectBackup();
  return {
    kind: data.kind,
    orders: data.orders.length,
    photoKeys: Object.keys(data.photos).length,
    firstIsDataURL: /^data:image\\//.test(Object.values(data.photos)[0] || ''),
    photoMeta: !!data.photoMeta,
    ordersPhotosAreArrays: data.orders.every(o => Array.isArray(o.photos)),
    sizeKb: Math.round(JSON.stringify(data).length / 1024)
  };
`);
check('бэкап помечен как полный', backup.kind === 'full-backup', backup.kind);
check('в бэкапе все заказы', backup.orders === 3, String(backup.orders));
check('в бэкапе 3 фото', backup.photoKeys === 3, String(backup.photoKeys));
check('фото внутри как data:image', backup.firstIsDataURL === true);
check('сохранены meta фото', backup.photoMeta === true);
check('у заказов фото — массивы id', backup.ordersPhotosAreArrays === true);
check('бэкап не крошечный', backup.sizeKb > 5, backup.sizeKb + ' КБ');

/* ---------- 3. импорт полного бэкапа возвращает всё ---------- */
console.log('\n=== ИМПОРТ ПОЛНОГО БЭКАПА ===');
const fullRestore = await ev(`
  const data = await window.__kugoo.collectBackup();
  const txt = JSON.stringify(data);

  const s = window.__kugoo.state;
  s.orders = []; s.entries = [];
  window.__kugoo.save();
  await window.KugooPhotos.clear();
  await new Promise(r => setTimeout(r, 300));

  const input = document.querySelector('#importFile');
  const file = new File([txt], 'backup.json', { type: 'application/json' });
  const dt = new DataTransfer(); dt.items.add(file);
  input.files = dt.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  await new Promise(r => setTimeout(r, 2500));

  const st = await window.__kugoo.photoStats();
  return {
    orders: s.orders.length,
    entries: s.entries.length,
    st,
    linkedOk: s.orders.every(o => o.photos.length === 1),
    blobsOk: (await window.KugooPhotos.all()).every(r => r.blob && r.blob.size > 100)
  };
`);
check('заказы восстановлены', fullRestore.orders === 3, String(fullRestore.orders));
check('смены восстановлены', fullRestore.entries === 2, String(fullRestore.entries));
check('фото вернулись в хранилище', fullRestore.st.inDb === 3, String(fullRestore.st.inDb));
check('фото снова привязаны', fullRestore.st.linked === 3, String(fullRestore.st.linked));
check('у каждого заказа своё фото', fullRestore.linkedOk === true);
check('файлы фото целые', fullRestore.blobsOk === true);

/* ---------- 4. импорт СТАРОГО файла (photos: число) ---------- */
console.log('\n=== ИМПОРТ СТАРОГО ФАЙЛА ===');
const legacyImport = await ev(`
  const s = window.__kugoo.state;

  const legacy = {
    app: 'kugoo-tracking', version: 4, exportedAt: '2026-12-07T09:46:26.275Z',
    goal: 105000, deadline: '2027-03-20', start: 0, mode: 'solo',
    cutType: 'first', cut: 2500, cutPercent: 50, shiftsPerWeek: 7,
    rate: 700, perDay: 2, countOrders: true,
    withdrawals: [],
    entries: s.entries,
    orders: s.orders.map(o => ({
      id: o.id, number: o.number, date: o.date, customer: o.customer,
      phone: o.phone, address: o.address, metro: o.metro,
      amount: o.amount, total: o.total, note: o.note,
      status: o.status, logged: o.logged, photos: o.photos.length, ocrText: o.ocrText
    }))
  };

  const input = document.querySelector('#importFile');
  const file = new File([JSON.stringify(legacy)], 'kugoo-2026-12-07.json', { type: 'application/json' });
  const dt = new DataTransfer(); dt.items.add(file);
  input.files = dt.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  await new Promise(r => setTimeout(r, 2500));

  const st = await window.__kugoo.photoStats();
  return { orders: s.orders.length, entries: s.entries.length, st,
    allLinked: s.orders.every(o => o.photos.length === 1) };
`);
check('старый файл: заказы на месте', legacyImport.orders === 3, String(legacyImport.orders));
check('старый файл: смены на месте', legacyImport.entries === 2, String(legacyImport.entries));
check('старый файл: фото не отвязались', legacyImport.st.linked === 3, String(legacyImport.st.linked));
check('старый файл: связь у всех заказов', legacyImport.allLinked === true);
check('старый файл: потерянных нет', legacyImport.st.orphans === 0, String(legacyImport.st.orphans));

/* ---------- 5. спасение отвязанных фото ---------- */
console.log('\n=== СПАСЕНИЕ ФОТО ===');
const rescue = await ev(`
  const s = window.__kugoo.state;

  s.orders.forEach(o => { o.photos = []; });
  window.__kugoo.save();
  await new Promise(r => setTimeout(r, 300));

  const before = await window.__kugoo.photoStats();
  const res = await window.__kugoo.rescuePhotos({ time: false });
  await new Promise(r => setTimeout(r, 600));
  const after = await window.__kugoo.photoStats();

  return { before, res, after, linked: s.orders.map(o => o.photos.length) };
`);
check('до спасения все фото были потеряны', rescue.before.orphans === 3, String(rescue.before.orphans));
check('спасение вернуло 3 фото', rescue.res.relinked === 3, String(rescue.res.relinked));
check('после спасения потерянных нет', rescue.after.orphans === 0, String(rescue.after.orphans));
check('все заказы снова с фото', rescue.linked.every(n => n === 1), rescue.linked.join(','));

/* ---------- 6. спасение без meta.order — по дате ---------- */
console.log('\n=== СПАСЕНИЕ БЕЗ meta.order ===');
const timeRescue = await ev(`
  const s = window.__kugoo.state;
  await window.KugooPhotos.clear();

  function makeBlob(txt) {
    const c = document.createElement('canvas');
    c.width = 200; c.height = 140;
    const x = c.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0,0,200,140);
    x.fillStyle = '#000'; x.font = '16px sans-serif';
    x.fillText(txt, 12, 50);
    return new Promise(r => c.toBlob(r, 'image/jpeg', 0.9));
  }

  s.orders.forEach(o => { o.photos = []; });

  /* фото без записи о заказе, но сделанные в день заказа */
  for (let i = 0; i < 3; i++) {
    const b = await makeBlob('Фото ' + i);
    const rec = await window.KugooPhotos.save(b, null, { prepared: true });
    const full = await window.KugooPhotos.get(rec.id);
    full.created = new Date(s.orders[i].date + 'T14:30:00').getTime();
    await window.KugooPhotos.put(full);
  }
  window.__kugoo.save();
  await new Promise(r => setTimeout(r, 400));

  const before = await window.__kugoo.photoStats();
  const res = await window.__kugoo.rescuePhotos({ time: true });
  await new Promise(r => setTimeout(r, 500));
  const after = await window.__kugoo.photoStats();

  /* каждое фото попало в заказ своей даты */
  const okDate = s.orders.every(o => o.photos.length === 1);

  return { before, res, after, linked: s.orders.map(o => o.photos.length), okDate };
`);
check('без meta: фото были потеряны', timeRescue.before.orphans === 3, String(timeRescue.before.orphans));
check('подбор по дате вернул фото', timeRescue.res.byTime === 3, String(timeRescue.res.byTime));
check('после подбора потерянных нет', timeRescue.after.orphans === 0, String(timeRescue.after.orphans));
check('фото разложены по своим заказам', timeRescue.okDate === true, timeRescue.linked.join(','));

/* ---------- 7. точки возврата ---------- */
console.log('\n=== ТОЧКИ ВОЗВРАТА ===');
const snaps = await ev(`
  const s = window.__kugoo.state;
  localStorage.removeItem('kugoo.bak');

  s.entries = [{ id:'s1', date:'2026-12-01', total:1000, mode:'solo', cut:0, note:'первое' }];
  s.orders = [];
  window.__kugoo.save();
  await new Promise(r => setTimeout(r, 250));

  s.entries = [{ id:'s2', date:'2026-12-02', total:2000, mode:'solo', cut:0, note:'второе' }];
  window.__kugoo.save();
  await new Promise(r => setTimeout(r, 250));

  s.entries = [{ id:'s3', date:'2026-12-03', total:3000, mode:'solo', cut:0, note:'третье' }];
  window.__kugoo.save();
  await new Promise(r => setTimeout(r, 250));

  const list = window.__kugoo.snapshots();
  return {
    count: list.length,
    hasTime: list.every(x => x.at > 0),
    labels: list.map(x => window.__kugoo.snapTime(x.at)),
    totals: list.map(x => (x.entries[0] || {}).total)
  };
`);
check('снимки создаются', snaps.count >= 3, String(snaps.count));
check('у снимков есть время', snaps.hasTime === true, snaps.labels.slice(0, 3).join(' | '));
check('время в формате ДД.ММ, ЧЧ:ММ', /^\d{2}\.\d{2}, \d{2}:\d{2}$/.test(snaps.labels[0] || ''), snaps.labels[0]);
check('снимки разные', new Set(snaps.totals).size >= 3, snaps.totals.join(','));

const rollback = await ev(`
  const list = window.__kugoo.snapshots();
  const oldest = list[list.length - 1];
  const target = oldest.entries[0].total;

  window.__kugoo.restoreSnapshot(oldest.at);
  await new Promise(r => setTimeout(r, 1000));

  const after = window.__kugoo.state;
  const snapsNow = window.__kugoo.snapshots();
  return {
    target,
    nowTotal: (after.entries[0] || {}).total,
    snapsNow: snapsNow.length,
    reasons: snapsNow.map(x => x.reason || ''),
    hasUndoPoint: snapsNow.some(x => x.reason === 'перед откатом')
  };
`);
check('откат вернул старое состояние', rollback.nowTotal === rollback.target,
  rollback.nowTotal + ' vs ' + rollback.target);
check('перед откатом сохранена точка', rollback.hasUndoPoint === true, rollback.reasons.slice(0, 3).join('|'));

const snapBeforeImport = await ev(`
  const s = window.__kugoo.state;
  s.entries = [{ id:'pre', date:'2026-12-04', total:4444, mode:'solo', cut:0, note:'до импорта' }];
  s.orders = [];
  window.__kugoo.save();
  await new Promise(r => setTimeout(r, 250));

  const legacy = { app:'kugoo-tracking', entries: [{ id:'z', date:'2026-01-01', total:1, mode:'solo', cut:0, note:'' }], orders: [] };
  const input = document.querySelector('#importFile');
  const file = new File([JSON.stringify(legacy)], 'x.json', { type: 'application/json' });
  const dt = new DataTransfer(); dt.items.add(file);
  input.files = dt.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  await new Promise(r => setTimeout(r, 1400));

  const list = window.__kugoo.snapshots();
  const pre = list.filter(x => x.reason === 'перед восстановлением из файла')[0];
  return {
    hasPre: !!pre,
    preTotal: pre ? (pre.entries[0] || {}).total : null,
    nowTotal: (s.entries[0] || {}).total
  };
`);
check('перед импортом создана точка', snapBeforeImport.hasPre === true);
check('в точке данные до импорта', snapBeforeImport.preTotal === 4444, String(snapBeforeImport.preTotal));
check('импорт заменил данные', snapBeforeImport.nowTotal === 1, String(snapBeforeImport.nowTotal));

/* ---------- 8. панель в настройках ---------- */
console.log('\n=== ПАНЕЛЬ В НАСТРОЙКАХ ===');
const panel = await ev(`
  window.__kugoo.ui.photoStats = null;
  document.querySelector('[data-view="settings"]').click();
  await new Promise(r => setTimeout(r, 1400));

  const card = document.querySelector('#dataCard');
  return {
    hasCard: !!card,
    hasRescue: !!document.querySelector('[data-act="photo-rescue"]'),
    hasCheck: !!document.querySelector('[data-act="photo-check"]'),
    hasSnapNow: !!document.querySelector('[data-act="snap-now"]'),
    hasSnapExport: !!document.querySelector('[data-act="snap-export"]'),
    photoRow: card ? /Фото в хранилище/.test(card.textContent) : false,
    cardText: card ? card.textContent.slice(0, 120) : '',
    snapTimes: [...document.querySelectorAll('.snap-when')].map(e => e.textContent).slice(0, 3),
    noOldExport: !document.querySelector('[data-act="export"]')
  };
`);
check('карточка данных есть', panel.hasCard === true);
check('кнопка «Найти и привязать»', panel.hasRescue === true);
check('кнопка «Проверить хранилище»', panel.hasCheck === true);
check('кнопка «Сохранить точку»', panel.hasSnapNow === true);
check('кнопка «Скачать точки»', panel.hasSnapExport === true);
check('строка про фото в хранилище', panel.photoRow === true, (panel.cardText || '').slice(0, 60));
check('у точек видно время', /^\d{2}\.\d{2}, \d{2}:\d{2}$/.test(panel.snapTimes[0] || ''), panel.snapTimes[0]);
check('убрана кнопка «Экспорт JSON»', panel.noOldExport === true);

const checkBtn = await ev(`
  document.querySelector('[data-act="photo-check"]').click();
  /* проверка хранилища асинхронная — ждём именно её ответ, а не 1 секунду */
  let t = document.querySelector('#toast');
  for (let i = 0; i < 40; i++) {
    await new Promise(r => setTimeout(r, 250));
    const el = document.querySelector('#toast');
    if (el && /хранилищ/i.test(el.textContent)) { t = el; break; }
  }
  return { text: t ? t.textContent.trim() : '' };
`);
check('«Проверить хранилище» отвечает', /хранилищ/i.test(checkBtn.text || ''), (checkBtn.text || '').slice(0, 60));

/* ---------- 9. сброс не убивает фото ---------- */
console.log('\n=== СБРОС БЕЗОПАСЕН ===');
const safeReset = await ev(`
  const s = window.__kugoo.state;
  await window.KugooPhotos.clear();
  function makeBlob() {
    const c = document.createElement('canvas'); c.width = 100; c.height = 100;
    const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0,0,100,100);
    return new Promise(r => c.toBlob(r, 'image/jpeg', 0.9));
  }
  const b = await makeBlob();
  const rec = await window.KugooPhotos.save(b, { order: 'zz' }, { prepared: true });

  s.orders = [{ id:'zz', number:'Z', date:'2026-12-01', customer:'Тест', phone:'', address:'',
    metro:'', amount:700, total:0, paid:'yes', due:0, note:'', photos:[rec.id],
    status:'new', done:false, logged:false, created:Date.now() }];
  s.entries = [];
  window.__kugoo.save();
  await new Promise(r => setTimeout(r, 250));

  const before = await window.KugooPhotos.count();
  window.__kugoo.reset();
  window.__kugoo.save();
  await new Promise(r => setTimeout(r, 500));
  const after = await window.KugooPhotos.count();
  const snaps = window.__kugoo.snapshots();

  return { before, after, orders: s.orders.length, snaps: snaps.length };
`);
check('сброс очистил заказы', safeReset.orders === 0, String(safeReset.orders));
check('сброс НЕ удалил фото', safeReset.after === safeReset.before, safeReset.after + ' из ' + safeReset.before);
check('сброс оставил точку возврата', safeReset.snaps > 0, String(safeReset.snaps));

/* ---------- 10. ошибки ---------- */
const realErrs = errs.filter(e => !/favicon|Failed to load resource|net::ERR|nominatim|photon/i.test(e));
check('нет JS-исключений', realErrs.length === 0, realErrs.slice(0, 2).join(' | '));

console.log('\n' + '='.repeat(54));
console.log(fail ? 'ПРОВАЛЕНО: ' + fail + ' из ' + (pass + fail) : 'ВСЕ ' + pass + ' ПРОВЕРОК ПРОЙДЕНЫ');

ws.close(); chrome.kill(); await sleep(300);
try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);

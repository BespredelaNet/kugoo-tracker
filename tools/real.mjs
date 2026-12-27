/* ============================================================
   Проверка на НАСТОЯЩЕМ бэкапе пользователя
   kugoo-2026-12-07.json: 10 заказов, 6 смен, 4 снятия.
   В файле photos — число, самих фото нет.
   Проверяем: данные восстанавливаются, подсказки для фото работают.
   ============================================================ */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const URL_BASE = process.argv[2] || 'http://127.0.0.1:8791/';
const CDP_PORT = Number(process.argv[3] || 20701);
const USER_JSON = process.argv[4] || path.join(process.env.TEMP, 'kugoo-real-fixture.json');

/* Файл с настоящими данными в репозиторий не кладём — это личные данные.
   Без него набор пропускается, а не падает. */
if (!fs.existsSync(USER_JSON)) {
  console.log('ПРОПУСК: нет файла с настоящим бэкапом (' + USER_JSON + ')');
  console.log('        положи его туда или передай путём 4-м аргументом');
  process.exit(0);
}
const CHROME = ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].find(p => fs.existsSync(p));
const profile = path.join(process.env.TEMP, 'kugoo-real-' + Date.now());

let pass = 0, fail = 0;
const check = (n, ok, x = '') => { ok ? pass++ : fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + n + (x ? '   ' + x : '')); };

/* что в файле пользователя */
const userData = JSON.parse(fs.readFileSync(USER_JSON, 'utf8'));
console.log('=== ФАЙЛ ПОЛЬЗОВАТЕЛЯ ===');
console.log('заказов: ' + userData.orders.length + ', смен: ' + userData.entries.length +
  ', снятий: ' + (userData.withdrawals || []).length);
const photosInFile = userData.orders.reduce((a, o) => a + (typeof o.photos === 'number' ? o.photos : 0), 0);
console.log('фото было (по счётчику): ' + photosInFile);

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
await sleep(3000);
await ev(`await window.KugooPhotos.clear(); return 1;`);
await sleep(300);

/* ---------- 1. импорт настоящего файла ---------- */
console.log('\n=== ИМПОРТ РЕАЛЬНОГО ФАЙЛА ===');
const raw = fs.readFileSync(USER_JSON, 'utf8');
const imported = await ev(`
  const txt = ${JSON.stringify(raw)};
  const input = document.querySelector('#importFile');
  const file = new File([txt], 'kugoo-2026-12-07.json', { type: 'application/json' });
  const dt = new DataTransfer(); dt.items.add(file);
  input.files = dt.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  await new Promise(r => setTimeout(r, 2500));

  const s = window.__kugoo.state;
  const st = window.__kugoo.stats();
  return {
    orders: s.orders.length,
    entries: s.entries.length,
    withdrawals: s.withdrawals.length,
    saved: st.saved,
    gross: st.gross,
    goal: s.goal,
    deadline: s.deadline,
    photosWanted: s.orders.map(o => o.photosWanted || 0),
    wantedSum: s.orders.reduce((a, o) => a + (o.photosWanted || 0), 0),
    numbers: s.orders.map(o => o.number),
    customers: s.orders.map(o => o.customer),
    ocrKept: s.orders.filter(o => (o.ocrText || '').length > 50).length,
    totals: s.orders.map(o => o.total)
  };
`);

check('все 10 заказов вернулись', imported.orders === 10, String(imported.orders));
check('все 6 смен вернулись', imported.entries === 6, String(imported.entries));
check('4 снятия вернулись', imported.withdrawals === 4, String(imported.withdrawals));
check('накоплено 4 210', imported.saved === 4210, String(imported.saved));
check('цель 105 000', imported.goal === 105000, String(imported.goal));
check('дедлайн 20.03.2027', imported.deadline === '2027-03-20', imported.deadline);
check('номера накладных на месте',
  imported.numbers.indexOf('01539') > -1 && imported.numbers.indexOf('01575') > -1,
  imported.numbers.slice(0, 4).join(','));
check('имена на месте', imported.customers.indexOf('Роман') > -1, imported.customers.slice(0, 3).join(','));
check('суммы накладных на месте', imported.totals.indexOf(19070) > -1, imported.totals.slice(0, 4).join(','));
check('текст накладных сохранён', imported.ocrKept >= 8, String(imported.ocrKept));
check('запомнено, сколько фото было нужно', imported.wantedSum === 9, String(imported.wantedSum));

/* ---------- 2. подсказки для фото по дате ---------- */
console.log('\n=== ПОДСКАЗКИ ДЛЯ ФОТО ===');
const hints = await ev(`
  /* имитируем: фото целы в хранилище, но связи с заказами нет.
     У фото нет meta.order (так было в старой версии), есть только время. */
  function makeBlob(txt) {
    const c = document.createElement('canvas');
    c.width = 200; c.height = 140;
    const x = c.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0,0,200,140);
    x.fillStyle = '#000'; x.font = '14px sans-serif';
    x.fillText(txt, 10, 40);
    return new Promise(r => c.toBlob(r, 'image/jpeg', 0.9));
  }

  const s = window.__kugoo.state;
  await window.KugooPhotos.clear();

  /* по одному фото на даты, где были заказы с фото */
  const dates = ['2026-12-03','2026-12-04','2026-12-06','2026-12-07'];
  for (const d of dates) {
    const b = await makeBlob('Фото ' + d);
    const rec = await window.KugooPhotos.save(b, null, { prepared: true });
    /* подменяем время создания на нужный день */
    const all = await window.KugooPhotos.get(rec.id);
    all.created = new Date(d + 'T14:30:00').getTime();
    await window.KugooPhotos.put(all);
  }

  window.__kugoo.save();
  await new Promise(r => setTimeout(r, 500));

  const before = await window.__kugoo.photoStats();
  const res = await window.__kugoo.rescuePhotos({ time: true });
  await new Promise(r => setTimeout(r, 600));

  const byDate = {};
  s.orders.forEach(o => {
    if (o.photos.length) byDate[o.date] = (byDate[o.date] || 0) + o.photos.length;
  });
  const st = await window.__kugoo.photoStats();
  return { before, res, st, byDate,
    matched: s.orders.filter(o => o.photos.length > 0).map(o => o.date + ':' + o.number) };
`);
check('фото были потеряны', hints.before.orphans === 4, String(hints.before.orphans));
check('подбор по дате привязал фото', hints.res.byTime === 4, String(hints.res.byTime));
check('потерянных не осталось', hints.st.orphans === 0, String(hints.st.orphans));
check('фото попали в заказы нужных дат',
  Object.keys(hints.byDate).sort().join(',') === '2026-12-03,2026-12-04,2026-12-06,2026-12-07',
  JSON.stringify(hints.byDate));
check('каждой дате — свой заказ', hints.matched.length === 4, hints.matched.join(' | '));

/* ---------- 3. ручное окно показывает подсказки ---------- */
console.log('\n=== ОКНО ПРИВЯЗКИ ===');
const ui = await ev(`
  const s = window.__kugoo.state;
  /* снова отвязываем, чтобы открыть окно */
  s.orders.forEach(o => { o.photos = []; });
  window.__kugoo.save();
  window.__kugoo.ui.photoStats = null;
  document.querySelector('[data-view="settings"]').click();
  await new Promise(r => setTimeout(r, 1300));

  const hasBtn = !!document.querySelector('[data-act="photo-orphans"]');
  if (hasBtn) document.querySelector('[data-act="photo-orphans"]').click();
  await new Promise(r => setTimeout(r, 900));

  return {
    hasBtn,
    rows: document.querySelectorAll('.orphan-row').length,
    guesses: [...document.querySelectorAll('[data-orphan-guess]')].map(b => b.textContent.trim()),
    hints: [...document.querySelectorAll('.orphan-info small')].map(e => e.textContent).slice(0, 3),
    canPick: !!document.querySelector('[data-orphan-pick]')
  };
`);
check('кнопка ручной привязки есть', ui.hasBtn === true);
check('в окне все 4 фото', ui.rows === 4, String(ui.rows));
check('для фото есть подсказка заказа', ui.guesses.length >= 1, ui.guesses.slice(0, 3).join(' | '));
check('подсказка содержит номер', ui.guesses.some(g => /№\s*015/.test(g)), ui.guesses.slice(0, 2).join(' | '));
check('есть кнопка «Выбрать»', ui.canPick === true);

/* привязка одной кнопкой */
const oneClick = await ev(`
  const b = document.querySelector('[data-orphan-guess]');
  const label = b ? b.textContent.trim() : '';
  b.click();
  await new Promise(r => setTimeout(r, 1200));
  const st = await window.__kugoo.photoStats();
  return { label, linked: st.linked, orphans: st.orphans };
`);
check('привязка одной кнопкой работает', oneClick.linked === 1, String(oneClick.linked));
check('после привязки осталось 3', oneClick.orphans === 3, String(oneClick.orphans));

/* ---------- 4. бэкап после восстановления содержит фото ---------- */
console.log('\n=== НОВЫЙ БЭКАП УЖЕ С ФОТО ===');
const newBackup = await ev(`
  const data = await window.__kugoo.collectBackup();
  return {
    kind: data.kind,
    orders: data.orders.length,
    entries: data.entries.length,
    photoKeys: Object.keys(data.photos).length,
    wantedKept: data.orders.reduce((a, o) => a + (o.photosWanted || 0), 0),
    allArrays: data.orders.every(o => Array.isArray(o.photos))
  };
`);
check('новый бэкап — полный', newBackup.kind === 'full-backup', newBackup.kind);
check('в новом бэкапе 10 заказов', newBackup.orders === 10, String(newBackup.orders));
check('в новом бэкапе 6 смен', newBackup.entries === 6, String(newBackup.entries));
check('в новом бэкапе есть сами фото', newBackup.photoKeys === 4, String(newBackup.photoKeys));
check('у заказов фото — массивы', newBackup.allArrays === true);
check('подсказка о количестве фото сохранена', newBackup.wantedKept === 9, String(newBackup.wantedKept));

/* ---------- 5. ошибки ---------- */
const realErrs = errs.filter(e => !/favicon|Failed to load resource|net::ERR|nominatim|photon/i.test(e));
check('нет JS-исключений', realErrs.length === 0, realErrs.slice(0, 2).join(' | '));

console.log('\n' + '='.repeat(54));
console.log(fail ? 'ПРОВАЛЕНО: ' + fail + ' из ' + (pass + fail) : 'ВСЕ ' + pass + ' ПРОВЕРОК ПРОЙДЕНЫ');

ws.close(); chrome.kill(); await sleep(300);
try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);

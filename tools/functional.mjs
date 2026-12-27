/* Функциональный тест: CRUD, календарь, дуо-процент, импорт/экспорт */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const URL_BASE = process.argv[2] || 'http://127.0.0.1:8765/';
const CDP_PORT = Number(process.argv[3] || 9361);
const CHROME = ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].find(p => fs.existsSync(p));
const profile = path.join(process.env.TEMP, 'kugoo-fn-' + Date.now());
const DL = path.join(process.env.TEMP, 'kugoo-dl-' + Date.now());
fs.mkdirSync(DL, { recursive: true });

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
const errs = [];
ws.addEventListener('message', e => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result ?? m.error); pending.delete(m.id); }
  if (m.method === 'Runtime.exceptionThrown') errs.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
});
const send = (method, params = {}) => { const i = ++id; ws.send(JSON.stringify({ id: i, method, params })); return new Promise(r => pending.set(i, r)); };
const ev = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: `(async()=>{ ${expr} })()`, returnByValue: true, awaitPromise: true });
  if (r?.exceptionDetails) return { __error: r.exceptionDetails.exception?.description };
  return r?.result?.value;
};

await send('Page.enable'); await send('Runtime.enable');
await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL });
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 980, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: URL_BASE });
await sleep(1400);

let pass = 0, fail = 0;
const check = (name, ok, extra = '') => {
  ok ? pass++ : fail++;
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (extra ? '   ' + extra : ''));
};

await ev(`localStorage.clear(); return 1;`);
await send('Page.reload'); await sleep(1300);

// ---------- 1. стартовое пустое состояние ----------
const empty = await ev(`
  return {
    entries: window.__kugoo.state.entries.length,
    saved: window.__kugoo.stats().saved,
    left: document.querySelector('#sideLeft').textContent,
    emptyBlock: !!document.querySelector('.empty'),
    ringPct: document.querySelector('.ring-center b').textContent
  };
`);
check('пустое состояние показывает заглушку', empty.emptyBlock === true);
check('прогресс 0%', empty.ringPct === '0%', empty.ringPct);

// ---------- 2. добавление через модалку ----------
await ev(`document.querySelector('.top-actions [data-act="add"]').click();
  await new Promise(r => setTimeout(r, 400));
  document.querySelector('[data-create="shift"]').click(); return 1;`);
await sleep(300);
await ev(`
  const t = document.querySelector('#mTotal');
  t.value = '5000'; t.dispatchEvent(new Event('input', { bubbles: true }));
  return 1;
`);
await sleep(150);
await ev(`document.querySelector('[data-save]').click(); return 1;`);
await sleep(400);

const added = await ev(`
  const e = window.__kugoo.state.entries[0];
  return { n: window.__kugoo.state.entries.length, total: e.total, cut: e.cut, note: e.note, mode: e.mode, mine: window.__kugoo.stats().saved };
`);
check('запись добавлена', added.n === 1);
check('сумма 5000', added.total === 5000, String(added.total));
check('доля друга по умолчанию 2500', added.cut === 2500, String(added.cut));
check('тебе 2500 (5000 − 2500)', added.mine === 2500, String(added.mine));
check('поля комментария в форме нет', (await ev(`return !document.querySelector('#mNote');`)) === true);

// ---------- 3. редактирование ----------
const firstId = await ev(`return window.__kugoo.state.entries[0].id;`);
await ev(`document.querySelector('[data-view="journal"]').click(); return 1;`);
await sleep(300);
await ev(`document.querySelector('[data-edit="${firstId}"]').click(); return 1;`);
await sleep(300);
const editModal = await ev(`
  return { open: !!document.querySelector('.modal-root.open'), total: document.querySelector('#mTotal').value };
`);
check('модалка редактирования открылась с данными', editModal.open && editModal.total.includes('5'), JSON.stringify(editModal));

await ev(`
  const t = document.querySelector('#mTotal');
  t.value = '8000'; t.dispatchEvent(new Event('input', { bubbles: true }));
  return 1;
`);
await sleep(150);
await ev(`document.querySelector('[data-save]').click(); return 1;`);
await sleep(400);
const edited = await ev(`return { n: window.__kugoo.state.entries.length, total: window.__kugoo.state.entries[0].total, saved: window.__kugoo.stats().saved };`);
check('редактирование не создаёт дубль', edited.n === 1, 'записей: ' + edited.n);
check('сумма обновилась на 8000', edited.total === 8000, String(edited.total));
check('накоплено пересчитано (5500 = 8000 − 2500)', edited.saved === 5500, String(edited.saved));

// ---------- 4. режим соло ----------
await ev(`document.querySelector('[data-view="dash"]').click(); return 1;`);
await sleep(200);
await ev(`document.querySelector('.top-actions [data-act="add"]').click();
  await new Promise(r => setTimeout(r, 400));
  document.querySelector('[data-create="shift"]').click(); return 1;`);
await sleep(300);
await ev(`
  const t = document.querySelector('#mTotal');
  t.value = '1000'; t.dispatchEvent(new Event('input', { bubbles: true }));
  document.querySelector('[data-seg="mMode"] [data-val="solo"]').click();
  return 1;
`);
await sleep(200);
const soloPreview = await ev(`return document.querySelector('#mPreview').innerText.replace(/\\s+/g,' ');`);
check('соло: друг не забирает', !soloPreview.includes('Другу'), soloPreview);
await ev(`document.querySelector('[data-save]').click(); return 1;`);
await sleep(400);
const solo = await ev(`
  const list = window.__kugoo.state.entries;
  const solo = list.find(e => e.mode === 'solo');
  return { n: list.length, soloMine: solo ? solo.total - solo.cut : null, saved: window.__kugoo.stats().saved };
`);
check('соло-смена добавилась', solo.n === 2, 'записей: ' + solo.n);
check('соло: вся сумма тебе', solo.soloMine === 1000, String(solo.soloMine));
check('итог 6500 (5500 + 1000 соло)', solo.saved === 6500, String(solo.saved));

// ---------- 5. удаление + отмена ----------
await ev(`document.querySelector('[data-view="journal"]').click(); return 1;`);
await sleep(300);
const delId = await ev(`return window.__kugoo.state.entries[1].id;`);
await ev(`document.querySelector('[data-del="${delId}"]').click(); return 1;`);
await sleep(350);
const afterDel = await ev(`return { n: window.__kugoo.state.entries.length, toast: document.querySelector('#toast').className, hasUndo: !!document.querySelector('#toast button') };`);
check('удаление убирает запись', afterDel.n === 1, 'осталось: ' + afterDel.n);
check('есть кнопка «Отменить»', afterDel.hasUndo === true);
await ev(`document.querySelector('#toast button').click(); return 1;`);
await sleep(350);
const undone = await ev(`return window.__kugoo.state.entries.length;`);
check('отмена восстанавливает запись', undone === 2, 'записей: ' + undone);

// ---------- 6. клик по дню календаря ----------
await ev(`document.querySelector('[data-view="calendar"]').click(); return 1;`);
await sleep(350);
const dayClick = await ev(`
  const days = [...document.querySelectorAll('.cal-day:not(.blank)')];
  const target = days[days.length - 3];
  const key = target.getAttribute('data-day');
  target.click();
  await new Promise(r => setTimeout(r, 350));

  /* сначала появляется выбор: смена или заказ */
  const chooser = document.querySelector('#createRoot.on');
  const chooserOpen = !!chooser;
  if (chooser) document.querySelector('[data-create="shift"]').click();
  await new Promise(r => setTimeout(r, 400));

  const m = document.querySelector('.modal-root.open');
  return { key, chooserOpen, open: !!m, date: m ? document.querySelector('#mDate').value : null };
`);
check('клик по дню открывает выбор', dayClick.chooserOpen === true);
check('клик по дню открывает модалку', dayClick.open === true);
check('дата подставлена из календаря', dayClick.date === dayClick.key, dayClick.date + ' vs ' + dayClick.key);
await ev(`document.querySelector('.modal [data-close]').click(); return 1;`);
await sleep(200);

// ---------- 7. процентная доля друга ----------
await ev(`document.querySelector('[data-view="settings"]').click(); return 1;`);
await sleep(300);
await ev(`document.querySelector('[data-seg="cutType"] [data-val="percent"]').click(); return 1;`);
await sleep(350);
const pctState = await ev(`
  return { cutType: window.__kugoo.state.cutType, hasPercentField: !!document.querySelector('#f-cutPercent') };
`);
check('переключение на процент', pctState.cutType === 'percent' && pctState.hasPercentField, JSON.stringify(pctState));

await ev(`
  const p = document.querySelector('#f-cutPercent');
  p.value = '40'; p.dispatchEvent(new Event('change', { bubbles: true }));
  return 1;
`);
await sleep(350);
await ev(`document.querySelector('.top-actions [data-act="add"]').click();
  await new Promise(r => setTimeout(r, 400));
  document.querySelector('[data-create="shift"]').click(); return 1;`);
await sleep(300);
await ev(`
  const t = document.querySelector('#mTotal');
  t.value = '5000'; t.dispatchEvent(new Event('input', { bubbles: true }));
  return 1;
`);
await sleep(250);
const pctPreview = await ev(`
  return { preview: document.querySelector('#mPreview').innerText.replace(/\\s+/g,' '), cut: document.querySelector('#mCut').value };
`);
check('40% от 5000 = другу 2000', pctPreview.cut.includes('2') && pctPreview.preview.includes('3 000'), JSON.stringify(pctPreview));
await ev(`document.querySelector('[data-save]').click(); return 1;`);
await sleep(400);

// ---------- 8. экспорт ----------
await ev(`document.querySelector('[data-view="settings"]').click(); return 1;`);
await sleep(300);
/* «Экспорт JSON» объединён с полным бэкапом — фото теперь всегда внутри */
await ev(`document.querySelector('[data-act="backup"]').click(); return 1;`);

// ждём появления файла (загрузка blob в headless занимает до пары секунд)
let files = [];
for (let i = 0; i < 40; i++) {
  files = fs.readdirSync(DL).filter(f => f.endsWith('.json'));
  if (files.length) break;
  await sleep(250);
}
check('экспорт создаёт JSON-файл', files.length === 1, files.join(',') || 'файл не появился');
let exported = null;
if (files.length) {
  exported = JSON.parse(fs.readFileSync(path.join(DL, files[0]), 'utf8'));
  /* настройки в полном бэкапе лежат в settings */
  const st = exported.settings || exported;
  check('в экспорте есть записи', Array.isArray(exported.entries) && exported.entries.length === 3, 'entries: ' + exported.entries?.length);
  check('в экспорте есть настройки', st.goal > 0 && st.cutType === 'percent', 'cutType: ' + st.cutType);
  check('экспорт помечен как полный бэкап', exported.kind === 'full-backup', String(exported.kind));
  check('в экспорте есть блок фото', !!exported.photos && typeof exported.photos === 'object', String(typeof exported.photos));
}

// ---------- 9. импорт ----------
await ev(`localStorage.clear(); return 1;`);
await send('Page.reload'); await sleep(2600);
const beforeImport = await ev(`return window.__kugoo.state.entries.length;`);
check('после очистки журнал пуст', beforeImport === 0, String(beforeImport));

const importPayload = JSON.stringify({
  app: 'kugoo-tracking', version: 2, goal: 250000, deadline: '2028-01-15', start: 1000,
  mode: 'duo', cutType: 'first', cut: 1500, cutPercent: 50, shiftsPerWeek: 3,
  entries: [
    { id: 'a1', date: '2026-10-01', total: 4000, mode: 'duo', cut: 1500, note: 'импорт 1' },
    { id: 'a2', date: '2026-10-05', total: 3000, mode: 'solo', cut: 0, note: 'импорт 2' },
    { id: 'a3', date: '2026-10-09', total: 5000, mode: 'duo', cut: 1500, note: 'импорт 3' }
  ]
}, null, 2);
const tmpFile = path.join(process.env.TEMP, 'kugoo-import-' + Date.now() + '.json');
fs.writeFileSync(tmpFile, importPayload);

const imported = await ev(`
  const payload = ${JSON.stringify(importPayload)};
  const file = new File([payload], 'backup.json', { type: 'application/json' });
  const dt = new DataTransfer();
  dt.items.add(file);
  const input = document.querySelector('#importFile');
  input.files = dt.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  await new Promise(r => setTimeout(r, 700));
  const s = window.__kugoo.stats();
  return {
    n: window.__kugoo.state.entries.length,
    goal: window.__kugoo.state.goal,
    saved: s.saved,
    note: window.__kugoo.state.entries[0].note
  };
`);
check('импорт загружает записи', imported.n === 3, 'entries: ' + imported.n);
check('импорт восстанавливает цель', imported.goal === 250000, String(imported.goal));
check('импорт: 1000 + (2500 + 3000 + 3500) = 10000', imported.saved === 10000, String(imported.saved));
check('импорт сохраняет комментарии', imported.note === 'импорт 1', imported.note);

// ---------- 10. проверка после перезагрузки ----------
await send('Page.reload'); await sleep(1300);
const persisted = await ev(`return { n: window.__kugoo.state.entries.length, goal: window.__kugoo.state.goal, saved: window.__kugoo.stats().saved };`);
check('импорт сохраняется в localStorage', persisted.n === 3 && persisted.goal === 250000 && persisted.saved === 10000, JSON.stringify(persisted));

// ---------- 11. сброс ----------
await ev(`
  window.confirm = () => true;
  document.querySelector('[data-view="settings"]').click();
  return 1;
`);
await sleep(350);
await ev(`document.querySelector('[data-act="reset"]').click(); return 1;`);
await sleep(400);

/* подтверждаем в нашем кастомном окне, а не в браузерном */
const resetAsk = await ev(`
  const ask = document.querySelector('#askRoot.on');
  const open = !!ask;
  if (ask) ask.querySelector('[data-ask="yes"]').click();
  await new Promise(r => setTimeout(r, 450));
  return { open };
`);
check('сброс спрашивает подтверждение в своём окне', resetAsk.open === true);
const reset = await ev(`return { n: window.__kugoo.state.entries.length, goal: window.__kugoo.state.goal, saved: window.__kugoo.stats().saved };`);
check('сброс очищает данные', reset.n === 0 && reset.goal === 120000 && reset.saved === 0, JSON.stringify(reset));

// ---------- 12. ошибки ----------
check('нет JS-исключений', errs.length === 0, errs.slice(0, 2).join(' | '));

console.log('\n' + '='.repeat(52));
console.log(fail ? 'ПРОВАЛЕНО: ' + fail + ' из ' + (pass + fail) : 'ВСЕ ' + pass + ' ПРОВЕРОК ПРОЙДЕНЫ');

ws.close(); chrome.kill(); await sleep(300);
try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
try { fs.rmSync(DL, { recursive: true, force: true }); } catch {}
try { fs.unlinkSync(tmpFile); } catch {}
process.exit(fail ? 1 : 0);

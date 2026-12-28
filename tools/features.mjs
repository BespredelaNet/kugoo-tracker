/* Тест функций v2.1: неделя, серия, фильтры, сортировка, дубликат, CSV, печать */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const URL_BASE = process.argv[2] || 'http://127.0.0.1:8765/';
const CDP_PORT = Number(process.argv[3] || 9431);
const CHROME = ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].find(p => fs.existsSync(p));
const profile = path.join(process.env.TEMP, 'kugoo-v21-' + Date.now());
const DL = path.join(process.env.TEMP, 'kugoo-dl2-' + Date.now());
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
let id = 0; const pending = new Map(); const errs = [];
ws.addEventListener('message', e => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result ?? m.error); pending.delete(m.id); }
  if (m.method === 'Runtime.exceptionThrown') errs.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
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
await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL });
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 980, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: URL_BASE });
await sleep(1400);
await ev(`localStorage.clear(); return 1;`);
await send('Page.reload');
/* ждём, пока приложение реально отрисует дашборд (под нагрузкой бывает >1.3 c) */
for (let i = 0; i < 60; i++) {
  const ready = await ev(`return !!(window.__kugoo && window.__kugoo.state && document.querySelector('.week-top'));`);
  if (ready) break;
  await sleep(250);
}

/* ---------- 1. карточка недели в пустом состоянии ---------- */
const weekEmpty = await ev(`
  return {
    hasWeekTop: !!document.querySelector('.week-top'),
    text: (document.querySelector('.stack .card')?.innerText || '').replace(/\\s+/g,' ')
  };
`);
check('карточка «Эта неделя» есть', weekEmpty.hasWeekTop === true);
check('пустая неделя: 0 из 2', /0\s*из\s*2/.test(weekEmpty.text), weekEmpty.text.slice(0, 70));

/* ---------- 2. данные ---------- */
await ev(`
  const s = window.__kugoo.state;
  const isoL = d => d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
  const today = new Date(); today.setHours(0,0,0,0);
  s.entries = [];
  for (let i = 0; i < 3; i++) {
    const d = new Date(today.getTime() - i * 864e5);
    s.entries.push({ id: 'w'+i, date: isoL(d), total: 3000, mode: 'duo', cut: 1000, note: 'неделя'+i });
  }
  for (let i = 0; i < 2; i++) {
    const d = new Date(today.getTime() - (7 + i) * 864e5);
    s.entries.push({ id: 'p'+i, date: isoL(d), total: 2000, mode: 'duo', cut: 500, note: 'прошлая'+i });
  }
  s.entries.push({ id: 'old', date: '2026-09-15', total: 5000, mode: 'duo', cut: 2000, note: 'сентябрь' });
  s.shiftsPerWeek = 2; s.goal = 100000; s.start = 0;
  localStorage.setItem('kugoo.v2', JSON.stringify(s));
  location.reload(); return 1;
`);
await sleep(1600);

const week = await ev(`
  const s = window.__kugoo.stats();
  const now = new Date(); now.setHours(0,0,0,0);
  const ws = new Date(now); ws.setDate(ws.getDate() - ((ws.getDay() + 6) % 7));
  const prev = new Date(ws.getTime() - 7 * 864e5);
  const d = str => new Date(str + 'T00:00:00');
  const ents = window.__kugoo.state.entries;
  const inWeek = ents.filter(e => d(e.date) >= ws && d(e.date) <= now);
  const inPrev = ents.filter(e => d(e.date) >= prev && d(e.date) < ws);
  return {
    actual: { shifts: s.weekShifts, earned: s.weekEarned, prevEarned: s.prevWeekEarned, streak: s.streak, plan: s.weekPlan },
    expected: {
      shifts: inWeek.length,
      earned: inWeek.reduce((a, e) => a + (e.total - e.cut), 0),
      prevEarned: inPrev.reduce((a, e) => a + (e.total - e.cut), 0)
    },
    total: ents.length,
    text: (document.querySelector('.stack .card')?.innerText || '').replace(/\\s+/g,' ')
  };
`);
check('неделя: смены совпадают с ожиданием', week.actual.shifts === week.expected.shifts,
  week.actual.shifts + ' / ожидалось ' + week.expected.shifts);
check('неделя: заработок совпадает', week.actual.earned === week.expected.earned,
  week.actual.earned + ' / ожидалось ' + week.expected.earned);
check('неделя: прошлая неделя посчитана', week.actual.prevEarned === week.expected.prevEarned,
  week.actual.prevEarned + ' / ожидалось ' + week.expected.prevEarned);
check('серия = число смен без нулей', week.actual.streak === week.total,
  week.actual.streak + ' / записей ' + week.total);
check('план недели берётся из настроек', week.actual.plan === 2, String(week.actual.plan));
check('плашка серии отрисована', /серия/i.test(week.text), week.text.slice(0, 80));

/* ---------- 3. серия обрывается на нуле ---------- */
await ev(`
  const s = window.__kugoo.state;
  const isoL = d => d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
  const t = new Date(); t.setHours(0,0,0,0);
  /* нулевая смена отдельным днём (завтра), чтобы проверить обрыв серии:
     в один день записи склеиваются, и день считается по сумме */
  const tm = new Date(t.getTime() + 864e5);
  s.entries.push({ id: 'zero', date: isoL(tm), total: 0, mode: 'duo', cut: 0, note: 'ноль' });
  localStorage.setItem('kugoo.v2', JSON.stringify(s));
  location.reload(); return 1;
`);
for (let i = 0; i < 60; i++) {
  const ready = await ev(`return !!(window.__kugoo && window.__kugoo.state && window.__kugoo.stats && window.__kugoo.state.entries.some(e => e.id === 'zero'));`);
  if (ready) break;
  await sleep(250);
}
const streakZero = await ev(`return window.__kugoo.stats().streak;`);
check('серия обрывается на нулевой смене', streakZero === 0, String(streakZero));

await ev(`
  const s = window.__kugoo.state;
  s.entries = s.entries.filter(e => e.id !== 'zero');
  localStorage.setItem('kugoo.v2', JSON.stringify(s));
  location.reload(); return 1;
`);
for (let i = 0; i < 60; i++) {
  const ready = await ev(`return !!(window.__kugoo && window.__kugoo.state && window.__kugoo.state.entries.length && !window.__kugoo.state.entries.some(e => e.id === 'zero'));`);
  if (ready) break;
  await sleep(250);
}

/* ---------- 4. журнал: фильтры ---------- */
await ev(`document.querySelector('[data-view="journal"]').click(); return 1;`);
await sleep(500);

/* до общего числа записей: одна запись — панель есть, чипов месяцев нет */
const oneEntry = await ev(`
  const rows = [...document.querySelectorAll('.entry')];
  // оставляем одну запись
  const btn = document.querySelector('.entry [data-del]');
  const keep = window.__kugoo.state.entries[0];
  window.__kugoo.state.entries = [keep];
  window.__kugoo.render();
  await new Promise(r => setTimeout(r, 300));
  return {
    rows: document.querySelectorAll('.entry').length,
    chips: document.querySelectorAll('.filters .chip').length,
    hasSort: !!document.querySelector('#jSort'),
    hasCsv: !!document.querySelector('[data-act="csv"]'),
    hasPrint: !!document.querySelector('[data-act="print"]')
  };
`);
check('одна запись: панель инструментов видна', oneEntry.hasSort && oneEntry.hasCsv && oneEntry.hasPrint,
  JSON.stringify(oneEntry));
check('одна запись: чипы месяцев скрыты', oneEntry.chips === 0, String(oneEntry.chips));

/* возвращаем полный набор */
await send('Page.reload'); await sleep(1500);
await ev(`document.querySelector('[data-view="journal"]').click(); return 1;`);
await sleep(400);

const filters = await ev(`
  const chips = [...document.querySelectorAll('.filters .chip')];
  return {
    chips: chips.length,
    labels: chips.map(c => c.textContent.trim()),
    hasSort: !!document.querySelector('#jSort'),
    hasCsv: !!document.querySelector('[data-act="csv"]'),
    hasPrint: !!document.querySelector('[data-act="print"]'),
    rows: document.querySelectorAll('.entry').length
  };
`);
check('фильтры по месяцам есть', filters.chips >= 3, filters.labels.join(' | '));
check('сортировка есть', filters.hasSort === true);
check('кнопка CSV есть', filters.hasCsv === true);
check('кнопка печати есть', filters.hasPrint === true);
check('журнал показывает все записи (6)', filters.rows === 6, String(filters.rows));

const monthFilter = await ev(`
  const chip = document.querySelector('.filters .chip[data-month="2026-09"]');
  if (!chip) return { found: false };
  chip.click();
  await new Promise(r => setTimeout(r, 300));
  return {
    found: true,
    rows: document.querySelectorAll('.entry').length,
    active: document.querySelector('.filters .chip.on')?.textContent.trim(),
    note: document.querySelector('.entry-note')?.textContent
  };
`);
check('фильтр по месяцу работает', monthFilter.found && monthFilter.rows === 1, 'строк: ' + monthFilter.rows);
check('фильтр показывает нужную запись', monthFilter.note === 'сентябрь', monthFilter.note);
check('активный чип подсвечен', !!monthFilter.active, monthFilter.active);

const backAll = await ev(`
  document.querySelector('.filters .chip[data-month="all"]').click();
  await new Promise(r => setTimeout(r, 300));
  return document.querySelectorAll('.entry').length;
`);
check('сброс фильтра показывает всё', backAll === 6, String(backAll));

/* ---------- 5. сортировка ---------- */
const sortSum = await ev(`
  const sel = document.querySelector('#jSort');
  sel.value = 'sum'; sel.dispatchEvent(new Event('change', { bubbles: true }));
  await new Promise(r => setTimeout(r, 300));
  const amounts = [...document.querySelectorAll('.entry-amt b')].map(e => Number(e.textContent.replace(/[^\\d]/g,'')));
  const sorted = amounts.slice().sort((a, b) => b - a);
  return { amounts, sorted, ok: JSON.stringify(amounts) === JSON.stringify(sorted) };
`);
check('сортировка по сумме: убывание', sortSum.ok === true, sortSum.amounts.join(',') + ' vs ' + sortSum.sorted.join(','));

const sortOld = await ev(`
  const sel = document.querySelector('#jSort');
  sel.value = 'old'; sel.dispatchEvent(new Event('change', { bubbles: true }));
  await new Promise(r => setTimeout(r, 300));
  const dates = [...document.querySelectorAll('.entry-meta span:last-child')].map(e => e.textContent.trim());
  return { dates: dates.slice(0, 3), first: dates[0], last: dates[dates.length-1] };
`);
check('сортировка «сначала старые»', /сентября/.test(sortOld.first || ''), sortOld.dates.join(' | '));
check('сортировка «сначала старые»: новые в конце', !/сентября/.test(sortOld.last || ''), sortOld.last);

/* ---------- 6. поиск сохраняет фокус ---------- */
const searchFocus = await ev(`
  const sel = document.querySelector('#jSort');
  sel.value = 'new'; sel.dispatchEvent(new Event('change', { bubbles: true }));
  await new Promise(r => setTimeout(r, 200));
  const inp = document.querySelector('#jSearch');
  inp.focus();
  inp.value = 'неделя';
  inp.dispatchEvent(new Event('input', { bubbles: true }));
  await new Promise(r => setTimeout(r, 250));
  return {
    focused: document.activeElement === document.querySelector('#jSearch'),
    rows: document.querySelectorAll('.entry').length
  };
`);
check('поиск сохраняет фокус в поле', searchFocus.focused === true);
check('поиск фильтрует записи (3)', searchFocus.rows === 3, String(searchFocus.rows));

await ev(`
  const inp = document.querySelector('#jSearch');
  inp.value = ''; inp.dispatchEvent(new Event('input', { bubbles: true }));
  return 1;
`);
await sleep(250);

/* ---------- 7. дубликат ---------- */
const beforeDup = await ev(`return window.__kugoo.state.entries.length;`);
const dup = await ev(`
  const btn = document.querySelector('.entry [data-dup]');
  const srcId = btn.getAttribute('data-dup');
  const src = window.__kugoo.state.entries.find(e => e.id === srcId);
  btn.click();
  await new Promise(r => setTimeout(r, 400));
  const list = window.__kugoo.state.entries;
  const copy = list[list.length - 1];
  const now = new Date();
  const today = now.getFullYear() + '-' + String(now.getMonth()+1).padStart(2,'0') + '-' + String(now.getDate()).padStart(2,'0');
  return {
    n: list.length,
    sameTotal: copy.total === src.total,
    sameCut: copy.cut === src.cut,
    newId: copy.id !== srcId,
    isToday: copy.date === today,
    toast: document.querySelector('#toast').textContent
  };
`);
check('дубликат добавляет запись', dup.n === beforeDup + 1, dup.n + ' (было ' + beforeDup + ')');
check('дубликат копирует сумму и долю', dup.sameTotal && dup.sameCut);
check('дубликат получает новый id', dup.newId === true);
check('дубликат ставится на сегодня', dup.isToday === true, dup.toast);

/* ---------- 8. CSV ---------- */
await ev(`document.querySelector('[data-view="settings"]').click(); return 1;`);
await sleep(300);
await ev(`document.querySelector('[data-act="csv"]').click(); return 1;`);

let csvFiles = [];
for (let i = 0; i < 40; i++) {
  csvFiles = fs.readdirSync(DL).filter(f => f.endsWith('.csv'));
  if (csvFiles.length) break;
  await sleep(250);
}
check('CSV-файл создан', csvFiles.length === 1, csvFiles.join(',') || 'файл не появился');
if (csvFiles.length) {
  const raw = fs.readFileSync(path.join(DL, csvFiles[0]), 'utf8');
  const lines = raw.split(/\r?\n/);
  check('CSV: BOM для Excel', raw.charCodeAt(0) === 0xFEFF);
  check('CSV: заголовок колонок', /Дата.*Всего.*Другу.*Тебе/.test(lines[0]), lines[0].slice(0, 80));
  check('CSV: 6 колонок', lines[0].split(';').length === 6, String(lines[0].split(';').length));
  check('CSV: есть итоги', raw.includes('Итого') && raw.includes('Цель'));
  const dataLines = lines.filter(l => /^"\d{4}-\d{2}-\d{2}"/.test(l));
  check('CSV: строк с данными 7', dataLines.length === 7, String(dataLines.length));
  check('CSV: комментарий сохранён', raw.includes('сентябрь'));
}

/* ---------- 9. печать: открывается окно выбора ---------- */
const printTest = await ev(`
  document.querySelector('[data-act="print"]').click();
  await new Promise(r => setTimeout(r, 700));
  const root = document.querySelector('#exportRoot');
  const out = {
    open: root ? root.classList.contains('on') : false,
    title: root ? root.querySelector('h3').textContent : null,
    hasNoInv: !!document.querySelector('[data-exp-inv="no"]'),
    hasYesInv: !!document.querySelector('[data-exp-inv="yes"]'),
    hasPrint: !!document.querySelector('[data-exp-print]'),
    hasSave: !!document.querySelector('[data-exp-go]')
  };
  if (root) root.querySelector('[data-exp-cancel]').click();
  await new Promise(r => setTimeout(r, 300));
  return out;
`);
check('печать открывает окно выбора', printTest.open === true, printTest.title);
check('в окне есть выбор накладных', printTest.hasNoInv === true && printTest.hasYesInv === true);
check('в окне есть «Печать» и «Скачать»', printTest.hasPrint === true && printTest.hasSave === true);

/* ---------- 10. ошибки ---------- */
await sleep(300);
const realErrs = errs.filter(e => !/favicon/i.test(e));
check('нет JS-исключений', realErrs.length === 0, realErrs.slice(0, 2).join(' | '));

console.log('\n' + '='.repeat(52));
console.log(fail ? 'ПРОВАЛЕНО: ' + fail + ' из ' + (pass + fail) : 'ВСЕ ' + pass + ' ПРОВЕРОК ПРОЙДЕНЫ');

ws.close(); chrome.kill(); await sleep(300);
try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
try { fs.rmSync(DL, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);

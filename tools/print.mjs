/* Проверка печати: PDF на выходе и отсутствие лишнего */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const URL_BASE = process.argv[2] || 'http://127.0.0.1:8765/';
const CDP_PORT = Number(process.argv[3] || 9061);
const OUT = path.resolve('preview');
fs.mkdirSync(OUT, { recursive: true });
const CHROME = ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].find(p => fs.existsSync(p));
const profile = path.join(process.env.TEMP, 'kugoo-prn-' + Date.now());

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
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 980, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: URL_BASE });
await sleep(1500);

// данные
await ev(`
  const s = window.__kugoo.state;
  const isoL = d => d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
  const t = new Date(); t.setHours(0,0,0,0);
  s.entries = [];
  for (let i = 0; i < 5; i++) {
    const d = new Date(t.getTime() - i * 2 * 864e5);
    s.entries.push({ id:'e'+i, date: isoL(d), total: 14000, mode:'duo', cut:2500, note:'Заказы, день ' + (i+1) });
  }
  s.orders = [
    { id:'o1', date: isoL(t), customer:'Иван Петров', phone:'+79991234567', address:'Москва, ул. Ленина, д. 5, кв. 12', amount:4200, note:'3 этаж', photos:[], done:false, created:Date.now() },
    { id:'o2', date: isoL(t), customer:'Мария Смирнова', phone:'+79005553535', address:'СПб, Невский пр., 1', amount:3100, note:'', photos:[], done:true, created:Date.now() }
  ];
  s.goal = 120000; s.deadline = '2027-02-25';
  localStorage.setItem('kugoo.v2', JSON.stringify(s));
  location.reload();
  return 1;
`);
await sleep(1600);

/* 1. печать накоплений */
await ev(`
  window.print = function(){ window.__printed = (window.__printed||0)+1; };
  document.querySelector('[data-view="settings"]').click();
  return 1;
`);
await sleep(400);
await ev(`document.querySelector('[data-act="print"]').click(); return 1;`);
await sleep(500);

const printMain = await ev(`
  const box = document.querySelector('#printReport');
  return {
    printed: window.__printed || 0,
    hasBox: !!box,
    title: box ? (box.querySelector('h1')||{}).textContent : null,
    rows: box ? box.querySelectorAll('.pr-log tbody tr').length : 0,
    hasDeadline: box ? box.innerText.includes('25 февраля 2027') : false
  };
`);
check('печать накоплений вызвана', printMain.printed >= 1, String(printMain.printed));
check('отчёт имеет заголовок', /Kugoo/.test(printMain.title || ''), printMain.title);
check('в отчёте 5 смен', printMain.rows === 5, String(printMain.rows));
check('дедлайн 25.02.2027 в отчёте', printMain.hasDeadline === true);

/* 2. PDF-рендер страницы печати */
await ev(`document.body.classList.add('printing'); return 1;`);
await send('Emulation.setEmulatedMedia', { media: 'print' });
await sleep(500);
const pdf = await send('Page.printToPDF', { printBackground: true, paperWidth: 8.27, paperHeight: 11.69, marginTop: 0.4, marginBottom: 0.4, marginLeft: 0.4, marginRight: 0.4 });
check('PDF генерируется', !!pdf && !!pdf.data, pdf?.data ? Math.round(pdf.data.length * 0.75 / 1024) + ' KB' : 'нет данных');
if (pdf?.data) fs.writeFileSync(path.join(OUT, 'print-nakopleniya.pdf'), Buffer.from(pdf.data, 'base64'));

/* printToPDF сбрасывает эмуляцию — ставим заново */
await ev(`document.body.classList.add('printing'); return 1;`);
await send('Emulation.setEmulatedMedia', { media: 'print' });
await sleep(400);

/* 3. в печати нет интерфейса */
const printStyle = await ev(`
  // класс снимается отложенной очисткой — ставим прямо перед замером
  document.body.classList.add('printing');
  await new Promise(r => setTimeout(r, 120));
  const sb = document.querySelector('.sidebar');
  const top = document.querySelector('.topbar');
  const rep = document.querySelector('#printReport');
  const out = {
    sidebarHidden: !sb || getComputedStyle(sb).display === 'none',
    topbarHidden: !top || getComputedStyle(top).display === 'none',
    reportVisible: !!rep && getComputedStyle(rep).display !== 'none',
    viewHidden: getComputedStyle(document.querySelector('#view')).display === 'none',
    bodyClass: document.body.className
  };
  return out;
`);
check('в печати скрыт сайдбар', printStyle.sidebarHidden === true);
check('в печати скрыт топбар', printStyle.topbarHidden === true);
check('в печати виден отчёт', printStyle.reportVisible === true, JSON.stringify(printStyle));
check('в печати скрыт интерфейс', printStyle.viewHidden === true);

await send('Emulation.setEmulatedMedia', { media: '' });
await ev(`document.body.classList.remove('printing'); return 1;`);
await sleep(300);

/* 4. печать заказов */
await ev(`
  document.querySelector('[data-view="orders"]').click();
  window.__printed = 0;
  return 1;
`);
await sleep(500);

const origPrint = await ev(`
  window.print = function(){ window.__printed = (window.__printed||0)+1; };
  document.querySelector('[data-act="print-orders"]').click();
  await new Promise(r => setTimeout(r, 500));
  const box = document.querySelector('#printReport');
  return {
    printed: window.__printed,
    rows: box ? box.querySelectorAll('.pr-orders tbody tr').length : 0,
    phones: box ? (box.innerText.match(/\\+7 \\(/g) || []).length : 0,
    hasAddress: box ? box.innerText.includes('Ленина') : false
  };
`);
check('печать заказов вызвана', origPrint.printed >= 1, String(origPrint.printed));
check('в отчёте 2 заказа', origPrint.rows === 2, String(origPrint.rows));
check('телефоны в отчёте', origPrint.phones === 2, String(origPrint.phones));
check('адреса в отчёте', origPrint.hasAddress === true);

await send('Emulation.setEmulatedMedia', { media: 'print' });
await sleep(500);
const pdf2 = await send('Page.printToPDF', { printBackground: true, paperWidth: 8.27, paperHeight: 11.69, marginTop: 0.4, marginBottom: 0.4, marginLeft: 0.4, marginRight: 0.4 });
check('PDF заказов генерируется', !!pdf2?.data, pdf2?.data ? Math.round(pdf2.data.length * 0.75 / 1024) + ' KB' : 'нет');
if (pdf2?.data) fs.writeFileSync(path.join(OUT, 'print-zakazy.pdf'), Buffer.from(pdf2.data, 'base64'));
await send('Emulation.setEmulatedMedia', { media: '' });
await ev(`document.body.classList.remove('printing'); return 1;`);

/* 5. горизонтальное переполнение в печати */
const printOvf = await ev(`
  document.body.classList.add('printing');
  await new Promise(r => setTimeout(r, 300));
  const bad = [];
  document.querySelectorAll('#printReport *, body *').forEach(el => {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.right > document.documentElement.clientWidth + 4) {
      const c = typeof el.className === 'string' ? el.className : el.tagName;
      bad.push(c.split(' ')[0]);
    }
  });
  const res = { bad: [...new Set(bad)].slice(0, 5), scroll: document.documentElement.scrollWidth > document.documentElement.clientWidth + 2 };
  document.body.classList.remove('printing');
  return res;
`);
check('в печати нет горизонтального вылезания', printOvf.scroll === false && printOvf.bad.length === 0, JSON.stringify(printOvf));

console.log('\n' + '='.repeat(52));
console.log(fail ? 'ПРОВАЛЕНО: ' + fail + ' из ' + (pass + fail) : 'ВСЕ ' + pass + ' ПРОВЕРОК ПРОЙДЕНЫ');

ws.close(); chrome.kill(); await sleep(300);
try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);
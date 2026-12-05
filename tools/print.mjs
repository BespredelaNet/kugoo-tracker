/* Проверка печати: окно выбора, накладные, PDF на выходе */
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
await sleep(1600);

/* данные + фото накладной */
await ev(`
  const isoL = d => d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
  const t = new Date(); t.setHours(0,0,0,0);

  const c = document.createElement('canvas');
  c.width = 600; c.height = 800;
  const x = c.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, 600, 800);
  x.fillStyle = '#111'; x.font = 'bold 30px Arial';
  x.fillText('НАКЛАДНАЯ A-1024', 60, 100);
  const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.9));
  const rec = await window.KugooPhotos.save(blob, { order:'o1' }, { prepared:true });

  const s = window.__kugoo.state;
  s.entries = [];
  for (let i = 0; i < 5; i++) {
    const d = new Date(t.getTime() - i * 2 * 864e5);
    s.entries.push({ id:'e'+i, date: isoL(d), total: 14000, mode:'duo', cut:2500, note:'Заказы, день ' + (i+1) });
  }
  s.orders = [
    { id:'o1', number:'A-1024', date: isoL(t), customer:'Иван Петров', phone:'+79991234567',
      address:'Москва, ул. Ленина, д. 5, кв. 12', metro:'Лубянка', amount:4200, total:4200,
      note:'', photos:[rec.id], status:'new', done:false, created:Date.now(),
      ocrText:'Товарная накладная A-1024\\nПолучатель: Иван Петров\\nИтого 4200,00' },
    { id:'o2', number:'B-7', date: isoL(t), customer:'Мария Смирнова', phone:'+79005553535',
      address:'СПб, Невский пр., 1', metro:'Невский проспект', amount:3100, total:3100,
      note:'', photos:[], status:'done', done:true, created:Date.now(), ocrText:'' }
  ];
  s.withdrawals = [{ id:'w1', date: isoL(t), amount:2000, note:'на ремонт' }];
  s.goal = 120000; s.deadline = '2027-02-25';
  window.__kugoo.save();
  location.reload();
  return 1;
`);
await sleep(2400);

/* один раз ставим перехват print — дальше только читаем счётчик */
const hooked = await ev(`
  window.__prints = 0;
  window.__lastHtml = '';
  const desc = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'contentWindow');
  Object.defineProperty(HTMLIFrameElement.prototype, 'contentWindow', {
    get: function () {
      const w = desc.get.call(this);
      if (w && !w.__hooked) {
        w.__hooked = true;
        w.print = function () {
          window.__prints++;
          try { window.__lastHtml = w.document.documentElement.outerHTML; } catch (e) {}
        };
      }
      return w;
    },
    configurable: true
  });
  return { ok: true };
`);
check('перехват печати установлен', hooked && hooked.ok === true);

/* ---------- 1. принтер открывает окно выбора ---------- */
await ev(`document.querySelector('[data-view="settings"]').click(); return 1;`);
await sleep(700);

const dlg = await ev(`
  document.querySelector('[data-act="print"]').click();
  await new Promise(r => setTimeout(r, 700));
  const root = document.querySelector('#exportRoot');
  return {
    open: root ? root.classList.contains('on') : false,
    title: root ? root.querySelector('h3').textContent : null,
    noInv: !!document.querySelector('[data-exp-inv="no"]'),
    yesInv: !!document.querySelector('[data-exp-inv="yes"]'),
    yesEnabled: document.querySelector('[data-exp-inv="yes"]') ? !document.querySelector('[data-exp-inv="yes"]').disabled : null,
    modeHidden: document.querySelector('.exp-mode-step') ? document.querySelector('.exp-mode-step').hidden : null,
    hasPrint: !!document.querySelector('[data-exp-print]')
  };
`);
check('принтер открывает окно выбора', dlg.open === true, dlg.title);
check('в окне есть «без накладных»', dlg.noInv === true);
check('в окне есть «с накладными»', dlg.yesInv === true);
check('«с накладными» доступно', dlg.yesEnabled === true);
check('второй шаг скрыт до выбора', dlg.modeHidden === true);
check('кнопка «Печать» в окне', dlg.hasPrint === true);

const mode = await ev(`
  document.querySelector('[data-exp-inv="yes"]').click();
  await new Promise(r => setTimeout(r, 350));
  return {
    shown: document.querySelector('.exp-mode-step').hidden === false,
    text: !!document.querySelector('[data-exp-mode="text"]'),
    image: !!document.querySelector('[data-exp-mode="image"]'),
    on: (document.querySelector('[data-exp-mode].on') || { getAttribute: function(){ return null; } }).getAttribute('data-exp-mode')
  };
`);
check('второй шаг показан', mode.shown === true);
check('есть «Текстом»', mode.text === true);
check('есть «Изображением»', mode.image === true);
check('по умолчанию выбран текст', mode.on === 'text', mode.on);

/* ---------- 2. печать текстом ---------- */
const prText = await ev(`
  window.__prints = 0; window.__lastHtml = '';
  document.querySelector('[data-exp-print]').click();
  await new Promise(r => setTimeout(r, 2800));
  const h = window.__lastHtml;
  return {
    prints: window.__prints,
    len: h.length,
    isHtml: /<html/i.test(h) && /Kugoo/.test(h),
    hasShifts: /Смены/.test(h),
    hasOrders: /Заказы/.test(h),
    hasWithdraw: /Снятия/.test(h),
    hasInvSection: /Накладные/.test(h),
    hasNumber: /A-1024/.test(h),
    hasCustomer: /Иван Петров/.test(h),
    hasOcrText: /Товарная накладная/.test(h),
    hasGoal: /120/.test(h) && /000/.test(h),
    hasSoloDuo: /дуо/.test(h)
  };
`);
check('печать вызвана', prText.prints >= 1, String(prText.prints));
check('в печать ушёл полный HTML', prText.isHtml === true, prText.len + ' симв.');
check('в печати есть смены', prText.hasShifts === true);
check('в печати есть заказы', prText.hasOrders === true);
check('в печати есть снятия', prText.hasWithdraw === true);
check('в печати есть раздел накладных', prText.hasInvSection === true);
check('номер накладной в печати', prText.hasNumber === true);
check('заказчик в печати', prText.hasCustomer === true);
check('текст накладной в печати', prText.hasOcrText === true);
check('цель 120 000 в печати', prText.hasGoal === true);
check('режим смены в печати', prText.hasSoloDuo === true);

/* ---------- 3. печать картинкой ---------- */
/* перезагружаемся, чтобы окна от прошлых шагов не мешали */
await send('Page.reload');
await sleep(2400);
const prImg = await ev(`
  window.__prints = 0; window.__lastHtml = '';
  const desc = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'contentWindow');
  Object.defineProperty(HTMLIFrameElement.prototype, 'contentWindow', {
    get: function () {
      const w = desc.get.call(this);
      if (w && !w.__hooked) {
        w.__hooked = true;
        w.print = function () { window.__prints++; try { window.__lastHtml = w.document.documentElement.outerHTML; } catch (e) {} };
      }
      return w;
    }, configurable: true
  });

  document.querySelector('[data-view="settings"]').click();
  await new Promise(r => setTimeout(r, 700));
  document.querySelector('[data-act="print"]').click();
  await new Promise(r => setTimeout(r, 700));
  document.querySelector('[data-exp-inv="yes"]').click();
  await new Promise(r => setTimeout(r, 350));
  document.querySelector('[data-exp-mode="image"]').click();
  await new Promise(r => setTimeout(r, 350));

  document.querySelector('[data-exp-print]').click();
  await new Promise(r => setTimeout(r, 3600));
  const h = window.__lastHtml;
  return {
    prints: window.__prints,
    hasImg: /<img[^>]+src="data:image/.test(h),
    hasInvSection: /Накладные/.test(h),
    len: h.length
  };
`);
check('печать картинкой вызвана', prImg.prints >= 1, String(prImg.prints));
check('картинка накладной встроена', prImg.hasImg === true, prImg.len + ' симв.');
check('раздел накладных есть', prImg.hasInvSection === true);

/* ---------- 4. без накладных ---------- */
await send('Page.reload');
await sleep(2400);
const prNo = await ev(`
  window.__prints = 0; window.__lastHtml = '';
  const desc = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'contentWindow');
  Object.defineProperty(HTMLIFrameElement.prototype, 'contentWindow', {
    get: function () {
      const w = desc.get.call(this);
      if (w && !w.__hooked) {
        w.__hooked = true;
        w.print = function () { window.__prints++; try { window.__lastHtml = w.document.documentElement.outerHTML; } catch (e) {} };
      }
      return w;
    }, configurable: true
  });

  document.querySelector('[data-view="settings"]').click();
  await new Promise(r => setTimeout(r, 700));
  document.querySelector('[data-act="print"]').click();
  await new Promise(r => setTimeout(r, 700));

  const modeHidden = document.querySelector('.exp-mode-step').hidden;
  const preview = document.querySelector('#expPreview').textContent.trim();

  document.querySelector('[data-exp-print]').click();
  await new Promise(r => setTimeout(r, 2600));
  const h = window.__lastHtml;
  return {
    modeHidden, preview,
    prints: window.__prints,
    hasOrders: /Заказы/.test(h),
    hasShifts: /Смены/.test(h),
    invTitle: /class="inv-page"/.test(h)
  };
`);
check('без накладных второй шаг скрыт', prNo.modeHidden === true, JSON.stringify(prNo).slice(0, 200));
check('предпросмотр про CSV', /CSV/.test(prNo.preview || ''), prNo.preview);
check('без накладных печать работает', prNo.prints >= 1, String(prNo.prints));
check('без накладных нет раздела накладных', prNo.invTitle === false);
check('без накладных таблица заказов есть', prNo.hasOrders === true);
check('без накладных таблица смен есть', prNo.hasShifts === true);

/* ---------- 5. PDF сводки ---------- */
const html = await ev(`
  const blob = await window.__kugoo.buildSummaryHTML('text');
  return await blob.text();
`);

await send('Page.navigate', { url: 'about:blank' });
await sleep(600);
const navId = (await send('Page.getFrameTree'))?.frameTree?.frame?.id;
await send('Page.navigate', { url: URL_BASE });
await sleep(1600);
await ev(`
  document.open();
  document.write(${JSON.stringify(typeof html === 'string' ? html : '')});
  document.close();
  await new Promise(r => setTimeout(r, 600));
  return 1;
`);
await sleep(600);
await send('Emulation.setEmulatedMedia', { media: 'print' });
await sleep(400);

const pdf = await send('Page.printToPDF', { printBackground: true, paperWidth: 8.27, paperHeight: 11.69, marginTop: 0.4, marginBottom: 0.4, marginLeft: 0.4, marginRight: 0.4 });
check('PDF сводки генерируется', !!pdf && !!pdf.data, pdf?.data ? Math.round(pdf.data.length * 0.75 / 1024) + ' KB' : 'нет данных');
if (pdf?.data) fs.writeFileSync(path.join(OUT, 'print-svodka.pdf'), Buffer.from(pdf.data, 'base64'));
await send('Emulation.setEmulatedMedia', { media: '' });

console.log('\n' + '='.repeat(52));
console.log(fail ? 'ПРОВАЛЕНО: ' + fail + ' из ' + (pass + fail) : 'ВСЕ ' + pass + ' ПРОВЕРОК ПРОЙДЕНЫ');

ws.close(); chrome.kill(); await sleep(300);
try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);

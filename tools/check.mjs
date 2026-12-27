/* Проверка сайта через Chrome DevTools Protocol.
   Запуск: node tools/check.mjs [url] [port] */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const URL_BASE = process.argv[2] || 'http://127.0.0.1:8765/';
const CDP_PORT = Number(process.argv[3] || 9411);
const OUT = path.resolve('shots');
fs.mkdirSync(OUT, { recursive: true });

const CHROME = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
].find((p) => fs.existsSync(p));

if (!CHROME) { console.error('Chrome/Edge не найден'); process.exit(1); }

const profile = path.join(process.env.TEMP, 'kugoo-chk-' + Date.now());
const chrome = spawn(CHROME, [
  '--headless=new',
  '--disable-gpu',
  '--hide-scrollbars',
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-extensions',
  '--remote-debugging-port=' + CDP_PORT,
  '--user-data-dir=' + profile,
  '--window-size=1440,1000',
  'about:blank'
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getWs() {
  for (let i = 0; i < 200; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`);
      const list = await r.json();
      const page = list.find((t) => t.type === 'page');
      if (page && page.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch { /* ещё грузится */ }
    await sleep(250);
  }
  throw new Error('CDP не поднялся');
}

class CDP {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.events = [];
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
      } else if (msg.method) {
        this.events.push(msg);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }
  async eval(expr) {
    const r = await this.send('Runtime.evaluate', {
      expression: `(async () => { ${expr} })()`,
      awaitPromise: true,
      returnByValue: true
    });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'eval error');
    return r.result.value;
  }
}

const results = [];
function check(name, ok, extra = '') {
  results.push({ name, ok, extra });
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (extra ? '   ' + extra : ''));
}

const wsUrl = await getWs();
if (!wsUrl) {
  console.error('Браузер не запустился на порту ' + CDP_PORT);
  try { chrome.kill(); } catch (e) {}
  process.exit(2);
}
const ws = new WebSocket(wsUrl);
await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
const cdp = new CDP(ws);

await cdp.send('Runtime.enable');
await cdp.send('Log.enable');
await cdp.send('Page.enable');
await cdp.send('Network.enable');

const consoleErrors = [];
const netFail = [];
cdp.ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.method === 'Runtime.exceptionThrown') {
    consoleErrors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  }
  if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') {
    consoleErrors.push(m.params.entry.text);
  }
  if (m.method === 'Network.responseReceived' && m.params.response.status >= 400) {
    netFail.push(m.params.response.status + ' ' + m.params.response.url);
  }
});

async function goto(url) {
  await cdp.send('Page.navigate', { url });
  await sleep(1200);
}

async function shot(name) {
  const r = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 68, captureBeyondViewport: false });
  fs.writeFileSync(path.join(OUT, name + '.jpg'), Buffer.from(r.data, 'base64'));
}

async function metrics(w, h, mobile = false) {
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: w, height: h, deviceScaleFactor: 1, mobile,
    screenOrientation: { type: 'portraitPrimary', angle: 0 }
  });
}

/* ---------------- сценарий ---------------- */
await metrics(1440, 980);
await goto(URL_BASE);
await sleep(400);
// фиксируем тёмную тему для стабильности скриншотов
await cdp.eval(`localStorage.setItem('kugoo.theme','dark'); return 1;`);
await cdp.send('Page.reload');
await sleep(1200);

// 1. базовое
const base = await cdp.eval(`
  const q = (s) => document.querySelector(s);
  const qa = (s) => [...document.querySelectorAll(s)];
  const spriteSymbols = qa('symbol').map(s => s.id);
  const used = [...new Set(qa('use').map(u => (u.getAttribute('href') || '').slice(1)))];
  const missing = used.filter(id => !spriteSymbols.includes(id));
  return {
    title: document.title,
    sidebar: !!q('.sidebar'),
    navItems: qa('.nav-item').length,
    kpis: qa('.kpi').length,
    symbols: spriteSymbols.length,
    usedIcons: used.length,
    missingIcons: missing,
    emoji: /[\\u{1F300}-\\u{1FAFF}\\u{2600}-\\u{27BF}]/u.test(document.body.innerText),
    heroNum: q('.hero-num')?.textContent,
    view: q('#view')?.children.length,
    theme: document.documentElement.dataset.theme
  };
`);
check('страница загрузилась', base.title.includes('OZON'), base.title);
check('сайдбар есть', base.sidebar === true);
check('8 пунктов меню', base.navItems === 8, 'найдено ' + base.navItems);
check('виджеты-показатели отрисованы', base.kpis === 10, 'kpi: ' + base.kpis);
check('все иконки существуют в спрайте', base.missingIcons.length === 0, base.missingIcons.join(',') || 'нет пропусков');
check('иконки используются (' + base.usedIcons + ' из ' + base.symbols + ')', base.usedIcons > 15);
check('нет эмодзи в тексте', base.emoji === false);

await shot('01-dash-dark');

// 1b. проверки вёрстки
const layout = await cdp.eval(`
  const cs = (s) => getComputedStyle(document.querySelector(s));
  const sb = cs('.sidebar'), main = cs('.main'), card = cs('.card');
  return {
    sidebarPos: sb.position,
    sidebarW: Math.round(parseFloat(sb.width)),
    mainLeft: Math.round(parseFloat(main.marginLeft)),
    cardRadius: Math.round(parseFloat(card.borderRadius)),
    kpiCols: getComputedStyle(document.querySelector('.kpis')).gridTemplateColumns.split(' ').length,
    hasRing: !!document.querySelector('.ring .ring-fg'),
    ringOffset: document.querySelector('.ring .ring-fg')?.getAttribute('stroke-dashoffset'),
    overflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
    bodyBg: getComputedStyle(document.body).backgroundColor
  };
`);
check('сайдбар фиксированный', layout.sidebarPos === 'fixed', layout.sidebarPos);
check('ширина сайдбара 264px', layout.sidebarW === 264, layout.sidebarW + 'px');
check('контент сдвинут под сайдбар', layout.mainLeft === layout.sidebarW, layout.mainLeft + 'px');
check('карточки скруглены (>=10px)', layout.cardRadius >= 10, layout.cardRadius + 'px');
check('виджеты в сетке (>=4 колонок)', layout.kpiCols >= 4, 'колонок: ' + layout.kpiCols);
check('кольцо прогресса отрисовано', layout.hasRing === true);
check('нет горизонтального скролла', layout.overflowX === false);

// 2. добавление записи через кнопку "+"
await cdp.eval(`document.querySelector('[data-act="add"]').click(); return 1;`);
await sleep(400);

/* сначала появляется выбор: смена или заказ */
const chooser = await cdp.eval(`return !!document.querySelector('#createRoot.on');`);
check('плюс открывает выбор «смена или заказ»', chooser === true);

await cdp.eval(`document.querySelector('[data-create="shift"]').click(); return 1;`);
await sleep(400);
const modalOpen = await cdp.eval(`return !!document.querySelector('.modal-root.open .modal');`);
check('модалка добавления открывается', modalOpen === true);
await shot('02-modal');

await cdp.eval(`
  const set = (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); };
  set(document.querySelector('#mTotal'), '4000');
  return 1;
`);
await sleep(200);
const preview = await cdp.eval(`return document.querySelector('#mPreview').innerText.replace(/\\s+/g,' ');`);
check('предпросмотр: 4000 − 2500 другу = 1500 тебе',
  preview.includes('4 000') && preview.includes('2 500') && preview.includes('118 500'), preview);

/* комментариев в форме смены больше нет */
const noNote = await cdp.eval(`return !document.querySelector('#mNote');`);
check('в форме смены нет поля «Комментарий»', noNote === true);

/* быстрые суммы кратны ставке 700 */
const quicks = await cdp.eval(`
  return [...document.querySelectorAll('[data-quick]')].map(b => +b.getAttribute('data-quick'));
`);
check('быстрые суммы кратны 700', quicks.join(',') === '700,1400,2100,2800,3500', quicks.join(','));

await cdp.eval(`document.querySelector('[data-save]').click(); return 1;`);
await sleep(400);
const afterAdd = await cdp.eval(`
  const k = [...document.querySelectorAll('.kpi')].map(e => e.innerText.replace(/\\s+/g,' '));
  return {
    entries: window.__kugoo.state.entries.length,
    saved: window.__kugoo.stats().saved,
    kpis: k,
    sideLeft: document.querySelector('#sideLeft').textContent,
    navBadge: document.querySelector('#navCount').textContent,
    heroNum: document.querySelector('.hero-num').textContent
  };
`);
check('запись сохранилась в журнал', afterAdd.entries === 1, 'entries: ' + afterAdd.entries);
check('накоплено = 1500 (4000 − 2500 другу)', afterAdd.saved === 1500, 'saved: ' + afterAdd.saved);
check('виджет "Осталось" = 118 500', afterAdd.sideLeft.includes('118'), afterAdd.sideLeft);
check('счётчик в сайдбаре', afterAdd.navBadge === '1', afterAdd.navBadge);
await shot('03-dash-filled');

// 3. журнал
await cdp.eval(`document.querySelector('[data-view="journal"]').click(); return 1;`);
await sleep(300);
const journal = await cdp.eval(`
  return {
    rows: document.querySelectorAll('.entry').length,
    hasPlus: !!document.querySelector('[data-act="add"]'),
    month: document.querySelector('.month-head')?.innerText.replace(/\\s+/g,' '),
    title: document.querySelector('#pageTitle').textContent
  };
`);
check('журнал показывает записи', journal.rows === 1, JSON.stringify(journal));
check('в журнале есть кнопка +', journal.hasPlus === true);
await shot('04-journal');

// 4. календарь
await cdp.eval(`document.querySelector('[data-view="calendar"]').click(); return 1;`);
await sleep(300);
const cal = await cdp.eval(`
  const days = [...document.querySelectorAll('.cal-day:not(.blank)')];
  return { days: days.length, hasEntry: days.some(d => d.classList.contains('has')) };
`);
check('календарь построен', cal.days >= 28, 'дней: ' + cal.days);
check('день с записью отмечен', cal.hasEntry === true);
await shot('05-calendar');

// 5. настройки
await cdp.eval(`document.querySelector('[data-view="settings"]').click(); return 1;`);
await sleep(300);
const set = await cdp.eval(`
  return {
    fields: [...document.querySelectorAll('.field input, .field select')].map(i => i.id).filter(Boolean),
    segs: document.querySelectorAll('.seg').length,
    title: document.querySelector('#pageTitle').textContent
  };
`);
check('настройки: поля сумм', set.fields.includes('f-goal') && set.fields.includes('f-cut'), set.fields.join(','));
check('настройки: переключатели', set.segs >= 2, 'seg: ' + set.segs);
await shot('06-settings');

// 6. смена настроек — цель и доля друга
const changed = await cdp.eval(`
  const g = document.querySelector('#f-goal');
  g.value = '50000'; g.dispatchEvent(new Event('change', { bubbles: true }));
  const c = document.querySelector('#f-cut');
  if (c) { c.value = '1000'; c.dispatchEvent(new Event('change', { bubbles: true })); }
  return { goal: window.__kugoo.state.goal, cut: window.__kugoo.state.cut };
`);
check('цель меняется', changed.goal === 50000, JSON.stringify(changed));
check('доля друга меняется', changed.cut === 1000);

// 7. сохранение после перезагрузки
await cdp.send('Page.reload');
await sleep(1400);
const persisted = await cdp.eval(`
  return {
    entries: window.__kugoo.state.entries.length,
    goal: window.__kugoo.state.goal,
    saved: window.__kugoo.stats().saved
  };
`);
check('данные сохраняются после перезагрузки', persisted.entries === 1 && persisted.goal === 50000, JSON.stringify(persisted));

// 8. светлая тема
const beforeTheme = await cdp.eval(`return document.documentElement.dataset.theme;`);
await cdp.eval(`document.querySelector('#themeBtn').click(); return 1;`);
await sleep(500);
const lightTheme = await cdp.eval(`return { theme: document.documentElement.dataset.theme, bg: getComputedStyle(document.body).backgroundColor };`);
check('переключение темы работает', lightTheme.theme !== beforeTheme && lightTheme.theme === 'light',
  beforeTheme + ' -> ' + lightTheme.theme);
check('светлая тема: фон меняется', lightTheme.bg !== 'rgb(7, 8, 11)', lightTheme.bg);
await shot('07-dash-light');
await cdp.eval(`document.querySelector('#themeBtn').click(); return 1;`);

// 9. мобильная версия
await metrics(390, 844, true);
await sleep(500);
const mobile = await cdp.eval(`
  const sb = document.querySelector('.sidebar');
  const st = getComputedStyle(sb);
  const menu = document.querySelector('#menuBtn');
  return {
    sidebarHidden: st.transform !== 'none',
    menuVisible: getComputedStyle(menu).display !== 'none',
    overflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
    kpiCols: getComputedStyle(document.querySelector('.kpis')).gridTemplateColumns.split(' ').length
  };
`);
check('мобильный: сайдбар спрятан', mobile.sidebarHidden === true);
check('мобильный: кнопка меню видна', mobile.menuVisible === true);
check('мобильный: нет горизонтального скролла', mobile.overflowX === false);
await shot('08-mobile');

// 10. открытие меню на мобиле
await cdp.eval(`document.querySelector('#menuBtn').click(); return 1;`);
await sleep(450);
const opened = await cdp.eval(`return document.querySelector('.sidebar').classList.contains('open');`);
check('мобильный: меню открывается', opened === true);
await shot('09-mobile-menu');

// 11. консольные ошибки
await sleep(300);
const realErrors = consoleErrors.filter((e) => !/favicon|manifest|sw\.js/i.test(e));
check('нет JS-ошибок', realErrors.length === 0, realErrors.slice(0, 3).join(' | '));
const badNet = netFail.filter((e) => !/favicon/i.test(e));
check('нет 404 по ресурсам', badNet.length === 0, badNet.slice(0, 3).join(' | '));

console.log('\n' + '='.repeat(52));
const failed = results.filter((r) => !r.ok);
console.log(failed.length ? 'ПРОВАЛЕНО: ' + failed.length + ' из ' + results.length
  : 'ВСЕ ПРОВЕРКИ ПРОЙДЕНЫ (' + results.length + ')');
console.log('Скриншоты: ' + OUT);

ws.close();
chrome.kill();
await sleep(300);
try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* ignore */ }
process.exit(failed.length ? 1 : 0);

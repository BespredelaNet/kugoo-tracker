/* v5.0: бренд OZON, новый дизайн, полный бэкап (тема + настройки),
   полоса «Сегодня», «Поделиться», праздник цели */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const URL_BASE = process.argv[2] || 'http://127.0.0.1:8793/';
const CDP_PORT = Number(process.argv[3] || 35001);
const CHROME = ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].find(p => fs.existsSync(p));
const profile = path.join(process.env.TEMP, 'kugoo-v50-' + Date.now());

let pass = 0, fail = 0;
const check = (n, ok, x = '') => { ok ? pass++ : fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + n + (x ? '   ' + x : '')); };

const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--remote-debugging-port=' + CDP_PORT, '--user-data-dir=' + profile, '--window-size=390,844', 'about:blank'], { stdio: 'ignore' });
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
if (!wsUrl) { console.error('нет браузера'); process.exit(2); }
const ws = new WebSocket(wsUrl);
await new Promise(r => ws.addEventListener('open', r));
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
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: URL_BASE });
await sleep(3000);
await ev(`localStorage.clear(); return 1;`);
await send('Page.reload');
await sleep(3200);

/* ---------- 1. бренд ---------- */
console.log('=== БРЕНД OZON ===');
const brand = await ev(`
  const html = document.documentElement;
  const cs = (s,p) => { const e = document.querySelector(s); return e ? getComputedStyle(e)[p] : null; };
  return {
    title: document.title,
    brandName: (document.querySelector('.brand-text b') || {}).textContent,
    logoUse: (document.querySelector('.logo-mark img') || {}).getAttribute ? document.querySelector('.logo-mark img').getAttribute('src') : null,
    manifest: (document.querySelector('link[rel="manifest"]') || {}).href || null,
    themeColor: (document.querySelector('meta[name="theme-color"]') || {}).content || null,
    accent: getComputedStyle(html).getPropertyValue('--accent').trim(),
    pink: getComputedStyle(html).getPropertyValue('--pink').trim(),
    grad: getComputedStyle(html).getPropertyValue('--grad').trim(),
    heroBg: cs('.hero', 'backgroundImage'),
    heroRadius: cs('.hero', 'borderRadius'),
    cardRadius: cs('.card', 'borderRadius'),
    navOn: cs('.nav-item.on', 'backgroundImage') || cs('.nav-item.on', 'backgroundColor')
  };
`);
check('заголовок «OZON»', /OZON/.test(brand.title || ''), brand.title);
check('в сайдбаре «OZON»', brand.brandName === 'OZON', brand.brandName);
check('логотип — иконка OZON', /icon\.svg/.test(brand.logoUse || ''), String(brand.logoUse));
check('theme-color под фон темы', brand.themeColor === '#f6f7f9', String(brand.themeColor));
check('акцент — зелёный', /^#0b8a56$/i.test(brand.accent), brand.accent);
check('розовый в токенах', /^#c2185b$/i.test(brand.pink), brand.pink);
check('акцент — сплошной цвет без градиента', !/gradient/.test(brand.grad || ''), (brand.grad || '').slice(0, 50));
check('обложка без градиента', !/gradient/.test(brand.heroBg || ''), (brand.heroBg || '').slice(0, 40));
check('крупное скругление обложки', parseFloat(brand.heroRadius) >= 20, brand.heroRadius);

const manifest = await ev(`
  const r = await fetch('./manifest.json');
  const j = await r.json();
  return { name: j.name, short: j.short_name, theme: j.theme_color, bg: j.background_color,
           icons: j.icons.length, shortcuts: j.shortcuts.length };
`);
check('манифест: имя OZON', /OZON/.test(manifest.name || ''), manifest.name);
check('манифест: короткое имя OZON', manifest.short === 'OZON', manifest.short);
check('манифест: цвет темы нейтральный', manifest.theme === '#0e1116', String(manifest.theme));
check('манифест: иконки на месте', manifest.icons >= 4, String(manifest.icons));
check('манифест: ярлыки на месте', manifest.shortcuts >= 4, String(manifest.shortcuts));

/* иконка — реальные пиксели */
const icon = await ev(`
  const img = new Image();
  await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = './icon-192.png?t=' + Date.now(); });
  const c = document.createElement('canvas');
  c.width = img.naturalWidth; c.height = img.naturalHeight;
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0);
  const d = g.getImageData(0, 0, c.width, c.height).data;
  let blue = 0, pink = 0, white = 0, clear = 0, total = 0;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i], gg = d[i+1], b = d[i+2], a = d[i+3];
    total++;
    if (a < 40) { clear++; continue; }
    if (b > 170 && r < 110) blue++;
    else if (r > 180 && gg < 120 && b > 60) pink++;
    else if (r > 200 && gg > 200 && b > 200) white++;
  }
  return { w: c.width, h: c.height, blue: blue/total, pink: pink/total, white: white/total, clear: clear/total };
`);
check('иконка 192×192', icon.w === 192 && icon.h === 192, icon.w + 'x' + icon.h);
check('иконка: синие полосы', icon.blue > 0.25, (icon.blue * 100).toFixed(0) + '%');
check('иконка: розовые полосы', icon.pink > 0.10, (icon.pink * 100).toFixed(0) + '%');
check('иконка: белая надпись', icon.white > 0.03, (icon.white * 100).toFixed(0) + '%');
check('иконка: скруглённые углы', icon.clear > 0.02 && icon.clear < 0.25, (icon.clear * 100).toFixed(0) + '%');

/* ---------- 2. полный бэкап ---------- */
console.log('\n=== ПОЛНЫЙ БЭКАП ===');
const backup = await ev(`
  const A = window.__kugoo;
  /* приводим состояние к узнаваемому виду */
  A.state.goal = 123000;
  A.state.deadline = '2027-06-15';
  A.state.start = 5000;
  A.state.mode = 'duo';
  A.state.cutType = 'percent';
  A.state.cutPercent = 35;
  A.state.shiftsPerWeek = 5;
  A.state.rate = 850;
  A.state.perDay = 18;
  A.state.plan = [2,1,3,0,4,2,1];
  A.state.planOn = true;
  A.state.scanPhotos = false;
  A.state.autoOcr = false;
  A.state.notifyOrders = true;
  A.state.autoClose = false;
  A.state.countOrders = false;
  A.state.entries = [{ id:'b1', date:'2026-12-01', total:4000, mode:'solo', cut:0, note:'тест' }];
  A.state.deposits = [{ id:'bd', date:'2026-12-01', amount:300, from:'чаевые', note:'' }];
  A.state.withdrawals = [{ id:'bw', date:'2026-12-02', amount:200, note:'обед' }];
  A.save();

  /* ставим тёмную тему и свой акцент */
  A.applyTheme('dark');
  A.applyAccent({ a: '#7a3bff', b: '#c77dff' });
  await new Promise(r => setTimeout(r, 300));

  const json = await A.collectBackup();

  return {
    version: json.version,
    hasSettings: !!json.settings,
    hasAppearance: !!json.appearance,
    goal: json.settings && json.settings.goal,
    deadline: json.settings && json.settings.deadline,
    start: json.settings && json.settings.start,
    mode: json.settings && json.settings.mode,
    cutType: json.settings && json.settings.cutType,
    cutPercent: json.settings && json.settings.cutPercent,
    shiftsPerWeek: json.settings && json.settings.shiftsPerWeek,
    rate: json.settings && json.settings.rate,
    perDay: json.settings && json.settings.perDay,
    plan: json.settings && json.settings.plan,
    planOn: json.settings && json.settings.planOn,
    scanPhotos: json.settings && json.settings.scanPhotos,
    autoOcr: json.settings && json.settings.autoOcr,
    notifyOrders: json.settings && json.settings.notifyOrders,
    autoClose: json.settings && json.settings.autoClose,
    countOrders: json.settings && json.settings.countOrders,
    theme: json.appearance && json.appearance.theme,
    accentA: json.appearance && json.appearance.accent && json.appearance.accent.a,
    accentB: json.appearance && json.appearance.accent && json.appearance.accent.b,
    deposits: (json.deposits || []).length,
    withdrawals: (json.withdrawals || []).length,
    entries: (json.entries || []).length
  };
`);
check('бэкап: настройки есть', backup.hasSettings === true);
check('бэкап: оформление есть', backup.hasAppearance === true);
check('бэкап: цель', backup.goal === 123000, String(backup.goal));
check('бэкап: дедлайн', backup.deadline === '2027-06-15', String(backup.deadline));
check('бэкап: стартовая сумма', backup.start === 5000, String(backup.start));
check('бэкап: режим', backup.mode === 'duo', String(backup.mode));
check('бэкап: тип доли', backup.cutType === 'percent', String(backup.cutType));
check('бэкап: процент доли', backup.cutPercent === 35, String(backup.cutPercent));
check('бэкап: смен в неделю', backup.shiftsPerWeek === 5, String(backup.shiftsPerWeek));
check('бэкап: ставка', backup.rate === 850, String(backup.rate));
check('бэкап: заказов в день', backup.perDay === 18, String(backup.perDay));
check('бэкап: план недели', JSON.stringify(backup.plan) === JSON.stringify([2,1,3,0,4,2,1]), JSON.stringify(backup.plan));
check('бэкап: план включён', backup.planOn === true);
check('бэкап: скан фото', backup.scanPhotos === false);
check('бэкап: автораспознавание', backup.autoOcr === false);
check('бэкап: уведомления', backup.notifyOrders === true);
check('бэкап: автозакрытие', backup.autoClose === false);
check('бэкап: заказы в копилке', backup.countOrders === false);
check('бэкап: тема', backup.theme === 'dark', String(backup.theme));
check('бэкап: свой акцент A', backup.accentA === '#7a3bff', String(backup.accentA));
check('бэкап: свой акцент B', backup.accentB === '#c77dff', String(backup.accentB));
check('бэкап: приходы', backup.deposits === 1, String(backup.deposits));
check('бэкап: снятия', backup.withdrawals === 1, String(backup.withdrawals));

/* ---------- 3. восстановление из бэкапа ---------- */
console.log('\n=== ВОССТАНОВЛЕНИЕ ===');
const restore = await ev(`
  const A = window.__kugoo;

  /* сбрасываем всё в другие значения */
  A.state.goal = 1; A.state.deadline = '2030-01-01'; A.state.start = 0;
  A.state.mode = 'solo'; A.state.cutType = 'first'; A.state.cutPercent = 0;
  A.state.shiftsPerWeek = 1; A.state.rate = 100; A.state.perDay = 1;
  A.state.plan = [0,0,0,0,0,0,0]; A.state.planOn = false;
  A.state.scanPhotos = true; A.state.autoOcr = true;
  A.state.notifyOrders = false; A.state.autoClose = true; A.state.countOrders = true;
  A.state.entries = []; A.state.deposits = []; A.state.withdrawals = [];
  A.applyTheme('light');
  A.applyAccent({ a: '', b: '' });
  A.save(); A.render();
  await new Promise(r => setTimeout(r, 300));

  /* собираем файл из сохранённого бэкапа и импортируем */
  const json = await A.collectBackup();      /* уже сброшенный — не годится */
  return { note: 'подготовка', goal: A.state.goal };
`);
check('сброс настроек выполнен', restore.goal === 1, String(restore.goal));

/* заново: ставим значения, собираем бэкап, сбрасываем, импортируем */
const roundtrip = await ev(`
  const A = window.__kugoo;

  /* 1. эталон */
  A.state.goal = 222000; A.state.deadline = '2027-09-09'; A.state.start = 7777;
  A.state.mode = 'duo'; A.state.cutType = 'percent'; A.state.cutPercent = 42;
  A.state.shiftsPerWeek = 6; A.state.rate = 900; A.state.perDay = 22;
  A.state.plan = [3,2,1,0,1,2,3]; A.state.planOn = true;
  A.state.scanPhotos = false; A.state.autoOcr = false;
  A.state.notifyOrders = true; A.state.autoClose = false; A.state.countOrders = false;
  A.state.entries = [{ id:'r1', date:'2026-12-03', total:6000, mode:'solo', cut:0, note:'эталон' }];
  A.state.deposits = [{ id:'rd', date:'2026-12-03', amount:450, from:'перевод', note:'' }];
  A.state.withdrawals = [{ id:'rw', date:'2026-12-04', amount:100, note:'кофе' }];
  A.applyTheme('dark');
  A.applyAccent({ a: '#3ddc84', b: '#7ef0a8' });
  A.save();
  await new Promise(r => setTimeout(r, 300));

  const saved = await A.collectBackup();
  const text = JSON.stringify(saved);

  /* 2. всё ломаем */
  A.state.goal = 1; A.state.deadline = '2030-01-01'; A.state.start = 0;
  A.state.mode = 'solo'; A.state.cutType = 'first'; A.state.cutPercent = 0;
  A.state.shiftsPerWeek = 1; A.state.rate = 1; A.state.perDay = 1;
  A.state.plan = [0,0,0,0,0,0,0]; A.state.planOn = false;
  A.state.scanPhotos = true; A.state.autoOcr = true;
  A.state.notifyOrders = false; A.state.autoClose = true; A.state.countOrders = true;
  A.state.entries = []; A.state.deposits = []; A.state.withdrawals = [];
  A.applyTheme('light');
  A.applyAccent({ a: '', b: '' });
  A.save(); A.render();
  await new Promise(r => setTimeout(r, 300));

  const before = {
    theme: A.getTheme(), accent: A.getAccent(),
    goal: A.state.goal, planOn: A.state.planOn
  };

  /* 3. импорт */
  const file = new File([text], 'backup.json', { type: 'application/json' });
  A.importJSON(file);
  await new Promise(r => setTimeout(r, 1200));

  return {
    before,
    goal: A.state.goal, deadline: A.state.deadline, start: A.state.start,
    mode: A.state.mode, cutType: A.state.cutType, cutPercent: A.state.cutPercent,
    shiftsPerWeek: A.state.shiftsPerWeek, rate: A.state.rate, perDay: A.state.perDay,
    plan: A.state.plan, planOn: A.state.planOn,
    scanPhotos: A.state.scanPhotos, autoOcr: A.state.autoOcr,
    notifyOrders: A.state.notifyOrders, autoClose: A.state.autoClose,
    countOrders: A.state.countOrders,
    theme: A.getTheme(), accent: A.getAccent(),
    entries: A.state.entries.length,
    deposits: A.state.deposits.length,
    withdrawals: A.state.withdrawals.length
  };
`);
check('до импорта тема была светлая', roundtrip.before.theme === 'light', String(roundtrip.before.theme));
check('восстановлена цель', roundtrip.goal === 222000, String(roundtrip.goal));
check('восстановлен дедлайн', roundtrip.deadline === '2027-09-09', String(roundtrip.deadline));
check('восстановлена стартовая сумма', roundtrip.start === 7777, String(roundtrip.start));
check('восстановлен режим', roundtrip.mode === 'duo', String(roundtrip.mode));
check('восстановлен тип доли', roundtrip.cutType === 'percent', String(roundtrip.cutType));
check('восстановлен процент', roundtrip.cutPercent === 42, String(roundtrip.cutPercent));
check('восстановлены смены в неделю', roundtrip.shiftsPerWeek === 6, String(roundtrip.shiftsPerWeek));
check('восстановлена ставка', roundtrip.rate === 900, String(roundtrip.rate));
check('восстановлены заказы в день', roundtrip.perDay === 22, String(roundtrip.perDay));
check('восстановлен план недели', JSON.stringify(roundtrip.plan) === JSON.stringify([3,2,1,0,1,2,3]), JSON.stringify(roundtrip.plan));
check('восстановлен флаг плана', roundtrip.planOn === true);
check('восстановлен скан фото', roundtrip.scanPhotos === false);
check('восстановлено автораспознавание', roundtrip.autoOcr === false);
check('восстановлены уведомления', roundtrip.notifyOrders === true);
check('восстановлено автозакрытие', roundtrip.autoClose === false);
check('восстановлен учёт заказов', roundtrip.countOrders === false);
check('ВОССТАНОВЛЕНА ТЕМА', roundtrip.theme === 'dark', String(roundtrip.theme));
check('восстановлен свой акцент', roundtrip.accent && roundtrip.accent.a === '#3ddc84', JSON.stringify(roundtrip.accent));
check('восстановлены смены', roundtrip.entries === 1, String(roundtrip.entries));
check('восстановлены приходы', roundtrip.deposits === 1, String(roundtrip.deposits));
check('восстановлены снятия', roundtrip.withdrawals === 1, String(roundtrip.withdrawals));

/* ---------- 4. полоса «Сегодня» ---------- */
console.log('\n=== ПОЛОСА «СЕГОДНЯ» ===');
const todayStrip = await ev(`
  const A = window.__kugoo;
  const d = new Date();
  const key = d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
  A.state.entries = [{ id:'t1', date:key, total:7000, mode:'solo', cut:0, note:'' }];
  A.state.deposits = [{ id:'td', date:key, amount:350, from:'чаевые', note:'' }];
  A.state.withdrawals = [{ id:'tw', date:key, amount:250, note:'обед' }];
  A.state.orders = [{ id:'to', number:'1', date:key, customer:'Тест', phone:'', address:'Москва, Арбат 1',
    metro:'', amount:700, total:0, paid:'yes', due:0, note:'', photos:[], status:'done', done:true,
    logged:false, created: Date.now() }];
  A.state.start = 0; A.state.goal = 100000; A.state.countOrders = true;
  A.save();
  A.ui.view = 'dash';
  A.render();
  await new Promise(r => setTimeout(r, 600));

  const strip = document.querySelector('.today-strip');
  return {
    exists: !!strip,
    text: strip ? strip.innerText.replace(/\\s+/g,' ').trim() : '',
    hasShare: !!document.querySelector('[data-act="share-day"]'),
    hasDeposit: !!document.querySelector('.today-strip [data-act="deposit-add"]'),
    sum: (document.querySelector('.ts-sum') || {}).textContent || ''
  };
`);
check('полоса «Сегодня» есть', todayStrip.exists === true);
check('в полосе видна сумма дня', /7\s*800/.test(todayStrip.sum || ''), todayStrip.sum);
check('в полосе число заказов', /1\s*заказ/.test(todayStrip.text || ''), todayStrip.text.slice(0, 80));
check('в полосе чаевые', /чаевые/.test(todayStrip.text || ''));
check('в полосе расход', /расход/.test(todayStrip.text || ''));
check('кнопка «Поделиться» есть', todayStrip.hasShare === true);
check('кнопка «Приход» в полосе', todayStrip.hasDeposit === true);

/* «Поделиться» формирует текст */
const share = await ev(`
  const A = window.__kugoo;
  let copied = null;
  const orig = navigator.clipboard && navigator.clipboard.writeText;
  if (navigator.clipboard) {
    navigator.clipboard.writeText = (t) => { copied = t; return Promise.resolve(); };
  }
  A.shareDay();
  await new Promise(r => setTimeout(r, 400));
  if (navigator.clipboard && orig) navigator.clipboard.writeText = orig;
  return { copied };
`);
check('«Поделиться» копирует текст', typeof share.copied === 'string' && share.copied.length > 20,
  (share.copied || '').replace(/\n/g, ' | ').slice(0, 90));
check('в тексте есть дата-заголовок', /OZON/.test(share.copied || ''));
check('в тексте есть заработанное', /Заработал/.test(share.copied || ''));
check('в тексте есть копилка', /В копилке/.test(share.copied || ''));

/* ---------- 5. праздник цели ---------- */
console.log('\n=== ЦЕЛЬ ЗАКРЫТА ===');
const party = await ev(`
  const A = window.__kugoo;
  const d = new Date();
  const key = d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
  A.state.entries = [{ id:'p1', date:key, total:150000, mode:'solo', cut:0, note:'' }];
  A.state.deposits = []; A.state.withdrawals = []; A.state.orders = [];
  A.state.start = 0; A.state.goal = 100000;
  A.save();
  A.ui.view = 'dash';
  A.render();
  await new Promise(r => setTimeout(r, 800));

  const s = A.stats();
  const canvas = document.getElementById('confetti');
  const toastEl = document.querySelector('.toast');
  return {
    left: s.left, saved: s.saved,
    confetti: !!canvas,
    toast: toastEl ? toastEl.innerText.replace(/\\s+/g,' ').trim() : ''
  };
`);
check('цель закрыта в расчёте', party.left === 0 && party.saved >= 100000, party.saved + ' / left ' + party.left);
check('конфетти запущено', party.confetti === true);
check('поздравление показано', /Цель закрыта/.test(party.toast || ''), party.toast.slice(0, 60));

/* ---------- 6. ничего не сломано ---------- */
console.log('\n=== БАЗОВОЕ ===');
const base = await ev(`
  const A = window.__kugoo;
  A.state.entries = [{ id:'z1', date:'2026-12-05', total:3000, mode:'solo', cut:0, note:'' }];
  A.state.goal = 100000; A.state.start = 0; A.state.countOrders = true;
  A.save(); A.ui.view = 'dash'; A.render();
  await new Promise(r => setTimeout(r, 500));
  return {
    nav: document.querySelectorAll('.sidebar .nav-item').length,
    kpis: document.querySelectorAll('.kpi').length,
    overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
    hero: !!document.querySelector('.hero'),
    chart: !!document.querySelector('.chart svg, .chart-svg, svg.chart'),
    noEmoji: !/[\\u{1F300}-\\u{1FAFF}\\u{2600}-\\u{27BF}]/u.test(document.body.innerText)
  };
`);
check('разделов в сайдбаре 8', base.nav === 8, String(base.nav));
check('виджетов 10', base.kpis === 10, String(base.kpis));
check('обложка на месте', base.hero === true);
check('график на месте', base.chart === true);
check('нет эмодзи в интерфейсе', base.noEmoji === true);
check('нет горизонтальной прокрутки', base.overflow === false);

/* мобильная ширина */
await send('Emulation.setDeviceMetricsOverride', { width: 320, height: 700, deviceScaleFactor: 2, mobile: true });
await sleep(600);
const mobile = await ev(`
  await new Promise(r => setTimeout(r, 400));
  const strip = document.querySelector('.today-strip');
  const r = strip ? strip.getBoundingClientRect() : null;
  return {
    overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
    stripInside: r ? (r.left >= -1 && r.right <= window.innerWidth + 1) : null,
    hero: !!document.querySelector('.hero')
  };
`);
check('на 320px нет прокрутки', mobile.overflow === false);
check('полоса «Сегодня» влезает', mobile.stripInside !== false, String(mobile.stripInside));

const realErrs = errs.filter(e => !/favicon|Failed to load|net::ERR|nominatim|photon|tesseract/i.test(e));
check('нет JS-исключений', realErrs.length === 0, realErrs.slice(0, 2).join(' | '));

console.log('\n' + '='.repeat(54));
console.log(fail ? 'ПРОВАЛЕНО: ' + fail + ' из ' + (pass + fail) : 'ВСЕ ' + pass + ' ПРОВЕРОК ПРОЙДЕНЫ');

ws.close(); chrome.kill(); await sleep(300);
try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);

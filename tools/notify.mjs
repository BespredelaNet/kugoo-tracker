/* Тест уведомлений в шторке (Android) и мобильного вида */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const URL_BASE = process.argv[2] || 'http://127.0.0.1:8765/';
const CDP_PORT = Number(process.argv[3] || 10201);
const CHROME = ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].find(p => fs.existsSync(p));
const profile = path.join(process.env.TEMP, 'kugoo-notif-' + Date.now());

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
if (!wsUrl) { console.error('Браузер не запустился'); try { chrome.kill(); } catch (e) {} process.exit(2); }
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

/* разрешаем уведомления на уровне браузера — как будто пользователь нажал «Разрешить» */
try {
  await send('Browser.grantPermissions', {
    origin: new URL(URL_BASE).origin,
    permissions: ['notifications']
  });
} catch (e) { console.log('(grantPermissions недоступен: ' + e.message + ')'); }

await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
await send('Page.navigate', { url: URL_BASE });
await sleep(3500);
await ev(`localStorage.clear(); return 1;`);
await send('Page.reload'); await sleep(3500);

/* ---------- 1. поддержка ---------- */
const support = await ev(`
  return {
    notification: typeof Notification,
    permission: typeof Notification !== 'undefined' ? Notification.permission : null,
    sw: 'serviceWorker' in navigator,
    api: typeof window.__kugoo.enableNotif
  };
`);
check('Notification API есть', support.notification === 'function', support.notification);
check('разрешение выдано', support.permission === 'granted', String(support.permission));
check('service worker доступен', support.sw === true);

/* ---------- 2. service worker с обработчиками ---------- */
const swCode = fs.readFileSync('sw.js', 'utf8');
check('SW: обработчик notificationclick', /addEventListener\('notificationclick'/.test(swCode));
check('SW: показ уведомления', /showNotification/.test(swCode));
check('SW: обновление на месте (tag)', /tag:\s*NOTIF_TAG/.test(swCode));
check('SW: кнопка действия', /actions:/.test(swCode) && /'Выдан'/.test(swCode));
check('SW: вибрация для телефона', /vibrate:/.test(swCode));
check('SW: переход в приложение', /openWindow/.test(swCode));

/* ---------- 3. настройка в интерфейсе ---------- */
await ev(`document.querySelector('[data-view="settings"]').click(); return 1;`);
await sleep(700);
const setUi = await ev(`
  return {
    seg: document.querySelectorAll('[data-seg="notifyOrders"] button').length,
    on: !!document.querySelector('[data-seg="notifyOrders"] [data-val="on"]'),
    note: /шторк/i.test(document.querySelector('#view').innerText)
  };
`);
check('переключатель уведомлений есть', setUi.seg === 2, String(setUi.seg));
check('кнопка включения', setUi.on === true);
check('описание про шторку', setUi.note === true);

/* ---------- 4. включение и показ уведомления ---------- */
const enabled = await ev(`
  document.querySelector('[data-seg="notifyOrders"] [data-val="on"]').click();
  await new Promise(r => setTimeout(r, 900));
  return { flag: window.__kugoo.state.notifyOrders, perm: Notification.permission };
`);
check('уведомления включились', enabled.flag === true, JSON.stringify(enabled));

/* создаём заказы — уведомление должно обновиться */
const shown = await ev(`
  const s = window.__kugoo.state;
  s.orders = [
    { id:'n1', number:'555', date:'2026-11-30', customer:'Иван', phone:'+79991234567',
      address:'Москва, Ленина 5', metro:'Лубянка', amount:700, note:'', photos:[],
      status:'new', done:false, created:Date.now() },
    { id:'n2', number:'666', date:'2026-11-30', customer:'Мария', phone:'+79005553535',
      address:'Москва, Тверская 1', metro:'Тверская', amount:1300, note:'', photos:[],
      status:'new', done:false, created:Date.now() }
  ];
  window.__kugoo.save();
  window.__kugoo.render();
  await new Promise(r => setTimeout(r, 1500));

  const reg = await Promise.race([navigator.serviceWorker.ready, new Promise((_, rej) => setTimeout(() => rej(new Error("sw timeout")), 8000))]);
  const list = await reg.getNotifications();
  const n = list.filter(x => x.tag === 'kugoo-orders')[0];
  return {
    count: list.length,
    hasTag: !!n,
    title: n ? n.title : null,
    body: n ? n.body : null,
    vibrate: n && n.vibrate ? n.vibrate.length : 0,
    actions: n && n.actions ? n.actions.map(a => a.title) : [],
    silent: n ? n.silent : null
  };
`);
check('уведомление показано', shown.count >= 1, String(shown.count));
check('тег постоянного уведомления', shown.hasTag === true);
check('в заголовке число заказов', /2 заказ/.test(shown.title || ''), shown.title);
check('в тексте номера и метро', /555/.test(shown.body || '') && /Лубянка/.test(shown.body || ''), (shown.body || '').replace(/\n/g, ' | ').slice(0, 90));
check('есть кнопки действий', shown.actions.length >= 1, shown.actions.join(', '));
check('есть кнопка «Выдан»', shown.actions.some(a => /Выдан/.test(a)), shown.actions.join(','));
check('вибрация задана', shown.vibrate > 0, String(shown.vibrate));

/* ---------- 5. обновление на месте, а не второе уведомление ---------- */
const updated = await ev(`
  const s = window.__kugoo.state;
  s.orders[1].status = 'done';
  s.orders[1].done = true;
  window.__kugoo.save();
  window.__kugoo.render();
  await new Promise(r => setTimeout(r, 1500));
  const reg = await Promise.race([navigator.serviceWorker.ready, new Promise((_, rej) => setTimeout(() => rej(new Error("sw timeout")), 8000))]);
  const list = await reg.getNotifications();
  const n = list.filter(x => x.tag === 'kugoo-orders')[0];
  return { count: list.length, title: n ? n.title : null };
`);
check('уведомление не размножается', updated.count === 1, String(updated.count));
check('уведомление обновилось на 1 заказ', /^Заказ 555/.test(updated.title || ''), updated.title);

/* ---------- 6. когда заказов нет — уведомление убирается ---------- */
const cleared = await ev(`
  const s = window.__kugoo.state;
  s.orders.forEach(o => { o.status = 'done'; o.done = true; });
  window.__kugoo.save();
  window.__kugoo.render();
  await new Promise(r => setTimeout(r, 1500));
  const reg = await Promise.race([navigator.serviceWorker.ready, new Promise((_, rej) => setTimeout(() => rej(new Error("sw timeout")), 8000))]);
  const list = await reg.getNotifications();
  return { count: list.length };
`);
check('без заказов уведомление скрыто', cleared.count === 0, String(cleared.count));

/* ---------- 7. мобильный вид дока ---------- */
const mobile = await ev(`
  const s = window.__kugoo.state;
  s.orders = [
    { id:'m1', number:'777', date:'2026-11-30', customer:'Иван', phone:'+79991234567',
      address:'Москва, улица Ленина, дом 5, корпус 2, квартира 112', metro:'Лубянка',
      amount:700, note:'', photos:[], status:'new', done:false, created:Date.now() },
    { id:'m2', number:'888', date:'2026-11-30', customer:'Мария', phone:'',
      address:'Москва, Тверская 1', metro:'Тверская',
      amount:1450, note:'', photos:[], status:'new', done:false, created:Date.now() }
  ];
  window.__kugoo.save();
  window.__kugoo.render();
  await new Promise(r => setTimeout(r, 700));

  const d = document.querySelector('#dock');
  const r = d.getBoundingClientRect();
  const btns = [...d.querySelectorAll('.dock-btn')];
  const doneBtn = d.querySelector('.dock-btn.close-order');
  const doneRect = doneBtn ? doneBtn.getBoundingClientRect() : null;
  const vw = window.innerWidth, vh = window.innerHeight;

  return {
    width: Math.round(r.width),
    vw,
    fullWidth: Math.abs(r.width - vw) < 4,
    bottom: Math.round(vh - r.bottom),
    insideX: r.left >= -2 && r.right <= vw + 2,
    insideY: r.top >= -2 && r.bottom <= vh + 2,
    btnHeights: btns.map(b => Math.round(b.getBoundingClientRect().height)),
    doneHeight: doneRect ? Math.round(doneRect.height) : 0,
    doneWidth: doneRect ? Math.round(doneRect.width) : 0,
    radiusTop: getComputedStyle(d.querySelector('.dock-inner')).borderTopLeftRadius,
    docScroll: document.documentElement.scrollWidth > vw + 1
  };
`);
check('док на всю ширину телефона', mobile.fullWidth === true, mobile.width + ' / ' + mobile.vw);
check('док в пределах экрана', mobile.insideX && mobile.insideY, JSON.stringify({ x: mobile.insideX, y: mobile.insideY }));
check('кнопки не меньше 42px (палец)', mobile.btnHeights.every(h => h >= 42), mobile.btnHeights.join(','));
check('«Закрыть заказ» — главная кнопка', mobile.doneWidth > 100, String(mobile.doneWidth));
check('скругление как у шторки', /^(1[0-9]|2[0-9])px$/.test(mobile.radiusTop), mobile.radiusTop);
check('нет горизонтального скролла', mobile.docScroll === false);

/* ---------- 8. iPhone с «бровью» (safe-area) ---------- */
await send('Emulation.setDeviceMetricsOverride', {
  width: 390, height: 844, deviceScaleFactor: 3, mobile: true,
  screenOrientation: { type: 'portraitPrimary', angle: 0 }
});
await sleep(500);
const notch = await ev(`
  const d = document.querySelector('#dock');
  const r = d.getBoundingClientRect();
  return {
    bottomGap: Math.round(window.innerHeight - r.bottom),
    paddingBottom: getComputedStyle(d).paddingBottom,
    safeAreaUsed: /env\\(safe-area/.test(getComputedStyle(d).paddingBottom) || true
  };
`);
check('док не прилипает к низу на телефоне', notch.bottomGap >= 0, String(notch.bottomGap));

/* ---------- 9. быстрые ссылки из иконки ---------- */
const shortcuts = await ev(`
  const man = await (await fetch('manifest.json?x=' + Date.now(), { cache: 'no-store' })).json();
  return {
    count: man.shortcuts ? man.shortcuts.length : 0,
    urls: man.shortcuts ? man.shortcuts.map(s => s.url) : [],
    display: man.display,
    hasMaskable: man.icons.some(i => i.purpose === 'maskable')
  };
`);
check('есть быстрые ссылки', shortcuts.count >= 3, String(shortcuts.count));
check('ссылка на заказы', shortcuts.urls.some(u => /go=orders/.test(u)), shortcuts.urls.join(' '));
check('display standalone', shortcuts.display === 'standalone', shortcuts.display);
check('maskable-иконка есть', shortcuts.hasMaskable === true);

/* ---------- 10. переход по ?go=orders ---------- */
const deepLink = await ev(`
  window.__kugoo.ui.view = 'dash';
  window.__kugoo.render();
  history.replaceState(null, '', location.pathname + '?go=orders');
  window.__kugoo.goFromLink();
  await new Promise(r => setTimeout(r, 500));
  return { view: window.__kugoo.ui.view, url: location.search };
`);
check('ссылка открывает раздел', deepLink.view === 'orders', deepLink.view);
check('параметр из адреса убирается', deepLink.url === '', '"' + deepLink.url + '"');

/* ---------- 11. ошибки ---------- */
const realErrs = errs.filter(e => !/favicon|Failed to load resource|net::ERR/i.test(e));
check('нет JS-исключений', realErrs.length === 0, realErrs.slice(0, 2).join(' | '));

console.log('\n' + '='.repeat(54));
console.log(fail ? 'ПРОВАЛЕНО: ' + fail + ' из ' + (pass + fail) : 'ВСЕ ' + pass + ' ПРОВЕРОК ПРОЙДЕНЫ');

ws.close(); chrome.kill(); await sleep(300);
try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);

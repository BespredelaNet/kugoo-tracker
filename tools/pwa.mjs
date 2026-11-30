/* Проверка PWA: manifest, service worker, офлайн */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const URL_BASE = process.argv[2] || 'http://127.0.0.1:8765/';
const CDP_PORT = Number(process.argv[3] || 9381);
const CHROME = ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].find(p => fs.existsSync(p));
const profile = path.join(process.env.TEMP, 'kugoo-pwa-' + Date.now());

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

await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable');

// --- manifest ---
const mres = await fetch(URL_BASE + 'manifest.json');
const manifest = await mres.json();
check('manifest.json отдаётся (200)', mres.ok);
check('manifest: name и short_name', !!manifest.name && !!manifest.short_name);
check('manifest: start_url', manifest.start_url === './index.html', manifest.start_url);
check('manifest: display standalone', manifest.display === 'standalone');
check('manifest: иконки 192 и 512',
  manifest.icons.some(i => i.sizes === '192x192') && manifest.icons.some(i => i.sizes === '512x512'));
check('manifest: maskable иконка', manifest.icons.some(i => (i.purpose || '').includes('maskable')));
check('manifest: theme_color', /^#[0-9a-f]{6}$/i.test(manifest.theme_color), manifest.theme_color);

// файлы иконок существуют
for (const src of ['icon.svg', 'icon-192.png', 'icon-512.png']) {
  const r = await fetch(URL_BASE + src, { method: 'HEAD' });
  check('иконка ' + src + ' доступна', r.ok, 'status ' + r.status);
}

// --- страница + SW ---
await send('Page.navigate', { url: URL_BASE });
await sleep(1500);

const sw = await ev(`
  if (!('serviceWorker' in navigator)) return { supported: false };
  // ждём активации, а не проверяем сразу
  const ready = await Promise.race([
    navigator.serviceWorker.ready,
    new Promise(r => setTimeout(() => r(null), 8000))
  ]);
  const reg = ready || await navigator.serviceWorker.getRegistration();
  return {
    supported: true,
    registered: !!reg,
    scope: reg?.scope,
    active: !!(reg && reg.active),
    controller: !!navigator.serviceWorker.controller
  };
`);
check('service worker зарегистрирован', sw.registered === true, JSON.stringify(sw));
check('service worker активирован', sw.active === true);

// ждём наполнения кэша
await sleep(2000);
const cacheInfo = await ev(`
  const names = await caches.keys();
  let urls = [];
  for (const n of names) {
    const c = await caches.open(n);
    urls = urls.concat((await c.keys()).map(r => new URL(r.url).pathname));
  }
  return { names, urls };
`);check('кэш создан', cacheInfo.names.length > 0, cacheInfo.names.join(','));
check('в кэше есть index.html', cacheInfo.urls.some(u => u.endsWith('index.html')), cacheInfo.urls.join(' '));
check('в кэше есть styles.css', cacheInfo.urls.some(u => u.endsWith('styles.css')));
check('в кэше есть app.js', cacheInfo.urls.some(u => u.endsWith('app.js')));

// --- офлайн ---
await ev(`
  // дожидаемся, пока страница окажется под контролем SW
  if (!navigator.serviceWorker.controller) {
    await new Promise(r => {
      navigator.serviceWorker.addEventListener('controllerchange', r, { once: true });
      setTimeout(r, 5000);
    });
  }
  return true;
`);
await send('Network.emulateNetworkConditions', {
  offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0
});
await sleep(400);
await send('Page.reload');
await sleep(2200);
const offline = await ev(`
  return {
    title: document.title,
    hasView: !!document.querySelector('#view')?.children.length,
    kpis: document.querySelectorAll('.kpi').length,
    icons: document.querySelectorAll('symbol').length,
    styled: getComputedStyle(document.body).backgroundColor
  };
`);
check('офлайн: страница открывается', offline.title.includes('Kugoo'), offline.title);
check('офлайн: интерфейс отрисован', offline.hasView && offline.kpis === 9, 'kpi: ' + offline.kpis);
check('офлайн: SVG-иконки на месте', offline.icons >= 30, 'символов: ' + offline.icons);
check('офлайн: CSS применился', offline.styled !== 'rgba(0, 0, 0, 0)', offline.styled);

await send('Network.emulateNetworkConditions', {
  offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1
});

console.log('\n' + '='.repeat(52));
console.log(fail ? 'ПРОВАЛЕНО: ' + fail + ' из ' + (pass + fail) : 'ВСЕ ' + pass + ' ПРОВЕРОК ПРОЙДЕНЫ');

ws.close(); chrome.kill(); await sleep(300);
try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);

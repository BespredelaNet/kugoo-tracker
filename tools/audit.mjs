/* Визуальный аудит: переполнение, наложения, контраст */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const URL_BASE = process.argv[2] || 'http://127.0.0.1:8765/';
const CDP_PORT = Number(process.argv[3] || 9351);
const THEME = process.argv[4] || 'dark';
const WIDTH = Number(process.argv[5] || 1440);
const HEIGHT = WIDTH < 800 ? 844 : 980;
const CHROME = ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].find(p => fs.existsSync(p));
const profile = path.join(process.env.TEMP, 'kugoo-aud-' + Date.now());

const chrome = spawn(CHROME, ['--headless=new','--disable-gpu','--hide-scrollbars','--no-first-run',
  '--no-default-browser-check','--remote-debugging-port=' + CDP_PORT, '--user-data-dir=' + profile,
  '--window-size=1440,1000','about:blank'], { stdio: 'ignore' });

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
const send = (method, params = {}) => { const i = ++id; ws.send(JSON.stringify({ id: i, method, params })); return new Promise(r => pending.set(i, r)); };
const ev = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: `(async()=>{ ${expr} })()`, returnByValue: true, awaitPromise: true });
  if (r?.exceptionDetails) return { __error: r.exceptionDetails.exception?.description };
  return r?.result?.value;
};

await send('Page.enable'); await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: WIDTH < 800 });
await send('Page.navigate', { url: URL_BASE });
await sleep(1200);
await ev(`localStorage.setItem('kugoo.theme', '${THEME}'); return 1;`);
await send('Page.reload');
await sleep(1200);
console.log('ТЕМА: ' + THEME + ' | ШИРИНА: ' + WIDTH);

// наполняем демо-данными для честного аудита
await ev(`
  const s = window.__kugoo.state;
  s.entries = [];
  const base = new Date(); base.setDate(base.getDate() - 40);
  const notes = ['центр, 4 часа', 'парк Горького', 'набережная', 'ТЦ Галерея', 'утро, 3 часа', 'вечер, 5 часов'];
  for (let i = 0; i < 14; i++) {
    const d = new Date(base.getTime() + i * 3 * 864e5);
    const total = [1800, 2400, 3000, 3600, 4200, 5200][i % 6];
    s.entries.push({ id: 'e' + i, date: d.toISOString().slice(0,10), total,
      mode: i % 5 === 0 ? 'solo' : 'duo', cut: i % 5 === 0 ? 0 : Math.min(total, 2000), note: notes[i % 6] });
  }
  s.goal = 120000; s.start = 5000; s.cut = 2000;
  localStorage.setItem('kugoo.v2', JSON.stringify(s));
  location.reload();
  return 1;
`);
await sleep(1600);

const audit = await ev(`
  const out = { overflow: [], overlap: [], tiny: [], contrast: [], clipped: [] };

  function parseRGB(c) {
    const m = c.match(/rgba?\\(([^)]+)\\)/);
    if (!m) return null;
    const p = m[1].split(',').map(Number);
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  }
  function lum({r,g,b}) {
    const f = v => { v /= 255; return v <= 0.03928 ? v/12.92 : Math.pow((v+0.055)/1.055, 2.4); };
    return 0.2126*f(r) + 0.7152*f(g) + 0.0722*f(b);
  }
  function bgOf(el) {
    let n = el;
    while (n && n !== document.documentElement) {
      const c = parseRGB(getComputedStyle(n).backgroundColor);
      if (c && c.a > 0.6) return c;
      n = n.parentElement;
    }
    return parseRGB(getComputedStyle(document.body).backgroundColor) || {r:7,g:8,b:11,a:1};
  }
  function ratio(a, b) {
    const l1 = lum(a), l2 = lum(b);
    return (Math.max(l1,l2)+0.05)/(Math.min(l1,l2)+0.05);
  }

  // 1. горизонтальное переполнение контейнеров
  document.querySelectorAll('.card, .kpi, .entry, .modal, .sidebar, .topbar, .hero, .cal-grid, .set-grid, .kpis').forEach(el => {
    if (el.scrollWidth > el.clientWidth + 2 && el.clientWidth > 0) {
      out.overflow.push({ cls: el.className.split(' ').slice(0,2).join('.'), sw: el.scrollWidth, cw: el.clientWidth });
    }
  });

  // 2. текст, вылезающий за пределы (обрезанный без ellipsis)
  document.querySelectorAll('.kpi-val, .kpi-sub, .hero-num, .pill, .btn, .cal-day .amt, .entry-amt b, .side-goal-sum, .ring-center b').forEach(el => {
    if (el.scrollWidth > el.clientWidth + 2 && getComputedStyle(el).textOverflow !== 'ellipsis' && getComputedStyle(el).overflow === 'visible') {
      out.clipped.push({ cls: el.className, text: el.textContent.trim().slice(0, 30), sw: el.scrollWidth, cw: el.clientWidth });
    }
  });

  // 3. слишком мелкий шрифт
  document.querySelectorAll('#view *, .sidebar *').forEach(el => {
    if (!el.textContent.trim() || el.children.length) return;
    const fs = parseFloat(getComputedStyle(el).fontSize);
    if (fs > 0 && fs < 9) out.tiny.push({ cls: el.className, fs, text: el.textContent.trim().slice(0, 20) });
  });

  // 4. контраст основного текста
  const seen = new Set();
  ['.hero-num', '.kpi-val', '.kpi-label', '.kpi-sub', '.nav-item span', '.cal-day .d',
   '.entry-note', '.entry-meta span', '.pill', '.side-goal-sum', '.side-goal-top span',
   '.month-head b', '.cal-title', '.card-head p', '.card-head h2'].forEach(sel => {
    const el = document.querySelector(sel);
    if (!el || seen.has(sel)) return;
    seen.add(sel);
    const st = getComputedStyle(el);
    const fg = parseRGB(st.color);
    if (!fg) return;
    const r = ratio(fg, bgOf(el));
    if (r < 3) out.contrast.push({ sel, ratio: Math.round(r*100)/100, color: st.color });
  });

  // 5. наложение элементов в hero и kpi
  const boxes = [...document.querySelectorAll('.hero > *, .kpi > *')].map(el => {
    const r = el.getBoundingClientRect();
    return { el: el.className || el.tagName, r };
  });
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i].r, b = boxes[j].r;
      const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (ox > 4 && oy > 4 && a.width > 0 && b.width > 0) {
        out.overlap.push({ a: boxes[i].el, b: boxes[j].el, ox: Math.round(ox), oy: Math.round(oy) });
      }
    }
  }

  out.counts = {
    entries: document.querySelectorAll('.entry').length,
    kpis: document.querySelectorAll('.kpi').length,
    chartPath: !!document.querySelector('.chart .line'),
    splitBar: !!document.querySelector('.split-bar'),
    scrollH: document.documentElement.scrollHeight
  };
  return out;
`);

console.log('=== ПЕРЕПОЛНЕНИЕ ==='); console.log(JSON.stringify(audit.overflow, null, 1));
console.log('=== ОБРЕЗАННЫЙ ТЕКСТ ==='); console.log(JSON.stringify(audit.clipped, null, 1));
console.log('=== МЕЛКИЙ ШРИФТ ==='); console.log(JSON.stringify(audit.tiny, null, 1));
console.log('=== НИЗКИЙ КОНТРАСТ ==='); console.log(JSON.stringify(audit.contrast, null, 1));
console.log('=== НАЛОЖЕНИЯ ==='); console.log(JSON.stringify(audit.overlap, null, 1));
console.log('=== СЧЁТЧИКИ ==='); console.log(JSON.stringify(audit.counts, null, 1));

// аудит журнала и календаря
await ev(`document.querySelector('[data-view="journal"]').click(); return 1;`);
await sleep(400);
const j = await ev(`
  const o = { overflow: [], clipped: [] };
  document.querySelectorAll('.entry, .card, .month-head').forEach(el => {
    if (el.scrollWidth > el.clientWidth + 2 && el.clientWidth > 0)
      o.overflow.push({ cls: el.className, sw: el.scrollWidth, cw: el.clientWidth });
  });
  document.querySelectorAll('.entry-note, .entry-meta, .entry-amt b').forEach(el => {
    if (el.scrollWidth > el.clientWidth + 2 && getComputedStyle(el).textOverflow !== 'ellipsis')
      o.clipped.push({ cls: el.className, text: el.textContent.trim().slice(0,40) });
  });
  o.rows = document.querySelectorAll('.entry').length;
  return o;
`);
console.log('=== ЖУРНАЛ ==='); console.log(JSON.stringify(j, null, 1));

await ev(`document.querySelector('[data-view="calendar"]').click(); return 1;`);
await sleep(400);
const c = await ev(`
  const o = { rows: 0, overflow: [] };
  o.rows = document.querySelectorAll('.cal-day:not(.blank)').length;
  document.querySelectorAll('.cal-day').forEach(el => {
    if (el.scrollHeight > el.clientHeight + 2) o.overflow.push({ d: el.textContent.trim().slice(0,10), sh: el.scrollHeight, ch: el.clientHeight });
  });
  return o;
`);
console.log('=== КАЛЕНДАРЬ ==='); console.log(JSON.stringify(c, null, 1));

await ev(`document.querySelector('[data-view="settings"]').click(); return 1;`);
await sleep(400);
const st = await ev(`
  const o = { overflow: [] };
  document.querySelectorAll('.card, .form-grid, .seg, .field').forEach(el => {
    if (el.scrollWidth > el.clientWidth + 2 && el.clientWidth > 0)
      o.overflow.push({ cls: el.className, sw: el.scrollWidth, cw: el.clientWidth });
  });
  return o;
`);
console.log('=== НАСТРОЙКИ ==='); console.log(JSON.stringify(st, null, 1));

ws.close(); chrome.kill(); await sleep(200);
try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
process.exit(0);

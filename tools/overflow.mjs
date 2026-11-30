/* Глубокий аудит вёрстки: ищем переполнение на всех экранах и ширинах */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const URL_BASE = process.argv[2] || 'http://127.0.0.1:8765/';
const CDP_PORT = Number(process.argv[3] || 9031);
const CHROME = ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].find(p => fs.existsSync(p));
const profile = path.join(process.env.TEMP, 'kugoo-ovf-' + Date.now());

const chrome = spawn(CHROME, ['--headless=new','--disable-gpu','--hide-scrollbars','--no-first-run',
  '--no-default-browser-check','--remote-debugging-port=' + CDP_PORT, '--user-data-dir=' + profile,
  '--window-size=1440,1000','about:blank'], { stdio: 'ignore' });

const sleep = ms => new Promise(r => setTimeout(r, ms));
let wsUrl;
for (let i = 0; i < 60; i++) {
  try {
    const list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
    const p = list.find(t => t.type === 'page');
    if (p?.webSocketDebuggerUrl) { wsUrl = p.webSocketDebuggerUrl; break; }
  } catch {}
  await sleep(250);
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

await send('Page.enable'); await send('Runtime.enable');
await send('Page.navigate', { url: URL_BASE });
await sleep(1400);

// наполняем данными
await ev(`
  const s = window.__kugoo.state;
  const isoL = d => d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
  const t = new Date(); t.setHours(0,0,0,0);
  s.entries = [];
  for (let i = 0; i < 8; i++) {
    const d = new Date(t.getTime() - i * 3 * 864e5);
    s.entries.push({ id:'e'+i, date: isoL(d), total: 12000 + i * 900, mode: i % 4 === 0 ? 'solo' : 'duo',
      cut: i % 4 === 0 ? 0 : 2500, note: 'Длинный комментарий к смене номер ' + i + ', район и подробности' });
  }
  s.orders = [];
  const names = ['Иван Петров','Мария Смирнова-Кузнецова','ООО «Ромашка и партнёры»'];
  const addrs = ['Москва, улица Ленина, дом 5, корпус 2, квартира 112, подъезд 3, этаж 9',
                 'Санкт-Петербург, Невский проспект, 1', 'Екатеринбург, ул. Мира, 25'];
  for (let i = 0; i < 6; i++) {
    s.orders.push({ id:'o'+i, date: isoL(t), customer: names[i % 3],
      phone: '+7' + (9000000000 + i * 11111111), address: addrs[i % 3],
      amount: 3500 + i * 500, note: i % 2 ? 'Домофон 1234, 3 этаж' : '',
      photos: [], done: i % 3 === 0, created: Date.now() });
  }
  s.goal = 120000; s.start = 0; s.rate = 700; s.perDay = 20;
  localStorage.setItem('kugoo.v2', JSON.stringify(s));
  location.reload();
  return 1;
`);
await sleep(1600);

const VIEWS = ['dash', 'journal', 'calendar', 'orders', 'calc', 'settings'];
const WIDTHS = [1440, 1280, 1024, 900, 768, 600, 430, 390, 360];

const problems = [];

for (const w of WIDTHS) {
  const h = w < 800 ? 844 : 980;
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 800 });
  await sleep(400);

  for (const v of VIEWS) {
    await ev(`document.querySelector('[data-view="${v}"]').click(); return 1;`);
    await sleep(320);

    const res = await ev(`
      const out = { overflow: [], clipped: [], outside: [], docOverflow: false };

      // намеренное усечение — не баг
      function intentional(el) {
        const cs = getComputedStyle(el);
        if (cs.textOverflow === 'ellipsis') return true;
        if (cs.webkitLineClamp && cs.webkitLineClamp !== 'none') return true;
        if (cs.overflowX === 'auto' || cs.overflowX === 'scroll') return true;
        if (cs.overflowX === 'hidden' || cs.overflowX === 'clip') return true;
        return false;
      }

      out.docOverflow = document.documentElement.scrollWidth > window.innerWidth + 1;

      const all = document.querySelectorAll('#view *, .sidebar *, .topbar *');
      all.forEach(el => {
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden') return;
        if (el.clientWidth === 0) return;
        // у SVG-элементов clientWidth/scrollWidth не отражают реальную геометрию
        if (el.namespaceURI === 'http://www.w3.org/2000/svg') return;
        if (intentional(el)) return;
        if (el.scrollWidth > el.clientWidth + 2) {
          const cls = typeof el.className === 'string' ? el.className : (el.getAttribute('class') || el.tagName);
          out.overflow.push({ el: cls.split(' ').slice(0, 2).join('.'), sw: el.scrollWidth, cw: el.clientWidth });
        }
      });

      const vw = window.innerWidth;
      document.querySelectorAll('#view *').forEach(el => {
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden') return;
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0 && (r.right > vw + 2 || r.left < -2)) {
          const cls = typeof el.className === 'string' ? el.className : (el.getAttribute('class') || el.tagName);
          out.outside.push({ el: cls.split(' ').slice(0, 2).join('.'), left: Math.round(r.left), right: Math.round(r.right), vw });
        }
      });

      return out;
    `);

    if (res && !res.__error) {
      if (res.docOverflow) problems.push({ w, v, type: 'скролл страницы' });
      (res.overflow || []).slice(0, 5).forEach(o => problems.push({ w, v, type: 'переполнение', ...o }));
      (res.outside || []).slice(0, 5).forEach(o => problems.push({ w, v, type: 'за экраном', ...o }));
    } else if (res && res.__error) {
      problems.push({ w, v, type: 'ошибка', msg: res.__error.slice(0, 80) });
    }
  }
}

if (!problems.length) {
  console.log('ЧИСТО: переполнений нет на всех ширинах и экранах');
} else {
  console.log('Найдено проблем: ' + problems.length + '\n');
  const seen = new Set();
  problems.forEach(p => {
    const key = [p.type, p.el || p.msg || ''].join('|');
    if (seen.has(key)) return;
    seen.add(key);
    console.log(`  [${p.w}px ${p.v}] ${p.type}: ${p.el || p.msg || ''} ${p.sw ? p.sw + '>' + p.cw : ''} ${p.right ? 'right=' + p.right + ' vw=' + p.vw : ''}`);
  });
}

ws.close(); chrome.kill(); await sleep(200);
try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
process.exit(0);

/* Глубокий аудит вёрстки: переполнение, обрезка, выход за экран, квадратность календаря.
   Проверяет все экраны + модалку заказа + панель уведомлений. */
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

/* универсальная проверка контейнера */
const AUDIT = `
  const root = ROOTSEL;
  const out = { overflow: [], clipped: [], outside: [], docOverflow: false };
  function intentional(el) {
    const cs = getComputedStyle(el);
    if (cs.textOverflow === 'ellipsis') return true;
    if (cs.webkitLineClamp && cs.webkitLineClamp !== 'none') return true;
    if (cs.overflowX === 'auto' || cs.overflowX === 'scroll') return true;
    if (cs.overflowX === 'hidden' || cs.overflowX === 'clip') return true;
    return false;
  }
  out.docOverflow = document.documentElement.scrollWidth > window.innerWidth + 1;
  const all = document.querySelectorAll(root + ' *');
  all.forEach(el => {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') return;
    if (el.clientWidth === 0) return;
    if (el.namespaceURI === 'http://www.w3.org/2000/svg') return;
    if (intentional(el)) return;
    const cls = typeof el.className === 'string' ? el.className : (el.getAttribute('class') || el.tagName);
    const short = cls.split(' ').slice(0, 2).join('.');
    if (el.scrollWidth > el.clientWidth + 2) {
      out.overflow.push({ el: short, sw: el.scrollWidth, cw: el.clientWidth });
    }
    // вертикальная обрезка текста (только у блоков с текстом)
    const hasText = [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim());
    if (hasText && cs.overflowY === 'hidden' && el.scrollHeight > el.clientHeight + 3) {
      out.clipped.push({ el: short, sh: el.scrollHeight, ch: el.clientHeight });
    }
  });
  const vw = window.innerWidth;
  document.querySelectorAll(root + ' *').forEach(el => {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') return;
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0 && (r.right > vw + 2 || r.left < -2)) {
      const cls = typeof el.className === 'string' ? el.className : (el.getAttribute('class') || el.tagName);
      out.outside.push({ el: cls.split(' ').slice(0, 2).join('.'), left: Math.round(r.left), right: Math.round(r.right), vw });
    }
  });
  return out;
`;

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
  const st = ['new', 'transit', 'done'];
  for (let i = 0; i < 6; i++) {
    s.orders.push({ id:'o'+i, number: 'A-' + (1000 + i), date: isoL(t), customer: names[i % 3],
      phone: '+7' + (9000000000 + i * 11111111), address: addrs[i % 3],
      amount: 3500 + i * 500, note: i % 2 ? 'Домофон 1234, 3 этаж' : '',
      photos: [], status: st[i % 3], done: st[i % 3] === 'done', created: Date.now() });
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

function collect(w, v, res, tag) {
  if (!res) return;
  if (res.__error) { problems.push({ w, v: tag || v, type: 'ошибка', msg: res.__error.slice(0, 90) }); return; }
  if (res.docOverflow) problems.push({ w, v: tag || v, type: 'скролл страницы' });
  (res.overflow || []).slice(0, 4).forEach(o => problems.push({ w, v: tag || v, type: 'переполнение', ...o }));
  (res.clipped || []).slice(0, 4).forEach(o => problems.push({ w, v: tag || v, type: 'обрезан текст', el: o.el + ' ' + o.sh + '>' + o.ch }));
  (res.outside || []).slice(0, 4).forEach(o => problems.push({ w, v: tag || v, type: 'за экраном', ...o }));
}

let squareChecks = 0, squareFails = 0;

for (const w of WIDTHS) {
  const h = w < 800 ? 844 : 980;
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 800 });
  await sleep(400);

  for (const v of VIEWS) {
    await ev(`document.querySelector('[data-view="${v}"]').click(); return 1;`);
    await sleep(320);
    collect(w, v, await ev(`const ROOTSEL = '#view'; ${AUDIT}`), v);

    /* календарь: ячейки должны быть квадратными */
    if (v === 'calendar') {
      const sq = await ev(`
        const cells = [...document.querySelectorAll('.cal-day:not(.blank)')];
        if (!cells.length) return { n: 0 };
        const bad = [];
        cells.forEach(c => {
          const r = c.getBoundingClientRect();
          if (Math.abs(r.width - r.height) > 1.5) bad.push(Math.round(r.width) + 'x' + Math.round(r.height));
        });
        const r0 = cells[0].getBoundingClientRect();
        const grid = document.querySelector('.cal-grid');
        return { n: cells.length, bad: bad.slice(0, 3), w: Math.round(r0.width), h: Math.round(r0.height),
          gridScroll: grid.scrollWidth, gridClient: grid.clientWidth };
      `);
      squareChecks++;
      if (sq.n && (sq.bad.length || sq.gridScroll > sq.gridClient + 2)) {
        squareFails++;
        problems.push({ w, v: 'calendar', type: 'календарь не квадратный',
          el: (sq.bad[0] || sq.gridScroll + '>' + sq.gridClient) + ' (ячеек ' + sq.n + ')' });
      }
    }
  }

  /* модалка заказа + OCR-блок */
  await ev(`document.querySelector('[data-view="orders"]').click(); return 1;`);
  await sleep(250);
  await ev(`document.querySelector('[data-act="add-order"]').click(); return 1;`);
  await sleep(450);
  await ev(`
    const box = document.querySelector('#ocrBox');
    if (box) { box.hidden = false; }
    const t = document.querySelector('#ocrText'); if (t) t.textContent = 'Распознаю текст накладной…';
    const f = document.querySelector('#ocrFound');
    if (f) f.innerHTML = '<b>Распознано:</b> номер A-1024 · адрес Москва, ул. Ленина, д. 5, кв. 12 · телефон +7 999 123-45-67 · сумма 4 200 ₽ · дата 15.03.2027';
    const b = document.querySelector('#ocrBar'); if (b) b.style.width = '72%';
    return 1;
  `);
  await sleep(350);
  collect(w, 'modal', await ev(`const ROOTSEL = '.modal'; ${AUDIT}`), 'модалка заказа');
  await ev(`document.querySelector('.modal [data-close]').click(); return 1;`);
  await sleep(250);

  /* панель уведомлений */
  await ev(`document.querySelector('#bellBtn').click(); return 1;`);
  /* ждём, пока закончатся анимации: меряем устойчивое состояние,
     а не промежуточный кадр выезда */
  await ev(`
    const anims = document.getAnimations ? document.getAnimations() : [];
    await Promise.all(anims.map(a => a.finished.catch(() => {})));
    return 1;
  `);
  await sleep(320);
  collect(w, 'notif', await ev(`const ROOTSEL = '#notifDrawer'; ${AUDIT}`), 'уведомления');
  await ev(`document.querySelector('#notifClose').click(); return 1;`);
  await sleep(200);

  /* плавающий док */
  const dockCheck = await ev(`
    const d = document.querySelector('#dock');
    if (!d || d.hidden) return { skip: true };
    const r = d.getBoundingClientRect();
    const vw = window.innerWidth, vh = window.innerHeight;
    return {
      skip: false,
      left: Math.round(r.left), right: Math.round(r.right),
      top: Math.round(r.top), bottom: Math.round(r.bottom),
      vw, vh,
      outside: r.left < -2 || r.right > vw + 2 || r.top < -2 || r.bottom > vh + 2,
      width: Math.round(r.width)
    };
  `);
  if (dockCheck && !dockCheck.skip && dockCheck.outside) {
    problems.push({ w, v: 'dock', type: 'док за экраном',
      el: 'left=' + dockCheck.left + ' right=' + dockCheck.right + ' bottom=' + dockCheck.bottom + ' vw=' + dockCheck.vw });
  }
  collect(w, 'dock', await ev(`const ROOTSEL = '#dock'; ${AUDIT}`), 'плавающий док');
}

console.log('Квадратность календаря: проверено ' + squareChecks + ' ширин, провалов ' + squareFails);

if (!problems.length) {
  console.log('ЧИСТО: переполнений, обрезки и выхода за экран нет на всех ширинах и экранах');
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
process.exit(problems.length ? 1 : 0);

import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const OUT = 'C:\\Users\\Admin\\Desktop\\kugoo-tracking\\shots-v25';
fs.mkdirSync(OUT, { recursive: true });
const CDP_PORT = 9081;
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const profile = path.join(process.env.TEMP, 'kugoo-shotv25-' + Date.now());
const sleep = ms => new Promise(r => setTimeout(r, ms));

const chrome = spawn(CHROME, ['--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check',
  '--remote-debugging-port=' + CDP_PORT, '--user-data-dir=' + profile, 'about:blank'], { stdio: 'ignore' });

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
await new Promise(r => ws.addEventListener('open', r));
let id = 0; const pending = new Map();
ws.addEventListener('message', e => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result); pending.delete(m.id); }
});
const send = (m, p = {}) => { const i = ++id; ws.send(JSON.stringify({ id: i, method: m, params: p })); return new Promise(r => pending.set(i, r)); };
const ev = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: `(async()=>{ ${expr} })()`, returnByValue: true, awaitPromise: true });
  if (r?.exceptionDetails) return { err: r.exceptionDetails.exception?.description };
  return r?.result?.value;
};
const shot = async (name) => {
  const r = await send('Page.captureScreenshot', { format: 'jpeg', quality: 88 });
  fs.writeFileSync(path.join(OUT, name), Buffer.from(r.data, 'base64'));
  console.log('  снят ' + name);
};

await send('Page.enable'); await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: 'http://127.0.0.1:8765/' });
await sleep(1600);

/* заполняем демо-данными */
await ev(`
  localStorage.setItem('kugoo.theme', 'dark');
  const s = {
    goal: 120000, deadline: '2027-02-25', start: 5000, mode: 'duo', cutType: 'first',
    cut: 2500, cutPercent: 50, shiftsPerWeek: 3, rate: 700, perDay: 20, calcDate: '',
    countOrders: true, scanPhotos: true, autoOcr: true,
    entries: [
      { id:'e1', date:'2026-11-20', total:5200, mode:'duo', cut:2500, note:'центр' },
      { id:'e2', date:'2026-11-23', total:4100, mode:'duo', cut:2500, note:'' },
      { id:'e3', date:'2026-11-26', total:6300, mode:'duo', cut:2500, note:'дальний район' },
      { id:'e4', date:'2026-11-29', total:3800, mode:'duo', cut:2500, note:'' }
    ],
    orders: [
      { id:'o1', number:'A-1024', date:'2026-11-27', customer:'Иван Петров', phone:'+79991234567',
        address:'Москва, ул. Ленина, д. 5, кв. 12', amount:700, note:'3 этаж, домофон 12',
        photos:[], status:'done', done:true, created:Date.now() },
      { id:'o2', number:'B-2048', date:'2026-11-28', customer:'Мария Соколова', phone:'+79005553535',
        address:'Москва, Невский пр-т, д. 28, офис 4', amount:1450, note:'позвонить за 10 минут',
        photos:[], status:'transit', done:false, created:Date.now() },
      { id:'o3', number:'C-77', date:'2026-11-29', customer:'Пётр Сидоров', phone:'+79001112233',
        address:'Москва, ул. Мира, д. 12', amount:900, note:'',
        photos:[], status:'new', done:false, created:Date.now() }
    ]
  };
  localStorage.setItem('kugoo.v2', JSON.stringify(s));
  return 1;
`);
await send('Page.reload'); await sleep(1800);

console.log('Скриншоты:');
await shot('01-obzor-dark.jpg');

await ev(`document.querySelector('[data-view="orders"]').click(); return 1;`);
await sleep(700);
await shot('02-zakazy-dark.jpg');

await ev(`document.querySelector('[data-view="calendar"]').click(); return 1;`);
await sleep(700);
await shot('03-kalendar-dark.jpg');

await ev(`document.querySelector('[data-view="journal"]').click(); return 1;`);
await sleep(700);
await shot('04-zhurnal-dark.jpg');

await ev(`document.querySelector('[data-view="calc"]').click(); return 1;`);
await sleep(700);
await shot('05-kalkulyator-dark.jpg');

await ev(`document.querySelector('[data-view="settings"]').click(); return 1;`);
await sleep(700);
await shot('06-nastroyki-dark.jpg');

/* уведомления */
await ev(`document.querySelector('#bellBtn').click(); return 1;`);
await sleep(700);
await shot('07-uvedomleniya-dark.jpg');
await ev(`document.querySelector('#notifClose').click(); return 1;`);

/* модалка заказа */
await ev(`document.querySelector('[data-view="orders"]').click(); return 1;`);
await sleep(500);
await ev(`document.querySelector('[data-act="add-order"]').click(); return 1;`);
await sleep(700);
await shot('08-novyj-zakaz-dark.jpg');
await ev(`document.querySelector('.modal [data-close]').click(); return 1;`);
await sleep(400);

/* светлая тема */
await ev(`localStorage.setItem('kugoo.theme','light'); document.documentElement.setAttribute('data-theme','light'); return 1;`);
await ev(`document.querySelector('[data-view="dash"]').click(); return 1;`);
await sleep(700);
await shot('09-obzor-light.jpg');

await ev(`document.querySelector('[data-view="orders"]').click(); return 1;`);
await sleep(600);
await shot('10-zakazy-light.jpg');

await ev(`document.querySelector('[data-view="calendar"]').click(); return 1;`);
await sleep(600);
await shot('11-kalendar-light.jpg');

/* мобильный */
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await ev(`localStorage.setItem('kugoo.theme','dark'); document.documentElement.setAttribute('data-theme','dark'); return 1;`);
await sleep(600);
await ev(`document.querySelector('[data-view="dash"]').click(); return 1;`);
await sleep(700);
await shot('12-mobile-dash.jpg');

await ev(`document.querySelector('[data-view="calendar"]').click(); return 1;`);
await sleep(700);
await shot('13-mobile-kalendar.jpg');

await ev(`document.querySelector('[data-view="orders"]').click(); return 1;`);
await sleep(700);
await shot('14-mobile-zakazy.jpg');

await ev(`document.querySelector('[data-menu]') && document.querySelector('[data-menu]').click(); return 1;`);
await sleep(600);
await shot('15-mobile-menu.jpg');

ws.close(); chrome.kill(); await sleep(400);
try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
console.log('\nГотово:', OUT);

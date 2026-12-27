/* v5.5: красивые приходы, смена по дням, чаевые по заказу, пакетная
   загрузка накладных, локальный режим, итог дня. */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const URL_BASE = process.argv[2] || 'http://127.0.0.1:8793/';
const CDP_PORT = Number(process.argv[3] || 47061);
const CHROME = ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].find(p => fs.existsSync(p));
const profile = path.join(process.env.TEMP, 'ozon-v55-' + Date.now());

const BASE_ORIGIN = new URL(URL_BASE).origin;
let pass = 0, fail = 0;
const check = (n, ok, x = '') => { ok ? pass++ : fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + n + (x ? '   ' + x : '')); };

const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--remote-debugging-port=' + CDP_PORT, '--user-data-dir=' + profile, '--window-size=390,844', 'about:blank'], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let wsUrl;
for (let i = 0; i < 240; i++) {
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
let id = 0; const pending = new Map(); const errs = []; const external = [];
ws.addEventListener('message', e => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { const f = pending.get(m.id); pending.delete(m.id); m.error ? f.rej(new Error(JSON.stringify(m.error))) : f.res(m.result); }
  if (m.method === 'Runtime.exceptionThrown') errs.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  if (m.method === 'Network.requestWillBeSent') {
    const u = m.params.request.url;
    if (/^https?:/i.test(u) && u.indexOf(BASE_ORIGIN) !== 0) external.push(u);
  }
});
const send = (m, p = {}) => { const i = ++id; ws.send(JSON.stringify({ id: i, method: m, params: p })); return new Promise((res, rej) => pending.set(i, { res, rej })); };
const ev = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: `(async()=>{ ${expr} })()`, returnByValue: true, awaitPromise: true });
  if (r?.exceptionDetails) return { __error: r.exceptionDetails.exception?.description };
  return r?.result?.value;
};

await send('Page.enable'); await send('Runtime.enable'); await send('DOM.enable'); await send('Network.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await send('Page.navigate', { url: URL_BASE });
await sleep(3000);
await ev(`localStorage.clear(); location.reload(); return 1;`).catch(() => {});
await sleep(3400);

/* ---------- 1. приходы: вёрстка ---------- */
console.log('=== ПРИХОДЫ: ВЁРСТКА ===');
await ev(`
  const A = window.__kugoo;
  A.state.deposits = [
    { id:'d1', date:'2026-12-26', amount:300, from:'чаевые', note:'Заказ № 01696' },
    { id:'d2', date:'2026-12-26', amount:100, from:'Откуда-то', note:'' },
    { id:'d3', date:'2026-12-15', amount:400, from:'перевод', note:'от друга' }
  ];
  A.state.withdrawals = [{ id:'w1', date:'2026-12-26', amount:100, note:'обед' }];
  A.save();
  document.querySelector('[data-view="spend"]').click();
  await new Promise(r => setTimeout(r, 900));
  return 1;
`);
const depLayout = await ev(`
  const rows = [...document.querySelectorAll('.dep-row')];
  if (!rows.length) return { rows: 0 };
  const r = rows[0];
  const cs = getComputedStyle(r);
  const kids = [...r.children].map(c => { const b = c.getBoundingClientRect(); return { cls: c.className, x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width) }; });
  const name = r.querySelector('.dep-body b');
  const small = r.querySelector('.dep-body small');
  return { rows: rows.length, display: cs.display, dir: cs.flexDirection,
           x: kids.map(k => k.x), y: kids.map(k => k.y),
           nameH: name ? Math.round(name.getBoundingClientRect().height) : 0,
           smallH: small ? Math.round(small.getBoundingClientRect().height) : 0,
           text: r.innerText.replace(/\\s+/g, ' ').trim(),
           overflow: document.documentElement.scrollWidth > window.innerWidth + 1 };
`);
check('приходы в списке есть', depLayout.rows === 3, String(depLayout.rows));
check('строка прихода — flex', depLayout.display === 'flex' && depLayout.dir === 'row', depLayout.display + '/' + depLayout.dir);
check('иконка, текст, сумма и крестик в одну строку', Math.max(...depLayout.y) - Math.min(...depLayout.y) <= 8, JSON.stringify(depLayout.y));
check('название и дата не наезжают', depLayout.nameH <= 22 && depLayout.smallH <= 20, depLayout.nameH + '/' + depLayout.smallH);
check('в строке видно источник, дату и сумму', /чаевые/.test(depLayout.text) && /300/.test(depLayout.text) && /декабря/.test(depLayout.text), depLayout.text);
check('нет горизонтальной прокрутки', depLayout.overflow === false);

await send('Emulation.setDeviceMetricsOverride', { width: 360, height: 800, deviceScaleFactor: 2, mobile: true });
await sleep(400);
const narrow = await ev(`return { overflow: document.documentElement.scrollWidth > window.innerWidth + 1 };`);
check('на 360px приходы не ломают ширину', narrow.overflow === false);
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });

/* ---------- 2. один день — одна смена ---------- */
console.log('\n=== ОДИН ДЕНЬ — ОДНА СМЕНА ===');
await ev(`
  const A = window.__kugoo;
  A.state.entries = [
    { id:'x1', date:'2026-12-25', total:700, mode:'solo', cut:0, note:'Смена (закрыта автоматически) · 1 заказ № 1' },
    { id:'x2', date:'2026-12-25', total:3300, mode:'solo', cut:0, note:'Смена (закрыта автоматически) · 5 заказов № 2,3,4,5,6' }
  ];
  A.state.orders = [{ id:'o1', number:'1', date:'2026-12-25', shiftDay:'2026-12-25', customer:'', phone:'', address:'', metro:'', amount:700, total:0, paid:'yes', due:0, note:'', photos:[], status:'done', done:true, logged:true, shiftId:'x2', created:Date.now() }];
  A.state.deposits = []; A.state.withdrawals = []; A.state.start = 0;
  A.save(); return 1;
`);
await send('Page.reload');
await sleep(3200);
const merged = await ev(`
  const A = window.__kugoo;
  const s = A.stats();
  return { n: A.state.entries.length, total: A.state.entries[0].total, note: A.state.entries[0].note,
           shiftId: A.state.orders[0].shiftId, shiftDays: s.shiftDays, avg: s.avgMine, nEntries: s.n };
`);
check('две смены одного дня склеены в одну', merged.n === 1, String(merged.n));
check('сумма склеенной смены 4 000', merged.total === 4000, String(merged.total));
check('заметка пересобрана по заказу', /1 заказ/.test(merged.note) && /№ 1/.test(merged.note), merged.note);
check('заказ помнит смену после перезагрузки', merged.shiftId === 'x1', merged.shiftId);
check('смен за день одна, средний за смену 4 000', merged.shiftDays === 1 && merged.avg === 4000, JSON.stringify(merged));

/* 2b. ручное + автозакрытие в один день + отмена */
const append = await ev(`
  const A = window.__kugoo;
  const d = new Date();
  const key = (off) => { const x = new Date(d); x.setDate(x.getDate() - off); return x.getFullYear()+'-'+String(x.getMonth()+1).padStart(2,'0')+'-'+String(x.getDate()).padStart(2,'0'); };
  const k1 = key(1);
  A.state.entries = []; A.state.deposits = []; A.state.withdrawals = []; A.state.start = 0;
  const mk = (id, num, amt, done) => ({ id:id, number:num, date:k1, shiftDay:k1, customer:'', phone:'', address:'', metro:'', amount:amt, total:0, paid:'yes', due:0, note:'', photos:[], status:done ? 'done' : 'new', done:!!done, logged:false, created:Date.now() });
  A.state.orders = [mk('a','10',700, true), mk('b','11',700, false), mk('c','12',600, false)];
  A.save();
  /* закрываем один заказ руками */
  A.closeShift(true);
  await new Promise(r => setTimeout(r, 500));
  const after1 = { n: A.state.entries.length, total: A.state.entries[0].total, logged: A.state.orders.filter(o => o.logged).length };
  /* остальные два выдаём и закрываем автозакрытием того же дня */
  A.state.orders[1].status = 'done'; A.state.orders[1].done = true;
  A.state.orders[2].status = 'done'; A.state.orders[2].done = true;
  const res = A.autoCloseDay(k1, { auto: true });
  await new Promise(r => setTimeout(r, 500));
  const after2 = { n: A.state.entries.length, total: A.state.entries[0].total,
                   note: A.state.entries[0].note, logged: A.state.orders.filter(o => o.logged).length,
                   ids: A.state.entries.map(e => e.id) };
  return { after1, after2, res: res ? res.id : null };
`);
check('ручное закрытие: одна строка 700', append.after1.n === 1 && append.after1.total === 700, JSON.stringify(append.after1));
check('автозакрытие дописало в ту же строку', append.after2.n === 1 && append.after2.total === 2000, JSON.stringify(append.after2));
check('в заметке все 3 заказа', /3 заказа/.test(append.after2.note), append.after2.note);
check('все заказы отмечены', append.after2.logged === 3, String(append.after2.logged));

/* ---------- 3. средний за смену ---------- */
console.log('\n=== СРЕДНИЙ ЗА СМЕНУ ===');
const avg = await ev(`
  const A = window.__kugoo;
  A.state.entries = [
    { id:'e1', date:'2026-12-20', total:700, mode:'solo', cut:0, note:'Смена' },
    { id:'e2', date:'2026-12-20', total:1300, mode:'solo', cut:0, note:'Смена' },
    { id:'e3', date:'2026-12-21', total:2000, mode:'solo', cut:0, note:'Смена' }
  ];
  A.state.deposits = []; A.state.withdrawals = []; A.state.start = 0;
  A.state.entries[0].id = 'e1';
  A.save(); return 1;
`);
await send('Page.reload');
await sleep(3000);
const avgRes = await ev(`
  const s = window.__kugoo.stats();
  const kpi = [...document.querySelectorAll('.kpi')].find(x => /средний за смену/i.test(x.innerText));
  return { shiftDays: s.shiftDays, n: s.n, avg: s.avgMine, kpi: kpi ? kpi.innerText.replace(/\\s+/g, ' ').trim() : '' };
`);
check('2 смены (дня) из 3 записей', avgRes.shiftDays === 2 && avgRes.n === 2, JSON.stringify(avgRes));
check('средний = 4000 / 2 = 2000', avgRes.avg === 2000, String(avgRes.avg));
check('в виджете «за 2 смены»', /за 2 смены/.test(avgRes.kpi || ''), avgRes.kpi);

/* ---------- 4. чаевые по заказу и по дню смены ---------- */
console.log('\n=== ЧАЕВЫЕ ===');
const tipBefore = await ev(`
  const A = window.__kugoo;
  const d = new Date();
  const key = (off) => { const x = new Date(d); x.setDate(x.getDate() - off); return x.getFullYear()+'-'+String(x.getMonth()+1).padStart(2,'0')+'-'+String(x.getDate()).padStart(2,'0'); };
  const old = key(3), today = key(0);
  A.state.entries = [
    { id:'old', date:old, total:3000, mode:'solo', cut:0, note:'Смена' },
    { id:'now', date:today, total:700, mode:'solo', cut:0, note:'Смена сегодня' }
  ];
  A.state.deposits = []; A.state.withdrawals = []; A.state.start = 0;
  A.state.orders = [{ id:'oldord', number:'777', date:key(5), shiftDay:old, customer:'Старый', phone:'', address:'', metro:'', amount:700, total:0, paid:'no', due:0, note:'', photos:[], status:'done', done:true, logged:true, shiftId:'old', created:Date.now() }];
  A.save();
  document.querySelector('[data-view="orders"]').click();
  await new Promise(r => setTimeout(r, 700));
  const b = document.querySelector('[data-tip-add]');
  if (!b) return { err: 'нет кнопки чаевых' };
  b.click();
  await new Promise(r => setTimeout(r, 500));
  const inp = document.querySelector('#tpAmount');
  if (!inp) return { err: 'нет поля чаевых' };
  inp.value = '250';
  inp.dispatchEvent(new Event('input', { bubbles: true }));
  document.querySelector('[data-tpsave]').click();
  await new Promise(r => setTimeout(r, 700));
  const s = A.stats();
  return { old, today, dep: A.state.deposits[0], byOld: s.byDate[old], byToday: s.byDate[today],
           tag: [...document.querySelectorAll('.order-card .tag')].map(x => x.textContent).join('|'),
           btn: (document.querySelector('[data-tip-add]') || {}).textContent || '' };
`);
check('чаевые записаны', tipBefore.dep && tipBefore.dep.amount === 250, JSON.stringify(tipBefore.dep));
check('дата чаевых — день смены заказа, а не сегодня', tipBefore.dep && tipBefore.dep.date === tipBefore.old, tipBefore.dep && tipBefore.dep.date);
check('старый день вырос на 250', tipBefore.byOld === 3250, String(tipBefore.byOld));
check('сегодняшний день не изменился', tipBefore.byToday === 700, String(tipBefore.byToday));
check('на карточке заказа тег «чаевые»', /чаевые\s*\+250/.test(tipBefore.tag || ''), tipBefore.tag);
check('кнопка показывает сумму чаевых', /Чаевые\s*250/.test(tipBefore.btn || ''), tipBefore.btn);

/* правка чаевых: заменяем, а не добавляем */
const tipEdit = await ev(`
  const A = window.__kugoo;
  document.querySelector('[data-tip-add]').click();
  await new Promise(r => setTimeout(r, 500));
  const inp = document.querySelector('#tpAmount');
  inp.value = '400';
  inp.dispatchEvent(new Event('input', { bubbles: true }));
  document.querySelector('[data-tpsave]').click();
  await new Promise(r => setTimeout(r, 700));
  const d = new Date(); const x = new Date(d); x.setDate(x.getDate() - 3);
  const old = x.getFullYear()+'-'+String(x.getMonth()+1).padStart(2,'0')+'-'+String(x.getDate()).padStart(2,'0');
  return { count: A.state.deposits.filter(d => d.orderId === 'oldord').length,
           amount: A.state.deposits.filter(d => d.orderId === 'oldord').reduce((a, d) => a + d.amount, 0),
           byOld: A.stats().byDate[old] };
`);
check('правка не плодит приходы', tipEdit.count === 1, String(tipEdit.count));
check('сумма чаевых обновлена до 400', tipEdit.amount === 400, String(tipEdit.amount));
check('день пересчитан: 3 400', tipEdit.byOld === 3400, String(tipEdit.byOld));

/* ---------- 5. пакетная загрузка накладных ---------- */
console.log('\n=== ПАКЕТНАЯ ЗАГРУЗКА НАКЛАДНЫХ ===');
const batchStart = await ev(`
  const A = window.__kugoo;
  A.state.entries = []; A.state.orders = []; A.state.deposits = []; A.state.withdrawals = [];
  A.state.start = 0; A.state.localOnly = true; A.save();
  document.querySelector('[data-view="orders"]').click();
  await new Promise(r => setTimeout(r, 700));
  const b = document.querySelector('[data-act="batch-upload"]');
  if (!b) return { err: 'нет кнопки загрузки' };
  b.click();
  await new Promise(r => setTimeout(r, 300));
  return { input: !!document.querySelector('#batchInput') };
`);
check('кнопка «Накладные» и поле выбора файлов', batchStart.input === true, JSON.stringify(batchStart));
if (batchStart.input) {
  const doc = await send('DOM.getDocument', { depth: 0 });
  const node = await send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#batchInput' });
  await send('DOM.setFileInputFiles', {
    nodeId: node.nodeId,
    files: ['tools/fixtures/01820.jpg', 'tools/fixtures/01810.jpg', 'tools/fixtures/01812.jpg'].map(f => path.resolve(f))
  });
  await ev(`const i=document.querySelector('#batchInput'); i.dispatchEvent(new Event('change',{bubbles:true})); return 1;`);
  await sleep(3000);
  let title = '';
  for (let k = 0; k < 90; k++) {
    await sleep(1500);
    title = await ev(`return (document.querySelector('#batchTitle')||{}).textContent || '';`);
    if (title === 'Готово') break;
  }
  const bres = await ev(`
    const A = window.__kugoo;
    return {
      title: (document.querySelector('#batchTitle')||{}).textContent || '',
      summary: (document.querySelector('.batch-modal .modal-head p')||{}).textContent || '',
      items: [...document.querySelectorAll('.batch-item')].map(x => x.innerText.replace(/\\s+/g,' ').trim()),
      orders: A.state.orders.map(o => ({ number:o.number, date:o.date, shiftDay:o.shiftDay, customer:o.customer,
        total:o.total, amount:o.amount, address:o.address, photos:o.photos.length, note:o.note, logged:o.logged, status:o.status })),
      overflow: document.documentElement.scrollWidth > window.innerWidth + 1
    };
  `);
  check('пакетная загрузка завершилась', bres.title === 'Готово', bres.title);
  check('добавлено 3 заказа из 3', bres.orders.length === 3 && /Добавлено 3 из 3/.test(bres.summary), bres.summary);
  const o820 = bres.orders.find(o => o.number === '01820');
  const o810 = bres.orders.find(o => o.number === '01810');
  const o812 = bres.orders.find(o => o.number === '01812');
  check('01820: номер, итого и доставка', o820 && o820.total === 5700 && o820.amount === 700, JSON.stringify(o820 && { total: o820.total, amount: o820.amount }));
  check('01820: адрес и фото', o820 && /Шипиловская 25/.test(o820.address) && o820.photos === 1, o820 && o820.address);
  check('01810: улица не потеряна', o810 && /Верхняя первомайская/.test(o810.address), o810 && o810.address);
  const todayLocal = await ev(`const d = new Date(); return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');`);
  check('01812: дата накладной и день смены', o812 && o812.date === '2026-12-22' && o812.shiftDay === todayLocal, JSON.stringify(o812 && { date: o812.date, shiftDay: o812.shiftDay, todayLocal }));
  check('все заказы «в работе» и не в смене', bres.orders.every(o => o.status === 'new' && !o.logged), JSON.stringify(bres.orders.map(o => o.status)));
  check('в сводке 3 строки', bres.items.length === 3, String(bres.items.length));
  check('модалка не ломает ширину', bres.overflow === false);

  /* повторно те же фото — дубли не создаём */
  await ev(`const b=document.querySelector('[data-batch-close]'); if(b) b.click(); await new Promise(r=>setTimeout(r,400)); return 1;`);
  const dupStart = await ev(`
    document.querySelector('[data-act="batch-upload"]').click();
    await new Promise(r => setTimeout(r, 300));
    return !!document.querySelector('#batchInput');
  `);
  if (dupStart) {
    const doc2 = await send('DOM.getDocument', { depth: 0 });
    const node2 = await send('DOM.querySelector', { nodeId: doc2.root.nodeId, selector: '#batchInput' });
    await send('DOM.setFileInputFiles', { nodeId: node2.nodeId, files: ['tools/fixtures/01820.jpg'].map(f => path.resolve(f)) });
    await ev(`const i=document.querySelector('#batchInput'); i.dispatchEvent(new Event('change',{bubbles:true})); return 1;`);
    await sleep(2000);
    let t2 = '';
    for (let k = 0; k < 60; k++) {
      await sleep(1200);
      t2 = await ev(`return (document.querySelector('#batchTitle')||{}).textContent || '';`);
      if (t2 === 'Готово') break;
    }
    const dupRes = await ev(`
      const A = window.__kugoo;
      return { orders: A.state.orders.length,
               summary: (document.querySelector('.batch-modal .modal-head p')||{}).textContent || '',
               items: [...document.querySelectorAll('.batch-item')].map(x => x.innerText.replace(/\\s+/g,' ').trim()) };
    `);
    check('повторная загрузка не создаёт дубль', dupRes.orders === 3, String(dupRes.orders));
    check('дубль показан как пропущенный', /пропущено дублей 1/.test(dupRes.summary), dupRes.summary);
  }
}

/* ---------- 6. локальный режим ---------- */
console.log('\n=== ЛОКАЛЬНЫЙ РЕЖИМ ===');
await ev(`const b=document.querySelector('[data-batch-close]'); if(b) b.click(); await new Promise(r=>setTimeout(r,300)); return 1;`);
const local = await ev(`
  const A = window.__kugoo;
  let calls = 0;
  const orig = window.fetch;
  window.fetch = function () { calls++; return orig.apply(this, arguments); };
  A.state.localOnly = true;
  A.save();
  document.querySelector('[data-view="orders"]').click();
  await new Promise(r => setTimeout(r, 600));
  document.querySelector('[data-act="add"]').click();
  await new Promise(r => setTimeout(r, 800));
  const addr = document.querySelector('#oAddress');
  addr.value = 'Москва, Тверская 8';
  addr.dispatchEvent(new Event('input', { bubbles: true }));
  addr.dispatchEvent(new Event('blur', { bubbles: true }));
  await new Promise(r => setTimeout(r, 1200));
  const hint = (document.querySelector('#oMetroHint') || {}).textContent || '';
  const metroBefore = (document.querySelector('#oMetro') || {}).value || '';
  window.fetch = orig;
  return { localOnly: A.state.localOnly, calls: calls, hint: hint, metro: metroBefore };
`);
check('локальный режим включён по умолчанию', local.localOnly === true);
check('при вводе адреса нет запросов в сеть', local.calls === 0, 'запросов: ' + local.calls);
check('подсказка про локальный выбор метро', /локально|определено/i.test(local.hint), local.hint);
check('станция найдена локально по названию улицы', /Тверская/.test(local.metro || ''), local.metro);

const swText = await (await fetch(URL_BASE + 'sw.js')).text();
check('OCR-движок в офлайн-кэше', /vendor\/tesseract\/rus\.traineddata\.gz/.test(swText) && /tesseract\.min\.js/.test(swText));
const localCard = await ev(`
  document.querySelector('[data-view="settings"]').click();
  await new Promise(r => setTimeout(r, 700));
  const card = document.querySelector('#localCard');
  return { card: !!card, seg: !!document.querySelector('[data-seg="localOnly"]'), text: card ? card.innerText.replace(/\\s+/g,' ').slice(0, 220) : '' };
`);
check('в настройках есть карточка «Локально и офлайн»', localCard.card === true && localCard.seg === true, localCard.text);

/* ---------- 7. итог дня ---------- */
console.log('\n=== ИТОГ ДНЯ ===');
const entryView = await ev(`
  const A = window.__kugoo;
  const d = new Date();
  const key = (off) => { const x = new Date(d); x.setDate(x.getDate() - off); return x.getFullYear()+'-'+String(x.getMonth()+1).padStart(2,'0')+'-'+String(x.getDate()).padStart(2,'0'); };
  const k = key(0);
  A.state.entries = [{ id:'day1', date:k, total:1400, mode:'solo', cut:0, note:'Смена · 2 заказа' }];
  A.state.deposits = [{ id:'dep1', date:k, amount:200, from:'чаевые', note:'' }];
  A.state.withdrawals = [{ id:'wd1', date:k, amount:300, note:'обед' }];
  A.state.orders = [
    { id:'z1', number:'901', date:k, shiftDay:k, customer:'Анна', phone:'', address:'', metro:'', amount:700, total:0, paid:'yes', due:0, note:'', photos:[], status:'done', done:true, logged:true, shiftId:'day1', created:Date.now() },
    { id:'z2', number:'902', date:k, shiftDay:k, customer:'Борис', phone:'', address:'', metro:'', amount:700, total:0, paid:'yes', due:0, note:'', photos:[], status:'done', done:true, logged:true, shiftId:'day1', created:Date.now() }
  ];
  A.save(); A.render();
  await new Promise(r => setTimeout(r, 500));
  document.querySelector('[data-view="journal"]').click();
  await new Promise(r => setTimeout(r, 800));
  const row = document.querySelector('.entry[data-entry="day1"]');
  if (!row) return { err: 'нет строки' };
  row.click();
  await new Promise(r => setTimeout(r, 700));
  const m = document.querySelector('.modal-view');
  return { err: '', text: m ? m.innerText.replace(/\\s+/g,' ').trim() : '',
           big: m ? m.querySelector('.ov-amount b').textContent : '', orders: m ? m.querySelectorAll('.ev-order').length : 0 };
`);
check('окно «Итог дня» открылось', !entryView.err, entryView.err || '');
check('итог дня = 1400 + 200 − 300 = 1300', /1\s*300/.test(entryView.big || ''), entryView.big);
check('в окне видно чаевые и расход', /Чаевые и приход/.test(entryView.text || '') && /Расход/.test(entryView.text || ''), (entryView.text || '').slice(0, 90));
check('в окне два заказа дня', entryView.orders === 2, String(entryView.orders));

/* ---------- 8. базовое / сеть ---------- */
console.log('\n=== БАЗОВОЕ ===');
const base = await ev(`
  document.querySelector('[data-view="dash"]').click();
  await new Promise(r => setTimeout(r, 700));
  return { kpis: document.querySelectorAll('.kpi').length, nav: document.querySelectorAll('.nav-item').length,
           overflow: document.documentElement.scrollWidth > window.innerWidth + 1 };
`);
check('виджетов 10', base.kpis === 10, String(base.kpis));
check('разделов 8', base.nav === 8, String(base.nav));
check('нет горизонтальной прокрутки', base.overflow === false);
const realErrs = errs.filter(e => !/favicon|Failed to load|net::ERR|tesseract/i.test(e));
check('нет JS-исключений', realErrs.length === 0, realErrs.slice(0, 2).join(' | '));
check('страница не ходит во внешнюю сеть', external.length === 0, external.slice(0, 3).join(' | '));

console.log('\n' + '='.repeat(54));
console.log(fail ? 'ПРОВАЛЕНО: ' + fail + ' из ' + (pass + fail) : 'ВСЕ ' + pass + ' ПРОВЕРОК ПРОЙДЕНЫ');

ws.close(); chrome.kill(); await sleep(250);
try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);

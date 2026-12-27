/* Проверка новых элементов v3.7 на узких экранах: ничего не вылезает */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const URL_BASE = process.argv[2] || 'http://127.0.0.1:8790/';
const CDP_PORT = Number(process.argv[3] || 20201);
const CHROME = ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].find(p => fs.existsSync(p));
const profile = path.join(process.env.TEMP, 'kugoo-v37fit-' + Date.now());

let pass = 0, fail = 0;
const check = (n, ok, x = '') => { ok ? pass++ : fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + n + (x ? '   ' + x : '')); };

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
const ws = new WebSocket(wsUrl);
await new Promise((res) => ws.addEventListener('open', res));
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

const WIDTHS = [320, 360, 390, 430];

for (const w of WIDTHS) {
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: 844, deviceScaleFactor: 2, mobile: true });
  await send('Page.navigate', { url: URL_BASE });
  await sleep(2600);
  await ev(`localStorage.clear(); return 1;`);
  await send('Page.reload');
  await sleep(2800);

  console.log(`\n=== ${w} px ===`);

  /* форма заказа со всеми новыми блоками */
  const form = await ev(`
    document.querySelector('[data-view="orders"]').click();
    await new Promise(r => setTimeout(r, 500));
    document.querySelector('[data-act="add"]').click();
    await new Promise(r => setTimeout(r, 700));
    document.querySelector('[data-seg="oPaid"] button[data-val="partial"]').click();
    await new Promise(r => setTimeout(r, 300));

    const doc = document.documentElement;
    const over = [];
    document.querySelectorAll('.modal *').forEach(el => {
      if (!el.getClientRects().length) return;
      const r = el.getBoundingClientRect();
      if (r.width < 1) return;
      if (r.right > doc.clientWidth + 0.6 || r.left < -0.6) {
        over.push((el.className || el.tagName) + ' [' + Math.round(r.left) + '..' + Math.round(r.right) + ']');
      }
    });

    const modal = document.querySelector('.modal');
    const mr = modal.getBoundingClientRect();
    return {
      overflow: over.slice(0, 5),
      count: over.length,
      modalW: Math.round(mr.width),
      modalH: Math.round(mr.height),
      docW: doc.clientWidth,
      scrollable: modal.scrollHeight > modal.clientHeight + 2,
      payVisible: !!document.querySelector('[data-seg="oPaid"]').getClientRects().length,
      voiceVisible: !!document.querySelector('[data-voice]').getClientRects().length,
      dueVisible: !!document.querySelector('#payDue').getClientRects().length
    };
  `);
  if (form.__error) { check(w + ' форма без ошибок', false, form.__error); continue; }
  check(w + ' форма не вылезает по ширине', form.count === 0, (form.overflow || []).join(' | '));
  check(w + ' окно в пределах экрана', form.modalW <= form.docW, form.modalW + '/' + form.docW);
  check(w + ' окно прокручивается', form.scrollable === true);
  check(w + ' сегмент оплаты виден', form.payVisible === true);
  check(w + ' кнопка диктовки видна', form.voiceVisible === true);
  check(w + ' поле доплаты видно', form.dueVisible === true);

  /* сохраняем заказ с долгом и смотрим карточку */
  const card = await ev(`
    const set = (id, v) => { const e = document.querySelector(id); if (e) { e.value = v; e.dispatchEvent(new Event('input', {bubbles:true})); } };
    set('#oCustomer', 'Должник');
    set('#oAddress', 'Москва, ул. Длинная-Предлинная, д. 123, корп. 4, кв. 999');
    set('#oTotal', '12000');
    set('#oDue', '9200');
    await new Promise(r => setTimeout(r, 200));
    document.querySelector('[data-osave]').click();
    await new Promise(r => setTimeout(r, 900));

    const doc = document.documentElement;
    const over = [];
    document.querySelectorAll('.order-card *').forEach(el => {
      if (!el.getClientRects().length) return;
      const r = el.getBoundingClientRect();
      if (r.width < 1) return;
      if (r.right > doc.clientWidth + 0.6 || r.left < -0.6) {
        over.push((el.className || el.tagName) + ' [' + Math.round(r.left) + '..' + Math.round(r.right) + ']');
      }
    });
    const chip = document.querySelector('.pay-chip');
    return {
      count: over.length, overflow: over.slice(0, 5),
      chipW: chip ? Math.round(chip.getBoundingClientRect().width) : 0,
      chipText: chip ? chip.textContent.replace(/\\s+/g,' ').trim() : null,
      remindVisible: !!document.querySelector('[data-remind]'),
      pageOverflow: doc.scrollWidth > doc.clientWidth + 1
    };
  `);
  if (card.__error) { check(w + ' карточка без ошибок', false, card.__error); continue; }
  check(w + ' карточка не вылезает', card.count === 0, (card.overflow || []).join(' | '));
  check(w + ' страница без горизонтальной прокрутки', card.pageOverflow === false);
  check(w + ' значок оплаты влезает', card.chipW > 0 && card.chipW <= w - 20, card.chipW + 'px');
  check(w + ' значок показывает доплату', /доплатить/.test(card.chipText || ''), card.chipText);
  check(w + ' кнопка «Напомнить» видна', card.remindVisible === true);

  /* окно напоминания */
  const remind = await ev(`
    document.querySelector('[data-remind]').click();
    await new Promise(r => setTimeout(r, 600));
    const doc = document.documentElement;
    const card = document.querySelector('.remind-card');
    if (!card) return { none: true };
    const r = card.getBoundingClientRect();
    const over = [];
    card.querySelectorAll('*').forEach(el => {
      if (!el.getClientRects().length) return;
      const b = el.getBoundingClientRect();
      if (b.width < 1) return;
      if (b.right > doc.clientWidth + 0.6 || b.left < -0.6) over.push(el.className || el.tagName);
    });
    return {
      none: false,
      w: Math.round(r.width), h: Math.round(r.height),
      docW: doc.clientWidth, docH: doc.clientHeight,
      overflow: over.slice(0, 4), count: over.length
    };
  `);
  if (!remind.none) {
    check(w + ' окно напоминания влезает по ширине', remind.w <= remind.docW, remind.w + '/' + remind.docW);
    check(w + ' окно напоминания не вылезает', remind.count === 0, (remind.overflow || []).join(' | '));
    check(w + ' окно напоминания влезает по высоте', remind.h <= remind.docH, remind.h + '/' + remind.docH);
  } else {
    check(w + ' окно напоминания открылось', false);
  }
  await ev(`const c=document.querySelector('[data-remind-close]'); if(c)c.click(); return 1;`);
  await sleep(250);

  /* настройки: сегмент автозакрытия */
  const settings = await ev(`
    document.querySelector('[data-view="settings"]').click();
    await new Promise(r => setTimeout(r, 800));
    const doc = document.documentElement;
    const seg = document.querySelector('[data-seg="autoClose"]');
    if (!seg) return { none: true };
    const r = seg.getBoundingClientRect();
    const btns = [...seg.querySelectorAll('button')].map(b => Math.round(b.getBoundingClientRect().width));
    const over = [];
    seg.querySelectorAll('*').forEach(el => {
      if (!el.getClientRects().length) return;
      const b = el.getBoundingClientRect();
      if (b.right > doc.clientWidth + 0.6 || b.left < -0.6) over.push(el.className || el.tagName);
    });
    return { none: false, w: Math.round(r.width), btns, count: over.length,
      pageOverflow: doc.scrollWidth > doc.clientWidth + 1 };
  `);
  if (!settings.none) {
    check(w + ' сегмент автозакрытия влезает', settings.count === 0, (settings.btns || []).join(','));
    check(w + ' кнопки автозакрытия одной ширины', Math.abs(settings.btns[0] - settings.btns[1]) <= 2, settings.btns.join(','));
    check(w + ' настройки без горизонтальной прокрутки', settings.pageOverflow === false);
  } else {
    check(w + ' сегмент автозакрытия есть', false);
  }
}

const realErrs = errs.filter(e => !/favicon|Failed to load resource|net::ERR/i.test(e));
check('нет JS-исключений', realErrs.length === 0, realErrs.slice(0, 2).join(' | '));

console.log('\n' + '='.repeat(54));
console.log(fail ? 'ПРОВАЛЕНО: ' + fail + ' из ' + (pass + fail) : 'ВСЕ ' + pass + ' ПРОВЕРОК ПРОЙДЕНЫ');

ws.close(); chrome.kill(); await sleep(300);
try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);

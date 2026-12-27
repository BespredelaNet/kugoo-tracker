/* ============================================================
   Разбор реальных накладных — регрессионные тесты парсера
   Запуск: node tools/invoice.mjs [url] [port]
   Без url работает только парсер (без браузера).
   ============================================================ */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const URL_BASE = process.argv[2] || '';
const CDP_PORT = Number(process.argv[3] || 17001);

let pass = 0, fail = 0;
const check = (n, ok, x = '') => { ok ? pass++ : fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + n + (x ? '   ' + x : '')); };

/* ---------- образцы накладных ---------- */
const INVOICES = [
  {
    name: 'расходная накладная с доставкой',
    text: `Расходная накладная № 01515 от 29.11.2026
Поставщик: ИП Винокурова Е. С.
Покупатель: Сабина, 1 Красногвардейский проезд 22с1, 366 кв Этаж 46., тел. 89375263726
Склад: Основной склад
№ п.п. Наименование Ед. изм. Цена Кол-во Сумма
1 Креветка магаданская 50/70 кг 2700,00 2 5400,00
2 Доставка 700,00 1 700,00
Итого 6100,00
Всего наименований 2, на сумму 6100,00 руб
Шесть тысяч сто рублей 00 копеек`,
    want: {
      number: '01515',
      date: '2026-11-29',
      customer: 'Сабина',
      phone: '+79375263726',
      address: '1 Красногвардейский проезд 22с1, 366 кв Этаж 46',
      total: 6100,
      amount: 700
    }
  },
  {
    name: 'накладная с ФИО и метро в адресе',
    text: `Товарная накладная № A-777 от 03.12.2026
Получатель: Иванов Иван Иванович
Адрес: г. Москва, ул. Ленина, д. 5, кв. 12 (м. Лубянка)
Телефон: +7 (999) 123-45-67
1 Товар 1000,00 3 3000,00
2 Доставка 700,00 1 700,00
Итого 3700,00`,
    want: {
      number: 'A-777',
      date: '2026-12-03',
      customer: 'Иванов Иван Иванович',
      phone: '+79991234567',
      address: 'г. Москва, ул. Ленина, д. 5, кв. 12 (м. Лубянка)',
      total: 3700,
      amount: 700
    }
  },
  {
    name: 'доставка с чаевыми',
    text: `Накладная № 55 от 05.12.2026
Клиент: Мария
Адрес доставки: Москва, Тверская улица, 8
тел. 8 900 555 35 35
1 Букет 2000,00 1 2000,00
2 Доставка 1000,00 1 1000,00
Итого 3000,00`,
    want: {
      number: '55',
      date: '2026-12-05',
      customer: 'Мария',
      phone: '+79005553535',
      address: 'Москва, Тверская улица, 8',
      total: 3000,
      amount: 1000
    }
  },
  {
    name: 'без строки доставки — берём ставку',
    text: `Накладная № 900 от 07.12.2026
Покупатель: Пётр Сидоров
Адрес: Москва, Арбат 12
1 Товар 5000,00 1 5000,00
Итого 5000,00`,
    want: {
      number: '900',
      date: '2026-12-07',
      customer: 'Пётр Сидоров',
      address: 'Москва, Арбат 12',
      total: 5000,
      amount: 700        /* ставка из настроек */
    }
  }
];

/* ---------- 1. парсер без браузера ---------- */
const src = fs.readFileSync('ocr.js', 'utf8');
const srcAddr = fs.readFileSync('addr.js', 'utf8');
global.window = {};
new Function('window', srcAddr)(global.window);
new Function('window', src)(global.window);
const K = global.window.KugooOcr;

console.log('=== ПАРСЕР ===');
for (const inv of INVOICES) {
  const r = K.parse(inv.text, 700);
  const w = inv.want;

  console.log('\n--- ' + inv.name + ' ---');
  check('номер', String(r.number).replace(/[^\w-]/g, '') === w.number.replace(/[^\w-]/g, ''), r.number);
  check('дата', r.date === w.date, r.date);
  if (w.customer) check('заказчик', r.customer === w.customer, r.customer);
  check('телефон', String(r.phone).replace(/\D/g, '') === String(w.phone).replace(/\D/g, ''), r.phone);
  if (w.address) check('адрес', r.address === w.address, r.address);
  check('итого', r.total === w.total, r.total + ' / ждали ' + w.total);
  check('доставка', r.amount === w.amount, r.amount + ' / ждали ' + w.amount);

  /* имя не содержит адреса, адрес не содержит телефона */
  check('в имени нет адреса', !/(улиц|проезд|просп|дом|кв\.|д\.\s*\d)/i.test(r.customer || ''), r.customer);
  check('в адресе нет телефона', !/\d{7,}/.test(r.address || ''), r.address);
}

/* ---------- 2. в браузере: вся цепочка до сохранения ---------- */
if (URL_BASE) {
  const CHROME = ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].find(p => fs.existsSync(p));
  const profile = path.join(process.env.TEMP, 'kugoo-inv-' + Date.now());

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

  await send('Page.enable'); await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await send('Page.navigate', { url: URL_BASE });
  await sleep(3200);
  await ev(`localStorage.clear(); return 1;`);
  await send('Page.reload'); await sleep(3200);

  console.log('\n=== ФОРМА ЗАКАЗА ===');

  /* открываем форму заказа */
  await ev(`document.querySelector('[data-view="orders"]').click(); return 1;`);
  await sleep(500);
  await ev(`document.querySelector('[data-act="add"]').click(); return 1;`);
  await sleep(600);

  /* доставка должна быть уже заполнена 700 */
  const prefilled = await ev(`
    return {
      amount: document.querySelector('#oAmount').value,
      total: document.querySelector('#oTotal').value,
      hasNote: !!document.querySelector('#oNote'),
      hasAmountPlaceholder: document.querySelector('#oAmount').placeholder
    };
  `);
  check('доставка уже заполнена 700', String(prefilled.amount).replace(/\D/g, '') === '700', prefilled.amount);
  check('поля «Заметка» нет', prefilled.hasNote === false);

  /* применяем распознанное из реальной накладной */
  const applied = await ev(`
    const text = ${JSON.stringify(INVOICES[0].text)};
    const p = window.KugooOcr.parse(text, 700);
    /* имитируем то, что делает форма после скана */
    document.querySelector('#oNumber').value = p.number;
    document.querySelector('#oCustomer').value = p.customer;
    document.querySelector('#oPhone').value = p.phone;
    document.querySelector('#oAddress').value = p.address;
    document.querySelector('#oAmount').value = p.amount;
    document.querySelector('#oTotal').value = p.total;
    /* метро определяем по адресу */
    const m = document.querySelector('#oMetro');
    m.value = '';
    const det = await window.KugooMetro.detect(p.address);
    if (det && det.name) m.value = det.name;
    await new Promise(r => setTimeout(r, 300));

    document.querySelector('[data-osave]').click();
    await new Promise(r => setTimeout(r, 800));

    const o = window.__kugoo.state.orders[0];
    return o ? {
      number: o.number, customer: o.customer, phone: o.phone, address: o.address,
      metro: o.metro, amount: o.amount, total: o.total, status: o.status
    } : null;
  `);

  check('заказ сохранён', !!applied);
  if (applied) {
    check('номер 01515', applied.number === '01515', applied.number);
    check('заказчик «Сабина»', applied.customer === 'Сабина', applied.customer);
    check('адрес без имени и телефона', !/Сабина|тел|\d{7,}/i.test(applied.address || ''), applied.address);
    check('телефон сохранён', String(applied.phone).replace(/\D/g, '').replace(/^7/, '') === '9375263726', applied.phone);
    check('итого 6100', applied.total === 6100, String(applied.total));
    check('доставка 700', applied.amount === 700, String(applied.amount));
    check('метро определено', (applied.metro || '').length > 2, applied.metro);
    check('статус «в работе»', applied.status === 'new', applied.status);
  }

  /* закрытие заказа вычитает 700, а не 0 */
  const closed = await ev(`
    document.querySelector('.order-card .close-order').click();
    await new Promise(r => setTimeout(r, 700));
    const s = window.__kugoo.stats();
    return { saved: s.saved, left: s.left };
  `);
  check('закрытие вычитает 700', closed.saved === 700, String(closed.saved));
  check('остаток 119 300', closed.left === 119300, String(closed.left));

  const realErrs = errs.filter(e => !/favicon|Failed to load resource|net::ERR|nominatim|photon/i.test(e));
  check('нет JS-исключений', realErrs.length === 0, realErrs.slice(0, 2).join(' | '));

  ws.close(); chrome.kill(); await sleep(300);
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
}

console.log('\n' + '='.repeat(54));
console.log(fail ? 'ПРОВАЛЕНО: ' + fail + ' из ' + (pass + fail) : 'ВСЕ ' + pass + ' ПРОВЕРОК ПРОЙДЕНЫ');
process.exit(fail ? 1 : 0);

/* Тест сканера и распознавания накладных */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const URL_BASE = process.argv[2] || 'http://127.0.0.1:8765/';
const CDP_PORT = Number(process.argv[3] || 9041);
const CHROME = ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].find(p => fs.existsSync(p));
const profile = path.join(process.env.TEMP, 'kugoo-ocr-' + Date.now());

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
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 980, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: URL_BASE });
await sleep(3200);
await ev(`localStorage.clear(); return 1;`);
await send('Page.reload');
await sleep(3200);

/* ждём, пока все модули действительно поднимутся */
for (let i = 0; i < 40; i++) {
  const ready = await ev(`return !!(window.KugooScan && window.KugooScan.enhance && window.KugooOcr && window.KugooOcr.parse && window.KugooPhotos);`);
  if (ready === true) break;
  await sleep(400);
}

/* ---------- 1. модули на месте ---------- */
check('сканер загружен', (await ev(`return !!window.KugooScan;`)) === true);
check('OCR загружен', (await ev(`return !!window.KugooOcr;`)) === true);
check('парсер доступен', (await ev(`return typeof window.KugooOcr.parse === 'function';`)) === true);

/* ---------- 2. парсер на эталонном тексте ---------- */
const parsed = await ev(`
  const text = [
    'НАКЛАДНАЯ № A-1024',
    'от 15.03.2027',
    'Получатель: Иванов Иван Иванович',
    'Телефон: +7 (999) 123-45-67',
    'Адрес: г. Москва, ул. Ленина, д. 5, кв. 12',
    'Итого к оплате: 4 200 руб.'
  ].join('\\n');
  return window.KugooOcr.parse(text);
`);
check('парсер: номер накладной', parsed.number === 'A-1024', parsed.number);
check('парсер: дата', parsed.date === '2027-03-15', parsed.date);
check('парсер: телефон', parsed.phone === '+79991234567', parsed.phone);
check('парсер: адрес', /Ленина/.test(parsed.address || ''), (parsed.address || '').slice(0, 60));
check('парсер: итого по накладной', parsed.total === 4200, String(parsed.total));
check('парсер: доставка = ставка (700)', parsed.amount === 700, String(parsed.amount));

/* ---------- 3. парсер на «грязном» тексте ---------- */
const messy = await ev(`
  const text = [
    'ООО Ромашка',
    'Счет-фактура N 0000451',
    'Клиент ФИО: Петров Сергей',
    'тел 8 900 555 35 35',
    'доставка: Санкт-Петербург, Невский пр-т, 28',
    'всего 1350,50 рублей'
  ].join('\\n');
  return window.KugooOcr.parse(text);
`);
check('грязный: номер', /451/.test(messy.number || ''), messy.number);
check('грязный: телефон', (messy.phone || '').replace(/\D/g, '') === '79005553535', messy.phone);
check('грязный: итого как в накладной', messy.total === 1351 || messy.total === 1350, String(messy.total));
check('грязный: адрес', /Невский|Санкт/.test(messy.address || ''), (messy.address || '').slice(0, 50));

/* ---------- доставка из строки накладной и итого ---------- */
const delivery = await ev(`
  const P = window.KugooOcr.parse;
  return {
    /* в таблице: наименование | цена | кол-во | сумма */
    line: P('1 Товар 2700,00 2 5400,00\\n2 Доставка 700,00 1 700,00\\nИтого 6100,00', 700),
    one: P('Доставка 700,00\\nИтого 700,00', 700),
    tips: P('Доставка 1000,00\\nИтого 3000,00', 700),
    none: P('нет тут чисел', 700),
    withTotal: P('Доставка 700,00 1 700,00\\nИтого 28 900,00', 700)
  };
`);
check('доставка из строки = 700', delivery.line.amount === 700, String(delivery.line.amount));
check('итого из накладной = 6100', delivery.line.total === 6100, String(delivery.line.total));
check('одна доставка', delivery.line.deliveries === 1, String(delivery.line.deliveries));
check('доставка 1000 = ставка + 300 чаевых', delivery.tips.amount === 1000 && delivery.tips.tips === 300,
  delivery.tips.amount + ' / ' + delivery.tips.tips);
check('без доставки берётся ставка 700', delivery.none.amount === 700, String(delivery.none.amount));
check('итого 28 900 из накладной', delivery.withTotal.total === 28900, String(delivery.withTotal.total));
check('доставка при этом 700', delivery.withTotal.amount === 700, String(delivery.withTotal.amount));
check('доставка не равна итогу', delivery.line.amount !== delivery.line.total,
  delivery.line.amount + ' vs ' + delivery.line.total);

/* ---------- 4. скан: обрезка и осветление ---------- */
const scanTest = await ev(`
  // «фото» накладной: светлый стол, лист с полями, серый текст
  const W = 900, H = 1200;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const x = c.getContext('2d');
  x.fillStyle = '#8f8a80'; x.fillRect(0, 0, W, H);          // стол
  x.fillStyle = '#cfcac0'; x.fillRect(110, 130, 680, 940);  // лист (не белый — как на фото)
  x.fillStyle = '#2a2a2a';
  x.font = 'bold 40px Arial';
  x.fillText('НАКЛАДНАЯ', 300, 240);
  x.font = '30px Arial';
  x.fillText('778899', 320, 310);
  x.fillText('Адрес: Москва, ул. Мира 12', 150, 400);
  x.fillText('Тел: +7 999 111-22-33', 150, 460);
  x.fillText('Итого: 2 100 руб.', 150, 540);

  const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.92));
  const before = { w: W, h: H, size: blob.size };

  const out = await window.KugooScan.enhance(blob);
  const after = { w: out.width, h: out.height, size: out.blob.size, trimmed: out.trimmed };

  // яркость бумаги: берём 70-й перцентиль (сама бумага)
  async function paperLum(b) {
    const img = await window.KugooScan.loadImage(b);
    const cc = document.createElement('canvas');
    cc.width = 80; cc.height = 80;
    const cx = cc.getContext('2d');
    cx.drawImage(img, 0, 0, 80, 80);
    const d = cx.getImageData(0, 0, 80, 80).data;
    const vals = [];
    for (let i = 0; i < d.length; i += 4) vals.push(d[i]);
    vals.sort((a, b) => a - b);
    return vals[Math.floor(vals.length * 0.70)];
  }
  const lumBefore = await paperLum(blob);
  const lumAfter = await paperLum(out.blob);

  return { before, after, lumBefore, lumAfter };
`);
check('скан: обрезка уменьшила кадр',
  !!(scanTest && scanTest.after && scanTest.before) &&
  scanTest.after.w < scanTest.before.w && scanTest.after.h < scanTest.before.h,
  scanTest && scanTest.after
    ? scanTest.before.w + '×' + scanTest.before.h + ' → ' + scanTest.after.w + '×' + scanTest.after.h
    : JSON.stringify(scanTest).slice(0, 160));
check('скан: обрезка сработала', !!(scanTest && scanTest.after) && scanTest.after.trimmed === true,
  scanTest && scanTest.after ? String(scanTest.after.trimmed) : 'нет данных');
check('скан: бумага стала белой', !!(scanTest && scanTest.lumAfter) && scanTest.lumAfter >= 235,
  Math.round(scanTest.lumBefore) + ' → ' + Math.round(scanTest.lumAfter));

/* ---------- 5. OCR на реальной картинке ---------- */
const ocrTest = await ev(`
  // чистая «накладная» крупным шрифтом
  const c = document.createElement('canvas');
  c.width = 1000; c.height = 700;
  const x = c.getContext('2d');
  x.fillStyle = '#ffffff'; x.fillRect(0, 0, 1000, 700);
  x.fillStyle = '#000000';
  x.font = 'bold 46px Arial';
  x.fillText('НАКЛАДНАЯ 778899', 60, 110);
  x.font = '40px Arial';
  x.fillText('Адрес: Москва, улица Мира 12', 60, 210);
  x.fillText('Телефон: +7 999 111-22-33', 60, 300);
  x.fillText('Итого: 2100', 60, 390);

  const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.95));
  const t0 = Date.now();
  const res = await window.KugooOcr.recognize(blob, function(){});
  const ms = Date.now() - t0;
  const p = window.KugooOcr.parse(res.text);
  return { text: res.text, conf: res.confidence, ms, parsed: p };
`);
check('OCR вернул текст', typeof ocrTest.text === 'string' && ocrTest.text.length > 5, (ocrTest.text || '').replace(/\n/g, ' | ').slice(0, 120));
check('OCR распознал адрес', /Мир|Москв/.test(ocrTest.text || ''), (ocrTest.text || '').slice(0, 80));
check('OCR распознал телефон', (ocrTest.parsed.phone || '').replace(/\D/g, '') === '79991112233', ocrTest.parsed.phone);
check('OCR распознал итого 2100', ocrTest.parsed.total === 2100, String(ocrTest.parsed.total));
check('доставка = ставка 700 (в накладной её нет)', ocrTest.parsed.amount === 700, String(ocrTest.parsed.amount));
check('OCR распознал номер', /778899/.test(ocrTest.parsed.number || ''), ocrTest.parsed.number);
console.log('      (распознавание заняло ' + ocrTest.ms + ' мс, уверенность ' + Math.round(ocrTest.conf) + '%)');

/* ---------- 6. сквозной сценарий в форме ---------- */
const fullFlow = await ev(`
  document.querySelector('[data-view="orders"]').click();
  await new Promise(r => setTimeout(r, 300));
  document.querySelector('[data-act="add-order"]').click();
  await new Promise(r => setTimeout(r, 400));

  const c = document.createElement('canvas');
  c.width = 1000; c.height = 700;
  const x = c.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, 1000, 700);
  x.fillStyle = '#000';
  x.font = 'bold 44px Arial';
  x.fillText('НАКЛАДНАЯ 556677', 60, 110);
  x.font = '38px Arial';
  x.fillText('Адрес: Казань, улица Баумана 9', 60, 210);
  x.fillText('Телефон: +7 900 222-33-44', 60, 300);
  x.fillText('Доставка: 700', 60, 390);
  x.fillText('Итого: 1400', 60, 450);

  const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.95));
  const file = new File([blob], 'nakladnaya.jpg', { type: 'image/jpeg' });

  const dt = new DataTransfer();
  dt.items.add(file);
  const input = document.querySelector('#photoInput');
  input.files = dt.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));

  // ждём OCR до 90 секунд
  const t0 = Date.now();
  while (Date.now() - t0 < 90000) {
    await new Promise(r => setTimeout(r, 700));
    const found = document.querySelector('#ocrFound');
    const spin = document.querySelector('.ocr-spin');
    if (found && found.innerHTML.trim() && spin && spin.classList.contains('done')) break;
  }

  return {
    number: document.querySelector('#oNumber').value,
    address: document.querySelector('#oAddress').value,
    phone: document.querySelector('#oPhone').value,
    amount: document.querySelector('#oAmount').value,
    total: document.querySelector('#oTotal') ? document.querySelector('#oTotal').value : '',
    customer: document.querySelector('#oCustomer').value,
    photos: document.querySelectorAll('.photo-item').length,
    found: document.querySelector('#ocrFound')?.innerText || '',
    status: document.querySelector('#ocrText')?.textContent
  };
`);
check('фото добавлено в форму', fullFlow.photos === 1, String(fullFlow.photos));
check('автозаполнение: номер', /556677/.test(fullFlow.number || ''), fullFlow.number);
check('автозаполнение: адрес', /Казан|Бауман/.test(fullFlow.address || ''), fullFlow.address);
check('автозаполнение: телефон', (fullFlow.phone || '').replace(/\D/g, '') === '79002223344', fullFlow.phone);
check('итого по накладной распознано', String(fullFlow.total).replace(/\D/g, '') === '1400',
  fullFlow.total + ' → ' + String(fullFlow.total).replace(/\D/g, ''));
check('доставка = ставка из настроек (700)', String(fullFlow.amount).replace(/\D/g, '') === '700',
  fullFlow.amount + ' → ' + String(fullFlow.amount).replace(/\D/g, ''));
check('в имени заказчика нет адреса', !/Казан|Бауман|улиц/i.test(fullFlow.customer || ''), fullFlow.customer);
check('в адресе нет телефона', !/\d{7,}/.test(fullFlow.address || ''), fullFlow.address);
check('статус OCR показан', /Готово|проверь|Распознано/.test(fullFlow.status || ''), fullFlow.status);

/* ---------- 7. сохранение с распознанными данными ---------- */
const saveFlow = await ev(`
  document.querySelector('[data-osave]').click();
  await new Promise(r => setTimeout(r, 600));
  const o = window.__kugoo.state.orders[0];
  return o ? { number: o.number, address: o.address, phone: o.phone, amount: o.amount,
    photos: o.photos.length, hasOcr: (o.ocrText || '').length > 10, status: o.status } : null;
`);
check('заказ сохранён с распознанными полями', saveFlow && /556677/.test(saveFlow.number), saveFlow ? saveFlow.number : 'нет');
check('фото привязано к заказу', saveFlow && saveFlow.photos === 1, saveFlow ? String(saveFlow.photos) : '—');
check('текст OCR сохранён в заказ', saveFlow && saveFlow.hasOcr === true);

/* ---------- 8. вычет из накоплений ---------- */
const deduct = await ev(`
  document.querySelector('.order-card [data-ostatus="done"]').click();
  await new Promise(r => setTimeout(r, 400));
  const s = window.__kugoo.stats();
  return { saved: s.saved, left: s.left, ordersDoneSum: s.ordersDoneSum };
`);
check('выданный заказ вычитается из остатка', deduct.saved === 700, String(deduct.saved));
check('остаток 119 300', deduct.left === 119300, String(deduct.left));

/* ---------- 9. ошибки ---------- */
const realErrs = errs.filter(e => !/favicon|Failed to load resource/i.test(e));
check('нет JS-исключений', realErrs.length === 0, realErrs.slice(0, 2).join(' | '));

console.log('\n' + '='.repeat(54));
console.log(fail ? 'ПРОВАЛЕНО: ' + fail + ' из ' + (pass + fail) : 'ВСЕ ' + pass + ' ПРОВЕРОК ПРОЙДЕНЫ');

ws.close(); chrome.kill(); await sleep(300);
try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);

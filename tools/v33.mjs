/* ============================================================
   v3.3 — уведомление без иконки, адрес для карты,
   снятия из копилки, накладная из карточки, выгрузка с накладными
   ============================================================ */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const URL_BASE = process.argv[2] || 'http://127.0.0.1:8765/';
const CDP_PORT = Number(process.argv[3] || 18001);
const CHROME = ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].find(p => fs.existsSync(p));
const profile = path.join(process.env.TEMP, 'kugoo-v33-' + Date.now());

let pass = 0, fail = 0;
const check = (n, ok, x = '') => { ok ? pass++ : fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + n + (x ? '   ' + x : '')); };

/* ---------- 1. уведомление без иконки (читаем файл) ---------- */
console.log('=== УВЕДОМЛЕНИЕ ===');
const swSrc = fs.readFileSync('sw.js', 'utf8');
const optBlock = (swSrc.match(/const options = \{[\s\S]*?\};/) || [''])[0];
check('в уведомлении нет icon', !/^\s*icon:/m.test(optBlock), optBlock.includes('icon:') ? 'есть' : 'нет');
check('в уведомлении нет badge', !/^\s*badge:/m.test(optBlock));
check('в уведомлении нет image', !/^\s*image:/m.test(optBlock));
check('текст уведомления остался', /body:\s*parts\.join/.test(optBlock));
check('кнопка «Открыть» осталась', /'open'/.test(swSrc));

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

/* ---------- 2. адрес для карты ---------- */
console.log('\n=== АДРЕС ДЛЯ КАРТЫ ===');
const mapCases = await ev(`
  const M = window.__kugoo.mapAddress;
  return {
    flat: M('1 Красногвардейский проезд 22с1, 366 кв'),
    full: M('г. Москва, ул. Ленина, д. 5, кв. 12 (м. Лубянка)'),
    floor: M('Москва, Тверская улица, 8, этаж 46, подъезд 3'),
    office: M('Москва, Арбат 12, офис 5'),
    plain: M('Москва, Арбат 12'),
    corp: M('Москва, Ленина 5, корпус 2, кв 15'),
    namey: M('Иван Петров, Москва, ул. Мира 12'),
    empty: M('')
  };
`);
check('убирает квартиру', !/\d+\s*кв|кв\.?\s*\d/i.test(mapCases.flat) && /22с1/.test(mapCases.flat), mapCases.flat);
check('убирает квартиру с точкой', !/кв\.\s*\d/i.test(mapCases.full), mapCases.full);
check('убирает метро в скобках', !/Лубянка/.test(mapCases.full), mapCases.full);
check('сохраняет дом', /д\.\s*5/.test(mapCases.full), mapCases.full);
check('убирает этаж и подъезд', !/этаж|подъезд/i.test(mapCases.floor), mapCases.floor);
check('сохраняет улицу', /Тверская/.test(mapCases.floor), mapCases.floor);
check('убирает офис', !/офис/i.test(mapCases.office), mapCases.office);
check('обычный адрес не портится', /Москва,\s*Арбат 12/.test(mapCases.plain), mapCases.plain);
check('сохраняет корпус', /корпус 2/.test(mapCases.corp), mapCases.corp);
check('убирает квартиру рядом с корпусом', !/кв\.?\s*15/i.test(mapCases.corp), mapCases.corp);
check('убирает имя в начале', !/Иван/.test(mapCases.namey), mapCases.namey);
check('пустой адрес — пусто', mapCases.empty === '', '"' + mapCases.empty + '"');

const links = await ev(`
  return {
    map: window.__kugoo.mapUrl('1 Красногвардейский проезд 22с1, 366 кв'),
    route: window.__kugoo.routeUrl('1 Красногвардейский проезд 22с1, 366 кв')
  };
`);
check('в ссылке на карту нет квартиры',
  !/\d+\s*кв|кв\.?\s*\d|366/.test(decodeURIComponent(links.map)),
  decodeURIComponent(links.map).slice(0, 80));
check('в ссылке на карту есть дом', /22с1/.test(decodeURIComponent(links.map)));
check('маршрут на транспорте', /rtt=mt/.test(links.route), links.route.slice(0, 60));
check('в маршруте нет квартиры',
  !/\d+\s*кв|кв\.?\s*\d|366/.test(decodeURIComponent(links.route)),
  decodeURIComponent(links.route).slice(0, 90));

/* ---------- 3. снятия из копилки ---------- */
console.log('\n=== РАСХОДЫ ===');
const base = await ev(`
  const s = window.__kugoo.state;
  s.entries = [
    { id:'e1', date:'2026-12-01', total:5000, mode:'solo', cut:0, note:'' },
    { id:'e2', date:'2026-12-02', total:3000, mode:'solo', cut:0, note:'' }
  ];
  s.start = 0;
  s.goal = 120000;
  window.__kugoo.save();
  window.__kugoo.render();
  await new Promise(r => setTimeout(r, 400));
  const st = window.__kugoo.stats();
  return { saved: st.saved, gross: st.gross, withdrawn: st.withdrawn };
`);
check('накоплено 8000', base.saved === 8000, String(base.saved));
check('снятий пока нет', base.withdrawn === 0, String(base.withdrawn));

/* открываем окно снятия */
const spendUi = await ev(`
  document.querySelector('[data-view="spend"]').click();
  await new Promise(r => setTimeout(r, 700));
  const btn = document.querySelector('[data-act="spend-add"]');
  const exists = !!btn;
  const disabled = btn ? btn.disabled : null;
  if (btn) btn.click();
  await new Promise(r => setTimeout(r, 500));
  const modal = document.querySelector('.modal-root.open');
  return {
    exists, disabled,
    open: !!modal,
    title: modal ? modal.querySelector('h3').textContent : null,
    hasAmount: !!document.querySelector('#spAmount'),
    hasDate: !!document.querySelector('#spDate'),
    hasNote: !!document.querySelector('#spNote'),
    hint: document.querySelector('#spHint') ? document.querySelector('#spHint').textContent : null
  };
`);
check('кнопка «Снять» есть', spendUi.exists === true);
check('кнопка активна', spendUi.disabled === false);
check('окно снятия открылось', spendUi.open === true, spendUi.title);
check('есть поле суммы', spendUi.hasAmount === true);
check('есть дата', spendUi.hasDate === true);
check('есть «куда»', spendUi.hasNote === true);
check('подсказка про максимум', /8\s*000/.test(spendUi.hint || ''), spendUi.hint);

/* пробуем снять больше, чем есть */
const overdraw = await ev(`
  const a = document.querySelector('#spAmount');
  a.value = '99999';
  a.dispatchEvent(new Event('input', { bubbles: true }));
  await new Promise(r => setTimeout(r, 200));
  const hint = document.querySelector('#spHint').textContent;
  document.querySelector('[data-spsave]').click();
  await new Promise(r => setTimeout(r, 500));
  const st = window.__kugoo.stats();
  return {
    hint,
    saved: st.saved,
    withdrawn: st.withdrawn,
    count: window.__kugoo.state.withdrawals.length,
    stillOpen: !!document.querySelector('.modal-root.open')
  };
`);
check('подсказка предупреждает', /Больше, чем есть|максимум/i.test(overdraw.hint), overdraw.hint);
check('в минус уйти нельзя — сумма не изменилась', overdraw.saved === 8000, String(overdraw.saved));
check('снятие не создалось', overdraw.count === 0, String(overdraw.count));
check('окно осталось открытым', overdraw.stillOpen === true);

/* снимаем нормальную сумму */
const normal = await ev(`
  const a = document.querySelector('#spAmount');
  a.value = '3000';
  a.dispatchEvent(new Event('input', { bubbles: true }));
  document.querySelector('#spNote').value = 'на ремонт';
  await new Promise(r => setTimeout(r, 150));
  document.querySelector('[data-spsave]').click();
  await new Promise(r => setTimeout(r, 600));
  const st = window.__kugoo.stats();
  return {
    saved: st.saved, gross: st.gross, withdrawn: st.withdrawn, left: st.left,
    count: window.__kugoo.state.withdrawals.length,
    note: window.__kugoo.state.withdrawals[0] ? window.__kugoo.state.withdrawals[0].note : null,
    sideLeft: document.querySelector('#sideLeft') ? document.querySelector('#sideLeft').textContent.trim() : null
  };
`);
check('снятие сохранено', normal.count === 1, String(normal.count));
check('в копилке осталось 5000', normal.saved === 5000, String(normal.saved));
check('снято 3000', normal.withdrawn === 3000, String(normal.withdrawn));
check('накоплено до снятия 8000', normal.gross === 8000, String(normal.gross));
check('осталось до цели 115 000', normal.left === 115000, String(normal.left));
check('сохранилось «куда»', normal.note === 'на ремонт', normal.note);
check('сайдбар пересчитан', /115\s*000/.test(normal.sideLeft || ''), normal.sideLeft);

/* снять всё до нуля, потом ещё раз */
const toZero = await ev(`
  document.querySelector('[data-view="spend"]').click();
  await new Promise(r => setTimeout(r, 600));
  document.querySelector('[data-act="spend-add"]').click();
  await new Promise(r => setTimeout(r, 400));
  const a = document.querySelector('#spAmount');
  a.value = '5000';
  a.dispatchEvent(new Event('input', { bubbles: true }));
  await new Promise(r => setTimeout(r, 150));
  document.querySelector('[data-spsave]').click();
  await new Promise(r => setTimeout(r, 600));
  const st = window.__kugoo.stats();
  return { saved: st.saved, withdrawn: st.withdrawn };
`);
check('можно снять до нуля', toZero.saved === 0, String(toZero.saved));
check('снято всего 8000', toZero.withdrawn === 8000, String(toZero.withdrawn));

const noMore = await ev(`
  document.querySelector('[data-view="spend"]').click();
  await new Promise(r => setTimeout(r, 600));
  const btn = document.querySelector('[data-act="spend-add"]');
  return { disabled: btn ? btn.disabled : null };
`);
check('при пустой копилке кнопка выключена', noMore.disabled === true);

/* возврат снятия */
const back = await ev(`
  document.querySelector('[data-view="spend"]').click();
  await new Promise(r => setTimeout(r, 600));
  const del = document.querySelector('[data-spend-del]');
  if (!del) return { ok: false };
  del.click();
  await new Promise(r => setTimeout(r, 400));
  const ask = document.querySelector('#askRoot.on');
  const asked = !!ask;
  if (ask) ask.querySelector('[data-ask="yes"]').click();
  await new Promise(r => setTimeout(r, 600));
  const st = window.__kugoo.stats();
  return { ok: true, asked, saved: st.saved, count: window.__kugoo.state.withdrawals.length };
`);
check('возврат спрашивает подтверждение', back.asked === true);
check('возврат вернул деньги', back.saved === 3000, String(back.saved));
check('одно снятие осталось', back.count === 1, String(back.count));

/* ---------- 4. накладная из карточки ---------- */
console.log('\n=== НАКЛАДНАЯ ИЗ КАРТОЧКИ ===');
const photoOrder = await ev(`
  /* делаем картинку и сохраняем как фото накладной */
  const c = document.createElement('canvas');
  c.width = 600; c.height = 800;
  const x = c.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, 600, 800);
  x.fillStyle = '#000'; x.font = 'bold 30px Arial';
  x.fillText('НАКЛАДНАЯ 01515', 60, 100);
  const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.9));
  const rec = await window.KugooPhotos.save(blob, { order: 'x1' }, { prepared: true });

  const s = window.__kugoo.state;
  s.orders = [{
    id:'x1', number:'01515', date:'2026-12-03', customer:'Сабина',
    phone:'+79375263726', address:'1 Красногвардейский проезд 22с1, 366 кв',
    metro:'Деловой центр', amount:700, total:6100, note:'',
    photos:[rec.id], status:'new', done:false, created:Date.now(),
    ocrText:'Расходная накладная № 01515 от 29.11.2026\\nПокупатель: Сабина\\nИтого 6100,00'
  }];
  window.__kugoo.save();
  window.__kugoo.render();
  document.querySelector('[data-view="orders"]').click();
  await new Promise(r => setTimeout(r, 700));

  const card = document.querySelector('.order-card');
  return {
    photos: rec.id,
    thumbOpenable: card ? !!card.querySelector('.order-thumb[data-open-photo]') : false,
    hasPhotoBtn: card ? !!card.querySelector('.oa-btn.photo') : false,
    photoBtnText: card ? (card.querySelector('.oa-btn.photo') || {}).textContent : null
  };
`);
check('миниатюра кликабельна', photoOrder.thumbOpenable === true);
check('есть кнопка «Накладная»', photoOrder.hasPhotoBtn === true, (photoOrder.photoBtnText || '').trim());

const opened = await ev(`
  document.querySelector('.oa-btn.photo').click();
  await new Promise(r => setTimeout(r, 700));
  const lb = document.querySelector('.lightbox');
  return {
    open: !!lb,
    hasImg: lb ? !!lb.querySelector('img') : false,
    src: lb && lb.querySelector('img') ? lb.querySelector('img').getAttribute('src').slice(0, 12) : null
  };
`);
check('накладная открывается', opened.open === true);
check('внутри картинка', opened.hasImg === true, opened.src);

const closed = await ev(`
  const c = document.querySelector('.lightbox-close');
  if (c) c.click();
  await new Promise(r => setTimeout(r, 400));
  return { closed: !document.querySelector('.lightbox') };
`);
check('накладная закрывается', closed.closed === true);

/* клик по миниатюре тоже открывает */
const byThumb = await ev(`
  document.querySelector('.order-thumb[data-open-photo]').click();
  await new Promise(r => setTimeout(r, 600));
  const open = !!document.querySelector('.lightbox');
  document.querySelector('.lightbox-close')?.click();
  await new Promise(r => setTimeout(r, 300));
  return { open };
`);
check('миниатюра тоже открывает накладную', byThumb.open === true);

/* ---------- 5. окно выгрузки ---------- */
console.log('\n=== ВЫГРУЗКА СВОДКИ ===');
const expUi = await ev(`
  document.querySelector('[data-view="orders"]').click();
  await new Promise(r => setTimeout(r, 400));
  document.querySelector('[data-act="csv-orders"]').click();
  await new Promise(r => setTimeout(r, 500));
  const root = document.querySelector('#exportRoot');
  return {
    open: root ? root.classList.contains('on') : false,
    noInv: !!document.querySelector('[data-exp-inv="no"]'),
    yesInv: !!document.querySelector('[data-exp-inv="yes"]'),
    yesDisabled: document.querySelector('[data-exp-inv="yes"]') ? document.querySelector('[data-exp-inv="yes"]').disabled : null,
    modeHidden: document.querySelector('.exp-mode-step') ? document.querySelector('.exp-mode-step').hidden : null,
    preview: document.querySelector('#expPreview') ? document.querySelector('#expPreview').textContent.trim() : null
  };
`);
check('окно выгрузки открылось', expUi.open === true);
check('есть вариант «без накладных»', expUi.noInv === true);
check('есть вариант «с накладными»', expUi.yesInv === true);
check('«с накладными» доступно', expUi.yesDisabled === false);
check('второй шаг скрыт', expUi.modeHidden === true);

const step2 = await ev(`
  document.querySelector('[data-exp-inv="yes"]').click();
  await new Promise(r => setTimeout(r, 400));
  return {
    modeShown: document.querySelector('.exp-mode-step').hidden === false,
    text: !!document.querySelector('[data-exp-mode="text"]'),
    image: !!document.querySelector('[data-exp-mode="image"]'),
    preview: document.querySelector('#expPreview').textContent.trim()
  };
`);
check('открылся выбор способа', step2.modeShown === true);
check('есть «Текстом»', step2.text === true);
check('есть «Изображением»', step2.image === true);
check('предпросмотр: HTML текстом', /HTML/.test(step2.preview) && /текст/i.test(step2.preview), step2.preview);

const imgMode = await ev(`
  document.querySelector('[data-exp-mode="image"]').click();
  await new Promise(r => setTimeout(r, 300));
  return { preview: document.querySelector('#expPreview').textContent.trim() };
`);
check('предпросмотр: картинками', /картин/i.test(imgMode.preview), imgMode.preview);

/* собираем файл и смотрим содержимое */
const built = await ev(`
  const blobText = await window.__kugoo.buildSummaryHTML('text');
  const html = await blobText.text();
  const blobImg = await window.__kugoo.buildSummaryHTML('image');
  const htmlImg = await blobImg.text();
  return {
    len: html.length,
    isHtml: /^<!DOCTYPE html>/.test(html),
    hasShifts: /Смены/.test(html),
    hasOrders: /Заказы/.test(html),
    hasSummary: /Накоплено/.test(html),
    hasInvoices: /Накладные/.test(html),
    hasNumber: /01515/.test(html),
    hasCustomer: /Сабина/.test(html),
    hasTotal: /6[\\s\\u00A0]100/.test(html),
    invText: /Расходная накладная/.test(html),
    imgLen: htmlImg.length,
    imgEmbedded: /src="data:image/.test(htmlImg),
    imgHasInvoices: /Накладные/.test(htmlImg),
    noFlat: !/366 кв/.test(html)
  };
`);
check('собрался HTML', built.isHtml === true, 'длина ' + built.len);
check('есть таблица смен', built.hasShifts === true);
check('есть таблица заказов', built.hasOrders === true);
check('есть итоги', built.hasSummary === true);
check('есть раздел накладных', built.hasInvoices === true);
check('номер накладной в файле', built.hasNumber === true);
check('заказчик в файле', built.hasCustomer === true);
check('итого в файле', built.hasTotal === true);
check('текст накладной внутри', built.invText === true);
check('режим «картинкой» вставляет изображение', built.imgEmbedded === true, 'длина ' + built.imgLen);
check('картинка внутри раздела накладных', built.imgHasInvoices === true);

/* закрываем окно */
const expClosed = await ev(`
  document.querySelector('[data-exp-cancel]').click();
  await new Promise(r => setTimeout(r, 400));
  return { closed: !document.querySelector('#exportRoot') };
`);
check('окно выгрузки закрывается', expClosed.closed === true);

/* ---------- 6. ошибки ---------- */
const realErrs = errs.filter(e => !/favicon|Failed to load resource|net::ERR|nominatim|photon/i.test(e));
check('нет JS-исключений', realErrs.length === 0, realErrs.slice(0, 2).join(' | '));

console.log('\n' + '='.repeat(54));
console.log(fail ? 'ПРОВАЛЕНО: ' + fail + ' из ' + (pass + fail) : 'ВСЕ ' + pass + ' ПРОВЕРОК ПРОЙДЕНЫ');

ws.close(); chrome.kill(); await sleep(300);
try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);

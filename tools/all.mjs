/* ============================================================
   Единый прогон всех проверок.
   Запускает каждый набор отдельно, между наборами убирает
   временные профили браузера — иначе десяток запусков подряд
   начинает тормозить и тесты ложно падают.

   Запуск:  node tools/all.mjs [url] [serverUrl]
   ============================================================ */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const URL_BASE = process.argv[2] || 'http://127.0.0.1:8765/';
const SRV_URL = process.argv[3] || '';

const SUITES = [
  { name: 'check', label: 'вёрстка, иконки, темы', count: 40 },
  { name: 'functional', label: 'добавление, правка, удаление', count: 37 },
  { name: 'features', label: 'неделя, серия, фильтры, CSV', count: 40 },
  { name: 'calc', label: 'калькулятор заказов', count: 21 },
  { name: 'orders', label: 'заказы, статусы, вычет', count: 63 },
  { name: 'dock', label: 'док, карточка, смена, маршрут', count: 57 },
  { name: 'notify', label: 'уведомление в шторке, мобильный вид', count: 37 },
  { name: 'links', label: 'переходы из уведомления и ссылок', count: 14 },
  { name: 'zone', label: 'зона загрузки фото на мобильном', count: 14 },
  { name: 'v3', label: 'выбор при плюсе, палитра, план, окна', count: 41 },
  { name: 'invoice', label: 'разбор реальных накладных', count: 50 },
  { name: 'v33', label: 'расходы, карта, накладная, выгрузка', count: 76 },
  { name: 'fit33', label: 'окна влезают на 320-430 px', count: 44 },
  { name: 'v34', label: 'вкладка расходов и окно печати', count: 46 },
  { name: 'v35', label: 'маршрут от меня и адрес для карт', count: 57 },
  { name: 'v37', label: 'оплата, покупатель, автозакрытие, диктовка', count: 109 },
  { name: 'v38', label: 'бэкап с фото, спасение фото, точки возврата', count: 51 },
  { name: 'v39', label: 'закрытие = оплачен, прогноз, «как считается»', count: 79 },
  { name: 'fit39', label: 'окна расчётов влезают на 320-430 px', count: 49 },
  { name: 'fit38', label: 'спасение фото влезает на 320-430 px', count: 69 },
  { name: 'real', label: 'восстановление настоящего бэкапа (10 заказов)', count: 30 },
  { name: 'fit37', label: 'оплата и диктовка влезают на 320-430 px', count: 69 },
  { name: 'metrolist', label: 'выбор станции метро', count: 9 },
  { name: 'ocr', label: 'скан и распознавание накладных', count: 45 },
  { name: 'backup', label: 'бэкап с фото, автоснимки', count: 30 },
  { name: 'palette', label: 'командная палитра', count: 13 },
  { name: 'print', label: 'печать с накладными, PDF', count: 31 },
  { name: 'migrate', label: 'миграция дедлайна', count: 6 },
  { name: 'pwa', label: 'манифест, service worker, офлайн', count: 20 },
  { name: 'docklayout', label: 'док на 9 ширинах', count: 3 },
  { name: 'v40', label: 'адреса, копейки, маршрут, редизайн', count: 79 },
  { name: 'v41', label: 'подсказка, приход, расход в смене, чаевые, фото', count: 40 },
  { name: 'v50', label: 'бренд OZON, полный бэкап, «Сегодня», поделиться', count: 88 },
  { name: 'v52', label: 'один день — одна смена, слияние прихода и закрытия', count: 24 },
  { name: 'v53', label: 'единый подсчёт дня, дни без смен, день смены, разбор накладных', count: 31 },
  { name: 'v54', label: 'день смены заказа (предзаказ) и «Куда уходят деньги»', count: 22 },
  { name: 'v55', label: 'приходы, смена по дням, чаевые по заказу, пакетная загрузка, локальный режим', count: 55 },
  { name: 'v56', label: 'полный OCR накладных, копирование адреса, маршрут дня, фильтр «Сегодня»', count: 51 }
];

/* синхронизация проверяется отдельно — нужен запущенный сервер */
if (SRV_URL) {
  SUITES.push({ name: 'sync', label: 'синхронизация с сервером', count: 34 });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function cleanTemp() {
  const tmp = os.tmpdir();
  let dirs = [];
  try { dirs = fs.readdirSync(tmp); } catch (e) { return; }
  /* профили браузера — да, а данные сервера не трогаем */
  dirs.filter((d) => d.startsWith('kugoo-') && !d.startsWith('kugoo-srv')).forEach((d) => {
    try { fs.rmSync(path.join(tmp, d), { recursive: true, force: true }); } catch (e) {}
  });
}

function run(name, args) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, ['tools/' + name + '.mjs', ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => { out += d.toString(); });
    p.stderr.on('data', (d) => { out += d.toString(); });
    p.on('close', (code) => resolve({ code, out }));
  });
}

const results = [];
let port = 10000;

for (const s of SUITES) {
  cleanTemp();
  await sleep(1200);

  /* у sync другой порядок аргументов: url, сервер, порт */
  const args = s.name === 'sync' && SRV_URL
    ? [URL_BASE, SRV_URL, String(port++)]
    : [URL_BASE, String(port++)];

  const t0 = Date.now();
  let { code, out } = await run(s.name, args);
  let secs = Math.round((Date.now() - t0) / 1000);

  let fails = out.split('\n').filter((l) => l.trim().startsWith('FAIL'));
  let total = (out.match(/ВСЕ (\d+) ПРОВЕРОК/) || [])[1];
  let ok = code === 0 && !fails.length;

  /* один повтор: браузер иногда не успевает подняться на загруженной машине */
  if (!ok) {
    cleanTemp();
    await sleep(2500);
    const t1 = Date.now();
    const second = await run(s.name, [URL_BASE, String(port++)]);
    secs += Math.round((Date.now() - t1) / 1000);
    if (second.code === 0 && !second.out.split('\n').some((l) => l.trim().startsWith('FAIL'))) {
      code = second.code;
      out = second.out;
      fails = [];
      total = (out.match(/ВСЕ (\d+) ПРОВЕРОК/) || [])[1];
      ok = true;
    }
  }

  /* при провале сохраняем полный вывод — иначе не видно, что случилось */
  if (!ok) {
    try { fs.writeFileSync('tools/.last-' + s.name + '.log', out); } catch (e) {}
  }

  results.push({ name: s.name, label: s.label, ok, fails, total: total ? Number(total) : 0, secs });

  const mark = ok ? 'OK  ' : 'ПРОВАЛ';
  console.log(mark + '  ' + s.name.padEnd(12) + ' ' +
    (ok ? (total || s.count) + ' проверок' : fails.length + ' провалов').padEnd(16) +
    s.label + '  (' + secs + ' с)');

  if (!ok) fails.slice(0, 4).forEach((f) => console.log('        ' + f.trim()));
}

cleanTemp();

const passed = results.filter((r) => r.ok);
const sum = passed.reduce((a, r) => a + (r.total || 0), 0);

console.log('\n' + '='.repeat(64));
if (passed.length === results.length) {
  console.log('ВСЁ ЗЕЛЁНОЕ: ' + results.length + ' наборов, ' + sum + ' проверок');
} else {
  console.log('ПРОВАЛЕНО наборов: ' + (results.length - passed.length) + ' из ' + results.length);
  results.filter((r) => !r.ok).forEach((r) => console.log('  · ' + r.name + ': ' + r.fails.length + ' провалов'));
}

process.exit(passed.length === results.length ? 0 : 1);

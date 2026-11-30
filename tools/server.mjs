/* Тест сервера синхронизации: сохранение, чтение, изоляция по токену */
const BASE = process.argv[2] || 'http://127.0.0.1:8790';
let pass = 0, fail = 0;
const check = (n, ok, x = '') => { ok ? pass++ : fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + n + (x ? '   ' + x : '')); };

const TOKEN_A = 'a'.repeat(32);
const TOKEN_B = 'b'.repeat(32);

async function req(method, path, body, token) {
  const res = await fetch(BASE + path, {
    method,
    headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { Authorization: 'Bearer ' + token } : {}),
    body: body ? JSON.stringify(body) : undefined
  });
  let data = null;
  try { data = await res.json(); } catch (e) { data = null; }
  return { status: res.status, data };
}

/* 1. живость */
let r = await req('GET', '/api/health');
check('health отвечает 200', r.status === 200 && r.data.ok === true, JSON.stringify(r.data));

/* 2. без токена — отказ */
r = await req('GET', '/api/backup');
check('без токена 401', r.status === 401, String(r.status));

r = await req('POST', '/api/backup', { entries: [] });
check('запись без токена 401', r.status === 401, String(r.status));

/* 3. пустой бэкап */
r = await req('GET', '/api/backup', null, TOKEN_A);
check('у нового токена пусто (404)', r.status === 404, String(r.status));

/* 4. сохранение */
const payload = {
  app: 'kugoo-tracking', version: 5, kind: 'full-backup',
  settings: { goal: 120000, deadline: '2027-02-25' },
  entries: [{ id: 'e1', date: '2026-11-29', total: 5200, mode: 'duo', cut: 2500, note: 'центр' }],
  orders: [{ id: 'o1', number: '774411', date: '2026-11-30', customer: 'Иван', amount: 700, status: 'done' }],
  photos: { p1: 'data:image/jpeg;base64,/9j/AAAA' }
};
r = await req('POST', '/api/backup', payload, TOKEN_A);
check('сохранение прошло', r.status === 200 && r.data.ok === true, JSON.stringify(r.data));
check('вернулась ревизия', typeof r.data.revision === 'string' && r.data.revision.length >= 8, r.data.revision);

/* 5. чтение обратно */
r = await req('GET', '/api/backup', null, TOKEN_A);
check('чтение 200', r.status === 200, String(r.status));
check('записи на месте', r.data.entries.length === 1 && r.data.entries[0].total === 5200, JSON.stringify(r.data.entries));
check('заказы на месте', r.data.orders.length === 1 && r.data.orders[0].number === '774411', JSON.stringify(r.data.orders));
check('фото на месте', !!r.data.photos.p1, Object.keys(r.data.photos || {}).join(','));
check('настройки на месте', r.data.settings.goal === 120000, JSON.stringify(r.data.settings));
check('метка сервера добавлена', !!r.data.server && !!r.data.server.savedAt, JSON.stringify(r.data.server));

/* 6. изоляция: чужой токен не видит данные */
r = await req('GET', '/api/backup', null, TOKEN_B);
check('чужой токен не видит данные', r.status === 404, String(r.status));

/* 7. перезапись */
payload.entries.push({ id: 'e2', date: '2026-11-30', total: 3100, mode: 'solo', cut: 0, note: '' });
r = await req('POST', '/api/backup', payload, TOKEN_A);
check('перезапись прошла', r.status === 200, String(r.status));
r = await req('GET', '/api/backup', null, TOKEN_A);
check('после перезаписи 2 записи', r.data.entries.length === 2, String(r.data.entries.length));

/* 8. мусор */
r = await req('POST', '/api/backup', { ok: 1 }, 'c'.repeat(32));
check('минимальный бэкап принимается', r.status === 200, String(r.status));

const res = await fetch(BASE + '/api/backup', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + TOKEN_A },
  body: 'это не json'
});
check('не-JSON отклоняется 400', res.status === 400, String(res.status));

/* 9. CORS */
const cors = await fetch(BASE + '/api/health', { headers: { Origin: 'https://example.com' } });
check('CORS-заголовок есть', !!cors.headers.get('access-control-allow-origin'),
  String(cors.headers.get('access-control-allow-origin')));

console.log('\n' + '='.repeat(50));
console.log(fail ? 'ПРОВАЛЕНО: ' + fail + ' из ' + (pass + fail) : 'ВСЕ ' + pass + ' ПРОВЕРОК ПРОЙДЕНЫ');
process.exit(fail ? 1 : 0);

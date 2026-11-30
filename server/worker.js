/* ============================================================
   Kugoo · сервер синхронизации для Cloudflare Workers + KV
   Бесплатно, без своего компьютера и без VPS.

   Развёртывание (5 минут):
   1. Зайти на dash.cloudflare.com → Workers & Pages → Create
   2. Создать Worker, вставить этот файл
   3. Storage & Databases → KV → создать namespace «kugoo»
   4. В настройках воркера: Settings → Bindings → KV namespace
        Variable name: KUGOO
        KV namespace: kugoo
   5. (по желанию) Settings → Variables: ALLOWED_ORIGINS =
        https://bespredelanet.github.io
   6. Deploy. Адрес воркера вида https://kugoo-sync.<логин>.workers.dev
      — его вставить в приложении в «Настройки → Сервер».

   Эндпоинты те же, что у server/index.mjs.
   ============================================================ */

const MAX_BYTES = 25 * 1024 * 1024;

function cors(req, env) {
  const origin = req.headers.get('Origin') || '';
  const allow = String(env.ALLOWED_ORIGINS || '')
    .split(',').map((s) => s.trim()).filter(Boolean);

  const h = {
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin'
  };

  if (!allow.length) h['Access-Control-Allow-Origin'] = '*';
  else if (allow.indexOf(origin) > -1) h['Access-Control-Allow-Origin'] = origin;

  return h;
}

function json(body, status, headers) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: Object.assign({
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    }, headers || {})
  });
}

/* ключ = sha256(токен), первые 40 символов */
async function keyFor(token) {
  const data = new TextEncoder().encode(token);
  const buf = await crypto.subtle.digest('SHA-256', data);
  const hex = Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0')).join('');
  return 'backup:' + hex.slice(0, 40);
}

export default {
  async fetch(req, env) {
    const headers = cors(req, env);
    const url = new URL(req.url);
    const route = url.pathname.replace(/\/+$/, '');

    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });

    if (req.method === 'GET' && (route === '/api/health' || route === '/health')) {
      return json({ ok: true, service: 'kugoo-sync', runtime: 'worker', time: Date.now() }, 200, headers);
    }

    if (!env.KUGOO) {
      return json({ ok: false, error: 'KV namespace KUGOO не привязан' }, 500, headers);
    }

    const m = String(req.headers.get('Authorization') || '').match(/^Bearer\s+(.+)$/i);
    const token = m ? m[1].trim() : '';
    if (!token || token.length < 16) {
      return json({ ok: false, error: 'Нужен токен' }, 401, headers);
    }

    const key = await keyFor(token);

    if (req.method === 'GET' && route === '/api/backup') {
      const raw = await env.KUGOO.get(key);
      if (!raw) return json({ ok: false, error: 'Бэкапа ещё нет' }, 404, headers);
      return new Response(raw, {
        status: 200,
        headers: Object.assign({
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store'
        }, headers)
      });
    }

    if (req.method === 'POST' && route === '/api/backup') {
      const text = await req.text();
      if (text.length > MAX_BYTES) {
        return json({ ok: false, error: 'Бэкап больше 25 МБ — уменьши фото' }, 413, headers);
      }

      let data;
      try { data = JSON.parse(text); }
      catch (e) { return json({ ok: false, error: 'Это не JSON' }, 400, headers); }

      if (!data || typeof data !== 'object') {
        return json({ ok: false, error: 'Пустой бэкап' }, 400, headers);
      }

      const revision = crypto.randomUUID().slice(0, 16);
      const payload = Object.assign({}, data, {
        server: { savedAt: Date.now(), revision, bytes: text.length }
      });

      await env.KUGOO.put(key, JSON.stringify(payload));
      return json({ ok: true, revision, bytes: text.length, savedAt: payload.server.savedAt }, 200, headers);
    }

    return json({ ok: false, error: 'Нет такого адреса' }, 404, headers);
  }
};

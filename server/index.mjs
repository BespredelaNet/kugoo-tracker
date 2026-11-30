/* ============================================================
   Kugoo · Накопления — сервер синхронизации
   Без зависимостей: только встроенные модули Node.
   Хранит по одному бэкапу на токен в папке data/.

   Запуск:  node server/index.mjs
   Порт:    PORT=8787 (по умолчанию 8787)

   Эндпоинты:
     GET  /api/health          — проверка живости
     GET  /api/backup          — забрать свой бэкап (нужен токен)
     POST /api/backup          — сохранить бэкап
   Авторизация: заголовок  Authorization: Bearer <токен>
   Токен — это и есть «ключ» пользователя: по его хешу выбирается файл.
   ============================================================ */
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || '0.0.0.0';
const MAX_BYTES = Number(process.env.MAX_BYTES || 60 * 1024 * 1024);   // 60 МБ на бэкап

/* Разрешённые источники: свой сайт и локальная разработка.
   ALLOW_ANY=1 — пускать откуда угодно. */
const ALLOW_ANY = process.env.ALLOW_ANY === '1';
const ALLOWED = (process.env.ALLOWED_ORIGINS ||
  'https://bespredelanet.github.io,http://127.0.0.1:8765,http://localhost:8765')
  .split(',').map((s) => s.trim()).filter(Boolean);

fs.mkdirSync(DATA_DIR, { recursive: true });

function cors(req, res) {
  const origin = req.headers.origin || '';
  if (ALLOW_ANY || ALLOWED.indexOf(origin) > -1) {
    res.setHeader('Access-Control-Allow-Origin', origin || '*');
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  res.setHeader('Access-Control-Max-Age', '86400');
}

function json(res, code, data) {
  const body = JSON.stringify(data);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function tokenOf(req) {
  const h = String(req.headers.authorization || '');
  const m = h.match(/^Bearer\s+(.+)$/i);
  return m ? m[1].trim() : '';
}

/* имя файла = хеш токена: по содержимому папки токен не восстановить */
function fileFor(token) {
  const id = crypto.createHash('sha256').update(token).digest('hex').slice(0, 40);
  return path.join(DATA_DIR, id + '.json');
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('payload')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  cors(req, res);

  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

  const url = new URL(req.url, 'http://localhost');
  const route = url.pathname.replace(/\/+$/, '');

  /* --- живость --- */
  if (req.method === 'GET' && (route === '/api/health' || route === '/health')) {
    return json(res, 200, { ok: true, service: 'kugoo-sync', version: 1, time: Date.now() });
  }

  /* --- дальше нужен токен --- */
  const token = tokenOf(req);
  if (!token || token.length < 16) {
    return json(res, 401, { ok: false, error: 'Нужен токен' });
  }

  const file = fileFor(token);

  if (req.method === 'GET' && route === '/api/backup') {
    try {
      const raw = await fsp.readFile(file, 'utf8');
      const data = JSON.parse(raw);
      return json(res, 200, data);
    } catch (e) {
      if (e.code === 'ENOENT') return json(res, 404, { ok: false, error: 'Бэкапа ещё нет' });
      return json(res, 500, { ok: false, error: 'Не удалось прочитать' });
    }
  }

  if (req.method === 'POST' && route === '/api/backup') {
    let buf;
    try {
      buf = await readBody(req, MAX_BYTES);
    } catch (e) {
      return json(res, 413, { ok: false, error: 'Слишком большой файл' });
    }

    let data;
    try {
      data = JSON.parse(buf.toString('utf8'));
    } catch (e) {
      return json(res, 400, { ok: false, error: 'Это не JSON' });
    }
    if (!data || typeof data !== 'object') {
      return json(res, 400, { ok: false, error: 'Пустой бэкап' });
    }

    const revision = crypto.randomBytes(8).toString('hex');
    const payload = {
      ...data,
      server: { savedAt: Date.now(), revision: revision, bytes: buf.length }
    };

    try {
      /* пишем через временный файл — чтобы не потерять данные при обрыве */
      const tmp = file + '.' + revision + '.tmp';
      await fsp.writeFile(tmp, JSON.stringify(payload), 'utf8');
      await fsp.rename(tmp, file);
      return json(res, 200, { ok: true, revision: revision, bytes: buf.length, savedAt: payload.server.savedAt });
    } catch (e) {
      return json(res, 500, { ok: false, error: 'Не удалось сохранить' });
    }
  }

  return json(res, 404, { ok: false, error: 'Нет такого адреса' });
});

server.listen(PORT, HOST, () => {
  console.log('Kugoo sync сервер запущен: http://' + HOST + ':' + PORT);
  console.log('Данные: ' + DATA_DIR);
  console.log('Разрешённые источники: ' + (ALLOW_ANY ? 'любые' : ALLOWED.join(', ')));
});

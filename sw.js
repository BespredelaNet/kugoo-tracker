/* Kugoo · Накопления — service worker */
const CACHE = 'ozon-v5.6';
const ASSETS = [
  './',
  './index.html',
  './styles.css?v=5.6',
  './app.js?v=5.6',
  './addr.js?v=5.6',
  './photos.js?v=5.6',
  './scan.js?v=5.6',
  './metro.js?v=5.6',
  './ocr.js?v=5.6',
  './sync.js?v=5.6',
  './manifest.json',
  './icon.svg',
  './icon-192.png',
  './icon-512.png',
  './favicon-16.png',
  './favicon-32.png',
  './apple-touch-icon.png',
  /* движок OCR кладём в кэш сразу — тогда распознавание работает
     офлайн с первого запуска, без скачивания 6 МБ из сети */
  './vendor/tesseract/tesseract.min.js',
  './vendor/tesseract/worker.min.js',
  './vendor/tesseract/tesseract-core-simd.wasm.js',
  './vendor/tesseract/rus.traineddata.gz'
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

/* ============================================================
   УВЕДОМЛЕНИЯ В ШТОРКЕ (Android / iOS / десктоп)
   Одно постоянное уведомление, которое обновляется на месте,
   с кнопкой «Выдан» прямо в шторке.
   ============================================================ */

const NOTIF_TAG = 'kugoo-orders';

/* последнее показанное состояние и защита от случайного свайпа */
let lastPayload = null;
let hidingSelf = false;
let resurfaced = 0;

/* приходит из приложения: { type: 'notif', orders, total, sum } */
self.addEventListener('message', (e) => {
  const data = e.data || {};

  if (data.type === 'notif-show') {
    lastPayload = data;
    resurfaced = 0;
    e.waitUntil(showOrders(data));
  } else if (data.type === 'notif-hide') {
    hidingSelf = true;
    lastPayload = null;
    e.waitUntil(self.registration.getNotifications({ tag: NOTIF_TAG })
      .then((list) => Promise.all(list.map((n) => { n.close(); return null; })))
      .then(() => { hidingSelf = false; }));
  }
});

function showOrders(data) {
  const orders = Array.isArray(data.orders) ? data.orders : [];

  /* нечего показывать — убираем уведомление из шторки */
  if (!orders.length) {
    return self.registration.getNotifications({ tag: NOTIF_TAG })
      .then((list) => Promise.all(list.map((n) => { n.close(); return null; })));
  }

  const n = orders.length;
  const first = orders[0];

  const title = n === 1
    ? 'Заказ ' + (first.number || 'без номера') + ' · ' + first.amount
    : n + ' заказа в работе · ' + data.sum;

  const parts = [];
  orders.slice(0, 6).forEach((o) => {
    const bits = [(o.number ? '№' + o.number : 'без №')];
    if (o.metro) bits.push('м. ' + o.metro);
    if (o.address) bits.push(o.address);
    bits.push(o.amount);
    parts.push(bits.join(' · '));
  });
  if (n > 6) parts.push('и ещё ' + (n - 6));

  const options = {
    tag: NOTIF_TAG,
    renotify: true,
    body: parts.join('\n'),
    /* иконки и картинки не показываем — только текст */
    vibrate: [120, 60, 120],
    silent: false,
    /* на Android «закреплённого» уведомления нет, зато оно не сворачивается
       в группу и возвращается, когда приложение открывают снова */
    requireInteraction: true,
    timestamp: Date.now(),
    data: { url: './index.html', orders: orders.map((o) => o.id) },
    actions: [
      { action: 'done-first', title: 'Выдан' + (n === 1 ? '' : ': ' + (first.number || '1-й')) },
      { action: 'open', title: 'Открыть' }
    ]
  };

  return self.registration.showNotification(title, options);
}

/* нажали на уведомление или на кнопку в нём */
self.addEventListener('notificationclick', (e) => {
  /* нажатие — это осознанное действие: воскрешать уведомление не нужно */
  resurfaced = 2;
  e.notification.close();

  const action = e.action || 'open';
  const data = e.notification.data || {};

  /* кнопка «Выдан» — закрываем первый заказ.
     Передаём id в приложение: через сообщение, либо через адрес. */
  let targetId = null;
  if (action === 'done-first' && Array.isArray(data.orders) && data.orders.length) {
    targetId = data.orders[0];
  }

  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((wins) => {
      const target = wins.filter((w) => w.url.indexOf(self.registration.scope) === 0)[0];

      if (target) {
        if (targetId) target.postMessage({ type: 'order-done', id: targetId });
        return target.focus();
      }

      const url = targetId
        ? './index.html?done=' + encodeURIComponent(targetId)
        : './index.html?from=notif';
      return self.clients.openWindow(url);
    })
  );
});

/* уведомление закрыли свайпом — возвращаем его обратно,
   чтобы активные заказы не потерялись случайно.
   Возвращаем не больше двух раз, чтобы не превратиться в спам. */
self.addEventListener('notificationclose', (e) => {
  if (hidingSelf) return;
  if (!lastPayload || !Array.isArray(lastPayload.orders) || !lastPayload.orders.length) return;
  if (resurfaced >= 2) return;

  /* кнопка «Выдан» тоже закрывает уведомление — не воскрешаем его
     в тот же миг, приложение пришлёт свежее состояние само */
  const data = e.notification && e.notification.data;
  if (data && data.reason === 'done') return;

  resurfaced += 1;
  e.waitUntil(new Promise((resolve) => {
    setTimeout(() => { resolve(showOrders(lastPayload)); }, 2500);
  }));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== location.origin) return;

  // навигация: сеть (в обход HTTP-кэша), при офлайне — кэш
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req.url, { cache: 'no-store', credentials: 'same-origin' })
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put('./index.html', copy));
          return res;
        })
        .catch(() => caches.match('./index.html').then((r) => r || caches.match('./')))
    );
    return;
  }

  // APK не кэшируем — пусть браузер скачивает его напрямую
  if (/\.apk$/i.test(url.pathname)) return;

  // движок распознавания: сначала кэш — это 6 МБ, незачем тянуть каждый раз
  if (url.pathname.indexOf('/vendor/tesseract/') > -1) {
    e.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((res) => {
          if (res && res.status === 200) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        });
      })
    );
    return;
  }

  // всё остальное: сеть в приоритете (чтобы обновления доходили сразу),
  // кэш — только когда сети нет
  e.respondWith(
    fetch(req.url, { cache: 'no-store', credentials: 'same-origin' })
      .then((res) => {
        if (res && res.status === 200 && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() =>
        caches.match(req).then((cached) => {
          if (cached) return cached;
          // для навигации вне кэша отдаём главную
          if (req.mode === 'navigate') return caches.match('./index.html');
          return new Response('', { status: 504, statusText: 'Offline' });
        })
      )
  );
});

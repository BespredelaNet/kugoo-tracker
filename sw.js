/* Kugoo · Накопления — service worker */
const CACHE = 'kugoo-v2.7.2.0';
const ASSETS = [
  './',
  './index.html',
  './styles.css?v=2.7.2',
  './app.js?v=2.7.2',
  './photos.js?v=2.7.2',
  './scan.js?v=2.7.2',
  './ocr.js?v=2.7.2',
  './sync.js?v=2.7.2',
  './manifest.json',
  './icon.svg',
  './icon-192.png',
  './icon-512.png'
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

/* приходит из приложения: { type: 'notif', orders, total, sum } */
self.addEventListener('message', (e) => {
  const data = e.data || {};

  if (data.type === 'notif-show') {
    e.waitUntil(showOrders(data));
  } else if (data.type === 'notif-hide') {
    e.waitUntil(self.registration.getNotifications({ tag: NOTIF_TAG })
      .then((list) => Promise.all(list.map((n) => { n.close(); return null; }))));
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
    icon: './icon-192.png',
    badge: './icon-192.png',
    vibrate: [90, 40, 90],
    silent: false,
    requireInteraction: true,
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

/* уведомление закрыли свайпом — ничего не делаем, приложение само обновится */
self.addEventListener('notificationclose', () => {});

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

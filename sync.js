/* ============================================================
   Kugoo · Синхронизация с сервером
   Данные лежат на сервере у вас, а не только в этом браузере.
   Работает поверх обычного REST: два эндпоинта, токен в заголовке.
   ============================================================ */
(function () {
  'use strict';

  var LS_SYNC = 'kugoo.sync';      // { url, token, lastPush, lastPull, revision }

  function settings() {
    try {
      var o = JSON.parse(localStorage.getItem(LS_SYNC) || '{}');
      return {
        url: String(o.url || '').replace(/\/+$/, ''),
        token: String(o.token || ''),
        lastPush: Number(o.lastPush) || 0,
        lastPull: Number(o.lastPull) || 0,
        revision: o.revision || null,
        auto: o.auto !== false
      };
    } catch (e) {
      return { url: '', token: '', lastPush: 0, lastPull: 0, revision: null, auto: true };
    }
  }

  function saveSettings(patch) {
    var next = Object.assign(settings(), patch || {});
    try { localStorage.setItem(LS_SYNC, JSON.stringify(next)); } catch (e) {}
    return next;
  }

  function enabled() {
    var s = settings();
    return !!(s.url && s.token);
  }

  /* токен = ключ доступа. Генерируем длинный случайный. */
  function newToken() {
    var bytes = new Uint8Array(24);
    if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(bytes);
    else for (var i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    return Array.prototype.map.call(bytes, function (b) {
      return ('0' + b.toString(16)).slice(-2);
    }).join('');
  }

  function request(method, path, body, timeoutMs) {
    var s = settings();
    if (!s.url) return Promise.reject(new Error('Не указан адрес сервера'));

    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, timeoutMs || 45000) : null;

    return fetch(s.url + path, {
      method: method,
      headers: {
        'Authorization': 'Bearer ' + s.token,
        'Content-Type': 'application/json'
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: ctrl ? ctrl.signal : undefined,
      cache: 'no-store'
    }).then(function (res) {
      if (timer) clearTimeout(timer);
      if (res.status === 401) throw new Error('Неверный токен');
      if (res.status === 404) throw new Error('Сервер не найден — проверь адрес');
      if (!res.ok) throw new Error('Сервер ответил ' + res.status);
      return res.json();
    }).catch(function (e) {
      if (timer) clearTimeout(timer);
      if (e && e.name === 'AbortError') throw new Error('Сервер не отвечает');
      throw e;
    });
  }

  function health() {
    return request('GET', '/api/health', null, 12000);
  }

  /* отправляем полный бэкап (состояние + фото) */
  function push(payload) {
    return request('POST', '/api/backup', payload).then(function (res) {
      saveSettings({ lastPush: Date.now(), revision: res && res.revision ? res.revision : null });
      return res;
    });
  }

  function pull() {
    return request('GET', '/api/backup').then(function (res) {
      saveSettings({ lastPull: Date.now(), revision: res && res.revision ? res.revision : null });
      return res;
    });
  }

  window.KugooSync = {
    settings: settings,
    save: saveSettings,
    enabled: enabled,
    newToken: newToken,
    health: health,
    push: push,
    pull: pull
  };
})();

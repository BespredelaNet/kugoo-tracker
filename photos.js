/* ============================================================
   Kugoo · Хранилище фотографий (IndexedDB)
   localStorage не подходит для картинок — всего ~5 МБ.
   Здесь фото лежат как Blob, поэтому влезают сотни накладных.
   ============================================================ */
(function () {
  'use strict';

  var DB_NAME = 'kugoo-photos';
  var DB_VERSION = 1;
  var STORE = 'photos';
  var _db = null;
  var _available = typeof indexedDB !== 'undefined';

  function open() {
    if (!_available) return Promise.reject(new Error('IndexedDB недоступен'));
    if (_db) return Promise.resolve(_db);
    return new Promise(function (resolve, reject) {
      var req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = function (e) {
        var db = e.target.result;
        if (!db.objectStoreNames.contains(STORE)) {
          db.createObjectStore(STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = function () { _db = req.result; resolve(_db); };
      req.onerror = function () { reject(req.error); };
      req.onblocked = function () { reject(new Error('IndexedDB заблокирован')); };
    });
  }

  function run(mode, fn) {
    return open().then(function (db) {
      return new Promise(function (resolve, reject) {
        var t = db.transaction(STORE, mode);
        var store = t.objectStore(STORE);
        var out;
        try { out = fn(store); } catch (e) { reject(e); return; }
        t.oncomplete = function () { resolve(out && out.result !== undefined ? out.result : out); };
        t.onerror = function () { reject(t.error); };
        t.onabort = function () { reject(t.error); };
      });
    });
  }

  /* ---------- уменьшение картинки ---------- */
  function shrink(file, maxSide, quality) {
    maxSide = maxSide || 1600;
    quality = quality || 0.82;

    if (!/^image\//.test(file.type || '')) {
      return Promise.reject(new Error('Это не изображение'));
    }

    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        URL.revokeObjectURL(url);
        var w = img.naturalWidth, h = img.naturalHeight;
        if (!w || !h) { reject(new Error('Пустое изображение')); return; }
        var k = Math.min(1, maxSide / Math.max(w, h));
        var tw = Math.max(1, Math.round(w * k));
        var th = Math.max(1, Math.round(h * k));

        var canvas = document.createElement('canvas');
        canvas.width = tw;
        canvas.height = th;
        var ctx = canvas.getContext('2d');
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, tw, th);

        canvas.toBlob(function (blob) {
          if (!blob) { reject(new Error('Не удалось сжать')); return; }
          resolve({ blob: blob, width: tw, height: th, type: blob.type || 'image/jpeg' });
        }, 'image/jpeg', quality);
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error('Файл не читается как картинка'));
      };
      img.src = url;
    });
  }

  /* ---------- CRUD ---------- */
  function put(rec) {
    return run('readwrite', function (store) { return store.put(rec); }).then(function () { return rec; });
  }

  function get(id) {
    return run('readonly', function (store) { return store.get(id); });
  }

  function del(id) {
    return run('readwrite', function (store) { return store.delete(id); });
  }

  function all() {
    return run('readonly', function (store) { return store.getAll(); }).then(function (r) { return r || []; });
  }

  function keys() {
    return run('readonly', function (store) { return store.getAllKeys(); }).then(function (r) { return r || []; });
  }

  function clear() {
    return run('readwrite', function (store) { return store.clear(); });
  }

  function count() {
    return run('readonly', function (store) { return store.count(); });
  }

  /* ---------- сохранение файла с картинкой ---------- */
  /**
   * file — File/Blob из input или буфера
   * meta — произвольные данные
   * opts.scan — обработать как документ (обрезка, осветление, резкость)
   */
  function save(file, meta, opts) {
    opts = opts || {};
    var prepared;

    if (opts.prepared) {
      /* файл уже обработан сканером */
      prepared = Promise.resolve({ blob: file, width: opts.width || 0, height: opts.height || 0, type: file.type });
    } else if (opts.scan && window.KugooScan) {
      prepared = window.KugooScan.enhance(file, opts.scanOpts || {})
        .catch(function () { return shrink(file); });
    } else {
      prepared = shrink(file);
    }

    return prepared.then(function (res) {
      var thumbP = window.KugooScan
        ? window.KugooScan.thumbnail(res.blob, 180).catch(function () { return null; })
        : Promise.resolve(null);

      return thumbP.then(function (thumb) {
        var id = 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
        return put({
          id: id,
          blob: res.blob,
          thumb: thumb || null,
          width: res.width || 0,
          height: res.height || 0,
          type: res.blob.type || res.type || 'image/jpeg',
          name: (file.name || 'photo').slice(0, 80),
          size: res.blob.size,
          created: Date.now(),
          scanned: !!(opts.scan && window.KugooScan),
          meta: meta || null
        });
      });
    });
  }

  /* оценка занятого места */
  function usage() {
    return all().then(function (list) {
      var bytes = list.reduce(function (a, r) { return a + (r.blob ? r.blob.size : 0); }, 0);
      return { count: list.length, bytes: bytes };
    });
  }

  window.KugooPhotos = {
    available: _available,
    save: save,
    put: put,
    get: get,
    del: del,
    all: all,
    keys: keys,
    clear: clear,
    count: count,
    usage: usage,
    shrink: shrink
  };
})();

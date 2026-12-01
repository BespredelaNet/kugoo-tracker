/* ============================================================
   Kugoo · Распознавание накладных (OCR)
   Движок Tesseract лежит локально в vendor/tesseract,
   поэтому распознавание работает и без интернета (после первой загрузки).
   ============================================================ */
(function () {
  'use strict';

  var VENDOR = 'vendor/tesseract/';
  var enginePromise = null;
  var workerPromise = null;

  /* ---------- загрузка движка ---------- */
  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      if (document.querySelector('script[data-src="' + src + '"]')) { resolve(); return; }
      var s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.setAttribute('data-src', src);
      s.onload = function () { resolve(); };
      s.onerror = function () { reject(new Error('Не удалось загрузить OCR')); };
      document.head.appendChild(s);
    });
  }

  function getWorker(onProgress) {
    if (workerPromise) {
      if (onProgress && workerPromise.then) {
        // уже создан — просто вернём
      }
      return workerPromise;
    }
    workerPromise = loadScript(VENDOR + 'tesseract.min.js').then(function () {
      if (!window.Tesseract) throw new Error('OCR не загрузился');
      return window.Tesseract.createWorker('rus', 1, {
        workerPath: VENDOR + 'worker.min.js',
        corePath: VENDOR + 'tesseract-core-simd.wasm.js',
        langPath: VENDOR,
        workerBlobURL: false,
        gzip: true,
        logger: function (m) {
          if (onProgress) onProgress(m);
        }
      });
    });
    return workerPromise;
  }

  /* ---------- распознавание ---------- */
  function recognize(blob, onProgress) {
    return getWorker(onProgress).then(function (worker) {
      if (onProgress) onProgress({ status: 'recognizing text', progress: 0 });
      return worker.recognize(blob);
    }).then(function (res) {
      var text = (res && res.data && res.data.text) || '';
      return {
        text: text,
        confidence: res && res.data ? res.data.confidence : 0,
        lines: (res && res.data && res.data.lines ? res.data.lines : [])
          .map(function (l) { return (l.text || '').trim(); })
          .filter(Boolean)
      };
    });
  }

  /* ---------- разбор текста ---------- */
  var MONTHS_RE = 'январ|феврал|март|апрел|ма[йя]|июн|июл|август|сентябр|октябр|ноябр|декабр';

  function normalize(text) {
    return String(text || '')
      .replace(/\r/g, '')
      .replace(/[ \t]+/g, ' ')
      .replace(/[«»"„“]/g, '"')
      .split('\n')
      .map(function (s) { return s.trim(); })
      .filter(Boolean)
      .join('\n');
  }

  function digitsOnly(s) { return String(s || '').replace(/\D/g, ''); }

  function pad2(n) { return String(n).padStart(2, '0'); }

  /* номер накладной / заказа */
  function findNumber(text) {
    var lines = text.split('\n');
    /* хвост кириллического слова: \w в JS не покрывает русские буквы */
    var W = '[А-Яа-яЁёA-Za-z]*';
    var VAL = '([0-9A-Za-zА-Яа-яЁё\\-\\/]{3,})';
    var keys = [
      new RegExp('накладн' + W + '\\s*(?:№|N|номер)?\\s*[:.]?\\s*' + VAL, 'i'),
      new RegExp('(?:заказ|заявк)' + W + '\\s*(?:№|N|номер)?\\s*[:.]?\\s*' + VAL, 'i'),
      new RegExp('(?:сч[её]т|квитанц|фактур)' + W + '\\s*(?:№|N|номер)?\\s*[:.]?\\s*' + VAL, 'i'),
      new RegExp('(?:ТТН|ТН|УПД|ТОРГ)' + W + '\\s*(?:№|N)?\\s*[:.]?\\s*' + VAL, 'i'),
      /(?:№|N[оo]?)\s*[:.]?\s*([0-9][0-9A-Za-zА-Яа-яЁё\-\/]{2,})/
    ];
    for (var i = 0; i < lines.length; i++) {
      for (var k = 0; k < keys.length; k++) {
        var m = lines[i].match(keys[k]);
        if (m && m[1]) {
          var val = m[1].replace(/[.,;:]+$/, '').trim();
          if (val.length >= 3 && /\d/.test(val)) return val;
        }
      }
    }
    /* запасной вариант — длинное число */
    var longNum = text.match(/\b\d{5,}\b/);
    return longNum ? longNum[0] : '';
  }

  /* дата */
  function findDate(text, todayIso) {
    var m;
    m = text.match(/\b(\d{1,2})[.\-\/](\d{1,2})[.\-\/](\d{2,4})\b/);
    if (m) {
      var d = +m[1], mo = +m[2], y = +m[3];
      if (y < 100) y += 2000;
      if (d >= 1 && d <= 31 && mo >= 1 && mo <= 12 && y >= 2000 && y <= 2100) {
        return y + '-' + pad2(mo) + '-' + pad2(d);
      }
    }
    var months = {
      'январ': 1, 'феврал': 2, 'март': 3, 'апрел': 4, 'ма': 5, 'июн': 6,
      'июл': 7, 'август': 8, 'сентябр': 9, 'октябр': 10, 'ноябр': 11, 'декабр': 12
    };
    var m2 = text.match(new RegExp('\\b(\\d{1,2})\\s+(' + MONTHS_RE + ')[а-я]*\\s+(\\d{4})', 'i'));
    if (m2) {
      var key = m2[2].toLowerCase();
      var num = 0;
      Object.keys(months).forEach(function (k) { if (key.indexOf(k) === 0 && !num) num = months[k]; });
      if (key === 'мая') num = 5;
      if (key === 'май') num = 5;
      if (num) return m2[3] + '-' + pad2(num) + '-' + pad2(+m2[1]);
    }
    return '';
  }

  /* телефон */
  function findPhone(text) {
    var re = /(?:\+7|8|7)?[\s\-\(]?(\d{3})[\s\-\)]{0,2}(\d{3})[\s\-]?(\d{2})[\s\-]?(\d{2})\b/g;
    var m, best = '';
    while ((m = re.exec(text))) {
      var d = m[1] + m[2] + m[3] + m[4];
      if (d.length === 10) best = '+7' + d;
    }
    if (best) return best;
    var m2 = text.match(/(?:\+7|8)[\s\-]?\(?(\d{3})\)?[\s\-]?(\d{3})[\s\-]?(\d{2})[\s\-]?(\d{2})/);
    if (m2) return '+7' + m2[1] + m2[2] + m2[3] + m2[4];
    return '';
  }

  /* сумма */
  function parseAmountStr(s) {
    var clean = String(s).replace(/[^\d.,]/g, '');
    if (!clean) return 0;
    /* 1 234,56 → 1234.56 ; 1234.56 → 1234.56 ; 1.234,56 (европ.) */
    var lastComma = clean.lastIndexOf(',');
    var lastDot = clean.lastIndexOf('.');
    if (lastComma > lastDot) {
      clean = clean.replace(/\./g, '').replace(',', '.');
    } else if (lastDot > lastComma) {
      clean = clean.replace(/,/g, '');
    } else {
      clean = clean.replace(/[.,]/g, '');
    }
    var v = parseFloat(clean);
    return isFinite(v) ? v : 0;
  }

  function findAmount(text) {
    var lines = text.split('\n');
    var keys = [
      /(?:итого|всего|к\s+оплате|сумма|стоимость|на\s+сумму)\s*[:.]?\s*([\d\s.,]{3,})/i
    ];
    var candidates = [];
    for (var i = 0; i < lines.length; i++) {
      for (var k = 0; k < keys.length; k++) {
        var m = lines[i].match(keys[k]);
        if (m) {
          var v = parseAmountStr(m[1]);
          if (v > 0) candidates.push(v);
        }
      }
    }
    if (candidates.length) return Math.round(Math.max.apply(null, candidates));

    /* все «денежные» числа с ₽ или руб. */
    var money = [];
    var re = /([\d][\d\s.,]{2,})\s*(?:₽|руб\.?|р\.|rub)/gi;
    var mm;
    while ((mm = re.exec(text))) {
      var val = parseAmountStr(mm[1]);
      if (val >= 10) money.push(val);
    }
    if (money.length) return Math.round(Math.max.apply(null, money));
    return 0;
  }

  /* адрес */
  var ADDR_HINT = /(ул\.|улиц|просп|пр-т|пер\.|переул|шоссе|ш\.|наб\.|набереж|бульвар|б-р|проезд|пл\.|площад|мкр|микрорайон|д\.\s*\d|дом\s*\d|кв\.|квартир|офис|корп\.|корпус|стр\.|строен|г\.\s*[А-ЯЁ]|город|пос\.|посёлок|дер\.|деревн|обл\.|област|р-н|район)/i;

  function findAddress(text) {
    var lines = text.split('\n');
    var found = [];
    var addrKeys = /^(?:адрес(?:\s+доставки)?|куда|пункт\s+назначения)\s*[:.\-]?\s*(.+)$/i;

    for (var i = 0; i < lines.length; i++) {
      var m = lines[i].match(addrKeys);
      if (m && m[1] && m[1].length > 4) { found.push(m[1]); }
    }

    if (!found.length) {
      for (var j = 0; j < lines.length; j++) {
        var L = lines[j];
        if (L.length < 8) continue;
        if (ADDR_HINT.test(L) && /\d/.test(L) && !/накладн|заказ|итого|сумма|телеф|подпис|печат/i.test(L)) {
          found.push(L);
          if (found.length >= 2 && found[0].length < 25) found = [found.join(', ')];
          else break;
        }
      }
    }

    if (!found.length) {
      /* индекс + город */
      var m3 = text.match(/\b(\d{6})\s*[, ]\s*([А-ЯЁ][^\n]{5,60})/);
      if (m3) found.push(m3[1] + ', ' + m3[2].trim());
    }

    var addr = found.join(', ')
      .replace(/\s*[,;]\s*/g, ', ')
      .replace(/\s{2,}/g, ' ')
      .replace(/^(?:адрес(?:\s+доставки)?|доставка|куда|пункт\s+назначения|получатель)\s*[:.\-]\s*/i, '')
      .replace(/^[,\s]+|[,\s]+$/g, '')
      .slice(0, 240);
    return addr;
  }

  /* имя получателя / заказчика */
  function findCustomer(text) {
    var lines = text.split('\n');
    var keys = /(?:получател|заказчик|клиент|покупател|ф\.?и\.?о|фио)\w*\s*[:.\-]?\s*(.+)$/i;
    for (var i = 0; i < lines.length; i++) {
      var m = lines[i].match(keys);
      if (m && m[1]) {
        var val = m[1].replace(/[|:;]+$/g, '').trim();
        if (val.length > 2 && val.length < 80) return val;
      }
    }
    /* ФИО в три слова подряд */
    var m2 = text.match(/\b([А-ЯЁ][а-яё]{2,})\s+([А-ЯЁ][а-яё]{2,})\s+([А-ЯЁ][а-яё]{2,})\b/);
    if (m2) return m2[1] + ' ' + m2[2] + ' ' + m2[3];
    return '';
  }

  /* ---------- стоимость доставки ----------
     Ставка за доставку фиксированная (по умолчанию 700 ₽) — это то, что идёт
     мне. Но сумму можно увеличить, как чаевые. Поэтому сумма в накладной
     НЕ обязана быть кратной ставке: она складывается из
        ставка × количество доставок + чаевые.
     Если сумма кратна — чаевых нет. Если нет — остаток считаем чаевыми. */
  function findDelivery(text, rate) {
    rate = Math.round(rate) || 700;

    /* сколько доставок написано словами */
    var countWords = 0;
    var cm = text.match(/(\d{1,2})\s*(?:доставк|заказ|шт\.?|посылк)/i);
    if (cm) countWords = parseInt(cm[1], 10);

    /* все числа в тексте: с деньгами и без */
    var nums = [];
    var m;
    var re1 = /([\d][\d\s]{0,9})\s*(?:₽|руб\.?|р\.|rub)/gi;
    while ((m = re1.exec(text))) {
      var v = parseInt(String(m[1]).replace(/\s/g, ''), 10);
      if (v > 0) nums.push(v);
    }

    var re2 = /(?:итого|всего|к\s+оплате|сумма|стоимость|доставка|оплата)\s*[:.]?\s*([\d][\d\s]{0,9})/gi;
    while ((m = re2.exec(text))) {
      var v2 = parseInt(String(m[1]).replace(/\s/g, ''), 10);
      if (v2 > 0) nums.push(v2);
    }

    var picked = 0;

    if (nums.length) {
      /* если известно количество доставок — ищем число, близкое к нему */
      if (countWords) {
        var want = countWords * rate;
        var near = nums.filter(function (x) {
          return x >= want && x < want + rate * 2;
        });
        if (near.length) picked = Math.max.apply(null, near);
      }
      if (!picked) picked = Math.max.apply(null, nums);
    } else if (countWords) {
      picked = countWords * rate;
    }

    /* разбираем сумму на доставки и чаевые */
    var deliveries = 0, tips = 0;

    if (picked > 0) {
      deliveries = Math.floor(picked / rate);
      if (deliveries < 1) {
        /* сумма меньше одной ставки — считаем, что это одна доставка
           со скидкой, чаевых нет */
        deliveries = 1;
        tips = 0;
      } else {
        tips = picked - deliveries * rate;
      }
    }

    return {
      amount: picked,
      deliveries: deliveries,
      tips: tips,
      base: deliveries * rate,
      exact: picked > 0 && tips === 0
    };
  }

  function parse(text, rate) {
    var norm = normalize(text);
    var del = findDelivery(norm, rate);
    return {
      number: findNumber(norm),
      date: findDate(norm),
      phone: findPhone(norm),
      address: findAddress(norm),
      /* total — «итого» из накладной (товары + доставка) */
      total: del.amount,
      amount: del.amount,
      deliveries: del.deliveries,
      tips: del.tips,
      base: del.base,
      amountExact: del.exact,
      customer: findCustomer(norm),
      text: norm
    };
  }

  function terminate() {
    if (workerPromise) {
      workerPromise.then(function (w) { try { w.terminate(); } catch (e) {} });
      workerPromise = null;
    }
  }

  window.KugooOcr = {
    recognize: recognize,
    parse: parse,
    terminate: terminate,
    get loaded() { return !!workerPromise; }
  };
})();

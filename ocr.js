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
    var VAL = '([0-9A-Za-zА-Яа-яЁё\\-\\/]{2,})';
    var keys = [
      new RegExp('накладн' + W + '\\s*(?:№|N|номер)?\\s*[:.]?\\s*' + VAL, 'i'),
      new RegExp('(?:заказ|заявк)' + W + '\\s*(?:№|N|номер)?\\s*[:.]?\\s*' + VAL, 'i'),
      new RegExp('(?:сч[её]т|квитанц|фактур)' + W + '\\s*(?:№|N|номер)?\\s*[:.]?\\s*' + VAL, 'i'),
      new RegExp('(?:ТТН|ТН|УПД|ТОРГ)' + W + '\\s*(?:№|N)?\\s*[:.]?\\s*' + VAL, 'i'),
      /(?:№|N[оo]?)\s*[:.]?\s*([0-9][0-9A-Za-zА-Яа-яЁё\-\/]{1,})/
    ];
    for (var i = 0; i < lines.length; i++) {
      for (var k = 0; k < keys.length; k++) {
        var m = lines[i].match(keys[k]);
        if (m && m[1]) {
          var val = m[1].replace(/[.,;:]+$/, '').trim();
          if (val.length >= 2 && /\d/.test(val)) return val;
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
    /* «7-927-38-44-671» — тройками и двойками, общий экстрактор знает */
    if (window.KugooAddr && window.KugooAddr.extractPhone) {
      var ph = window.KugooAddr.extractPhone(text);
      if (ph && ph.phone) return ph.phone;
    }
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

  /* признаки того, что кусок текста — имя, а не адрес */
  function looksLikeName(s) {
    var t = String(s || '').trim();
    if (!t || t.length < 2 || t.length > 60) return false;
    if (/\d/.test(t)) return false;
    if (ADDR_HINT.test(t)) return false;
    if (/^(?:ип|ооо|ао|зао|пао|склад|основной)\b/i.test(t)) return false;
    var words = t.split(/\s+/).filter(Boolean);
    return words.length >= 1 && words.length <= 4;
  }

  /* начало адреса — с цифры дома или с улицы */
  var STREET_START = /^(?:\d|ул\.|улица|просп|пр-т|проспект|пер\.|переулок|шоссе|ш\.|наб\.|набережн|бульвар|б-р|проезд|пл\.|площад|мкр|микрорайон|д\.|дом|кв\.|квартир|г\.|город)/i;

  /* похоже ли на адрес: есть улица/дом или хотя бы номер дома */
  function looksLikeAddress(s) {
    var t = String(s || '').trim();
    if (t.length < 5) return false;
    if (ADDR_HINT.test(t)) return true;
    /* без ключевых слов: «Москва, Арбат 12» — принимаем, если есть цифра и запятая */
    return /\d/.test(t) && /,/.test(t);
  }

  /* чистим адрес от имени, телефона, этажа и прочего мусора */
  function cleanAddrText(raw) {
    var s = String(raw || '').trim();

    /* «Покупатель: Сабина, 1 Красногвардейский проезд…» → отбрасываем имя.
       Но «Москва, Тверская улица, 8» — оставляем: после запятой не адресный старт. */
    var comma = s.indexOf(',');
    if (comma > 0) {
      var head = s.slice(0, comma).trim();
      var tail = s.slice(comma + 1).trim();
      if (looksLikeName(head) && STREET_START.test(tail)) s = tail;
    }

    /* убираем подписи в начале */
    s = s.replace(/^(?:адрес(?:\s+доставки)?|доставка|куда|пункт\s+назначения|получатель|покупатель)\s*[:.\-]\s*/i, '');

    /* убираем телефон в любом виде */
    s = s.replace(/(?:^|[\s,;])(?:тел\.?|телефон|моб\.?|сот\.?)\s*[:.]?\s*\+?[\d\s()\-]{6,}/gi, ' ');
    s = s.replace(/\+?\d[\d\s()\-]{9,}/g, ' ');

    /* убираем этаж, домофон, подъезд */
    s = s.replace(/(?:^|[\s,;])(?:этаж|эт\.|домофон|подъезд|под\.)\s*[\dА-Яа-я]+/gi, ' ');

    /* убираем хвостовые точки и запятые, лишние пробелы */
    s = s.replace(/[\s,;.]+$/g, '')
         .replace(/\s*[,;]\s*/g, ', ')
         .replace(/\s{2,}/g, ' ')
         .trim();

    return s;
  }

  /* адрес: берём строку с подписью целиком и отдаём общему разборщику.
     Он оставляет ВЕСЬ адрес (город, улица, дом, корпус, строение,
     подъезд, этаж, домофон, квартира) и убирает только имя и телефон. */
  function findAddress(text) {
    var A = window.KugooAddr;

    function viaShared(raw) {
      if (A && A.splitBuyer) return A.splitBuyer(raw).address || '';
      return cleanAddrText(raw);
    }

    var lines = text.split('\n');
    var found = [];
    var addrKeys = /(?:адрес(?:\s+доставки)?|куда|пункт\s+назначения|покупатель|получатель|клиент)\s*[:.\-]?\s*(.+)$/i;

    for (var i = 0; i < lines.length; i++) {
      var m = lines[i].match(addrKeys);
      if (m && m[1] && m[1].length > 6) {
        var cleaned = viaShared(m[1]);
        if (cleaned && cleaned.length > 5) found.push(cleaned);
      }
    }

    if (!found.length) {
      for (var j = 0; j < lines.length; j++) {
        var L = lines[j];
        if (L.length < 8) continue;
        if (/накладн|заказ|итого|сумма|подпис|печат|поставщик|склад/i.test(L)) continue;
        if (!ADDR_HINT.test(L) || !/\d/.test(L)) continue;
        var c2 = viaShared(L);
        if (c2 && c2.length > 6) found.push(c2);
        if (found.length >= 2) break;
      }
    }

    if (!found.length) {
      var m3 = text.match(/\b(\d{6})\s*[, ]\s*([А-ЯЁ][^\n]{5,60})/);
      if (m3) found.push(m3[1] + ', ' + m3[2].trim());
    }

    /* склеиваем части без повторов; если одна часть уже входит в другую,
       оставляем только длинную — иначе «домофон 25к8199» задваивается */
    var out = [];
    found.forEach(function (f) {
      var parts = f.split(/,\s*/);
      parts.forEach(function (p) {
        if (!p || (p.length < 2 && !/\d/.test(p))) return;
        var low = p.toLowerCase();
        var drop = -1;
        for (var j = 0; j < out.length; j++) {
          var lq = out[j].toLowerCase();
          if (lq === low || lq.indexOf(low) > -1) return;
          if (low.indexOf(lq) > -1) drop = j;
        }
        if (drop > -1) out.splice(drop, 1);
        out.push(p);
      });
    });

    return out.join(', ')
      .replace(/\s*[,;]\s*/g, ', ')
      .replace(/\s{2,}/g, ' ')
      .replace(/[\s,;.]+$/g, '')
      .slice(0, 400);
  }

  /* имя получателя / заказчика */
  function findCustomer(text) {
    var lines = text.split('\n');
    var A = window.KugooAddr;

    /* «Покупатель: Сабина, 1 Красногвардейский…» — берём только имя */
    var keys = /(?:получател[а-яё]*|заказчик[а-яё]*|клиент[а-яё]*|покупател[а-яё]*|ф\.?\s*и\.?\s*о\.?)\s*[:.\-]?\s*(.+)$/i;

    for (var i = 0; i < lines.length; i++) {
      var m = lines[i].match(keys);
      if (!m || !m[1]) continue;

      /* общий разбор: имя, адрес и телефон по отдельности */
      if (A && A.splitBuyer) {
        var sp = A.splitBuyer(m[1]);
        /* «Веерная 22 корпус 2» иногда читается как имя «Веерная рпус» —
           слово, похожее на улицу, именем не берём */
        if (sp.name && sp.name.length >= 2) {
          var w0 = sp.name.split(/\s+/)[0];
          if (!(A.looksLikeStreetWord && A.looksLikeStreetWord(w0))) return sp.name;
        }
        if (sp.address) continue;      // это была строка адреса, не имени
      }

      var val = m[1].trim();
      /* имя заканчивается на первой запятой или на слове «тел» */
      val = val.split(',')[0];
      val = val.replace(/\s+(?:тел|телефон|моб)\.?.*$/i, '');
      val = val.replace(/[|:;«»"'`]+/g, ' ').replace(/\s{2,}/g, ' ').trim();

      /* «Покупатель: ИП Винокурова Е. С.» — это поставщик, не берём */
      if (/^(?:ип|ооо|ао|зао|пао)(?![а-яёa-z])/i.test(val)) continue;

      /* если в куске остались цифры или адрес — имя не годится */
      if (val.length >= 2 && val.length <= 80 && !/\d/.test(val) && !ADDR_HINT.test(val)) return val;
    }

    /* ФИО в три слова подряд (в одной строке, не сквозь переносы) */
    var m2 = text.match(/(?:^|[ \t])([А-ЯЁ][а-яё]{2,})[ \t]+([А-ЯЁ][а-яё]{2,})[ \t]+([А-ЯЁ][а-яё]{2,})(?![а-яё])/);
    if (m2) {
      var BAD_W = /^(?:отпустил|получил|введи|введите|текст|подпись|прописью|итого|склад|поставщик|покупатель|основной|наименование|сумма|дата)$/i;
      if (!BAD_W.test(m2[1]) && !BAD_W.test(m2[2]) && !BAD_W.test(m2[3])) {
        return m2[1] + ' ' + m2[2] + ' ' + m2[3];
      }
    }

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

    /* 1. строка «Доставка 700,00 1 700,00» — берём цену сразу после слова.
       В таблице порядок: Наименование | Цена | Кол-во | Сумма,
       поэтому первое число после «Доставка» — это цена доставки. */
    var mDel = text.match(/доставка[^\d\n]{0,24}([\d][\d\s]{0,8}(?:[.,]\d{1,2})?)/i);
    var delivered = 0;
    if (mDel) {
      var dv = parseMoney(mDel[1]);
      /* копейки сохраняем: в накладной бывает 700,00 или 1 834,09 */
      if (dv > 0) delivered = round2(dv);
    }

    /* 2. «Итого 6100,00» / «на сумму 6100,00» / «к оплате» */
    var total = 0;
    var totalKeys = [
      /на\s+сумму\s*[:.]?\s*([\d][\d\s]{0,12}(?:[.,]\d{1,2})?)/i,
      /итого(?:\s+к\s+оплате)?\s*[:.]?\s*([\d][\d\s]{0,12}(?:[.,]\d{1,2})?)/i,
      /к\s+оплате\s*[:.]?\s*([\d][\d\s]{0,12}(?:[.,]\d{1,2})?)/i,
      /всего\s*[:.]?\s*([\d][\d\s]{0,12}(?:[.,]\d{1,2})?)/i
    ];
    for (var k = 0; k < totalKeys.length && !total; k++) {
      var mt = text.match(totalKeys[k]);
      if (mt) {
        var tv = parseMoney(mt[1]);
        if (tv > 0) total = round2(tv);
      }
    }

    /* 3. суммы с «₽» или «руб.» — самый крупный как итог */
    if (!total) {
      var money = [];
      var re = /([\d][\d\s]{0,9}(?:[.,]\d{1,2})?)\s*(?:₽|руб\.?|р\.|rub)/gi;
      var mm;
      while ((mm = re.exec(text))) {
        var v = parseMoney(mm[1]);
        if (v >= 10) money.push(round2(v));
      }
      if (money.length) total = Math.max.apply(null, money);
    }

    /* доставка: из накладной, иначе ставка из настроек */
    var amount = delivered || rate;

    /* сколько доставок и сколько чаевых */
    var deliveries = Math.max(1, Math.round(amount / rate));
    var tips = Math.max(0, amount - deliveries * rate);

    return {
      amount: amount,
      total: total || amount,
      deliveries: deliveries,
      tips: tips,
      base: deliveries * rate,
      exact: tips === 0
    };
  }

  /* «6 100,00» → 6100.00 */
  /* округление до копеек — суммы в накладной бывают с копейками */
  function round2(v) {
    var n = Number(v);
    if (!isFinite(n)) return 0;
    return Math.round(n * 100) / 100;
  }

  function parseMoney(s) {
    var raw = String(s || '')
      .replace(/\s/g, '')
      .replace(/[^\d.,]/g, '');
    if (!raw) return 0;

    var lastComma = raw.lastIndexOf(',');
    var lastDot = raw.lastIndexOf('.');

    if (lastComma > lastDot) {
      /* 6100,00 → 6100.00 */
      raw = raw.replace(/\./g, '').replace(',', '.');
    } else if (lastDot > lastComma) {
      /* 6.100.00 или 6100.00 */
      var parts = raw.split('.');
      if (parts.length > 2) raw = parts.slice(0, -1).join('') + '.' + parts[parts.length - 1];
    }

    var v = parseFloat(raw);
    return isFinite(v) ? v : 0;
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
      total: del.total,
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

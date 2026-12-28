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
    /* Телефон в накладной: «8-916-609-60-97», «+7 (999) 123-45-67»,
       «8 964 635 88 97», «7-927-38-44-671», иногда с переносом строки.
       Сначала ищем рядом с подписью «тел.», потом — строго 10 цифр
       после префикса 7/8. Так номера домов и суммы не склеиваются
       в «телефон». Неполный номер (8-916-609-60-) лучше не показывать,
       чем показать чужой. */
    function norm(d) {
      d = String(d || '').replace(/\D/g, '');
      if (d.length === 11 && /^[78]/.test(d)) return '+7' + d.slice(1);
      if (d.length === 10) return '+7' + d;
      return '';
    }

    /* 1. рядом с «тел./телефон/моб.» */
    var lm = text.match(/(?:тел|телефон|моб|сот)\.?\s*[:.]?\s*([^\n]{0,45})/i);
    if (lm) {
      var seg = lm[1];
      var m1 = seg.match(/(?:\+7|8|7)[\s\-\(]*((?:\d[\s\-\(\)]{0,2}){10})(?!\d)/);
      if (m1) { var r1 = norm('7' + m1[1]); if (r1) return r1; }
      var m1b = seg.match(/((?:\+7|8)\d{10})(?!\d)/);
      if (m1b) { var r1b = norm(m1b[1]); if (r1b) return r1b; }
      var m1c = seg.match(/((?:\+7|8)[\d\s\-\(\)]{9,18}\d)/);
      if (m1c) { var r1c = norm(m1c[1]); if (r1c) return r1c; }
    }

    /* 2. по всему тексту: префикс 7/8 и ровно 10 цифр */
    var re = /(?:^|[\s(])(?:\+7|8|7)[\s\-\(]*((?:\d[\s\-\(\)]{0,2}){10})(?!\d)/g;
    var m, best = '';
    while ((m = re.exec(text))) {
      var r2 = norm('7' + m[1]);
      if (r2) best = r2;
    }
    if (best) return best;

    /* 3. слитный номер: 89163610039 / +79163610039 */
    var solid = /(?:^|[\s(])((?:\+7|8)\d{10})(?!\d)/g;
    while ((m = solid.exec(text))) {
      var r3 = norm(m[1]);
      if (r3) best = r3;
    }
    return best;
  }

  /* признаки адреса в строке: улица/дом/квартира/город */
  var ADDR_HINT = /(ул\.|улиц|просп|пр-т|пер\.|переул|шоссе|ш\.|наб\.|набереж|бульвар|б-р|проезд|пл\.|площад|мкр|микрорайон|д\.\s*\d|дом\s*\d|кв\.|квартир|офис|корп\.|корпус|стр\.|строен|г\.\s*[А-ЯЁ]|город|пос\.|посёлок|дер\.|деревн|обл\.|област|р-н|район)/i;

  /* адрес: берём строку с подписью целиком и отдаём общему разборщику.
     Он оставляет ВЕСЬ адрес (город, улица, дом, корпус, строение,
     подъезд, этаж, домофон, квартира) и убирает только имя и телефон. */
  function findAddress(text) {
    var A = window.KugooAddr;

    function viaShared(raw) {
      if (A && A.splitBuyer) return A.splitBuyer(raw).address || '';
      return cleanAddrText(raw);
    }

    /* строка, на которой заканчивается блок покупателя */
    function stopLine(L) {
      if (/^(?:склад|поставщик|поку[пл]а|получател|№\s*п|наименование|итого|всего\s+наимен|отпустил|получил|прописью|расходная|сч[её]т|телефон\s*:)/i.test(L)) return true;
      if (/(?:^|\s)(?:склад|поставщик|итого|всего\s+наимен|отпустил|получил|расходная)\s*[:.]/i.test(L)) return true;
      if (/^[\d\s|.,;:()\-+]+$/.test(L) && L.length < 30) return true;
      return false;
    }

    /* перенос адреса на следующую строку: «…Ориентир» / «для поиска…» */
    function looksCont(raw, L) {
      if (!L || L.length < 2) return false;
      /* перенос телефона: «…тел. 8-916-609-60-\n97» */
      var rt = raw.trim();
      if (/^\d{2,4}$/.test(L) && /(?:[-–—]|(?:^|[\s])тел\.?)$/i.test(rt)) return true;
      if (stopLine(L)) return false;
      if (/(подъезд|пдзд|пдъзд|этаж|эт\.|квартир|кв(?![а-яёa-z])|домофон|корпус|корп|строен|ориентир|вход|калитк|здание|общежит|магазин|позвон|встрет|тел\.?|телефон|для поиска|лифт|код)/i.test(L)) return true;
      if (/[(\-–—,]$/.test(raw.trim()) && L.length < 120) return true;
      if (/^[а-яёa-z(«"]/i.test(L) && /(?:ориентир|для|как|или|вход|код|тел\.?|этаж|квартир|подъезд|домофон|лифт)$/i.test(raw.trim())) return true;
      return false;
    }

    var lines = text.split('\n');
    var found = [];
    var addrKeys = /(?:адрес(?:\s+доставки)?|куда|пункт\s+назначения|поку[пл]а?т?е?л[а-яё]*|покулател[а-яё]*|пожупател[а-яё]*|погупател[а-яё]*|получател[а-яё]*|клиент[а-яё]*)\s*[:.\-]?\s*(.+)$/i;

    for (var i = 0; i < lines.length; i++) {
      var m = lines[i].match(addrKeys);
      if (m && m[1] && m[1].length > 6) {
        var raw = m[1];
        /* адрес часто переносится на 2–3 строки — склеиваем продолжение */
        for (var j = i + 1; j < lines.length && j <= i + 3; j++) {
          var L = lines[j].trim().replace(/^[:;,.|\-–—]+\s*/, '');
          if (!L) continue;
          if (looksCont(raw, L)) { raw += ' ' + L; continue; }
          if (stopLine(L)) break;
          break;
        }
        var cleaned = viaShared(raw);
        if (cleaned && cleaned.length > 5) found.push(cleaned);
      }
    }

    if (!found.length) {
      for (var j2 = 0; j2 < lines.length; j2++) {
        var L2 = lines[j2];
        if (L2.length < 8) continue;
        if (/накладн|заказ|итого|сумма|подпис|печат|поставщик|склад|поку[пл]а/i.test(L2)) continue;
        if (!ADDR_HINT.test(L2) || !/\d/.test(L2)) continue;
        var c2 = viaShared(L2);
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

    var res = out.join(', ')
      .replace(/\s*[,;]\s*/g, ', ')
      .replace(/\s{2,}/g, ' ')
      .replace(/[\s,;.]+$/g, '');
    /* единая чистка: OCR-путаницы, мусорные куски, повторы */
    if (A && A.tidyAddress) res = A.tidyAddress(res);
    return res.slice(0, 400);
  }

  /* имя получателя / заказчика */
  function findCustomer(text) {
    var lines = text.split('\n');
    var A = window.KugooAddr;

    /* «Покупатель: Сабина, 1 Красногвардейский…» — берём только имя.
       «Покулатель», «Пожупатель» — типичные ошибки OCR. */
    var keys = /(?:получател[а-яё]*|заказчик[а-яё]*|клиент[а-яё]*|поку[пл]а?т?е?л[а-яё]*|покулател[а-яё]*|пожупател[а-яё]*|погупател[а-яё]*|ф\.?\s*и\.?\s*о\.?)\s*[:.\-]?\s*(.+)$/i;

    for (var i = 0; i < lines.length; i++) {
      var m = lines[i].match(keys);
      if (!m || !m[1]) continue;

      /* общий разбор: имя, адрес и телефон по отдельности */
      if (A && A.splitBuyer) {
        var sp = A.splitBuyer(m[1]);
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
      val = val.replace(/[|:;«»"'\`]+/g, ' ').replace(/\s{2,}/g, ' ').trim();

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

    function moneyTokens(line) {
      var out = [];
      /* разбиваем по пробелам: «700,00 1 700,00» → [700, 700],
         количество «1» без копеек не склеивается с суммой в «1 700,00» */
      var parts = line.replace(/[^\d.,\s]/g, ' ').trim().split(/\s+/);
      parts.forEach(function (t) {
        if (!/[.,]\d{1,2}$/.test(t)) return;
        var v = parseMoney(t);
        if (v > 0) out.push(round2(v));
      });
      return out;
    }

    /* 1. Строка «Доставка … Цена Кол-во Сумма». Берём именно СУММУ
       (последнее число в строке), а не цену и не «Итого».
       Пример: «Доставка 800,00 1 800,00» → 800.00. */
    var lines = text.split('\n');
    var delivered = 0, deliveryFound = false;
    var deliveryRe = /(?:доставк|доствв|доетавк|достав|дос\s*тав)/i;

    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      if (!deliveryRe.test(line)) continue;

      /* цена + количество + сумма на одной строке */
      var m3 = line.match(/доставк[а-яё]*[^\d\n]{0,30}?(\d[\d\s]{0,9}[.,]\d{1,2})[^\d\n]{0,12}?(\d+(?:[.,]\d+)?)\s*(?:шт\.?)?\s+(\d[\d\s]{0,9}[.,]\d{1,2})/i);
      if (m3) {
        var v3 = round2(parseMoney(m3[3]));
        if (v3 > 0) { delivered = v3; deliveryFound = true; break; }
      }

      /* на строке только одно число (сумма) */
      var toks = moneyTokens(line);
      if (toks.length) { delivered = toks[toks.length - 1]; deliveryFound = true; break; }

      /* сумма уехала на следующую строку */
      if (i + 1 < lines.length) {
        var nxt = lines[i + 1];
        if (!/итого|всего|наимен|склад|отпустил|получил|поставщик|покупател/i.test(nxt)) {
          var tn = moneyTokens(nxt);
          if (tn.length) { delivered = tn[tn.length - 1]; deliveryFound = true; break; }
        }
      }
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
      var moneyVals = [];
      var reM = /([\d][\d\s]{0,9}(?:[.,]\d{1,2})?)\s*(?:₽|руб\.?|р\.|rub)/gi;
      var mm;
      while ((mm = reM.exec(text))) {
        var vm = parseMoney(mm[1]);
        if (vm >= 10) moneyVals.push(round2(vm));
      }
      if (moneyVals.length) total = Math.max.apply(null, moneyVals);
    }

    /* доставка: из строки накладной, иначе ставка из настроек */
    var amount = delivered || rate;

    /* сколько доставок и сколько чаевых */
    var deliveries = Math.max(1, Math.round(amount / rate));
    var tips = Math.max(0, amount - deliveries * rate);

    return {
      amount: amount,
      total: total,
      totalFound: !!total,
      deliveryFound: deliveryFound,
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
      /* total — «итого» из накладной (товары + доставка); 0, если не нашли */
      total: del.total,
      totalFound: del.totalFound,
      amount: del.amount,
      deliveryFound: del.deliveryFound,
      deliveries: del.deliveries,
      tips: del.tips,
      base: del.base,
      amountExact: del.exact,
      customer: findCustomer(norm),
      text: norm
    };
  }

  /* ============================================================
     Сводка нескольких проходов OCR.
     Один проход лучше читает имя, другой — адрес, третий — таблицу.
     Собираем поля по лучшим кандидатам, а не выбираем один текст целиком.
     ============================================================ */
  function mergeCandidates(cands, rate) {
    rate = Math.round(rate) || 700;
    var A = window.KugooAddr;
    var arr = [];
    (cands || []).forEach(function (c) {
      if (!c) return;
      var p = c.parsed || c;
      if (!p || typeof p !== 'object') return;
      arr.push({ p: p, text: String(c.text || p.text || '') });
    });
    if (!arr.length) return parse('', rate);

    function addressQuality(a) {
      if (!a) return -100;
      var q = Math.min(a.length, 120) * 0.22;
      if (/(?:ул\.|улиц|шоссе|проспект|пр-т|переулок|проезд|набереж|бульвар|аллея|тракт|площад|\d(?:-?й|ая|ое)\s+[А-Яа-яЁё])/i.test(a)) q += 10;
      if (/\d/.test(a)) q += 4;
      if (/(?:подъезд|пдзд|пдъзд)/i.test(a)) q += 2;
      if (/(?:этаж|эт\.)/i.test(a)) q += 1;
      if (/(?:квартир|кв\.?\s*\d)/i.test(a)) q += 1;
      if (/(?:корпус|корп\.?\s*\d)/i.test(a)) q += 3;
      if (/\dк\d/i.test(a)) q += 6;      // «40к2» — корпус, ценный признак
      if (/(?:дом|д\.?\s*\d)/i.test(a)) q += 1;
      if (/(?:домофон|ориентир|вход|калитк|общежит)/i.test(a)) q += 1;
      q -= (a.match(/[|_`‘’!@#$%^&*~?=+\\]/g) || []).length * 5;
      q -= (a.match(/\s{2,}/g) || []).length * 2;
      /* мусор от OCR: «о о И Е и», «пеших» после скобки, одинокие буквы */
      var singles = (a.match(/(?:^|[\s,.])([А-Яа-яЁёA-Za-z])(?=[\s,.]|$)/g) || []).length;
      q -= Math.max(0, singles - 1) * 2.5;
      if (/\)\s*,\s*[а-яёa-z]{2,}\s*$/i.test(a)) q -= 6;
      if (/^[а-яёa-z]/.test(a)) q -= 5;
      if (/^(?:поку|покупа|покула|пожупа)/i.test(a)) q -= 10;
      if (/(?:склад|итого|всего|наимен|отпустил|получил|расходная)/i.test(a)) q -= 10;
      if (/[А-Яа-я]{22,}/.test(a)) q -= 2;
      return q;
    }

    function nameQuality(n) {
      if (!n) return -100;
      if (/\d/.test(n)) return -100;
      if (/(?:ул\.|улиц|шоссе|проспект|переулок|проезд|дом|квартир|подъезд|этаж)/i.test(n)) return -100;
      var q = 0;
      var words = n.split(/\s+/).filter(Boolean);
      if (words.length < 1 || words.length > 4) return -100;
      if (/^[А-ЯЁ]/.test(n)) q += 4; else q -= 2;
      if (words.length >= 2 && words.length <= 3) q += 3;
      if (n.length >= 2 && n.length <= 45) q += 2;
      if (words.some(function (w) { return /(?:поку|ян|ь|ъ)$/i.test(w) && w.length < 2; })) q -= 5;
      return q;
    }

    function baseScore(p) {
      var sc = 0;
      if (p.number && /^\d{5,8}$/.test(p.number)) sc += 4;
      else if (p.number && /^\d{4}$/.test(p.number)) sc += 2;
      else if (p.number) sc += 1;
      if (p.date) sc += 2;
      if (p.total > 0) sc += 3;
      if (p.deliveryFound && p.amount > 0) sc += 3;
      if (p.phone) sc += 2;
      if (p.customer && nameQuality(p.customer) > 0) sc += 3;
      if (p.address) sc += Math.max(0, addressQuality(p.address) / 3);
      return sc;
    }

    arr.forEach(function (x) { x.score = baseScore(x.p); });
    arr.sort(function (a, b) { return b.score - a.score; });

    /* --- итого: самое частое значение среди проходов --- */
    var tFreq = {}, tBest = 0, tBestCount = 0;
    arr.forEach(function (x) {
      if (!(x.p.total > 0)) return;
      var k = Math.round(x.p.total * 100);
      tFreq[k] = (tFreq[k] || 0) + 1;
    });
    Object.keys(tFreq).forEach(function (k) {
      if (tFreq[k] > tBestCount || (tFreq[k] === tBestCount && +k > tBest)) {
        tBestCount = tFreq[k]; tBest = +k;
      }
    });
    var total = tBest / 100;

    /* --- доставка: только из строки «Доставка», разумные значения --- */
    var dCand = [];
    arr.forEach(function (x) {
      var p = x.p;
      if (!p.deliveryFound || !(p.amount > 0)) return;
      if (p.amount < rate * 0.4) return;              // 70 вместо 700 — обрыв OCR
      /* одна доставка обычно 0.4–2.5 ставки; 2600/15 562 — это позиции/итог */
      if (p.amount > rate * 2.5) return;
      if (total > rate * 1.5 && p.amount >= total - 0.01) return; // доставка = итог при товарах — ошибка OCR
      if (total > 0 && p.amount > total + 0.01) return;
      dCand.push({ v: round2(p.amount), score: x.score });
    });
    var amount = 0;
    if (dCand.length) {
      var dFreq = {};
      dCand.forEach(function (d) { var k = Math.round(d.v * 100); dFreq[k] = (dFreq[k] || 0) + 1; });
      var dB = 0, dBC = 0, dBS = -1;
      Object.keys(dFreq).forEach(function (k) {
        var sc = dFreq[k] * 10 + (dCand.filter(function (d) { return Math.round(d.v * 100) === +k; }).reduce(function (a, d) { return Math.max(a, d.score); }, 0));
        if (dFreq[k] > dBC || (dFreq[k] === dBC && sc > dBS)) { dBC = dFreq[k]; dBS = sc; dB = +k; }
      });
      amount = dB / 100;
    }
    var deliveryFound = amount > 0;
    if (!amount) amount = rate;

    /* --- номер: 5–8 цифр надёжнее короткого огрызка --- */
    var nums = arr.map(function (x) { return x.p.number; }).filter(Boolean);
    var number = '';
    var five = nums.filter(function (x) { return /^\d{5,8}$/.test(x); });
    if (five.length) number = five[0];
    if (!number) {
      var four = nums.filter(function (x) { return /^\d{4}$/.test(x); });
      if (four.length) number = four[0];
    }
    if (!number) number = nums[0] || '';

    /* --- дата --- */
    var dates = arr.map(function (x) { return x.p.date; }).filter(function (d) { return /^\d{4}-\d{2}-\d{2}$/.test(d || ''); });
    var date = dates[0] || '';

    /* --- телефон --- */
    var phones = arr.map(function (x) { return x.p.phone; }).filter(function (p) { return p && p.replace(/\D/g, '').length >= 10; });
    var phone = phones[0] || '';

    /* --- заказчик --- */
    var bestName = '', bestNameQ = -1e9;
    arr.forEach(function (x) {
      if (!x.p.customer) return;
      var nm = A && A.cleanPersonName ? A.cleanPersonName(x.p.customer) : String(x.p.customer);
      var q = nameQuality(nm);
      if (q > bestNameQ || (q === bestNameQ && nm.length > bestName.length)) { bestNameQ = q; bestName = nm; }
    });
    if (bestName && /^[а-яё]/.test(bestName)) bestName = bestName.charAt(0).toUpperCase() + bestName.slice(1);
    /* имя «ян» строчными — всё равно имя; отбрасываем только явный мусор */
    if (bestNameQ < -50) bestName = '';

    /* --- адрес: самый полный и чистый --- */
    var bestAddr = '', bestAddrQ = -1e9, bestAddrLen = 0;
    arr.forEach(function (x) {
      if (!x.p.address) return;
      var ad = A && A.cleanAddress ? A.cleanAddress(x.p.address) : String(x.p.address);
      if (!ad || ad.length < 5) return;
      var q = addressQuality(ad) + x.score * 1.5;
      if (q > bestAddrQ || (q === bestAddrQ && ad.length > bestAddrLen)) {
        bestAddrQ = q; bestAddr = ad; bestAddrLen = ad.length;
      }
    });

    var deliveries = Math.max(1, Math.round(amount / rate));
    var tips = Math.max(0, amount - deliveries * rate);

    return {
      number: number,
      date: date,
      phone: phone,
      address: bestAddr,
      customer: bestName,
      total: total,
      totalFound: total > 0,
      amount: amount,
      deliveryFound: deliveryFound,
      deliveries: deliveries,
      tips: tips,
      base: deliveries * rate,
      amountExact: tips === 0,
      merged: true,
      text: arr[0].text || ''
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
    merge: mergeCandidates,
    terminate: terminate,
    get loaded() { return !!workerPromise; }
  };
})();

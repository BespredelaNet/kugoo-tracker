/* ============================================================
   Kugoo · Сканирование накладных
   Обрезка полей, выравнивание фона, осветление, повышение резкости.
   Работает целиком в браузере, без сервера.
   ============================================================ */
(function () {
  'use strict';

  var MAX_SIDE = 1600;

  function loadImage(blob) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(blob);
      var img = new Image();
      img.onload = function () { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('Не удалось открыть изображение')); };
      img.src = url;
    });
  }

  function drawScaled(img) {
    var w = img.naturalWidth || img.width;
    var h = img.naturalHeight || img.height;
    var k = Math.min(1, MAX_SIDE / Math.max(w, h));
    var tw = Math.max(1, Math.round(w * k));
    var th = Math.max(1, Math.round(h * k));
    var canvas = document.createElement('canvas');
    canvas.width = tw;
    canvas.height = th;
    var ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, tw, th);
    return { canvas: canvas, ctx: ctx, w: tw, h: th };
  }

  function luminance(data, i) {
    return 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
  }

  /* границы содержимого: ищем тёмные пиксели на светлом фоне */
  function contentBox(data, w, h) {
    var step = Math.max(1, Math.floor(Math.min(w, h) / 400));
    var projectY = new Float64Array(h);
    var projectX = new Float64Array(w);
    var total = 0, count = 0, dark = 0;

    for (var y = 0; y < h; y += step) {
      for (var x = 0; x < w; x += step) {
        var i = (y * w + x) * 4;
        var L = luminance(data, i);
        total += L;
        count++;
        if (L < 150) dark++;
      }
    }
    var avg = count ? total / count : 255;

    /* если фон тёмный или текста почти нет — не обрезаем */
    if (avg < 110 || dark / Math.max(1, count) < 0.004) {
      return { x0: 0, y0: 0, x1: w - 1, y1: h - 1, skipped: true };
    }

    var thresh = Math.max(90, avg * 0.72);

    for (var yy = 0; yy < h; yy += step) {
      var anyY = 0;
      for (var xx = 0; xx < w; xx += step) {
        if (luminance(data, (yy * w + xx) * 4) < thresh) { anyY++; }
      }
      projectY[yy] = anyY;
      if (anyY > 0) { projectX[0] += 0; }
    }
    for (var xx2 = 0; xx2 < w; xx2 += step) {
      var anyX = 0;
      for (var yy2 = 0; yy2 < h; yy2 += step) {
        if (luminance(data, (yy2 * w + xx2) * 4) < thresh) { anyX++; }
      }
      projectX[xx2] = anyX;
    }

    var limitY = Math.max(1, Math.ceil(w / step) * 0.01);
    var limitX = Math.max(1, Math.ceil(h / step) * 0.01);

    var y0 = 0, y1 = h - 1, x0 = 0, x1 = w - 1;
    for (var a = 0; a < h; a += step) { if (projectY[a] > limitY) { y0 = a; break; } }
    for (var b = h - 1; b >= 0; b -= step) { if (projectY[b] > limitY) { y1 = b; break; } }
    for (var c = 0; c < w; c += step) { if (projectX[c] > limitX) { x0 = c; break; } }
    for (var d = w - 1; d >= 0; d -= step) { if (projectX[d] > limitX) { x1 = d; break; } }

    if (x1 <= x0 || y1 <= y0) return { x0: 0, y0: 0, x1: w - 1, y1: h - 1, skipped: true };

    var padX = Math.round((x1 - x0) * 0.02) + 6;
    var padY = Math.round((y1 - y0) * 0.02) + 6;
    return {
      x0: Math.max(0, x0 - padX),
      y0: Math.max(0, y0 - padY),
      x1: Math.min(w - 1, x1 + padX),
      y1: Math.min(h - 1, y1 + padY),
      skipped: false
    };
  }

  /* пороги яркости по перцентилям — растягиваем контраст */
  function percentiles(data, crop, w) {
    var hist = new Uint32Array(256);
    var total = 0;
    for (var y = crop.y0; y <= crop.y1; y += 2) {
      for (var x = crop.x0; x <= crop.x1; x += 2) {
        var i = (y * w + x) * 4;
        var L = Math.round(luminance(data, i));
        hist[L]++; total++;
      }
    }
    var lo = 0, hi = 255, acc = 0;
    var p2 = total * 0.02, p98 = total * 0.98;
    for (var v = 0; v < 256; v++) { acc += hist[v]; if (acc >= p2) { lo = v; break; } }
    acc = 0;
    for (var v2 = 255; v2 >= 0; v2--) { acc += hist[v2]; if (acc >= total - p98) { hi = v2; break; } }
    if (hi - lo < 24) { lo = Math.max(0, lo - 20); hi = Math.min(255, hi + 20); }
    return { lo: lo, hi: Math.max(hi, lo + 20) };
  }

  /* несжатое размытие 3×3 для unsharp mask */
  function blur(src, w, h) {
    var out = new Uint8ClampedArray(src.length);
    for (var y = 0; y < h; y++) {
      for (var x = 0; x < w; x++) {
        var sum = 0, n = 0;
        for (var dy = -1; dy <= 1; dy++) {
          var yy = y + dy;
          if (yy < 0 || yy >= h) continue;
          for (var dx = -1; dx <= 1; dx++) {
            var xx = x + dx;
            if (xx < 0 || xx >= w) continue;
            sum += src[yy * w + xx];
            n++;
          }
        }
        out[y * w + x] = sum / n;
      }
    }
    return out;
  }

  /**
   * Обработка фото накладной.
   * opts: { trim, brighten, contrast, sharpen, gray, binarize, quality, maxSide }
   */
  function enhance(blob, opts) {
    opts = Object.assign({
      trim: true, brighten: 1.04, contrast: 1.3, sharpen: 0.55,
      gray: true, whiten: true, binarize: false, quality: 0.9, maxSide: MAX_SIDE
    }, opts || {});

    MAX_SIDE = opts.maxSide;

    return loadImage(blob).then(function (img) {
      var base = drawScaled(img);
      var w = base.w, h = base.h;
      var src = base.ctx.getImageData(0, 0, w, h);
      var data = src.data;

      var crop = opts.trim ? contentBox(data, w, h) : { x0: 0, y0: 0, x1: w - 1, y1: h - 1 };
      var cw = crop.x1 - crop.x0 + 1;
      var ch = crop.y1 - crop.y0 + 1;

      /* копируем обрезанное в отдельный буфер */
      var lum = new Uint8ClampedArray(cw * ch);
      var rgb = new Uint8ClampedArray(cw * ch * 3);

      for (var y = 0; y < ch; y++) {
        for (var x = 0; x < cw; x++) {
          var si = ((y + crop.y0) * w + (x + crop.x0)) * 4;
          var di = y * cw + x;
          rgb[di * 3] = data[si];
          rgb[di * 3 + 1] = data[si + 1];
          rgb[di * 3 + 2] = data[si + 2];
          lum[di] = luminance(data, si);
        }
      }

      var pr = percentiles(
        (function () {
          var tmp = new Uint8ClampedArray(cw * ch * 4);
          for (var i = 0; i < cw * ch; i++) {
            tmp[i * 4] = rgb[i * 3];
            tmp[i * 4 + 1] = rgb[i * 3 + 1];
            tmp[i * 4 + 2] = rgb[i * 3 + 2];
            tmp[i * 4 + 3] = 255;
          }
          return tmp;
        })(),
        { x0: 0, y0: 0, x1: cw - 1, y1: ch - 1 },
        cw
      );

      var span = Math.max(1, pr.hi - pr.lo);
      var out = new Uint8ClampedArray(cw * ch * 4);

      /* осветление + контраст по каналам, с выравниванием белого */
      for (var i2 = 0; i2 < cw * ch; i2++) {
        var r = rgb[i2 * 3], g = rgb[i2 * 3 + 1], b = rgb[i2 * 3 + 2];
        var v;
        if (opts.gray) {
          v = 0.299 * r + 0.587 * g + 0.114 * b;
        } else {
          v = (r + g + b) / 3;
        }
        v = (v - pr.lo) / span * 255;
        v = (v - 128) * opts.contrast + 128;
        v = v * opts.brighten;
        v = Math.max(0, Math.min(255, v));

        if (opts.gray) {
          out[i2 * 4] = v; out[i2 * 4 + 1] = v; out[i2 * 4 + 2] = v;
        } else {
          var k = v / Math.max(1, (0.299 * r + 0.587 * g + 0.114 * b));
          out[i2 * 4] = Math.min(255, r * k);
          out[i2 * 4 + 1] = Math.min(255, g * k);
          out[i2 * 4 + 2] = Math.min(255, b * k);
        }
        out[i2 * 4 + 3] = 255;
      }

      /* повышение резкости */
      if (opts.sharpen > 0) {
        var grayBuf = new Uint8ClampedArray(cw * ch);
        for (var i3 = 0; i3 < cw * ch; i3++) grayBuf[i3] = out[i3 * 4];
        var blurred = blur(grayBuf, cw, ch);
        for (var i4 = 0; i4 < cw * ch; i4++) {
          var sharp = grayBuf[i4] + (grayBuf[i4] - blurred[i4]) * opts.sharpen;
          sharp = Math.max(0, Math.min(255, sharp));
          out[i4 * 4] = sharp; out[i4 * 4 + 1] = sharp; out[i4 * 4 + 2] = sharp;
        }
      }

      /* выравнивание белого: бумага должна стать почти белой */
      if (opts.whiten) {
        var h2 = new Uint32Array(256);
        var n2 = cw * ch;
        for (var i7 = 0; i7 < n2; i7++) h2[out[i7 * 4]]++;
        var paper = 255, acc2 = 0, target = n2 * 0.85;
        for (var v3 = 255; v3 >= 0; v3--) { acc2 += h2[v3]; if (acc2 >= n2 - target) { paper = v3; break; } }
        if (paper > 40 && paper < 246) {
          var gain = Math.min(1.9, 246 / paper);
          for (var i8 = 0; i8 < n2; i8++) {
            var vv = out[i8 * 4] * gain;
            vv = vv > 255 ? 255 : vv;
            out[i8 * 4] = vv; out[i8 * 4 + 1] = vv; out[i8 * 4 + 2] = vv;
          }
        }
      }

      /* жёсткое ч/б по порогу Оцу — «как скан» */
      if (opts.binarize) {
        var hist = new Uint32Array(256);
        var n = cw * ch;
        for (var i5 = 0; i5 < n; i5++) hist[out[i5 * 4]]++;
        var sumAll = 0;
        for (var t1 = 0; t1 < 256; t1++) sumAll += t1 * hist[t1];
        var sumB = 0, wB = 0, best = 0, thr = 128;
        for (var t = 0; t < 256; t++) {
          wB += hist[t];
          if (!wB) continue;
          var wF = n - wB;
          if (!wF) break;
          sumB += t * hist[t];
          var mB = sumB / wB;
          var mF = (sumAll - sumB) / wF;
          var between = wB * wF * (mB - mF) * (mB - mF);
          if (between > best) { best = between; thr = t; }
        }
        for (var i6 = 0; i6 < n; i6++) {
          var val = out[i6 * 4] > thr ? 255 : 0;
          out[i6 * 4] = val; out[i6 * 4 + 1] = val; out[i6 * 4 + 2] = val;
        }
      }

      var canvas = document.createElement('canvas');
      canvas.width = cw;
      canvas.height = ch;
      var ctx = canvas.getContext('2d');
      var imgData = ctx.createImageData(cw, ch);
      imgData.data.set(out);
      ctx.putImageData(imgData, 0, 0);

      return new Promise(function (resolve, reject) {
        canvas.toBlob(function (b) {
          if (!b) { reject(new Error('Не удалось сохранить скан')); return; }
          resolve({
            blob: b,
            width: cw,
            height: ch,
            trimmed: !crop.skipped,
            original: { width: w, height: h }
          });
        }, 'image/jpeg', opts.quality);
      });
    });
  }

  /* уменьшенная копия для миниатюр */
  function thumbnail(blob, side) {
    side = side || 160;
    return loadImage(blob).then(function (img) {
      var w = img.naturalWidth, h = img.naturalHeight;
      var k = Math.min(1, side / Math.max(w, h));
      var canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(w * k));
      canvas.height = Math.max(1, Math.round(h * k));
      var ctx = canvas.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      return new Promise(function (resolve) {
        canvas.toBlob(function (b) { resolve(b); }, 'image/jpeg', 0.72);
      });
    });
  }

  /* ---------- подготовка под распознавание ----------
     Tesseract любит крупный контрастный текст, а не красивый скан.
     Фото накладных часто сняты с экрана: там муар, блики и серый фон.
     Поэтому для OCR делаем отдельную картинку: серое, растянутое по
     контрасту, слегка размытое (убирает муар) и с адаптивным порогом
     (спасает блики и неравномерный свет). */
  function ocrPrep(blob, minWidth) {
    minWidth = minWidth || 1400;

    return loadImage(blob).then(function (img) {
      var w = img.naturalWidth, h = img.naturalHeight;

      /* мелкие фото увеличиваем — иначе буквы слишком маленькие */
      var scale = Math.min(2.2, Math.max(1.5, minWidth / Math.max(1, w)));
      var tw = Math.round(w * scale);
      var th = Math.round(h * scale);

      /* не раздуваем сверх разумного */
      var cap = 2600;
      if (Math.max(tw, th) > cap) {
        var k2 = cap / Math.max(tw, th);
        tw = Math.round(tw * k2);
        th = Math.round(th * k2);
      }

      var canvas = document.createElement('canvas');
      canvas.width = tw;
      canvas.height = th;
      var ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, tw, th);

      var imgData = ctx.getImageData(0, 0, tw, th);
      var d = imgData.data;
      var n = tw * th;
      var lum = new Uint8ClampedArray(n);
      var hist = new Uint32Array(256);

      /* серое */
      for (var i = 0; i < n; i++) {
        var v = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
        lum[i] = v;
        hist[Math.round(v)]++;
      }

      /* растяжка контраста по перцентилям 3%–97% */
      var lo = 0, hi = 255, acc = 0;
      for (var a2 = 0; a2 < 256; a2++) { acc += hist[a2]; if (acc >= n * 0.03) { lo = a2; break; } }
      acc = 0;
      for (var b2 = 255; b2 >= 0; b2--) { acc += hist[b2]; if (acc >= n * 0.03) { hi = b2; break; } }
      if (hi - lo < 30) { lo = 0; hi = 255; }
      var span = Math.max(1, hi - lo);
      for (var j = 0; j < n; j++) {
        lum[j] = Math.max(0, Math.min(255, (lum[j] - lo) / span * 255));
      }

      /* лёгкое размытие 3×3: гасит муар и мелкий шум */
      var soft = new Uint8ClampedArray(n);
      var W = tw, H = th;
      for (var y = 0; y < H; y++) {
        var y0 = y > 0 ? y - 1 : 0, y1 = y < H - 1 ? y + 1 : H - 1;
        for (var x = 0; x < W; x++) {
          var x0 = x > 0 ? x - 1 : 0, x1 = x < W - 1 ? x + 1 : W - 1;
          var sum = 0, cnt = 0;
          for (var yy = y0; yy <= y1; yy++) {
            for (var xx = x0; xx <= x1; xx++) { sum += lum[yy * W + xx]; cnt++; }
          }
          soft[y * W + x] = sum / cnt;
        }
      }

      /* адаптивный порог по среднему в окне: блики больше не мешают */
      var block = Math.max(25, Math.round(tw * 0.018)) | 1;
      var half = (block - 1) / 2;
      var delta = 12;
      var I = new Float64Array((W + 1) * (H + 1));
      for (var y2 = 0; y2 < H; y2++) {
        var row = 0;
        for (var x2 = 0; x2 < W; x2++) {
          row += soft[y2 * W + x2];
          I[(y2 + 1) * (W + 1) + x2 + 1] = I[y2 * (W + 1) + x2 + 1] + row;
        }
      }
      for (var y3 = 0; y3 < H; y3++) {
        for (var x3 = 0; x3 < W; x3++) {
          var ax1 = Math.max(0, x3 - half), ax2 = Math.min(W - 1, x3 + half);
          var ay1 = Math.max(0, y3 - half), ay2 = Math.min(H - 1, y3 + half);
          var area = (ax2 - ax1 + 1) * (ay2 - ay1 + 1);
          var total = I[(ay2 + 1) * (W + 1) + ax2 + 1] - I[ay1 * (W + 1) + ax2 + 1] -
            I[(ay2 + 1) * (W + 1) + ax1] + I[ay1 * (W + 1) + ax1];
          var px = soft[y3 * W + x3] < total / area - delta ? 0 : 255;
          var k3 = (y3 * W + x3) * 4;
          d[k3] = px; d[k3 + 1] = px; d[k3 + 2] = px;
        }
      }

      ctx.putImageData(imgData, 0, 0);

      return new Promise(function (resolve) {
        canvas.toBlob(function (out) { resolve(out || blob); }, 'image/png');
      });
    }).catch(function () { return blob; });
  }

  /* ---------- классическая подготовка (запасной вариант) ----------
     Серое + растяжка контраста, без порога. Хороша для ровных сканов,
     где адаптивный порог иногда «съедает» тонкий текст. */
  function ocrPrepClassic(blob, minWidth) {
    minWidth = minWidth || 1200;

    return loadImage(blob).then(function (img) {
      var w = img.naturalWidth, h = img.naturalHeight;
      var scale = Math.min(2.2, Math.max(1, minWidth / Math.max(1, w)));
      var tw = Math.round(w * scale);
      var th = Math.round(h * scale);
      var cap = 2600;
      if (Math.max(tw, th) > cap) {
        var k2 = cap / Math.max(tw, th);
        tw = Math.round(tw * k2);
        th = Math.round(th * k2);
      }

      var canvas = document.createElement('canvas');
      canvas.width = tw;
      canvas.height = th;
      var ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, tw, th);

      var imgData = ctx.getImageData(0, 0, tw, th);
      var d = imgData.data;

      var hist = new Uint32Array(256);
      var lum = new Uint8ClampedArray(tw * th);
      for (var i = 0, n = tw * th; i < n; i++) {
        var v = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
        lum[i] = v;
        hist[Math.round(v)]++;
      }

      var lo = 0, hi = 255, acc = 0, total = tw * th;
      for (var a = 0; a < 256; a++) { acc += hist[a]; if (acc >= total * 0.03) { lo = a; break; } }
      acc = 0;
      for (var b = 255; b >= 0; b--) { acc += hist[b]; if (acc >= total * 0.03) { hi = b; break; } }
      if (hi - lo < 30) { lo = 0; hi = 255; }
      var span = Math.max(1, hi - lo);

      for (var j = 0; j < tw * th; j++) {
        var val = (lum[j] - lo) / span * 255;
        val = Math.max(0, Math.min(255, val));
        d[j * 4] = val; d[j * 4 + 1] = val; d[j * 4 + 2] = val;
      }

      ctx.putImageData(imgData, 0, 0);

      return new Promise(function (resolve) {
        canvas.toBlob(function (out) { resolve(out || blob); }, 'image/png');
      });
    }).catch(function () { return blob; });
  }

  /* повернуть фото на 90/180/270° — для снимков «боком» и вверх ногами */
  function rotate(blob, deg) {
    deg = ((Number(deg) || 0) % 360 + 360) % 360;
    if (!deg) return Promise.resolve(blob);
    return loadImage(blob).then(function (img) {
      var w = img.naturalWidth, h = img.naturalHeight;
      var c = document.createElement('canvas');
      if (deg === 90 || deg === 270) { c.width = h; c.height = w; }
      else { c.width = w; c.height = h; }
      var ctx = c.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      ctx.translate(c.width / 2, c.height / 2);
      ctx.rotate(deg * Math.PI / 180);
      ctx.drawImage(img, -w / 2, -h / 2);
      return new Promise(function (resolve) {
        c.toBlob(function (b) { resolve(b || blob); }, 'image/jpeg', 0.95);
      });
    }).catch(function () { return blob; });
  }

  window.KugooScan = {
    enhance: enhance,
    rotate: rotate,
    ocrPrepClassic: ocrPrepClassic,
    thumbnail: thumbnail,
    ocrPrep: ocrPrep,
    loadImage: loadImage
  };
})();
